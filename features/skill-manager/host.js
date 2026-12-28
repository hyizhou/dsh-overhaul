/**
 * Skill Manager —— Host 功能点。
 *
 * 仅为 Client UI 注册 HTTP 路由，刻意不注册任何面向模型的工具
 * （损坏的工具 schema 会被注入进每一次 LLM API 请求）。
 *
 * 技能 = 一个目录（目录束）或一个单文件 .md。SKILL.md 之外，目录里的脚本、引用、
 * 资源同样是技能的一部分——宿主把技能目录当作 resourceBase，SKILL.md 用相对路径
 * 引用它们，模型用到时才读取 / 执行——所以这里把整个目录当一等公民来管理：
 *
 *      GET  /skill-manager/list            技能列表（附属文件摘要 + 宿主识别问题）
 *      POST /skill-manager/add             手动创建（始终存入 DSH 目录；可带完整 SKILL.md 原文）
 *      POST /skill-manager/delete          删除整个技能
 *      POST /skill-manager/convert         单文件技能 → 目录束
 *      GET  /skill-manager/files           技能目录文件树（扁平相对路径列表）
 *      GET  /skill-manager/file            读单个文件（文本返回内容；图片 / 二进制只返回元信息）
 *      PUT  /skill-manager/file            写单个文件（新建 / 覆盖；expectedRevision 并发保护）
 *      GET  /skill-manager/file/raw        原始字节（下载 / 图片内联）
 *      POST /skill-manager/upload          上传文件（base64）
 *      POST /skill-manager/mkdir           新建目录
 *      POST /skill-manager/move            重命名 / 移动
 *      POST /skill-manager/delete-file     删除文件 / 目录
 *      POST /skill-manager/chmod           可执行开关
 *      GET  /skill-manager/export          整个技能导出为 ZIP
 *      POST /skill-manager/scan-zip        — 扫描 zip 内技能（不导入）
 *      POST /skill-manager/confirm-zip     — 确认后从 zip 导入
 *      POST /skill-manager/scan-git        — 扫描 git 仓库内技能（不导入）
 *      POST /skill-manager/confirm-git     — 确认后从 git 仓库/子目录导入
 *
 * 寻址约定：所有路由的 `name` 都是**磁盘上的目录名**（单文件技能为不含 .md 的文件名），
 * frontmatter 里的 name 只用于展示（`skillName`）。两者可能不一致；若按 frontmatter
 * name 拼路径会删错目录。单文件技能的 SKILL.md 在路由里是一个虚拟路径，映射到那个 .md。
 *
 * 写入安全（与 global-prompt 组件同一套约定）：只写 DSH 目录（agent 目录只读）、
 * 同目录临时文件 + rename 原子覆盖、`expectedRevision`（mtime-size）并发检查冲突回 409、
 * 相对路径校验 + realpath 包含性检查防止 `..` 与符号链接逃逸、SKILL.md 禁删禁改名。
 */

import {
  readFileSync, writeFileSync, existsSync, readdirSync, statSync, lstatSync, mkdirSync, rmSync,
  renameSync, chmodSync, realpathSync, createReadStream,
} from 'node:fs';
import { join, dirname, basename, extname, relative, isAbsolute } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

// ── 常量 ──────────────────────────────────────────────────────────

/** 与宿主 isSkillName 一致：frontmatter name / 新建技能名的合法形式。 */
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** 磁盘目录名的合法形式：放宽到大小写与点号，因为宿主并不要求目录名 kebab。 */
const ENTRY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SKILL_FILE = 'SKILL.md';

const IGNORED_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.svn', '.hg', '.idea', '.vscode']);
const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db']);
const MAX_TREE_ENTRIES = 2000;
const MAX_TEXT_BYTES = 1024 * 1024;            // 1 MiB：文本预览 / 编辑上限
const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;     // 32 MiB：单文件上传上限
const MAX_EXPORT_BYTES = 128 * 1024 * 1024;    // 128 MiB：导出 ZIP 上限
const MAX_JSON_BODY_BYTES = Math.ceil(MAX_UPLOAD_BYTES * 4 / 3) + 1024 * 1024; // base64 膨胀后
const MAX_PATH_LENGTH = 512;

const SCRIPT_EXT = new Set([
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'py', 'js', 'mjs', 'cjs', 'ts', 'mts', 'cts',
  'rb', 'go', 'rs', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'pl', 'lua', 'r',
  'dart', 'scala', 'clj', 'ex', 'exs', 'erl', 'hs', 'ml', 'vim',
]);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif']);
const MARKDOWN_EXT = new Set(['md', 'markdown', 'mdx', 'rst', 'txt']);
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp', avif: 'image/avif', pdf: 'application/pdf',
  md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8', json: 'application/json; charset=utf-8',
};

// ── Skill directories ─────────────────────────────────────────────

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

/** 给用户看的根路径（符号化，不暴露绝对路径）。 */
const DISPLAY_DIRS = {
  dsh: process.env.DSH_HOME ? '$DSH_HOME/skills' : '~/.dsh/skills',
  agent: process.env.DSH_AGENTS_HOME ? '$DSH_AGENTS_HOME/skills' : '~/.agents/skills',
};

// ── Errors ────────────────────────────────────────────────────────

/** 路由级错误：status + JSON 载荷；字符串则包成 { ok:false, error }。 */
class RouteError extends Error {
  constructor(status, payload) {
    super(typeof payload === 'string' ? payload : payload.error);
    this.status = status;
    this.payload = typeof payload === 'string' ? { ok: false, error: payload } : payload;
  }
}

// ── Frontmatter（零依赖近似解析）──────────────────────────────────

