/**
 * Skill Manager —— Host 功能点。
 *
 * 仅为 Client UI 注册 HTTP 路由，刻意不注册任何面向模型的工具
 * （损坏的工具 schema 会被注入进每一次 LLM API 请求）。
 *      GET  /skill-manager/list
 *      POST /skill-manager/add          — 手动创建（始终存入 DSH 目录）
 *      POST /skill-manager/delete
 *      POST /skill-manager/scan-zip     — 扫描 zip 内技能（不导入）
 *      POST /skill-manager/confirm-zip  — 确认后从 zip 导入
 *      POST /skill-manager/scan-git     — 扫描 git 仓库内技能（不导入）
 *      POST /skill-manager/confirm-git  — 确认后从 git 仓库/子目录导入
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { execSync } from 'node:child_process';

// ── Skill directories ──────────────────────────────────────────────

function getDshSkillsDir() {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(dshHome, 'skills');
}

function getAgentSkillsDir() {
  const agentsHome = process.env.DSH_AGENTS_HOME || join(homedir(), '.agents');
  return join(agentsHome, 'skills');
}

const SKILL_DIRS = {
  dsh: getDshSkillsDir(),
  agent: getAgentSkillsDir(),
};

// DSH dir is writable; agent dir is read-only (compatibility)
const WRITABLE_DIR = 'dsh';

// ── Skill file helpers ───────────────────────────────────────────

function parseSkillFile(filePath) {
  const content = readFileSync(filePath, 'utf-8');
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!fmMatch) {
    return { name: null, description: '', body: content };
  }
  const fm = fmMatch[1];
  const body = fmMatch[2];

  let name = null;
  let description = '';
  let descLines = [];
  let inMultiline = false;
  let multilineStyle = null;

  for (const line of fm.split('\n')) {
    if (inMultiline) {
      if (/^\s+\S/.test(line) || line.trim() === '') {
        descLines.push(line.trim());
        continue;
      } else {
        inMultiline = false;
        if (multilineStyle === 'fold') {
          description = descLines.filter(l => l !== '').join(' ');
        } else {
          description = descLines.join('\n');
        }
        descLines = [];
      }
    }

    const nm = line.match(/^name:\s*(.+)$/);
    if (nm) { name = nm[1].trim(); continue; }

    const dm = line.match(/^description:\s*(.*)$/);
    if (dm) {
      const rest = dm[1];
      if (rest === '>' || rest === '|') {
        inMultiline = true;
        multilineStyle = rest === '>' ? 'fold' : 'literal';
        descLines = [];
        continue;
      }
      description = rest.trim();
      continue;
    }
  }

  if (inMultiline && descLines.length > 0) {
    if (multilineStyle === 'fold') {
      description = descLines.filter(l => l !== '').join(' ');
    } else {
      description = descLines.join('\n');
    }
  }

  return { name, description, body };
}

function listSkillsInDir(dirPath) {
  if (!existsSync(dirPath)) return [];
  const skills = [];
  const seen = new Set();

  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const skillMd = join(dirPath, entry.name, 'SKILL.md');
      if (existsSync(skillMd)) {
        const parsed = parseSkillFile(skillMd);
        const name = parsed.name || entry.name;
        if (!seen.has(name)) {
          seen.add(name);
          skills.push({ name, description: parsed.description || '', body: parsed.body, source: dirPath, format: 'bundle' });
        }
      }
    }
  }

  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'SKILL.md') {
      const name = entry.name.replace(/\.md$/, '');
      if (!seen.has(name)) {
        seen.add(name);
        const parsed = parseSkillFile(join(dirPath, entry.name));
        skills.push({ name: parsed.name || name, description: parsed.description || '', body: parsed.body, source: dirPath, format: 'flat' });
      }
    }
  }

  return skills;
}

function listAllSkills() {
  const result = [];
  for (const [key, dir] of Object.entries(SKILL_DIRS)) {
    const skills = listSkillsInDir(dir);
    for (const s of skills) {
      result.push({ ...s, directory: key });
    }
  }
  return result;
}

// ── Add skill (always to DSH dir) ─────────────────────────────────

// Strip leading YAML frontmatter blocks from a skill body. The host writes
// name/description itself from the form fields, so a frontmatter the user
// typed into the editor (e.g. following a template) would otherwise be
// duplicated in the saved SKILL.md. Loops so repeated blocks are all removed;
// a `---` later in the text is a Markdown rule and is left alone.
function stripFrontmatter(body) {
  let out = String(body || '');
  const leading = /^---\n[\s\S]*?\n---\n*/;
  let m;
  while ((m = out.match(leading)) !== null) out = out.slice(m[0].length);
  return out.trimStart();
}

