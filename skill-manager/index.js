/**
 * Skill Manager — Host side
 *
 * Registers:
 *   1. A model-facing tool `skill_manager` (list / add / delete / import)
 *   2. HTTP routes on ctx.webServer for the Client UI:
 *      GET  /skill-manager/list
 *      POST /skill-manager/add          — manual create (always DSH dir)
 *      POST /skill-manager/delete
 *      POST /skill-manager/import-zip   — import from zip file
 *      POST /skill-manager/import-git   — import from git repo/subdir
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, rmSync, readFile } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { execSync } from 'node:child_process';

// ── Skill directories ──────────────────────────────────────────────

function getDshSkillsDir() {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(dshHome, 'skills');
}

function getAgentSkillsDir() {
  return join(homedir(), '.agent', 'skills');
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
  const content = `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;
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

// ── Scan: extract/clone and return found skills (no import) ───────

function scanZip(base64Data, zipFilename) {
  const tmpDir = join(tmpdir(), `skill-scan-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(tmpDir, { recursive: true });

  const zipPath = join(tmpDir, zipFilename || 'import.zip');
  writeFileSync(zipPath, Buffer.from(base64Data, 'base64'));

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

  const extractedDir = join(tmpDir, 'extracted');
  const found = findSkillFiles(extractedDir);

  if (found.length === 0) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('No SKILL.md files found in zip');
  }

  // Build scan result: parse each skill, check if it would be skipped
  const dshDir = SKILL_DIRS[WRITABLE_DIR];
  const skills = found.map(function (skill) {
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

  const dshDir = SKILL_DIRS[WRITABLE_DIR];
  const skills = found.map(function (skill) {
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

  rmSync(tmpDir, { recursive: true, force: true });
  return { ok: true, skills: skills };
}

// ── Confirm import: actually import ───────────────────────────────

function confirmImportZip(base64Data, zipFilename) {
  const tmpDir = join(tmpdir(), `skill-import-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(tmpDir, { recursive: true });

  const zipPath = join(tmpDir, zipFilename || 'import.zip');
  writeFileSync(zipPath, Buffer.from(base64Data, 'base64'));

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

// ── Plugin entry ─────────────────────────────────────────────────

export const inject = ['tools', 'webServer'];

export function apply(ctx) {
  ctx.effect(() => {
    // GET /skill-manager/list
    const offList = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/list',
      handler: (req, res) => sendJson(res, 200, listAllSkills()),
    });

    // POST /skill-manager/add — manual create, always DSH dir
    const offAdd = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/add',
      handler: async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = addSkill(body.name, body.description, body.body);
          sendJson(res, 200, { ok: true, ...result });
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      },
    });

    // POST /skill-manager/delete
    const offDelete = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/delete',
      handler: async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = deleteSkill(body.directory, body.name);
          sendJson(res, 200, { ok: true, ...result });
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      },
    });

    // POST /skill-manager/scan-zip — scan zip, return found skills
    const offScanZip = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/scan-zip',
      handler: async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = scanZip(body.data, body.filename);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      },
    });

    // POST /skill-manager/confirm-zip — actually import zip
    const offConfirmZip = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/confirm-zip',
      handler: async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = confirmImportZip(body.data, body.filename);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      },
    });

    // POST /skill-manager/scan-git — scan git repo, return found skills
    const offScanGit = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/scan-git',
      handler: async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = scanGit(body.url, body.subdir);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      },
    });

    // POST /skill-manager/confirm-git — actually import git
    const offConfirmGit = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/confirm-git',
      handler: async (req, res) => {
        const body = JSON.parse(await readBody(req));
        try {
          const result = confirmImportGit(body.url, body.subdir);
          sendJson(res, 200, result);
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      },
    });

    return () => { offList(); offAdd(); offDelete(); offScanZip(); offConfirmZip(); offScanGit(); offConfirmGit(); };
  });

  // ── Model-facing tool ──────────────────────────────────────────

  ctx.effect(() => {
    const offTool = ctx.tools.register({
      name: 'skill_manager',
      description: 'Manage skills: list, add, delete, or import skills. Add and import always write to the DSH skills directory.',
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: ['list', 'add', 'delete', 'scan-zip', 'confirm-zip', 'scan-git', 'confirm-git'],
          description: 'Action: list, add, delete, scan (find skills in zip/git without importing), or confirm (actually import after scan).',
        },
        directory: {
          type: 'string',
          enum: ['dsh', 'agent'],
          description: 'Which skill directory to read or delete from (add/import always write to dsh).',
        },
        name: { type: 'string', description: 'Skill name in kebab-case (for add/delete).' },
        description: { type: 'string', description: 'Short description of the skill (for add).' },
        body: { type: 'string', description: 'Markdown body content of the skill (for add).' },
        zipBase64: { type: 'string', description: 'Base64-encoded zip file content (for scan-zip/confirm-zip).' },
        zipFilename: { type: 'string', description: 'Original filename of the zip (for scan-zip/confirm-zip).' },
        gitUrl: { type: 'string', description: 'Git repository URL (for scan-git/confirm-git).' },
        gitSubdir: { type: 'string', description: 'Subdirectory within the repo to import from (for scan-git/confirm-git).' },
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            skills: { type: 'array', items: { type: 'object' } },
            name: { type: 'string' },
            directory: { type: 'string' },
            imported: { type: 'number' },
            skipped: { type: 'number' },
            results: { type: 'array', items: { type: 'object' } },
            error: { type: 'string' },
          },
        },
        render: (_args, value) => {
          if (value.action === 'list') {
            const lines = value.skills.map(s => `- ${s.name}: ${s.description}`);
            return [{ type: 'text', text: `Skills (${value.skills.length}):\n${lines.join('\n')}` }];
          }
          if (value.action === 'scan-zip' || value.action === 'scan-git') {
            const lines = value.skills.map(s => s.willSkip ? `- ${s.name} (SKIP: ${s.reason})` : `- ${s.name}`);
            return [{ type: 'text', text: `Found ${value.skills.length} skill(s):\n${lines.join('\n')}` }];
          }
          if (value.action === 'confirm-zip' || value.action === 'confirm-git') {
            return [{ type: 'text', text: `Imported ${value.imported} skill(s), skipped ${value.skipped}.` }];
          }
          return [{ type: 'text', text: value.ok ? `Skill "${value.name}" ${value.action}ed successfully.` : `Error: ${value.error}` }];
        },
      },
      async execute(args) {
        if (args.action === 'list') {
          return { ok: true, action: 'list', skills: listAllSkills() };
        }
        if (args.action === 'add') {
          const result = addSkill(args.name, args.description, args.body);
          return { ok: true, action: 'add', ...result };
        }
        if (args.action === 'delete') {
          const result = deleteSkill(args.directory || 'dsh', args.name);
          return { ok: true, action: 'delete', ...result };
        }
        if (args.action === 'scan-zip') {
          const result = scanZip(args.zipBase64, args.zipFilename);
          return { ok: true, action: 'scan-zip', ...result };
        }
        if (args.action === 'confirm-zip') {
          const result = confirmImportZip(args.zipBase64, args.zipFilename);
          return { ok: true, action: 'confirm-zip', ...result };
        }
        if (args.action === 'scan-git') {
          const result = scanGit(args.gitUrl, args.gitSubdir);
          return { ok: true, action: 'scan-git', ...result };
        }
        if (args.action === 'confirm-git') {
          const result = confirmImportGit(args.gitUrl, args.gitSubdir);
          return { ok: true, action: 'confirm-git', ...result };
        }
        return { ok: false, error: 'Unknown action' };
      },
    });

    return offTool;
  });
}