/** 去掉 YAML 标量两侧的引号与行尾注释。 */
function unquote(value) {
  const v = value.trim();
  if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
    return v.slice(1, -1);
  }
  return v.replace(/\s+#.*$/, '').trim();
}

/** 模仿宿主 frontmatterBoolean：true/false/yes/no/on/off/1/0；其它值宿主会让整个技能失效。 */
function yamlBool(raw) {
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === 'yes' || v === 'on' || v === '1') return true;
  if (v === 'false' || v === 'no' || v === 'off' || v === '0') return false;
  throw new Error('must be a boolean');
}

/**
 * 解析 SKILL.md 原文。宿主用真正的 YAML 解析器；这里是零依赖的近似实现，只保证：
 * 顶层键名收集齐全、name / description 等标量读得对、能识别会让宿主忽略整个技能的
 * 几种硬错误（hard）。无法判定的行只记 soft 提示，不下结论。
 */
function parseSkillText(raw) {
  const text = String(raw).replace(/^\uFEFF/, '');
  const lines = text.split('\n');
  const result = {
    skillName: null, description: '', body: text, raw: text, keys: [],
    whenToUse: '', modelInvocable: true, userInvocable: true, hasMetadata: false, issues: [],
  };
  const issue = (code, hard, message) => result.issues.push({ code, hard, message });

  if ((lines[0] || '').replace(/\r$/, '') !== '---') {
    issue('no-frontmatter', true, '缺少 YAML frontmatter（首行需为 ---），宿主会忽略此技能');
    return result;
  }
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].replace(/\r$/, '') === '---') { end = i; break; }
  }
  if (end === -1) {
    issue('unclosed-frontmatter', true, 'frontmatter 没有闭合的 --- 行，宿主会忽略此技能');
    return result;
  }
  const fm = lines.slice(1, end);
  result.body = lines.slice(end + 1).join('\n');

  const LEGACY = { disableModelInvocation: 'disable-model-invocation', modelInvocable: 'disable-model-invocation', userInvocable: 'user-invocable' };
  let multiline = null; // 'fold' | 'literal'
  let descLines = [];
  const flushMultiline = () => {
    if (multiline === 'fold') result.description = descLines.filter(l => l !== '').join(' ');
    else if (multiline === 'literal') result.description = descLines.join('\n');
    multiline = null;
    descLines = [];
  };

  for (const line of fm) {
    if (multiline) {
      if (/^\s+\S/.test(line) || line.trim() === '') { descLines.push(line.trim()); continue; }
      flushMultiline();
    }
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/);
    if (!m) {
      // 缩进行属于上一个键的嵌套结构，不逐行解析；顶格却不像键的行才提示。
      if (!/^\s/.test(line)) issue('invalid-yaml-line', false, `frontmatter 中有一行无法解析：「${line.trim().slice(0, 60)}」，可能不是合法 YAML`);
      continue;
    }
    const key = m[1];
    const rest = m[2].trim();
    result.keys.push(key);
    if (LEGACY[key]) {
      issue('legacy-key', true, `使用了旧键名 ${key}，宿主会忽略此技能；请改为 ${LEGACY[key]}`);
      continue;
    }
    switch (key) {
      case 'name':
        result.skillName = unquote(rest);
        break;
      case 'description':
        if (/^[>|][+-]?$/.test(rest)) { multiline = rest[0] === '>' ? 'fold' : 'literal'; descLines = []; }
        else result.description = unquote(rest);
        break;
      case 'when-to-use':
        result.whenToUse = unquote(rest);
        break;
      case 'disable-model-invocation':
        try { result.modelInvocable = !yamlBool(rest); } catch { issue('invalid-boolean', true, `${key} 的值必须是布尔值（true/false），宿主会忽略此技能`); }
        break;
      case 'user-invocable':
        try { result.userInvocable = yamlBool(rest); } catch { issue('invalid-boolean', true, `${key} 的值必须是布尔值（true/false），宿主会忽略此技能`); }
        break;
      case 'metadata':
        result.hasMetadata = true;
        break;
      default:
        break;
    }
  }
  flushMultiline();

  if (!result.skillName) issue('missing-name', true, 'frontmatter 缺少 name，宿主会忽略此技能');
  else if (!SKILL_NAME_RE.test(result.skillName)) issue('invalid-name', true, `name「${result.skillName}」不是 kebab-case，宿主会忽略此技能`);
  if (!result.description) issue('missing-description', true, 'frontmatter 缺少 description，宿主会忽略此技能');
  return result;
}

function parseSkillFile(filePath) {
  return parseSkillText(readFileSync(filePath, 'utf-8'));
}

// ── Skill lookup ──────────────────────────────────────────────────

/**
 * 按磁盘目录名定位技能。单文件技能（`<root>/<name>.md`）的 SKILL.md 在后续路由里
 * 是虚拟路径，`skillMd` 指向那个 .md。
 */
function resolveSkillEntry(directory, name) {
  const root = SKILL_DIRS[directory];
  if (!root) throw new RouteError(400, `Unknown directory: ${directory}`);
  if (typeof name !== 'string' || !ENTRY_NAME_RE.test(name)) throw new RouteError(400, 'Invalid skill name');
  const bundleDir = join(root, name);
  const bundleMd = join(bundleDir, SKILL_FILE);
  if (existsSync(bundleMd)) {
    return { directory, name, root, format: 'bundle', dir: bundleDir, skillMd: bundleMd, writable: directory === WRITABLE_DIR };
  }
  const flatFile = join(root, `${name}.md`);
  if (existsSync(flatFile)) {
    return { directory, name, root, format: 'flat', dir: root, skillMd: flatFile, writable: directory === WRITABLE_DIR };
  }
  // 目录还在但 SKILL.md 被外部删了：仍按目录束定位，让写路由能报 gone / 重新创建（列表不会列出它）
  if (statSync(bundleDir, { throwIfNoEntry: false })?.isDirectory()) {
    return { directory, name, root, format: 'bundle', dir: bundleDir, skillMd: bundleMd, writable: directory === WRITABLE_DIR, missingSkillMd: true };
  }
  throw new RouteError(404, `Skill "${name}" not found in ${directory}`);
}

