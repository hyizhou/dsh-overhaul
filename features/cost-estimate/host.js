/**
 * Cost Estimate —— Host 功能点：模型单价的持久化（设置 → 金额预估）。
 *
 * 本功能点让用户在设置页里**直接给每个可用模型**填单价（每 100 万 token 的金额），
 * Client 侧据此在「本轮用量」与「Token 用量」弹窗里追加预估金额行
 * （缓存 / 输入 / 输出 / 总量）。单价保存在插件自己的数据文件
 * `$DSH_HOME/dsh-overhaul/model-pricing.json`（未设置 `$DSH_HOME` 时为
 * `~/.dsh/dsh-overhaul/model-pricing.json`），Host 负责存取并提供模型目录：
 *
 *   GET  /api/cost-estimate/pricing   → { ok, path, display, exists, revision, bytes, data, models }
 *   HEAD /api/cost-estimate/pricing   → 200 空体（Client 探测只看状态码）
 *   PUT  /api/cost-estimate/pricing   ← { data: { prices, defaultKey? }, expectedRevision? } → 最新快照
 *
 * `models` 是当前 DSH 已注册 provider 的全部可选用量模型，由 `llm` 服务枚举
 * （`listProviders()` × `listModels()`），每项 `{ key: "<provider>/<model>", provider,
 * model, name }`；`key` 与弹窗里「提供方 / 模型」的显示格式一致，也是 `prices` 的键。
 * 没有 `llm` 服务（headless profile）时 `models` 为空数组，页面仍可手填。
 * `defaultKey` 指向 prices 里的一个键：整个会话的「Token 用量」窗口不显示模型，
 * 用它估算；必须是已填价的键，否则忽略。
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

const API_PATH = '/api/cost-estimate/pricing';
const DATA_DIR = 'dsh-overhaul';
const FILE_NAME = 'model-pricing.json';

/** 请求体上限：几百个模型 × 4 个单价远小于此。 */
const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** 价格条目上限：防呆。 */
const MAX_PRICES = 2000;

/** 四个单价字段。 */
const PRICE_KEYS = ['input', 'cacheRead', 'cacheWrite', 'output'];

/** 价格条目键：`<provider>/<model>`，与弹窗「提供方 / 模型」显示格式一致。 */
const KEY_RE = /^[^/\s]+\/\S+$/;

/** 文件缺失时的默认数据。 */
function defaultData() {
  return { prices: {} };
}

/** 配置模式（Standard Schema；Cordis 通过 Config['~standard'].validate 解析）。 */
export const Config = {
  '~standard': {
    validate(raw) {
      if (raw !== undefined && (typeof raw !== 'object' || Array.isArray(raw))) {
        return { issues: [{ path: [], message: 'config must be an object' }] };
      }
      const src = raw ?? {};
      const issues = [];
      for (const key of Object.keys(src)) {
        issues.push({ path: [key], message: 'unknown config key' });
      }
      return issues.length ? { issues } : { value: {} };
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

/** 文件版本标识：mtime 毫秒 + 字节数。足够判定“加载后是否被改过”，无需哈希整文件。 */
function revisionOf(st) {
  return `${Math.trunc(st.mtimeMs)}-${st.size}`;
}

/** 规整金额：接受 null（未填写）或有限非负数；非法返回 undefined 表示校验失败。 */
function cleanPrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e12) return undefined;
  return value;
}

/**
 * 校验并规整 { prices }。返回 { data } 或 { error }。
 * 未知字段一律拒绝；空条目（四个单价全空）直接丢弃，文件里只留填过的。
 */
export function normalizePricing(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'data must be an object' };
  for (const key of Object.keys(raw)) {
    if (key !== 'prices' && key !== 'defaultKey') return { error: `unknown data key: ${key}` };
  }
  if (raw.defaultKey !== undefined && raw.defaultKey !== null && typeof raw.defaultKey !== 'string') {
    return { error: 'defaultKey must be a string' };
  }
  if (raw.prices !== undefined && (raw.prices === null || typeof raw.prices !== 'object' || Array.isArray(raw.prices))) {
    return { error: 'prices must be an object' };
  }
  const source = raw.prices ?? {};
  const keys = Object.keys(source);
  if (keys.length > MAX_PRICES) return { error: `too many price entries (max ${MAX_PRICES})` };

  const prices = {};
  for (const key of keys) {
    if (!KEY_RE.test(key)) return { error: `bad price key: ${JSON.stringify(key)} (expected "<provider>/<model>")` };
    const item = source[key];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: `prices[${key}] must be an object` };
    for (const field of Object.keys(item)) {
      if (!PRICE_KEYS.includes(field)) return { error: `unknown price field in ${key}: ${field}` };
    }
    const entry = {};
    let filled = false;
    for (const field of PRICE_KEYS) {
      const price = cleanPrice(item[field]);
      if (price === undefined) return { error: `prices[${key}].${field} must be a non-negative number or null` };
      if (price !== null) {
        entry[field] = price;
        filled = true;
      }
    }
    if (filled) prices[key] = entry;
  }
  // defaultKey 只在指向一个已填价的键时保留。
  const defaultKey = typeof raw.defaultKey === 'string' && Object.prototype.hasOwnProperty.call(prices, raw.defaultKey)
    ? raw.defaultKey
    : null;
  return { data: { prices, ...(defaultKey ? { defaultKey } : {}) } };
}

