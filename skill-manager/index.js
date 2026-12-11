/**
 * Skill Manager — Host side
 *
 * Registers:
 *   1. A model-facing tool `skill_manager` (list / add / delete)
 *   2. HTTP routes on ctx.webServer for the Client UI to call directly:
 *      GET  /skill-manager/list
 *      POST /skill-manager/add
 *      POST /skill-manager/delete
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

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

// ── Skill file helpers ───────────────────────────────────────────

/**
 * Parse a SKILL.md file: extract frontmatter (name, description) and body.
 * Returns { name, description, body } or null if unparseable.
 */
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
  for (const line of fm.split('\n')) {
    const nm = line.match(/^name:\s*(.+)$/);
    if (nm) { name = nm[1].trim(); continue; }
    const dm = line.match(/^description:\s*(.*)$/);
    if (dm) {
      // Handle multiline description (folded scalar)
      description = dm[1].trim();
      if (description.startsWith('>')) {
        description = description.replace(/^>\s*/, '').trim();
      }
      continue;
    }
    // Continuation of multiline description
    if (description && !line.match(/^\w+:/)) {
      const trimmed = line.trim();
      if (trimmed) description += ' ' + trimmed;
    }
  }
  return { name, description, body };
}

/**
 * Scan a skill directory and return all skills found.
 * Supports both directory bundles (<name>/SKILL.md) and flat files (<name>.md).
 */
function listSkillsInDir(dirPath) {
  if (!existsSync(dirPath)) return [];
  const skills = [];
  const seen = new Set();

  // Directory bundles: <name>/SKILL.md
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const skillMd = join(dirPath, entry.name, 'SKILL.md');
      if (existsSync(skillMd)) {
        const parsed = parseSkillFile(skillMd);
        const name = parsed.name || entry.name;
        if (!seen.has(name)) {
          seen.add(name);
          skills.push({
            name,
            description: parsed.description || '',
            body: parsed.body,
            source: dirPath,
            format: 'bundle',
          });
        }
      }
    }
  }

  // Flat files: <name>.md
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'SKILL.md') {
      const name = entry.name.replace(/\.md$/, '');
      if (!seen.has(name)) {
        seen.add(name);
        const parsed = parseSkillFile(join(dirPath, entry.name));
        skills.push({
          name: parsed.name || name,
          description: parsed.description || '',
          body: parsed.body,
          source: dirPath,
          format: 'flat',
        });
      }
    }
  }

  return skills;
}

/**
 * List all skills from both directories.
 */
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

/**
 * Add a skill to the specified directory.
 * Creates a directory bundle: <dir>/<name>/SKILL.md
 */
function addSkill(directory, name, description, body) {
  const dir = SKILL_DIRS[directory];
  if (!dir) throw new Error(`Unknown directory: ${directory}`);

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error('Skill name must be kebab-case (lowercase letters, numbers, hyphens)');
  }

  // Check if skill already exists
  const bundleDir = join(dir, name);
  const flatFile = join(dir, `${name}.md`);
  if (existsSync(bundleDir) || existsSync(flatFile)) {
    throw new Error(`Skill "${name}" already exists in ${directory}`);
  }

  // Create directory bundle
  mkdirSync(bundleDir, { recursive: true });
  const content = `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;
  writeFileSync(join(bundleDir, 'SKILL.md'), content, 'utf-8');

  return { name, directory, path: join(bundleDir, 'SKILL.md') };
}

/**
 * Delete a skill from the specified directory.
 */
function deleteSkill(directory, name) {
  const dir = SKILL_DIRS[directory];
  if (!dir) throw new Error(`Unknown directory: ${directory}`);

  // Try directory bundle first
  const bundleDir = join(dir, name);
  if (existsSync(bundleDir) && statSync(bundleDir).isDirectory()) {
    const skillMd = join(bundleDir, 'SKILL.md');
    if (existsSync(skillMd)) {
      rmSync(bundleDir, { recursive: true, force: true });
      return { name, directory, path: skillMd };
    }
  }

  // Try flat file
  const flatFile = join(dir, `${name}.md`);
  if (existsSync(flatFile)) {
    rmSync(flatFile, { force: true });
    return { name, directory, path: flatFile };
  }

  throw new Error(`Skill "${name}" not found in ${directory}`);
}

// ── Plugin entry ─────────────────────────────────────────────────

export const inject = ['tools', 'webServer'];

export function apply(ctx) {
  // ── HTTP routes for Client UI ──────────────────────────────────

  ctx.effect(() => {
    // GET /skill-manager/list
    const offList = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/list',
      handler: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(listAllSkills()));
      },
    });

    // POST /skill-manager/add
    const offAdd = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/add',
      handler: async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
        try {
          const result = addSkill(body.directory, body.name, body.description, body.body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      },
    });

    // POST /skill-manager/delete
    const offDelete = ctx.webServer.register({
      kind: 'exact',
      path: '/skill-manager/delete',
      handler: async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
        try {
          const result = deleteSkill(body.directory, body.name);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      },
    });

    return () => { offList(); offAdd(); offDelete(); };
  });

  // ── Model-facing tool ──────────────────────────────────────────

  ctx.effect(() => {
    const offTool = ctx.tools.register({
      name: 'skill_manager',
      description: 'Manage skills: list, add, or delete skills in the DSH and agent skill directories.',
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: ['list', 'add', 'delete'],
          description: 'Action to perform: list all skills, add a new skill, or delete an existing skill.',
        },
        directory: {
          type: 'string',
          enum: ['dsh', 'agent'],
          description: 'Which skill directory to operate on (for add/delete).',
        },
        name: {
          type: 'string',
          description: 'Skill name in kebab-case (for add/delete).',
        },
        description: {
          type: 'string',
          description: 'Short description of the skill (for add).',
        },
        body: {
          type: 'string',
          description: 'Markdown body content of the skill (for add).',
        },
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            skills: { type: 'array', items: { type: 'object' } },
            name: { type: 'string' },
            directory: { type: 'string' },
            error: { type: 'string' },
          },
        },
        render: (_args, value) => {
          if (value.action === 'list') {
            const lines = value.skills.map(s => `- ${s.name}: ${s.description}`);
            return [{ type: 'text', text: `Skills (${value.skills.length}):\n${lines.join('\n')}` }];
          }
          return [{ type: 'text', text: value.ok ? `Skill "${value.name}" ${value.action}ed successfully.` : `Error: ${value.error}` }];
        },
      },
      async execute(args) {
        if (args.action === 'list') {
          const skills = listAllSkills();
          return { ok: true, action: 'list', skills };
        }
        if (args.action === 'add') {
          const result = addSkill(args.directory, args.name, args.description, args.body);
          return { ok: true, action: 'add', ...result };
        }
        if (args.action === 'delete') {
          const result = deleteSkill(args.directory, args.name);
          return { ok: true, action: 'delete', ...result };
        }
        return { ok: false, error: 'Unknown action' };
      },
    });

    return offTool;
  });
}