function displayPathOf(skill) {
  return `${DISPLAY_DIRS[skill.directory]}/${skill.format === 'bundle' ? skill.name : skill.name + '.md'}`;
}

function assertWritable(skill) {
  if (!skill.writable) throw new RouteError(403, 'Agent 技能目录为只读；请先导入到 DSH 技能目录再编辑');
}

// ── Path safety ───────────────────────────────────────────────────

/** 校验相对路径：非空、长度、禁用字符与段；返回以 / 连接的规范化相对路径。 */
function validateRelPath(path) {
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH_LENGTH) throw new RouteError(400, 'Invalid path');
  if (path.includes('\0') || path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) {
    throw new RouteError(400, 'Path must be relative');
  }
  const segs = path.split('/');
  for (const seg of segs) {
    if (seg === '' || seg === '.' || seg === '..' || /[\u0000-\u001f\u007f]/.test(seg) || seg.trim() !== seg) {
      throw new RouteError(400, 'Invalid path segment');
    }
  }
  return segs.join('/');
}

function insideDir(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** 路径 → 磁盘目标。单文件技能只接受虚拟的 SKILL.md。 */
function entryTarget(skill, relPath) {
  if (relPath === SKILL_FILE && skill.format === 'flat') return { target: skill.skillMd, virtual: true };
  if (skill.format === 'flat') throw new RouteError(400, '单文件技能没有附属目录，请先转换为目录束');
  return { target: join(skill.dir, ...relPath.split('/')), virtual: false };
}

/** 跟随符号链接后的真实路径；断链返回 null。 */
function realTarget(target) {
  try { return realpathSync(target); } catch { return null; }
}

function assertTargetInside(skill, { target, virtual }) {
  if (virtual) return;
  const real = realTarget(target);
  if (real === null) return;
  if (!insideDir(realTarget(skill.dir), real)) throw new RouteError(403, '符号链接指向技能目录之外，不予访问');
}

function revisionOf(st) {
  return `${Math.floor(st.mtimeMs)}-${st.size}`;
}

function isExecutable(mode) {
  return (mode & 0o111) !== 0;
}

// 旧版 Node 没有 Buffer.isUtf8；用严格解码判断是否为合法 UTF-8 文本。
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

function isUtf8(buf) {
  try { UTF8_DECODER.decode(buf); return true; } catch { return false; }
}

function mimeOf(ext) {
  return MIME[ext] || 'application/octet-stream';
}

// ── Tree / summary ────────────────────────────────────────────────

const DOC_FILE_STEMS = new Set(['readme', 'changelog', 'license', 'licence', 'notice', 'authors', 'contributors']);

function classifyFile(fileName, topDir) {
  const ext = extname(fileName).slice(1).toLowerCase();
  const stem = (ext ? fileName.slice(0, -(ext.length + 1)) : fileName).toLowerCase();
  if (DOC_FILE_STEMS.has(stem)) return 'other';     // README / LICENSE 等是说明文件，不是技能引用材料
  if (topDir === 'scripts' || SCRIPT_EXT.has(ext)) return 'scripts';
  if (topDir === 'references' || MARKDOWN_EXT.has(ext)) return 'references';
  if (topDir === 'assets' || IMAGE_EXT.has(ext)) return 'assets';
  return 'other';
}

/** 附属文件摘要（不含 SKILL.md 本身）；单文件技能返回 null。只 stat 不读内容。 */
function summarizeSkillDir(skill) {
  if (skill.format === 'flat') return null;
  const summary = { count: 0, bytes: 0, scripts: 0, references: 0, assets: 0, other: 0, truncated: false };
  let visited = 0;
  const walk = (dir, top) => {
    let list;
    try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of list) {
      if (++visited > MAX_TREE_ENTRIES) { summary.truncated = true; return; }
      if (IGNORED_DIRS.has(entry.name) || IGNORED_FILES.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { walk(full, top || entry.name); continue; }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      if (!top && entry.name === SKILL_FILE) continue;
      let st;
      try { st = statSync(full); } catch { continue; }
      if (!st.isFile()) continue;
      summary.count++;
      summary.bytes += st.size;
      summary[classifyFile(entry.name, top)]++;
    }
  };
  walk(skill.dir, '');
  return summary;
}

/** 文件树：扁平相对路径列表（界面自己拼树）。忽略 .git / node_modules 等。 */
function listSkillEntries(skill) {
  if (skill.format === 'flat') return { format: 'flat', entries: [], ignored: [], truncated: false };
  const entries = [];
  const ignored = new Set();
  let truncated = false;
  const realRoot = realTarget(skill.dir) || skill.dir;

  const walk = (dir, rel) => {
    let list;
    try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of list) {
      if (entries.length >= MAX_TREE_ENTRIES) { truncated = true; return; }
      if (IGNORED_DIRS.has(entry.name)) { ignored.add(entry.name); continue; }
      if (IGNORED_FILES.has(entry.name)) continue;
      const full = join(dir, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      let st = null;
      let type;
      let external = false;
      if (entry.isSymbolicLink()) {
        const real = realTarget(full);
        if (real === null) { entries.push({ path: relPath, type: 'file', size: 0, broken: true }); continue; }
        external = !insideDir(realRoot, real);
        try { st = statSync(full); } catch { entries.push({ path: relPath, type: 'file', size: 0, broken: true }); continue; }
        type = st.isDirectory() ? 'dir' : 'file';
      } else {
        type = entry.isDirectory() ? 'dir' : 'file';
      }
      if (type === 'dir') {
        entries.push({ path: relPath, type: 'dir', symlink: entry.isSymbolicLink(), external });
        if (!external) walk(full, relPath);
      } else {
        if (!st) { try { st = statSync(full); } catch { continue; } }
        entries.push({
          path: relPath, type: 'file', size: st.size, mtime: st.mtimeMs,
          executable: isExecutable(st.mode), symlink: entry.isSymbolicLink(), external,
        });
      }
    }
  };
  walk(skill.dir, '');
  return { format: 'bundle', entries, ignored: [...ignored], truncated };
}

// ── List ──────────────────────────────────────────────────────────

function listSkillsInDir(dirKey) {
  const dirPath = SKILL_DIRS[dirKey];
  if (!existsSync(dirPath)) return [];
  const out = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    let name = null;
    if (entry.isDirectory()) name = entry.name;
    else if (entry.isFile() && entry.name.endsWith('.md')) name = entry.name.replace(/\.md$/, '');
    if (name === null || !ENTRY_NAME_RE.test(name)) continue;
    let skill;
    try { skill = resolveSkillEntry(dirKey, name); } catch { continue; }

    const parsed = parseSkillFile(skill.skillMd);
    const skillName = parsed.skillName || skill.name;
    const issues = parsed.issues.slice();
    if (parsed.skillName && parsed.skillName !== skill.name) {
      issues.push({ code: 'name-mismatch', hard: false, message: `frontmatter name「${parsed.skillName}」与目录名「${skill.name}」不一致` });
    }
    if (!SKILL_NAME_RE.test(skill.name)) {
      issues.push({ code: 'invalid-dir-name', hard: false, message: '目录名不是 kebab-case，建议改为小写字母、数字与连字符' });
    }
    out.push({
      name: skill.name,
      skillName,
      description: parsed.description || '',
      directory: dirKey,
      format: skill.format,
      source: dirPath,
      displayPath: displayPathOf(skill),
      writable: skill.writable,
      files: summarizeSkillDir(skill),
      frontmatter: {
        keys: parsed.keys,
        whenToUse: parsed.whenToUse,
        modelInvocable: parsed.modelInvocable,
        userInvocable: parsed.userInvocable,
        hasMetadata: parsed.hasMetadata,
      },
      issues,
    });
  }
  // 同目录内 frontmatter name 重复：宿主只会加载其一
  const groups = new Map();
  for (const s of out) groups.set(s.skillName, (groups.get(s.skillName) || []).concat(s));
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const s of group) {
      s.issues.push({ code: 'duplicate-name', hard: false, message: `与同目录下另一个技能同名「${s.skillName}」，宿主只会加载其一` });
    }
  }
  out.sort((a, b) => a.skillName.localeCompare(b.skillName));
  return out;
}

