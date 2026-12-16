/**
 * Personalization —— Host 功能点：全局 AGENTS.md 编辑（设置 → 个性化）。
 *
 * DSH 的用户级全局指令文件是 `$DSH_HOME/AGENTS.md`（未设置 `$DSH_HOME` 时为
 * `~/.dsh/AGENTS.md`），由 `@deepseek-ai/dsh-agent-instructions` 在每个会话的
 * 首次请求时注入（"Instructions from: $DSH_HOME/AGENTS.md"）。该插件不监视文件，
 * 因此保存后：新会话直接生效；已有会话在下一次 read/write/edit 工具调用后刷新。
 *
 * 本功能点只做一件事：让用户在设置里直接读写这份文件，并且**只在点击保存时写入**。
 * Host 侧暴露一条登录态路由（默认 auth=required），供 Client 的设置页使用，
 * 同时也作为组件存活探测点：
 *
 *   GET  /api/personalization/agents-md   → { ok, path, display, exists, content, revision, bytes, budgetBytes }
 *   HEAD /api/personalization/agents-md   → 200 空体（探测只看状态码）
 *   PUT  /api/personalization/agents-md   ← { content, expectedRevision? } → 最新快照
 *
 * 写入是原子的（同目录临时文件 + rename），并以 `expectedRevision` 做并发保护：
 * 文件自加载后被外部改动时返回 409，由界面提示用户重新加载，绝不静默覆盖。
 *
 * 不注册任何面向模型的工具。
 */

import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

const API_PATH = '/api/personalization/agents-md';
const FILE_NAME = 'AGENTS.md';

/** 请求体上限：内容上限 1 MiB + JSON 转义与包装余量。 */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** 单文件内容上限，与 agent-instructions 的 maxSourceBytes 默认值一致。 */
const MAX_CONTENT_BYTES = 1024 * 1024;
/** 界面提示用的指令预算默认值，与 dsh-base 给 agent-instructions 的 maxBytes 一致。 */
const DEFAULT_BUDGET_BYTES = 65536;

const DEFAULTS = {
  budgetBytes: DEFAULT_BUDGET_BYTES,
};

/** 配置模式（Standard Schema；Cordis 通过 Config['~standard'].validate 解析）。 */
export const Config = {
  '~standard': {
    validate(raw) {
      if (raw !== undefined && (typeof raw !== 'object' || Array.isArray(raw))) {
        return { issues: [{ path: [], message: 'config must be an object' }] };
      }
      const src = raw ?? {};
      const issues = [];
      const config = { ...DEFAULTS };

      for (const key of Object.keys(src)) {
        if (!(key in DEFAULTS)) {
          issues.push({ path: [key], message: 'unknown config key' });
        }
      }
      if (src.budgetBytes !== undefined) {
        if (typeof src.budgetBytes !== 'number' || !Number.isInteger(src.budgetBytes) || src.budgetBytes < 1024) {
          issues.push({ path: ['budgetBytes'], message: 'must be an integer >= 1024' });
        } else {
          config.budgetBytes = src.budgetBytes;
        }
      }
      return issues.length ? { issues } : { value: config };
    },
  },
};

// ── 路径解析 ─────────────────────────────────────────────────────

/**
 * 解析 DSH home。与 `@deepseek-ai/dsh-home-paths` 的 resolveDshHome 同序：
 * 显式配置 > `$DSH_HOME`（空白视为未设置）> `~/.dsh`。
 * 本包不声明对 DSH 包的依赖（链接安装下从插件目录解析不到），因此就地实现。
 * 返回用户可见的符号化 display，不在界面泄露绝对机器路径。
 */
export function resolveDshHome(env = process.env) {
  const raw = env && typeof env.DSH_HOME === 'string' ? env.DSH_HOME : '';
  const configured = raw.trim();
  if (configured) return { dir: configured, display: '$DSH_HOME' };
  return { dir: join(homedir(), '.dsh'), display: '~/.dsh' };
}

