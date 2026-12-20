#!/usr/bin/env node
/**
 * validate.js — 校验 dsh-overhaul 插件包（本目录）安装前的完整性。
 *
 * Usage:
 *   node scripts/validate.js [plugin-directory]   # 缺省为本脚本所在项目根
 *
 * 检查项：
 *   1. package.json 必填字段 / exports / files / engines.dsh
 *   2. cordis.patch.yml 五行功能组件（dsh-overhaul-skill-manager / dsh-overhaul-float-monitor / dsh-overhaul-login-hider / dsh-overhaul-global-prompt / dsh-overhaul-cost-estimate）
 *   3. locale/en.json、locale/zh.json 及各功能点 locale 的 meta 字段
 *   4. 包图标与各功能点图标有效且 ≤ 256 KiB
 *   5. docs/DETAIL.md 存在（meta.detail 指向）
 *   6. 全部 JS 文件语法检查（node --check，ESM 以 .mjs 校验）
 *   7. 各功能点文件齐备；client.js 模块 id 与包名一致
 *   8. global-prompt / cost-estimate 功能点：host.js 导出 / package.json exports / client.js UI 探测
 *   9. 无遗留 {{PLACEHOLDER}} 占位符
 */

import { readFileSync, existsSync, statSync, mkdtempSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.argv[2] ?? join(__dirname, '..'));

let errors = 0;
let warnings = 0;

function ok(msg)   { console.log(`  \x1b[32m✓\x1b[0m ${msg}`); }
function warn(msg) { warnings++; console.log(`  \x1b[33m!\x1b[0m ${msg}`); }
function fail(msg) { errors++;  console.log(`  \x1b[31m✗\x1b[0m ${msg}`); }

function readJSON(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch (e) {
    fail(`Invalid JSON in ${path}: ${e.message}`);
    return null;
  }
}

function checkNoPlaceholders(path, content) {
  const matches = content.match(/\{\{[^}]+\}\}/g);
  if (matches) {
    fail(`Unreplaced placeholder(s) in ${path}: ${matches.join(', ')}`);
  }
}

/** 语法检查：ESM 复制为 .mjs、脚本复制为 .cjs 后交给 node --check。 */
function checkSyntax(path, kind) {
  const tempDir = mkdtempSync(join(tmpdir(), 'dsh-overhaul-check-'));
  const tempFile = join(tempDir, kind === 'esm' ? 'check.mjs' : 'check.cjs');
  copyFileSync(path, tempFile);
  const result = spawnSync(process.execPath, ['--check', tempFile], { encoding: 'utf-8' });
  if (result.status !== 0) {
    fail(`JS syntax error in ${path}:\n${(result.stderr || '').trim()}`);
  } else {
    ok(`JS syntax valid (${kind}): ${path.replace(dir + '/', '')}`);
  }
}

console.log(`\nValidating dsh-overhaul bundle: ${dir}\n`);

// ── 1. package.json ────────────────────────────────────────────────
console.log('── package.json ──');
const pkgPath = join(dir, 'package.json');
const pkg = existsSync(pkgPath) ? readJSON(pkgPath) : null;
if (!pkg) fail('package.json missing or invalid');

if (pkg) {
  if (!pkg.name) fail('missing "name"'); else ok(`name: ${pkg.name}`);
  if (!pkg.version) fail('missing "version"'); else ok(`version: ${pkg.version}`);
  if (!pkg.private) warn('"private" not set (recommended for local bundles)'); else ok('private: true');
  if (pkg.type !== 'module') warn('"type" should be "module"'); else ok('type: module');
  if (!pkg.engines || typeof pkg.engines.dsh !== 'string') {
    warn('no engines.dsh range (loads on any DSH version)');
  } else {
    ok(`engines.dsh: ${pkg.engines.dsh}`);
  }
  if (!pkg.dsh?.bundle?.patch) fail('missing "dsh.bundle.patch"');
  else ok(`dsh.bundle.patch: ${pkg.dsh.bundle.patch}`);

  const exports = pkg.exports ?? {};
  for (const key of [
    '.',
    './skill-manager',
    './skill-manager/locale/*.json',
    './skill-manager/icon',
    './float-monitor',
    './float-monitor/locale/*.json',
    './float-monitor/icon',
    './login-hider',
    './login-hider/locale/*.json',
    './login-hider/icon',
    './global-prompt',
    './global-prompt/locale/*.json',
    './global-prompt/icon',
    './cost-estimate',
    './cost-estimate/locale/*.json',
    './cost-estimate/icon',
    './client',
    './icon',
  ]) {
    if (key.endsWith('*.json')) {
      if (!exports[key]) fail(`exports["${key}"] missing`);
      else ok(`exports["${key}"] present`);
      continue;
    }
    const target = exports[key];
    if (!target) { fail(`exports["${key}"] missing`); continue; }
    const file = join(dir, target);
    if (!existsSync(file)) fail(`exports["${key}"] → missing file: ${target}`);
    else ok(`exports["${key}"] → ${target}`);
  }
  if (!exports['./locale/*.json']) fail('exports["./locale/*.json"] missing');
  else ok('exports["./locale/*.json"] present');

  const files = pkg.files ?? [];
  for (const req of ['index.js', 'client.js', 'features', 'cordis.patch.yml', 'locale/*.json', 'docs', 'icon.svg']) {
    if (!files.includes(req)) warn(`files: "${req}" not listed`);
  }
  if (files.length > 0) ok(`files lists ${files.length} entries`);

  checkNoPlaceholders(pkgPath, JSON.stringify(pkg));
}