function listAllSkills() {
  const result = [];
  for (const key of Object.keys(SKILL_DIRS)) result.push(...listSkillsInDir(key));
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

/**
 * 创建技能。两种载荷：
 *   - { name, raw }：工作台模式，raw 是完整的 SKILL.md 原文（含 frontmatter）；
 *   - { name, description, body }：旧表单模式，由这里生成 frontmatter。
 * 创建失败一律抛 RouteError(400)。
 */
function addSkill(body) {
  const name = String(body.name || '').trim();
  if (!SKILL_NAME_RE.test(name)) throw new RouteError(400, '技能名称必须是 kebab-case（小写字母、数字与连字符）');

  const dir = SKILL_DIRS[WRITABLE_DIR];
  const bundleDir = join(dir, name);
  const flatFile = join(dir, `${name}.md`);
  if (existsSync(bundleDir) || existsSync(flatFile)) throw new RouteError(400, `技能「${name}」已存在`);

  let content;
  if (typeof body.raw === 'string') {
    const parsed = parseSkillText(body.raw);
    if (!parsed.skillName) throw new RouteError(400, 'SKILL.md 缺少 frontmatter name');
    if (parsed.skillName !== name) throw new RouteError(400, `frontmatter name「${parsed.skillName}」与目录名「${name}」不一致`);
    if (!parsed.description) throw new RouteError(400, 'SKILL.md 缺少 description（宿主要求 name 与 description 同时存在）');
    const hard = parsed.issues.find(i => i.hard && i.code !== 'missing-name');
    if (hard) throw new RouteError(400, hard.message);
    content = body.raw.replace(/^\uFEFF/, '');
    if (!content.endsWith('\n')) content += '\n';
  } else {
    const description = String(body.description ?? '').trim();
    if (!description) throw new RouteError(400, '请填写技能描述');
    content = `---\nname: ${name}\ndescription: ${description}\n---\n\n${stripFrontmatter(body.body)}`;
  }

  mkdirSync(bundleDir, { recursive: true });
  writeFileSync(join(bundleDir, SKILL_FILE), content, 'utf-8');
  return { name, directory: WRITABLE_DIR, format: 'bundle', path: join(bundleDir, SKILL_FILE) };
}

// ── Delete / convert skill ────────────────────────────────────────

function deleteSkill(directory, name) {
  const skill = resolveSkillEntry(directory, name);
  rmSync(skill.format === 'bundle' ? skill.dir : skill.skillMd, { recursive: true, force: true });
  return { name: skill.name, directory, format: skill.format, path: skill.skillMd };
}

/** 单文件技能 → 目录束：`<name>.md` 移到 `<name>/SKILL.md`。 */
function convertSkill(directory, name) {
  const skill = resolveSkillEntry(directory, name);
  assertWritable(skill);
  if (skill.format !== 'flat') throw new RouteError(400, '已经是目录束技能');
  const bundleDir = join(skill.root, skill.name);
  if (existsSync(bundleDir)) throw new RouteError(400, `目录「${skill.name}」已存在`);
  mkdirSync(bundleDir);
  renameSync(skill.skillMd, join(bundleDir, SKILL_FILE));
  return { ok: true, name: skill.name, directory, format: 'bundle', path: join(bundleDir, SKILL_FILE) };
}

// ── File read / write ─────────────────────────────────────────────

/** 读单个条目。文本返回 content；图片 / 二进制只返回元信息，由 raw 路由下载。 */
function readEntry(skill, relPath) {
  const located = entryTarget(skill, relPath);
  assertTargetInside(skill, located);
  const { target } = located;
  let st;
  try { st = statSync(target); } catch { throw new RouteError(404, '文件不存在'); }

  if (st.isDirectory()) return { ok: true, path: relPath, kind: 'directory', size: 0, mtime: st.mtimeMs, revision: revisionOf(st) };

  const ext = extname(target).slice(1).toLowerCase();
  const meta = {
    ok: true, path: relPath, kind: 'binary', size: st.size, mtime: st.mtimeMs,
    revision: revisionOf(st), executable: isExecutable(st.mode), mime: mimeOf(ext),
  };
  if (IMAGE_EXT.has(ext)) return { ...meta, kind: 'image' };
  if (st.size > MAX_TEXT_BYTES) return { ...meta, kind: 'binary', tooLarge: true };

  const buf = readFileSync(target);
  if (buf.subarray(0, 8192).includes(0) || !isUtf8(buf)) return meta;
  return { ...meta, kind: 'text', content: buf.toString('utf8') };
}

function writeAtomic(target, data, mode) {
  const tmp = join(dirname(target), `.${basename(target)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    writeFileSync(tmp, data, { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, target);
  } catch (error) {
    try { rmSync(tmp, { force: true }); } catch { /* 清理失败不遮蔽原始错误 */ }
    throw error;
  }
}

/**
 * 写单个文件。expectedRevision 语义：
 *   - 字符串：期望文件存在且版本一致，否则 409（conflict / gone）；
 *   - null：期望文件不存在（新建），已存在则 409（exists）；
 *   - undefined：不检查（上传覆盖等）。
 */
function writeEntry(skill, relPath, data, { expectedRevision, executable } = {}) {
  assertWritable(skill);
  if (data.length > MAX_UPLOAD_BYTES) throw new RouteError(413, '文件超过 32 MiB 上限');
  const located = entryTarget(skill, relPath);
  const { target } = located;
  mkdirSync(dirname(target), { recursive: true });
  assertTargetInside(skill, { target: dirname(target), virtual: false });

  let mode = 0o644;
  if (existsSync(target)) {
    const lst = lstatSync(target);
    if (lst.isSymbolicLink()) throw new RouteError(400, '目标是符号链接，不予写入');
    if (lst.isDirectory()) throw new RouteError(400, '目标是一个目录');
    const current = { revision: revisionOf(lst), size: lst.size, mtime: lst.mtimeMs };
    if (expectedRevision === null) throw new RouteError(409, { ok: false, error: 'exists', current });
    if (typeof expectedRevision === 'string' && expectedRevision !== current.revision) {
      throw new RouteError(409, { ok: false, error: 'conflict', current });
    }
    mode = lst.mode & 0o777;
  } else if (typeof expectedRevision === 'string') {
    throw new RouteError(409, { ok: false, error: 'gone', current: null });
  }
  if (executable === true) mode |= 0o111;
  else if (executable === false) mode &= ~0o111;

  writeAtomic(target, data, mode);
  const st = statSync(target);
  return { ok: true, path: relPath, kind: 'file', size: st.size, mtime: st.mtimeMs, revision: revisionOf(st), executable: isExecutable(st.mode) };
}

function mkdirEntry(skill, relPath) {
  assertWritable(skill);
  if (skill.format === 'flat') throw new RouteError(400, '单文件技能没有附属目录，请先转换为目录束');
  const target = join(skill.dir, ...relPath.split('/'));
  if (existsSync(target)) throw new RouteError(409, { ok: false, error: 'exists' });
  mkdirSync(dirname(target), { recursive: true });
  assertTargetInside(skill, { target: dirname(target), virtual: false });
  mkdirSync(target);
  return { ok: true, path: relPath, kind: 'directory' };
}

function deleteEntry(skill, relPath, recursive) {
  assertWritable(skill);
  if (relPath === SKILL_FILE) throw new RouteError(400, '不能删除 SKILL.md；要移除整个技能请用「删除技能」');
  const { target } = entryTarget(skill, relPath);
  // 删除只作用于链接本身（rm 不跟随末级符号链接；递归删除也只解链接不进目标），
  // 所以这里不做包含性检查——否则指向目录外的链接永远删不掉。
  let st;
  try { st = lstatSync(target); } catch { throw new RouteError(404, '文件不存在'); }
  if (st.isSymbolicLink()) {
    rmSync(target, { force: true });
  } else if (st.isDirectory()) {
    const empty = readdirSync(target).length === 0;
    if (!empty && !recursive) throw new RouteError(409, { ok: false, error: 'not-empty' });
    rmSync(target, { recursive: true, force: true });
  } else {
    rmSync(target, { force: true });
  }
  return { ok: true, path: relPath };
}

function moveEntry(skill, from, to) {
  assertWritable(skill);
  if (from === SKILL_FILE || to === SKILL_FILE) throw new RouteError(400, '不能重命名 SKILL.md');
  if (skill.format === 'flat') throw new RouteError(400, '单文件技能没有附属目录，请先转换为目录束');
  if (from === to) return { ok: true, from, to };
  const source = join(skill.dir, ...from.split('/'));
  const target = join(skill.dir, ...to.split('/'));
  if (from.startsWith(to + '/') || to.startsWith(from + '/')) throw new RouteError(400, '不能把目录移动到自身内部');
  let st;
  try { st = lstatSync(source); } catch { throw new RouteError(404, '文件不存在'); }
  if (existsSync(target)) throw new RouteError(409, { ok: false, error: 'exists' });
  // 源可以是外部符号链接：rename 只动链接本身，不触碰目标；目标父目录仍须在技能目录内
  mkdirSync(dirname(target), { recursive: true });
  assertTargetInside(skill, { target: dirname(target), virtual: false });
  renameSync(source, target);
  return { ok: true, from, to, kind: st.isDirectory() ? 'directory' : 'file' };
}

function chmodEntry(skill, relPath, executable) {
  assertWritable(skill);
  const located = entryTarget(skill, relPath);
  assertTargetInside(skill, located);
  let st;
  try { st = statSync(located.target); } catch { throw new RouteError(404, '文件不存在'); }
  if (st.isDirectory()) throw new RouteError(400, '目录没有可执行开关');
  const mode = executable ? (st.mode | 0o111) : (st.mode & ~0o111);
  chmodSync(located.target, mode);
  return { ok: true, path: relPath, executable };
}

// ── Export ZIP（纯 JS store-only，无压缩，不调 shell）─────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const date = new Date(d);
  if (isNaN(date.getTime()) || date.getFullYear() < 1980) return { time: 0, date: 0 };
  return {
    time: ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((Math.floor(date.getSeconds() / 2)) & 31),
    date: (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31),
  };
}

/** files: [{ name, data: Buffer|null（null = 目录项）, mtime }] */
function buildZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const data = f.data || Buffer.alloc(0);
    const crc = f.data ? crc32(data) : 0;
    const { time, date } = dosDateTime(f.mtime || Date.now());
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);   // UTF-8 文件名
    local.writeUInt16LE(0, 8);        // store
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    chunks.push(local, data);
    central.push({ nameBuf, crc, size: data.length, time, date, offset, dir: !f.data });
    offset += local.length + data.length;
  }
  const centralStart = offset;
  for (const c of central) {
    const head = Buffer.alloc(46 + c.nameBuf.length);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(0, 10);
    head.writeUInt16LE(c.time, 12);
    head.writeUInt16LE(c.date, 14);
    head.writeUInt32LE(c.crc, 16);
    head.writeUInt32LE(c.size, 20);
    head.writeUInt32LE(c.size, 24);
    head.writeUInt16LE(c.nameBuf.length, 28);
    head.writeUInt16LE(0, 30);
    head.writeUInt16LE(0, 32);
    head.writeUInt16LE(0, 34);
    head.writeUInt16LE(0, 36);
    head.writeUInt32LE(c.dir ? 0x10 : 0, 38);
    head.writeUInt32LE(c.offset, 42);
    c.nameBuf.copy(head, 46);
    chunks.push(head);
    offset += head.length;
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(central.length, 8);
  eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(offset - centralStart, 12);
  eocd.writeUInt32LE(centralStart, 16);
  eocd.writeUInt16LE(0, 20);
  chunks.push(eocd);
  return Buffer.concat(chunks);
}

/** 把整个技能打成 ZIP（目录束带顶层目录；单文件技能只有 `<name>.md`）。 */
function buildSkillZip(skill) {
  const files = [];
  let total = 0;
  if (skill.format === 'flat') {
    const data = readFileSync(skill.skillMd);
    files.push({ name: `${skill.name}.md`, data, mtime: statSync(skill.skillMd).mtimeMs });
    total = data.length;
  } else {
    const tree = listSkillEntries(skill);
    for (const entry of tree.entries) {
      if (entry.type === 'dir') { files.push({ name: `${skill.name}/${entry.path}/`, data: null, mtime: Date.now() }); continue; }
      if (entry.broken || entry.external) continue;
      const data = readFileSync(join(skill.dir, ...entry.path.split('/')));
      total += data.length;
      if (total > MAX_EXPORT_BYTES) throw new RouteError(413, '技能目录超过 128 MiB，无法导出');
      files.push({ name: `${skill.name}/${entry.path}`, data, mtime: entry.mtime });
    }
    files.sort((a, b) => a.name.localeCompare(b.name));
  }
  return buildZip(files);
}

// ── Import: find SKILL.md files in a directory tree ──────────────

function findSkillFiles(rootDir, subdir) {
  const searchRoot = subdir ? join(rootDir, subdir) : rootDir;
  if (!existsSync(searchRoot)) {
    throw new Error('Path not found: ' + (subdir || rootDir));
  }

  const found = [];
  // 顶层（扫描根直接层级）的松散 .md 才算单文件技能；更深层的 .md 属于某个
  // 技能目录的 references 等附属材料，不单独识别。多技能 zip 的两种布局：
  // 目录束（`<name>/SKILL.md`）与单文件（`<name>.md`）都直接位于压缩包根部。
  function scanDir(dir, isTop) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name) || IGNORED_FILES.has(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        const skillMd = join(fullPath, 'SKILL.md');
        if (existsSync(skillMd)) {
          // 目录束是一个完整技能：SKILL.md 同级的所有文件 / 子目录都是它的一部分，
          // 不再向下扫描，避免 references 里的 .md 被误识别为更多技能。
          found.push({ dir: fullPath, skillMd });
        } else {
          scanDir(fullPath, false);
        }
      } else if (isTop && entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'SKILL.md') {
        found.push({ dir: dir, skillMd: fullPath, isFlat: true });
      }
    }
  }

  scanDir(searchRoot, true);
  return found;
}

function copyDirRecursive(src, dest) {
  mkdirSync(dest, { recursive: true });
  const entries = readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name) || IGNORED_FILES.has(entry.name)) continue;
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
  const name = parsed.skillName || (isFlat ? srcSkillMd.replace(/\.md$/, '').split('/').pop() : dirname(srcSkillMd).split('/').pop());

  if (!SKILL_NAME_RE.test(name)) {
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
      if (IGNORED_DIRS.has(entry.name) || IGNORED_FILES.has(entry.name)) continue;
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
    writeFileSync(join(bundleDir, SKILL_FILE), content, 'utf-8');
  }

  return { skipped: false, name, path: join(bundleDir, SKILL_FILE) };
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
    var name = parsed.skillName || (skill.isFlat ? skill.skillMd.replace(/\.md$/, '').split('/').pop() : dirname(skill.skillMd).split('/').pop());
    var bundleDir = join(dshDir, name);
    var flatFile = join(dshDir, name + '.md');
    var willSkip = existsSync(bundleDir) || existsSync(flatFile) || !SKILL_NAME_RE.test(name);
    var summary = skill.isFlat ? null : summarizeSkillDir({ format: 'bundle', dir: dirname(skill.skillMd) });
    return {
      name: name,
      description: parsed.description || '',
      willSkip: willSkip,
      reason: willSkip ? (existsSync(bundleDir) || existsSync(flatFile) ? 'already exists' : 'invalid name') : null,
      fileCount: summary ? summary.count : 0,
      scripts: summary ? summary.scripts : 0,
      references: summary ? summary.references : 0,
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

// ── HTTP helpers ──────────────────────────────────────────────────

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body, 'utf-8'),
  });
  res.end(body);
}

/** 读取请求体；超过 limit 时返回 null（调用方回 413）。 */
async function readBody(req, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req, limit = 8 * 1024 * 1024) {
  const raw = await readBody(req, limit);
  if (raw === null) throw new RouteError(413, '请求体过大');
  try {
    return JSON.parse(raw);
  } catch {
    throw new RouteError(400, 'invalid JSON body');
  }
}

function query(req) {
  return new URL(req.url, 'http://localhost').searchParams;
}

/** 统一错误出口：RouteError → 对应状态码；其它异常 → 500 并记日志。 */
function wrap(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof RouteError) { sendJson(res, error.status, error.payload); return; }
      console.error('[dsh-overhaul] skill-manager 路由处理失败:', error);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: error.message || String(error) });
      else res.end();
    }
  };
}

function skillFromQuery(q) {
  return resolveSkillEntry(q.get('directory'), q.get('name'));
}

function contentDisposition(filename, inline) {
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`;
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

/** 存活探测：比 list 轻得多（不扫目录），Client 对账循环用它。 */
function ping(req, res) {
  if (req.method === 'HEAD') { res.writeHead(200, { 'Cache-Control': 'no-store' }); res.end(); return; }
  sendJson(res, 200, { ok: true });
}

/** 注册技能管理器的全部 HTTP 路由。webServer 为可选服务。 */
export function apply(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const off = [];
      const route = (path, handler) => {
        off.push(webCtx.webServer.register({ kind: 'exact', path, handler }));
      };

      // GET /skill-manager/ping — 存活探测
      route('/skill-manager/ping', ping);

      // GET /skill-manager/list
      route('/skill-manager/list', wrap((req, res) => sendJson(res, 200, listAllSkills())));

      // POST /skill-manager/add — manual create, always DSH dir
      route('/skill-manager/add', wrap(async (req, res) => {
        sendJson(res, 200, { ok: true, ...addSkill(await readJson(req)) });
      }));

      // POST /skill-manager/delete
      route('/skill-manager/delete', wrap(async (req, res) => {
        const body = await readJson(req);
        sendJson(res, 200, { ok: true, ...deleteSkill(body.directory, body.name) });
      }));

      // POST /skill-manager/convert — flat → bundle
      route('/skill-manager/convert', wrap(async (req, res) => {
        const body = await readJson(req);
        sendJson(res, 200, convertSkill(body.directory, body.name));
      }));

      // GET /skill-manager/files?directory&name — 文件树
      route('/skill-manager/files', wrap((req, res) => {
        const skill = skillFromQuery(query(req));
        sendJson(res, 200, {
          ok: true, name: skill.name, format: skill.format, writable: skill.writable,
          displayPath: displayPathOf(skill), ...listSkillEntries(skill),
        });
      }));

      // GET /skill-manager/file?directory&name&path — 读文件
      // PUT /skill-manager/file { directory, name, path, content, expectedRevision? } — 写文件
      route('/skill-manager/file', wrap(async (req, res) => {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const q = query(req);
          const data = readEntry(skillFromQuery(q), validateRelPath(q.get('path')));
          if (req.method === 'HEAD') { res.writeHead(200, { 'Cache-Control': 'no-store' }); res.end(); return; }
          sendJson(res, 200, data);
          return;
        }
        if (req.method !== 'PUT') { res.writeHead(405, { Allow: 'GET, HEAD, PUT' }); res.end(); return; }
        const body = await readJson(req, Math.ceil(MAX_TEXT_BYTES * 4) + 1024 * 1024);
        if (!body || typeof body.content !== 'string') throw new RouteError(400, 'content must be a string');
        const data = Buffer.from(body.content, 'utf8');
        if (data.length > MAX_TEXT_BYTES) throw new RouteError(413, '内容超过 1 MiB 上传上限');
        sendJson(res, 200, writeEntry(resolveSkillEntry(body.directory, body.name), validateRelPath(body.path), data, {
          expectedRevision: typeof body.expectedRevision === 'string' ? body.expectedRevision : (body.expectedRevision === null ? null : undefined),
          executable: typeof body.executable === 'boolean' ? body.executable : undefined,
        }));
      }));

      // GET /skill-manager/file/raw?directory&name&path&download=1 — 原始字节
      route('/skill-manager/file/raw', wrap((req, res) => {
        const q = query(req);
        const skill = skillFromQuery(q);
        const relPath = validateRelPath(q.get('path'));
        const located = entryTarget(skill, relPath);
        assertTargetInside(skill, located);
        let st;
        try { st = statSync(located.target); } catch { throw new RouteError(404, '文件不存在'); }
        if (st.isDirectory()) throw new RouteError(400, '这是一个目录');
        const ext = extname(located.target).slice(1).toLowerCase();
        const inline = IMAGE_EXT.has(ext) && q.get('download') !== '1';
        res.writeHead(200, {
          'Content-Type': mimeOf(ext),
          'Content-Length': st.size,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Content-Disposition': contentDisposition(basename(located.target), inline),
        });
        createReadStream(located.target).pipe(res);
      }));

      // POST /skill-manager/upload { directory, name, path, data(base64), expectedRevision?, executable? }
      route('/skill-manager/upload', wrap(async (req, res) => {
        const body = await readJson(req, MAX_JSON_BODY_BYTES);
        if (!body || typeof body.data !== 'string') throw new RouteError(400, 'data (base64) is required');
        const data = Buffer.from(body.data, 'base64');
        if (data.length === 0) throw new RouteError(400, '文件为空或 base64 无效');
        sendJson(res, 200, writeEntry(resolveSkillEntry(body.directory, body.name), validateRelPath(body.path), data, {
          expectedRevision: body.expectedRevision === undefined ? undefined : (body.expectedRevision === null ? null : String(body.expectedRevision)),
          executable: typeof body.executable === 'boolean' ? body.executable : undefined,
        }));
      }));

      // POST /skill-manager/mkdir { directory, name, path }
      route('/skill-manager/mkdir', wrap(async (req, res) => {
        const body = await readJson(req);
        sendJson(res, 200, mkdirEntry(resolveSkillEntry(body.directory, body.name), validateRelPath(body.path)));
      }));

      // POST /skill-manager/move { directory, name, from, to }
      route('/skill-manager/move', wrap(async (req, res) => {
        const body = await readJson(req);
        sendJson(res, 200, moveEntry(resolveSkillEntry(body.directory, body.name), validateRelPath(body.from), validateRelPath(body.to)));
      }));

      // POST /skill-manager/delete-file { directory, name, path, recursive? }
      route('/skill-manager/delete-file', wrap(async (req, res) => {
        const body = await readJson(req);
        sendJson(res, 200, deleteEntry(resolveSkillEntry(body.directory, body.name), validateRelPath(body.path), body.recursive === true));
      }));

      // POST /skill-manager/chmod { directory, name, path, executable }
      route('/skill-manager/chmod', wrap(async (req, res) => {
        const body = await readJson(req);
        if (typeof body.executable !== 'boolean') throw new RouteError(400, 'executable must be a boolean');
        sendJson(res, 200, chmodEntry(resolveSkillEntry(body.directory, body.name), validateRelPath(body.path), body.executable));
      }));

      // GET /skill-manager/export?directory&name — 导出 ZIP
      route('/skill-manager/export', wrap((req, res) => {
        const skill = skillFromQuery(query(req));
        const zip = buildSkillZip(skill);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': contentDisposition(`${skill.name}.zip`, false),
          'Content-Length': zip.length,
          'Cache-Control': 'no-store',
        });
        res.end(zip);
      }));

      // POST /skill-manager/scan-zip — scan zip, return found skills
      route('/skill-manager/scan-zip', wrap(async (req, res) => {
        const body = await readJson(req, MAX_JSON_BODY_BYTES);
        try {
          sendJson(res, 200, scanZip(body.data, body.filename));
        } catch (e) {
          throw new RouteError(400, e.message);
        }
      }));

      // POST /skill-manager/confirm-zip — actually import zip
      route('/skill-manager/confirm-zip', wrap(async (req, res) => {
        const body = await readJson(req, MAX_JSON_BODY_BYTES);
        try {
          sendJson(res, 200, confirmImportZip(body.data, body.filename));
        } catch (e) {
          throw new RouteError(400, e.message);
        }
      }));

      // POST /skill-manager/scan-git — scan git repo, return found skills
      route('/skill-manager/scan-git', wrap(async (req, res) => {
        const body = await readJson(req);
        try {
          sendJson(res, 200, scanGit(body.url, body.subdir));
        } catch (e) {
          throw new RouteError(400, e.message);
        }
      }));

      // POST /skill-manager/confirm-git — actually import git
      route('/skill-manager/confirm-git', wrap(async (req, res) => {
        const body = await readJson(req);
        try {
          sendJson(res, 200, confirmImportGit(body.url, body.subdir));
        } catch (e) {
          throw new RouteError(400, e.message);
        }
      }));

      return () => { for (const fn of off) fn(); };
    }, 'dsh-overhaul/skill-manager: routes');
  });
}
