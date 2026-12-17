/**
 * Cost Estimate —— Host 功能点：模型单价配置的持久化（设置 → 金额预估）。
 *
 * 本功能点让用户在设置页里为各模型填写单价（每 100 万 token 的金额），
 * Client 侧据此在「本轮用量」与「Token 用量」弹窗里追加预估金额行
 * （缓存 / 输入 / 输出 / 总量）。单价保存在插件自己的数据文件
 * `$DSH_HOME/dsh-overhaul/model-pricing.json`（未设置 `$DSH_HOME` 时为
 * `~/.dsh/dsh-overhaul/model-pricing.json`），Host 只负责存取：
 *
 *   GET  /api/cost-estimate/pricing   → { ok, path, display, exists, revision, bytes, data }
 *   HEAD /api/cost-estimate/pricing   → 200 空体（Client 探测只看状态码）
 *   PUT  /api/cost-estimate/pricing   ← { data: { currency, rules }, expectedRevision? } → 最新快照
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

/** 请求体上限：规则列表（≤ 200 条）的 JSON 富余空间很大，32 MiB 足够。 */
const MAX_BODY_BYTES = 32 * 1024 * 1024;
/** 规则条数上限：防呆，不是性能边界。 */
const MAX_RULES = 200;

/** 规则字段规格：key → [字符串最大长度 | 金额上限, 是否必填]。 */
const RULE_PRICE_KEYS = ['input', 'cacheRead', 'cacheWrite', 'output'];

/** 文件缺失时的默认数据：空规则 + 常用货币符号。 */
function defaultData() {
  return { currency: '¥', rules: [] };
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

/** 规整字符串字段：非 string / 超长返回 null（由调用方决定报错还是省略）。 */
function cleanString(value, maxLen) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLen ? trimmed : null;
}

/** 规整金额：接受 null（未填写）或有限非负数；非法返回 undefined 表示校验失败。 */
function cleanPrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e12) return undefined;
  return value;
}

/**
 * 校验并规整 { currency, rules }。返回 { data } 或 { error }。
 * 未知字段一律拒绝，避免界面与文件各说各话。
 */
export function normalizePricing(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'data must be an object' };
  for (const key of Object.keys(raw)) {
    if (key !== 'currency' && key !== 'rules') return { error: `unknown data key: ${key}` };
  }
  let currency = '';
  if (raw.currency !== undefined && raw.currency !== null) {
    if (typeof raw.currency !== 'string' || raw.currency.length > 16) return { error: 'currency must be a string of at most 16 characters' };
    currency = raw.currency;
  }
  if (!Array.isArray(raw.rules)) return { error: 'rules must be an array' };
  if (raw.rules.length > MAX_RULES) return { error: `too many rules (max ${MAX_RULES})` };

  const rules = [];
  for (const item of raw.rules) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: 'each rule must be an object' };
    const rule = {};
    for (const key of Object.keys(item)) {
      if (!['id', 'name', 'match', 'currency', ...RULE_PRICE_KEYS, 'isDefault', 'enabled'].includes(key)) {
        return { error: `unknown rule key: ${key}` };
      }
    }
    if (item.id !== undefined && item.id !== null) {
      const id = cleanString(item.id, 64);
      if (id === null) return { error: 'rule.id must be a non-empty string of at most 64 characters' };
      rule.id = id;
    }
    if (item.name !== undefined && item.name !== null) {
      const name = cleanString(item.name, 100);
      if (name === null) return { error: 'rule.name must be a non-empty string of at most 100 characters' };
      rule.name = name;
    }
    const match = cleanString(item.match, 200);
    if (match === null) return { error: 'rule.match must be a non-empty string of at most 200 characters' };
    rule.match = match;
    if (item.currency !== undefined && item.currency !== null) {
      const currencyOfRule = cleanString(item.currency, 16);
      if (currencyOfRule === null) return { error: 'rule.currency must be a non-empty string of at most 16 characters' };
      rule.currency = currencyOfRule;
    }
    for (const key of RULE_PRICE_KEYS) {
      const price = cleanPrice(item[key]);
      if (price === undefined) return { error: `rule.${key} must be a non-negative number or null` };
      if (price !== null) rule[key] = price;
    }
    if (item.isDefault !== undefined && item.isDefault !== null) {
      if (typeof item.isDefault !== 'boolean') return { error: 'rule.isDefault must be a boolean' };
      if (item.isDefault) rule.isDefault = true;
    }
    if (item.enabled !== undefined && item.enabled !== null) {
      if (typeof item.enabled !== 'boolean') return { error: 'rule.enabled must be a boolean' };
      if (!item.enabled) rule.enabled = false;
    }
    rules.push(rule);
  }
  return { data: { currency, rules } };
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
async function handle(request, response) {
  const method = request.method;
  if (method === 'HEAD') {
    response.writeHead(200, { 'Cache-Control': 'no-store', Allow: 'GET, HEAD, PUT' });
    response.end();
    return;
  }
  if (method === 'GET') {
    sendJson(response, 200, { ok: true, ...(await readSnapshot()) });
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
  sendJson(response, 200, { ok: true, ...(await readSnapshot()) });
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
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          handler(request, response) {
            return handle(request, response).catch((error) => {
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