// ── 2. cordis.patch.yml ────────────────────────────────────────────
console.log('\n── cordis.patch.yml ──');
const patchPath = join(dir, 'cordis.patch.yml');
if (!existsSync(patchPath)) {
  fail('cordis.patch.yml not found');
} else {
  const patch = readFileSync(patchPath, 'utf-8');
  if (!patch.includes('- insert:')) fail('missing "- insert:" directive');
  else ok('has "- insert:" directive');
  // The bare-package-name row is what client-modules uses to discover the
  // package's client.js; subpath rows are silently skipped by it.
  if (!/- id: dsh-overhaul\s*\n\s+name: 'dsh-overhaul'/.test(patch)) {
    fail('missing bare-package row "id: dsh-overhaul / name: dsh-overhaul" (required for client.js discovery)');
  } else ok('bare-package row: dsh-overhaul (client.js discovery anchor)');
  for (const row of ['dsh-overhaul-skill-manager', 'dsh-overhaul-float-monitor', 'dsh-overhaul-login-hider', 'dsh-overhaul-global-prompt', 'dsh-overhaul-cost-estimate']) {
    if (!patch.includes(`id: ${row}`)) fail(`missing component row "id: ${row}"`);
    else ok(`component row: ${row}`);
  }
  if (pkg && !patch.includes(`name: 'dsh-overhaul/`)) fail('rows do not reference dsh-overhaul/* subpath plugins');
  else if (pkg) ok('rows reference subpath plugins of the package');
  checkNoPlaceholders(patchPath, patch);
}