/** 读取当前快照；文件不存在时 exists=false、data=默认值、revision='missing'。 */
async function readSnapshot() {
  const home = resolveDshHome();
  const file = join(home.dir, DATA_DIR, FILE_NAME);
  const base = {
    path: `${home.display}/${DATA_DIR}/${FILE_NAME}`,
    display: `${home.display}/${DATA_DIR}/${FILE_NAME}`,
  };
  let st;
  let content;
  try {
    [content, st] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ...base, exists: false, revision: 'missing', bytes: 0, data: defaultData() };
    }
    throw error;
  }
  let data = defaultData();
  try {
    const parsed = JSON.parse(content);
    const normalized = normalizePricing(parsed);
    if (normalized.data) data = normalized.data;
  } catch {
    // 文件损坏时不炸路由：回退默认值，等待下次保存覆盖。
  }
  return { ...base, exists: true, revision: revisionOf(st), bytes: Buffer.byteLength(content, 'utf8'), data };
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

// ── 模型目录 ─────────────────────────────────────────────────────

/**
 * 枚举 `llm` 服务里全部已注册 provider 的模型目录。
 * 单个 provider 列举失败只跳过它（不让一个坏适配器拖垮整页），顺序稳定：
 * provider 按注册序，模型按适配器给定序；`key` 与弹窗「提供方 / 模型」同格式。
 */
export async function listCatalog(llm) {
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return [];
  let providers;
  try {
    providers = llm.listProviders();
  } catch {
    return [];
  }
  const models = [];
  for (const provider of Array.isArray(providers) ? providers : []) {
    if (!provider || typeof provider.id !== 'string') continue;
    let infos;
    try {
      infos = await llm.listModels(provider.id);
    } catch {
      continue;
    }
    for (const info of Array.isArray(infos) ? infos : []) {
      if (!info || typeof info.id !== 'string') continue;
      models.push({
        key: `${provider.id}/${info.id}`,
        provider: provider.id,
        providerName: typeof provider.name === 'string' && provider.name ? provider.name : provider.id,
        model: info.id,
        name: typeof info.name === 'string' && info.name ? info.name : info.id,
      });
    }
  }
  // 同一 key 去重（保留首次出现）。
  const seen = new Set();
  return models.filter(function (m) {
    if (seen.has(m.key)) return false;
    seen.add(m.key);
    return true;
  });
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

/** 读取请求体；超过 limit 时返回 null，让调用方回 413。 */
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
async function handle(request, response, llm) {
  const method = request.method;
  if (method === 'HEAD') {
    response.writeHead(200, { 'Cache-Control': 'no-store', Allow: 'GET, HEAD, PUT' });
    response.end();
    return;
  }
  if (method === 'GET') {
    const snapshot = await readSnapshot();
    const models = await listCatalog(llm);
    sendJson(response, 200, { ok: true, ...snapshot, models });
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
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendJson(response, 400, { ok: false, error: 'body must be an object' });
    return;
  }
  const normalized = normalizePricing(body.data);
  if (normalized.error) {
    sendJson(response, 400, { ok: false, error: normalized.error });
    return;
  }

  const current = await readSnapshot();
  if (typeof body.expectedRevision === 'string' && body.expectedRevision !== current.revision) {
    sendJson(response, 409, { ok: false, error: 'conflict', current });
    return;
  }

  const file = join(resolveDshHome().dir, DATA_DIR, FILE_NAME);
  await writeAtomic(file, `${JSON.stringify(normalized.data, null, 2)}\n`);
  const snapshot = await readSnapshot();
  sendJson(response, 200, { ok: true, ...snapshot, models: await listCatalog(llm) });
}

// ── 插件入口 ─────────────────────────────────────────────────────

/**
 * 插件入口（子路径插件 dsh-overhaul/cost-estimate）。
 * config 由本行 Config 校验解析：当前无配置项（{}）。
 */
export function apply(ctx, config) {
  void config;
  // 通过 DSH web 服务器暴露路由。无 webServer（headless profile）时保持惰性。
  // 不声明 auth → 默认 required（登录态）：单价配置影响所有页面的金额显示，必须鉴权。
  ctx.inject(['webServer'], (webCtx) => {
    // `llm` 为可选服务：按请求惰性读取（它在 webServer 之后才注册也能拿到），
    // 缺失时模型目录为空，页面退化为只能看已存价格。
    const llmOf = () => (typeof webCtx.get === 'function' ? webCtx.get('llm') : webCtx.llm);
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          handler(request, response) {
            return handle(request, response, llmOf()).catch((error) => {
              console.error('[dsh-overhaul] cost-estimate 路由处理失败:', error);
              if (response.headersSent) {
                response.end();
                return;
              }
              sendJson(response, 500, { ok: false, error: (error && error.message) || 'internal error' });
            });
          },
        }),
      'dsh-overhaul/cost-estimate: pricing route',
    );
  });
}