/** 文件版本标识：mtime 毫秒 + 字节数。足够判定"加载后是否被改过"，无需哈希整文件。 */
function revisionOf(st) {
  return `${Math.trunc(st.mtimeMs)}-${st.size}`;
}

/** 读取当前快照；文件不存在时 exists=false、content=''、revision='missing'。 */
async function readSnapshot(budgetBytes) {
  const home = resolveDshHome();
  const file = join(home.dir, FILE_NAME);
  const base = {
    path: `${home.display}/${FILE_NAME}`,
    display: `${home.display}/${FILE_NAME}`,
    budgetBytes,
  };
  let st;
  let content;
  try {
    [content, st] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ...base, exists: false, content: '', revision: 'missing', bytes: 0 };
    }
    throw error;
  }
  return {
    ...base,
    exists: true,
    content,
    revision: revisionOf(st),
    bytes: Buffer.byteLength(content, 'utf8'),
  };
}

/** 原子写入：同目录临时文件 → rename 覆盖；失败时清理临时文件。 */
async function writeAtomic(file, content) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    await writeFile(tmp, content, { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

// ── HTTP 辅助 ────────────────────────────────────────────────────

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body, 'utf-8'),
  });
  res.end(body);
}

/** 读取请求体；超过 limit 时继续丢弃剩余数据但返回 null，让调用方回 413。 */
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

// ── 路由处理 ─────────────────────────────────────────────────────

/**
 * 单条路由处理器。PUT 流程：校验 → 并发检查 → 原子写入 → 回读快照。
 * 任何一步失败都返回带 `error` 文本的 JSON，不向界面抛裸堆栈。
 */
async function handle(request, response, config) {
  const method = request.method;
  if (method === 'HEAD') {
    response.writeHead(200, { 'Cache-Control': 'no-store', Allow: 'GET, HEAD, PUT' });
    response.end();
    return;
  }
  if (method === 'GET') {
    sendJson(response, 200, { ok: true, ...(await readSnapshot(config.budgetBytes)) });
    return;
  }
  if (method !== 'PUT') {
    response.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, PUT' });
    response.end();
    return;
  }

  const raw = await readBody(request, MAX_BODY_BYTES);
  if (raw === null) {
    sendJson(response, 413, { ok: false, error: 'body too large' });
    return;
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    sendJson(response, 400, { ok: false, error: 'invalid JSON body' });
    return;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.content !== 'string') {
    sendJson(response, 400, { ok: false, error: 'content must be a string' });
    return;
  }
  if (Buffer.byteLength(body.content, 'utf8') > MAX_CONTENT_BYTES) {
    sendJson(response, 413, { ok: false, error: 'content exceeds 1 MiB' });
    return;
  }

  const current = await readSnapshot(config.budgetBytes);
  if (typeof body.expectedRevision === 'string' && body.expectedRevision !== current.revision) {
    sendJson(response, 409, { ok: false, error: 'conflict', current });
    return;
  }

  const file = join(resolveDshHome().dir, FILE_NAME);
  await writeAtomic(file, body.content);
  sendJson(response, 200, { ok: true, ...(await readSnapshot(config.budgetBytes)) });
}

// ── 插件入口 ─────────────────────────────────────────────────────

/**
 * 插件入口（子路径插件 dsh-overhaul/personalization）。
 * config 由本行 Config 校验解析：{ budgetBytes }
 */
export function apply(ctx, config) {
  // 通过 DSH web 服务器暴露路由。无 webServer（headless profile）时保持惰性。
  // 不声明 auth → 默认 required（登录态）：改全局指令会影响所有会话，必须鉴权。
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          handler(request, response) {
            return handle(request, response, config).catch((error) => {
              console.error('[dsh-overhaul] personalization 路由处理失败:', error);
              if (response.headersSent) {
                response.end();
                return;
              }
              sendJson(response, 500, { ok: false, error: (error && error.message) || 'internal error' });
            });
          },
        }),
      'dsh-overhaul/personalization: agents-md route',
    );
  });
}