// ── 3. locale ──────────────────────────────────────────────────────
console.log('\n── locale ──');
// Discover every features/*/ directory so new features are covered without
// editing this list (each must ship locale/{en,zh}.json and icon.svg).
const featureDirs = existsSync(join(dir, 'features'))
  ? readdirSync(join(dir, 'features'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  : [];
if (featureDirs.length === 0) warn('features/ has no feature directories');
const localeFiles = [
  join(dir, 'locale', 'en.json'),
  join(dir, 'locale', 'zh.json'),
  ...featureDirs.flatMap((name) => [
    join(dir, 'features', name, 'locale', 'en.json'),
    join(dir, 'features', name, 'locale', 'zh.json'),
  ]),
];
for (const localePath of localeFiles) {
  const label = localePath.replace(dir + '/', '');
  if (!existsSync(localePath)) { fail(`${label} not found`); continue; }
  const locale = readJSON(localePath);
  if (!locale) continue;
  if (!locale.meta?.title) fail(`${label}: missing meta.title`);
  else ok(`${label}: meta.title = ${locale.meta.title}`);
  if (!locale.meta?.description) fail(`${label}: missing meta.description`);
  else ok(`${label}: meta.description present`);
  if (locale.meta?.detail && !existsSync(join(dir, locale.meta.detail))) {
    fail(`${label}: meta.detail → missing file: ${locale.meta.detail}`);
  }
  checkNoPlaceholders(localePath, JSON.stringify(locale));
}

// ── 4. icons（包根 + 各功能点）────────────────────────────────────
console.log('\n── icons ──');
for (const iconPath of [
  join(dir, 'icon.svg'),
  ...featureDirs.map((name) => join(dir, 'features', name, 'icon.svg')),
]) {
  if (!existsSync(iconPath)) {
    warn(`${iconPath.replace(dir + '/', '')} not found (default artwork would be used)`);
    continue;
  }
  const icon = readFileSync(iconPath, 'utf-8');
  if (!icon.includes('<svg')) fail(`${iconPath} does not contain <svg> tag`);
  else ok(`${iconPath.replace(dir + '/', '')} is valid SVG`);
  const size = statSync(iconPath).size;
  if (size > 256 * 1024) fail(`${iconPath} exceeds 256 KiB (${(size / 1024).toFixed(1)} KiB)`);
  else ok(`${iconPath.replace(dir + '/', '')} size: ${(size / 1024).toFixed(1)} KiB`);
}

// ── 5. docs ────────────────────────────────────────────────────────
console.log('\n── docs ──');
const detailPath = join(dir, 'docs', 'DETAIL.md');
if (!existsSync(detailPath)) warn('docs/DETAIL.md not found');
else {
  ok('docs/DETAIL.md exists');
  checkNoPlaceholders(detailPath, readFileSync(detailPath, 'utf-8'));
}

// ── 6. JavaScript syntax ───────────────────────────────────────────
console.log('\n── JavaScript ──');
checkSyntax(join(dir, 'index.js'), 'esm');
checkSyntax(join(dir, 'client.js'), 'script');
// Every .js under features/ (host, sync, ...) as ESM.
const featureScripts = featureDirs.flatMap((name) =>
  readdirSync(join(dir, 'features', name)).filter((f) => f.endsWith('.js')).map((f) => join(dir, 'features', name, f)),
);
if (featureScripts.length === 0) warn('features/ has no JavaScript files');
for (const script of featureScripts) checkSyntax(script, 'esm');

// ── 7. client module id ────────────────────────────────────────────
const clientPath = join(dir, 'client.js');
if (pkg && existsSync(clientPath)) {
  const client = readFileSync(clientPath, 'utf-8');
  const match = client.match(/id:\s*'([^']+)'/);
  if (!match || match[1] !== pkg.name) {
    fail(`client.js module id ${match ? `'${match[1]}'` : '(missing)'} does not match package name '${pkg.name}'`);
  } else {
    ok(`client.js module id matches package name`);
  }
  // Package-local chunks (DSH client-modules convention): every
  // require.async('./client.<name>.js') in client.js must name a file beside
  // the entry that registers { id: <package>, chunk: 'client.<name>.js' }.
  const chunkRefs = [...client.matchAll(/require\.async\(\s*['"]\.\/(client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js)['"]/g)].map((m) => m[1]);
  for (const name of new Set(chunkRefs)) {
    const chunkPath = join(dir, name);
    if (!existsSync(chunkPath)) { fail(`chunk ${name} referenced by client.js but missing`); continue; }
    checkSyntax(chunkPath, 'script');
    const chunk = readFileSync(chunkPath, 'utf-8');
    const id = chunk.match(/\bid:\s*['"`]([^'"`]+)['"`]/);
    const ch = chunk.match(/\bchunk:\s*['"`]([^'"`]+)['"`]/);
    if (id?.[1] !== pkg.name) fail(`chunk ${name}: id '${id?.[1]}' does not match package name`);
    else if (ch?.[1] !== name) fail(`chunk ${name}: registers chunk '${ch?.[1]}'`);
    else ok(`chunk ${name}: registered for ${pkg.name}`);
    if (!(pkg.files ?? []).includes(name) && !(pkg.files ?? []).some((f) => f === 'client.*.js')) {
      warn(`files: chunk ${name} not listed (add it explicitly)`);
    }
  }
}

// ── 8. feature host exports / client UI anchors ────────────────────
console.log('\n── features ──');
// Host half: every feature host.js must export Config (~standard) and apply.
for (const name of featureDirs) {
  const hostPath = join(dir, 'features', name, 'host.js');
  if (!existsSync(hostPath)) { fail(`features/${name}/host.js missing`); continue; }
  const host = readFileSync(hostPath, 'utf-8');
  for (const sym of ['Config', 'apply']) {
    const re = new RegExp(`export\\s+(const|function)\\s+${sym}\\b`);
    if (!re.test(host)) fail(`features/${name}/host.js does not export ${sym}`);
    else ok(`features/${name}/host.js exports ${sym}`);
  }
}
// Client half: feature UI registrations and their probe routes.
if (existsSync(clientPath)) {
  const client = readFileSync(clientPath, 'utf-8');
  for (const [feature, probe] of [
    ['skillManager', '/skill-manager/ping'],
    ['globalPrompt', '/api/global-prompt/agents-md'],
    ['costEstimate', '/api/cost-estimate/pricing'],
  ]) {
    if (!client.includes(`defineFeature('${feature}'`)) {
      fail(`client.js missing defineFeature('${feature}')`);
    } else ok(`client.js registers feature ${feature}`);
    if (!client.includes(probe)) fail(`client.js missing probe path ${probe}`);
    else ok(`client.js probe path: ${probe}`);
  }
}

// ── summary ────────────────────────────────────────────────────────
console.log('\n── Summary ──');
if (errors === 0 && warnings === 0) {
  console.log('\x1b[32m✓ All checks passed.\x1b[0m\n');
  process.exit(0);
} else if (errors === 0) {
  console.log(`\x1b[33m✓ Passed with ${warnings} warning(s).\x1b[0m\n`);
  process.exit(0);
} else {
  console.log(`\x1b[31m✗ ${errors} error(s), ${warnings} warning(s).\x1b[0m\n`);
  process.exit(1);
}
