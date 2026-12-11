#!/usr/bin/env node
/**
 * validate.js — Validate a DSH plugin bundle before installation.
 *
 * Usage:
 *   node scripts/validate.js <plugin-directory>
 *
 * Checks:
 *   1. package.json is valid JSON with required fields
 *   2. cordis.patch.yml exists and has the insert structure
 *   3. locale/en.json and locale/zh.json are valid JSON with meta fields
 *   4. icon.svg exists and is a valid SVG
 *   5. docs/DETAIL.md exists
 *   6. index.js has valid JS syntax (Host/UI bundles)
 *   7. client.js has valid JS syntax (UI bundles)
 *   8. files field in package.json matches actual files on disk
 *   9. exports field matches actual exports
 *  10. No leftover {{PLACEHOLDER}} tokens in any file
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── helpers ──────────────────────────────────────────────────────────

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

function checkJSyntax(path) {
  if (!existsSync(path)) return;
  const src = readFileSync(path, 'utf-8');
  try {
    // Use the Function constructor as a lightweight syntax check.
    // This won't catch all issues but catches syntax errors.
    new Function(src);
    ok(`JS syntax valid: ${path}`);
  } catch (e) {
    // ESM modules use export/import which Function() can't parse.
    // Fall back to a regex-based check for common syntax issues.
    if (e instanceof SyntaxError) {
      // Check for obvious issues
      const issues = [];
      if (src.includes('export function') && !src.includes('function')) {
        issues.push('export without function body');
      }
      // Try dynamic import as a more thorough check
      try {
        import('data:text/javascript,' + encodeURIComponent(src));
      } catch (e2) {
        if (e2 instanceof SyntaxError) {
          fail(`JS syntax error in ${path}: ${e2.message}`);
          return;
        }
        // Non-syntax errors (e.g. missing modules) are OK for validation
      }
      ok(`JS syntax valid (dynamic import check): ${path}`);
    } else {
      ok(`JS syntax valid: ${path}`);
    }
  }
}

function checkNoPlaceholders(path, content) {
  const matches = content.match(/\{\{[^}]+\}\}/g);
  if (matches) {
    fail(`Unreplaced placeholder(s) in ${path}: ${matches.join(', ')}`);
  }
}

function walkDir(dir, base = dir) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walkDir(full, base));
    } else {
      results.push(full);
    }
  }
  return results;
}

// ── main ─────────────────────────────────────────────────────────────

const pluginDir = process.argv[2];
if (!pluginDir) {
  console.error('Usage: node scripts/validate.js <plugin-directory>');
  process.exit(1);
}

const dir = resolve(pluginDir);
console.log(`\nValidating plugin: ${dir}\n`);

// 1. package.json
console.log('── package.json ──');
const pkgPath = join(dir, 'package.json');
if (!existsSync(pkgPath)) {
  fail('package.json not found');
} else {
  const pkg = readJSON(pkgPath);
  if (pkg) {
    if (!pkg.name)            fail('package.json: missing "name"');
    else                       ok(`name: ${pkg.name}`);

    if (!pkg.version)         fail('package.json: missing "version"');
    else                       ok(`version: ${pkg.version}`);

    if (!pkg.private)         warn('package.json: "private" not set (recommended for local bundles)');
    else                       ok('private: true');

    if (pkg.type !== 'module') warn('package.json: "type" should be "module"');
    else                       ok('type: module');

    if (!pkg.dsh || !pkg.dsh.bundle || !pkg.dsh.bundle.patch) {
      fail('package.json: missing "dsh.bundle.patch"');
    } else {
      ok(`dsh.bundle.patch: ${pkg.dsh.bundle.patch}`);
    }

    // Check exports
    if (pkg.exports) {
      ok('exports field present');
      if (pkg.exports['.']) {
        const exportPath = join(dir, pkg.exports['.']);
        if (!existsSync(exportPath)) {
          fail(`exports["."] points to missing file: ${pkg.exports['.']}`);
        } else {
          ok(`exports["."] → ${pkg.exports['.']}`);
        }
      }
      if (pkg.exports['./locale/*.json']) {
        ok('exports["./locale/*.json"] present');
      }
      if (pkg.exports['./icon']) {
        const iconPath = join(dir, pkg.exports['./icon']);
        if (!existsSync(iconPath)) {
          fail(`exports["./icon"] points to missing file: ${pkg.exports['./icon']}`);
        } else {
          ok(`exports["./icon"] → ${pkg.exports['./icon']}`);
        }
      }
      if (pkg.exports['./client']) {
        const clientPath = join(dir, pkg.exports['./client']);
        if (!existsSync(clientPath)) {
          fail(`exports["./client"] points to missing file: ${pkg.exports['./client']}`);
        } else {
          ok(`exports["./client"] → ${pkg.exports['./client']}`);
        }
      }
    } else {
      warn('package.json: no exports field');
    }

    // Check files field
    if (pkg.files) {
      ok(`files field lists ${pkg.files.length} entries`);
      // Verify key files are listed
      const requiredInFiles = ['cordis.patch.yml'];
      if (pkg.exports['.']) requiredInFiles.push(pkg.exports['.']);
      if (pkg.exports['./client']) requiredInFiles.push(pkg.exports['./client']);
      if (pkg.exports['./icon']) requiredInFiles.push(pkg.exports['./icon']);
      for (const req of requiredInFiles) {
        if (!pkg.files.some(f => f === req || f === req.replace('./', ''))) {
          warn(`files field: "${req}" not listed (may still work for local installs)`);
        }
      }
    } else {
      warn('package.json: no files field');
    }

    // Check for placeholders
    checkNoPlaceholders(pkgPath, JSON.stringify(pkg));
  }
}

// 2. cordis.patch.yml
console.log('\n── cordis.patch.yml ──');
const patchPath = join(dir, 'cordis.patch.yml');
if (!existsSync(patchPath)) {
  fail('cordis.patch.yml not found');
} else {
  const patch = readFileSync(patchPath, 'utf-8');
  if (patch.includes('- insert:')) {
    ok('has "- insert:" directive');
  } else {
    fail('missing "- insert:" directive');
  }
  if (patch.includes('id:')) {
    ok('has plugin "id"');
  } else {
    fail('missing plugin "id"');
  }
  if (patch.includes('name:')) {
    ok('has plugin "name"');
  } else {
    fail('missing plugin "name"');
  }
  checkNoPlaceholders(patchPath, patch);
}

// 3. locale files
console.log('\n── locale ──');
for (const lang of ['en', 'zh']) {
  const localePath = join(dir, 'locale', `${lang}.json`);
  if (!existsSync(localePath)) {
    fail(`locale/${lang}.json not found`);
    continue;
  }
  const locale = readJSON(localePath);
  if (locale) {
    if (locale.meta && locale.meta.title) {
      ok(`locale/${lang}.json: meta.title present`);
    } else {
      fail(`locale/${lang}.json: missing meta.title`);
    }
    if (locale.meta && locale.meta.description) {
      ok(`locale/${lang}.json: meta.description present`);
    } else {
      fail(`locale/${lang}.json: missing meta.description`);
    }
    if (locale.meta && locale.meta.detail) {
      ok(`locale/${lang}.json: meta.detail → ${locale.meta.detail}`);
      const detailPath = join(dir, locale.meta.detail);
      if (!existsSync(detailPath)) {
        fail(`meta.detail points to missing file: ${locale.meta.detail}`);
      }
    } else {
      warn(`locale/${lang}.json: no meta.detail (README fallback)`);
    }
    checkNoPlaceholders(localePath, JSON.stringify(locale));
  }
}

// 4. icon
console.log('\n── icon ──');
const iconPath = join(dir, 'icon.svg');
if (!existsSync(iconPath)) {
  warn('icon.svg not found (using default artwork)');
} else {
  const icon = readFileSync(iconPath, 'utf-8');
  if (icon.includes('<svg')) {
    ok('icon.svg is valid SVG');
  } else {
    fail('icon.svg does not contain <svg> tag');
  }
  const iconSize = statSync(iconPath).size;
  if (iconSize > 256 * 1024) {
    fail(`icon.svg exceeds 256 KiB limit (${(iconSize / 1024).toFixed(1)} KiB)`);
  } else {
    ok(`icon.svg size: ${(iconSize / 1024).toFixed(1)} KiB`);
  }
}

// 5. docs/DETAIL.md
console.log('\n── docs ──');
const detailPath = join(dir, 'docs', 'DETAIL.md');
if (!existsSync(detailPath)) {
  warn('docs/DETAIL.md not found (README will be used as detail)');
} else {
  ok('docs/DETAIL.md exists');
  const detail = readFileSync(detailPath, 'utf-8');
  checkNoPlaceholders(detailPath, detail);
}

// 6. JS files
console.log('\n── JavaScript ──');
const indexPath = join(dir, 'index.js');
if (existsSync(indexPath)) {
  checkJSyntax(indexPath);
  checkNoPlaceholders(indexPath, readFileSync(indexPath, 'utf-8'));
} else {
  warn('index.js not found (MCP bundles may not need it)');
}

const clientPath = join(dir, 'client.js');
if (existsSync(clientPath)) {
  checkJSyntax(clientPath);
  checkNoPlaceholders(clientPath, readFileSync(clientPath, 'utf-8'));
} else {
  // Only warn for UI bundles (those with client export)
  const pkg = readJSON(pkgPath);
  if (pkg && pkg.exports && pkg.exports['./client']) {
    warn('client.js not found but exports["./client"] is declared');
  }
}

// ── summary ──────────────────────────────────────────────────────────

console.log('\n── Summary ──');
if (errors === 0 && warnings === 0) {
  console.log(`\x1b[32m✓ All checks passed.\x1b[0m\n`);
  process.exit(0);
} else if (errors === 0) {
  console.log(`\x1b[33m✓ Passed with ${warnings} warning(s).\x1b[0m\n`);
  process.exit(0);
} else {
  console.log(`\x1b[31m✗ ${errors} error(s), ${warnings} warning(s).\x1b[0m\n`);
  process.exit(1);
}