function addSkill(name, description, body) {
  const dir = SKILL_DIRS[WRITABLE_DIR];

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error('Skill name must be kebab-case (lowercase letters, numbers, hyphens)');
  }

  const bundleDir = join(dir, name);
  const flatFile = join(dir, `${name}.md`);
  if (existsSync(bundleDir) || existsSync(flatFile)) {
    throw new Error(`Skill "${name}" already exists`);
  }

  mkdirSync(bundleDir, { recursive: true });
  const content = `---\nname: ${name}\ndescription: ${description}\n---\n\n${stripFrontmatter(body)}`;
  writeFileSync(join(bundleDir, 'SKILL.md'), content, 'utf-8');

  return { name, directory: WRITABLE_DIR, path: join(bundleDir, 'SKILL.md') };
}

// ── Delete skill ──────────────────────────────────────────────────

function deleteSkill(directory, name) {
  const dir = SKILL_DIRS[directory];
  if (!dir) throw new Error(`Unknown directory: ${directory}`);

  const bundleDir = join(dir, name);
  if (existsSync(bundleDir) && statSync(bundleDir).isDirectory()) {
    const skillMd = join(bundleDir, 'SKILL.md');
    if (existsSync(skillMd)) {
      rmSync(bundleDir, { recursive: true, force: true });
      return { name, directory, path: skillMd };
    }
  }

  const flatFile = join(dir, `${name}.md`);
  if (existsSync(flatFile)) {
    rmSync(flatFile, { force: true });
    return { name, directory, path: flatFile };
  }

  throw new Error(`Skill "${name}" not found in ${directory}`);
}

// ── Import: find SKILL.md files in a directory tree ──────────────

function findSkillFiles(rootDir, subdir) {
  const searchRoot = subdir ? join(rootDir, subdir) : rootDir;
  if (!existsSync(searchRoot)) {
    throw new Error(`Path not found: ${subdir || rootDir}`);
  }

  const found = [];

  function scanDir(dir) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        const skillMd = join(fullPath, 'SKILL.md');
        if (existsSync(skillMd)) {
          found.push({ dir: fullPath, skillMd });
        }
        scanDir(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'SKILL.md') {
        found.push({ dir: dir, skillMd: fullPath, isFlat: true });
      }
    }
  }

  scanDir(searchRoot);
  return found;
}

function copyDirRecursive(src, dest) {
  mkdirSync(dest, { recursive: true });
  const entries = readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      writeFileSync(destPath, readFileSync(srcPath));
    }
  }
}

function copySkillToDsh(srcSkillMd, isFlat) {
  const parsed = parseSkillFile(srcSkillMd);
  const name = parsed.name || (isFlat ? srcSkillMd.replace(/\.md$/, '').split('/').pop() : dirname(srcSkillMd).split('/').pop());

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    return { skipped: true, name, reason: 'invalid name (must be kebab-case)' };
  }

  const dshDir = SKILL_DIRS[WRITABLE_DIR];
  const bundleDir = join(dshDir, name);
  const flatFile = join(dshDir, `${name}.md`);

  if (existsSync(bundleDir) || existsSync(flatFile)) {
    return { skipped: true, name, reason: 'already exists' };
  }

  mkdirSync(bundleDir, { recursive: true });
  if (!isFlat) {
    const srcDir = dirname(srcSkillMd);
    const entries = readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = join(srcDir, entry.name);
      const destPath = join(bundleDir, entry.name);
      if (entry.isDirectory()) {
        copyDirRecursive(srcPath, destPath);
      } else {
        writeFileSync(destPath, readFileSync(srcPath));
      }
    }
  } else {
    const content = readFileSync(srcSkillMd, 'utf-8');
    writeFileSync(join(bundleDir, 'SKILL.md'), content, 'utf-8');
  }

  return { skipped: false, name, path: join(bundleDir, 'SKILL.md') };
}

// ── Scan: extract/clone and return found skills (no import) ───────

function extractZip(zipPath, tmpDir) {
  try {
    execSync(`unzip -o "${zipPath}" -d "${tmpDir}/extracted"`, { stdio: 'pipe' });
  } catch (e) {
    try {
      execSync(`python3 -c "import zipfile; zipfile.ZipFile('${zipPath}').extractall('${tmpDir}/extracted')"`, { stdio: 'pipe' });
    } catch (e2) {
      rmSync(tmpDir, { recursive: true, force: true });
      throw new Error('Failed to extract zip: ' + (e2.message || e.message));
    }
  }
}

function describeFoundSkills(found) {
  const dshDir = SKILL_DIRS[WRITABLE_DIR];
  return found.map(function (skill) {
    var parsed = parseSkillFile(skill.skillMd);
    var name = parsed.name || (skill.isFlat ? skill.skillMd.replace(/\.md$/, '').split('/').pop() : dirname(skill.skillMd).split('/').pop());
    var bundleDir = join(dshDir, name);
    var flatFile = join(dshDir, name + '.md');
    var willSkip = existsSync(bundleDir) || existsSync(flatFile) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
    return {
      name: name,
      description: parsed.description || '',
      willSkip: willSkip,
      reason: willSkip ? (existsSync(bundleDir) || existsSync(flatFile) ? 'already exists' : 'invalid name') : null,
    };
  });
}

function scanZip(base64Data, zipFilename) {
  const tmpDir = join(tmpdir(), `skill-scan-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(tmpDir, { recursive: true });

  const zipPath = join(tmpDir, zipFilename || 'import.zip');
  writeFileSync(zipPath, Buffer.from(base64Data, 'base64'));

  extractZip(zipPath, tmpDir);

  const extractedDir = join(tmpDir, 'extracted');
  const found = findSkillFiles(extractedDir);

  if (found.length === 0) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('No SKILL.md files found in zip');
  }

  const skills = describeFoundSkills(found);
  rmSync(tmpDir, { recursive: true, force: true });
  return { ok: true, skills: skills };
}

function scanGit(repoUrl, subdir) {
  const tmpDir = join(tmpdir(), `skill-scan-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(tmpDir, { recursive: true });

  const repoDir = join(tmpDir, 'repo');

  try {
    execSync(`git clone --depth 1 "${repoUrl}" "${repoDir}"`, { stdio: 'pipe', timeout: 60000 });
  } catch (e) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('Failed to clone git repo: ' + e.message);
  }

  const found = findSkillFiles(repoDir, subdir);

  if (found.length === 0) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(subdir ? 'No SKILL.md found in ' + subdir : 'No SKILL.md files found in repo root');
  }

  const skills = describeFoundSkills(found);
  rmSync(tmpDir, { recursive: true, force: true });
  return { ok: true, skills: skills };
}

// ── Confirm import: actually import ───────────────────────────────

function confirmImportZip(base64Data, zipFilename) {
  const tmpDir = join(tmpdir(), `skill-import-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(tmpDir, { recursive: true });

  const zipPath = join(tmpDir, zipFilename || 'import.zip');
  writeFileSync(zipPath, Buffer.from(base64Data, 'base64'));

  extractZip(zipPath, tmpDir);

  const extractedDir = join(tmpDir, 'extracted');
  const found = findSkillFiles(extractedDir);

  if (found.length === 0) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('No SKILL.md files found in zip');
  }

  const results = [];
  for (const skill of found) {
    results.push(copySkillToDsh(skill.skillMd, skill.isFlat));
  }

  rmSync(tmpDir, { recursive: true, force: true });
  return { ok: true, imported: results.filter(r => !r.skipped).length, skipped: results.filter(r => r.skipped).length, results };
}

function confirmImportGit(repoUrl, subdir) {
  const tmpDir = join(tmpdir(), `skill-import-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(tmpDir, { recursive: true });

  const repoDir = join(tmpDir, 'repo');

  try {
    execSync(`git clone --depth 1 "${repoUrl}" "${repoDir}"`, { stdio: 'pipe', timeout: 60000 });
  } catch (e) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('Failed to clone git repo: ' + e.message);
  }

  const found = findSkillFiles(repoDir, subdir);

  if (found.length === 0) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(subdir ? 'No SKILL.md found in ' + subdir : 'No SKILL.md files found in repo root');
  }

  const results = [];
  for (const skill of found) {
    results.push(copySkillToDsh(skill.skillMd, skill.isFlat));
  }

  rmSync(tmpDir, { recursive: true, force: true });
  return { ok: true, imported: results.filter(r => !r.skipped).length, skipped: results.filter(r => r.skipped).length, results };
}

// ── HTTP body reader ─────────────────────────────────────────────

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf-8');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

// ── Feature plugin entry（子路径插件 dsh-overhaul/skill-manager）──

export const Config = {
  '~standard': {
    validate(raw) {
      if (raw === undefined || (typeof raw === 'object' && !Array.isArray(raw))) {
        return { value: raw ?? {} };
      }
      return { issues: [{ path: [], message: 'config must be an object' }] };
    },
  },
};

/** 注册技能管理器的全部 HTTP 路由。webServer 为可选服务。 */
export function apply(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const off = [];
      const route = (path, handler) => {
        off.push(webCtx.webServer.register({ kind: 'exact', path, handler }));
      };

      // GET /skill-manager/list
      route('/skill-manager/list', (req, res) => sendJson(res, 200, listAllSkills()));

      // POST /skill-manager/add — manual create, always DSH dir
      route('/skill-manager/add', async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = addSkill(body.name, body.description, body.body);
          sendJson(res, 200, { ok: true, ...result });
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });

      // POST /skill-manager/delete
      route('/skill-manager/delete', async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = deleteSkill(body.directory, body.name);
          sendJson(res, 200, { ok: true, ...result });
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });

      // POST /skill-manager/scan-zip — scan zip, return found skills
      route('/skill-manager/scan-zip', async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = scanZip(body.data, body.filename);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });

      // POST /skill-manager/confirm-zip — actually import zip
      route('/skill-manager/confirm-zip', async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = confirmImportZip(body.data, body.filename);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });

      // POST /skill-manager/scan-git — scan git repo, return found skills
      route('/skill-manager/scan-git', async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = scanGit(body.url, body.subdir);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });

      // POST /skill-manager/confirm-git — actually import git
      route('/skill-manager/confirm-git', async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = confirmImportGit(body.url, body.subdir);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });

      return () => { for (const fn of off) fn(); };
    }, 'dsh-overhaul/skill-manager: routes');
  });
}
