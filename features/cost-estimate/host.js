/**
 * Cost Estimate —— Host 功能点：模型单价（含峰谷分时）的持久化。
 *
 * 用户在设置页里给每个可用模型填单价（每 100 万 token 的金额），Client 侧据此在
 * 「本轮用量」与「Token 用量」弹窗里追加预估金额。支持**按提供方划分的峰谷时段**：
 * 同一 provider 下所有模型共用一套时段表（如高峰 07:00–23:00 / 谷时 23:00–07:00），
 * 每个模型可在每个时段填差异化单价，时段内未填的字段回落到基础价（base）。
 *
 * 内置预设（presets.js）：只为 DSH 自带的服务商预设（deepseek-official / zai-coding-cn / zai）填官方价，
 * 用户自建服务商不碰；按 provider 补——用户数据里完全没有该 provider 的条目才补，有一个即视为已接管。
 *
 * 数据按 DSH 规范存在 storageDomain（`/data/dsh/storages/dsh_overhaul_pricing.json`）：
 *
 *   domain  name = 'dsh_overhaul_pricing', version = 1, layout = single
 *   global  { defaultKey?: string }              会话窗口默认模型（必须是已填价的键）
 *   table   prices  key = "<provider>/<model>"  value = { base?: Prices, [periodId]?: Prices }
 *   table   periods key = periodId              value = { provider, name, ranges: [{ from, to }] }
 *
 *   Prices = { input?, cacheRead?, cacheWrite?, output? }  非负有限数
 *
 *   GET  /api/cost-estimate/pricing   → { ok, revision, data, models }
 *   HEAD /api/cost-estimate/pricing   → 200 空体
 *   PUT  /api/cost-estimate/pricing   ← { data, expectedRevision? } → 最新快照
 *
 *   data = { prices: { [key]: { base?, [periodId]? } }, periods: [{ id, provider, name, ranges }], defaultKey? }
 *
 * `models` 由 `llm` 服务枚举（`listProviders()` × `listModels()`），每项
 * `{ key, provider, providerName, model, name }`。无 `llm` 服务时为空数组。
 *
 * 并发保护：`revision` 是「内存快照序号 + 最近一次写入摘要」，PUT 带 `expectedRevision`
 * 与当前不等时返回 409，由界面提示重新加载，绝不静默覆盖。
 *
 * 首次打开若 domain 为空而旧版文件 `$DSH_HOME/dsh-overhaul/model-pricing.json` 存在，
 * 自动迁移进来并把旧文件改名 `.migrated` 留底。
 *
 * 不注册任何面向模型的工具。
 */

import { readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { applyBuiltinPresets } from './presets.js';

const API_PATH = '/api/cost-estimate/pricing';
const DOMAIN_NAME = 'dsh_overhaul_pricing';
const DOMAIN_VERSION = 1;
/** 旧版数据文件位置（相对 DSH home），仅用于一次性迁移。 */
const LEGACY_DIR = 'dsh-overhaul';
const LEGACY_FILE = 'model-pricing.json';
/** 请求体上限。 */
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_PRICES = 2000;
const MAX_PERIODS = 24;
const MAX_RANGES = 12;

const PRICE_KEYS = ['input', 'cacheRead', 'cacheWrite', 'output'];
const KEY_RE = /^[^/\s]+\/\S+$/;
const PERIOD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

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

/** zod 兼容的最小校验器：storageDomain 运行时只用 parse / safeParse。 */
function schema(validate, label) {
  const run = (raw) => {
    const error = validate(raw);
    if (error) {
      const err = new Error(`${label}: ${error}`);
      err.issues = [{ path: [], message: error }];
      return { success: false, error: err };
    }
    return { success: true, data: raw };
  };
  return {
    parse(raw) {
      const r = run(raw);
      if (!r.success) throw r.error;
      return raw;
    },
    safeParse: run,
  };
}

// ── 数据规整 ─────────────────────────────────────────────────────

/** 单组价格：{ input?, cacheRead?, cacheWrite?, output? }；全空返回 {}。非法 → { error }。 */
function cleanPrices(raw, where) {
  if (raw === undefined || raw === null) return { data: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: `${where} must be an object` };
  for (const field of Object.keys(raw)) {
    if (!PRICE_KEYS.includes(field)) return { error: `unknown price field in ${where}: ${field}` };
  }
  const out = {};
  for (const field of PRICE_KEYS) {
    const v = raw[field];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e12) {
      return { error: `${where}.${field} must be a non-negative number` };
    }
    out[field] = v;
  }
  return { data: out };
}

/** 一个模型的价格条目：{ base?, [periodId]? }，至少一组非空；时段槽必须指向 periods 里存在的 id。 */
function cleanEntry(raw, key, periodIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: `prices[${key}] must be an object` };
  for (const slot of Object.keys(raw)) {
    if (slot !== 'base' && !periodIds.has(slot)) {
      return { error: `prices[${key}] references unknown period ${JSON.stringify(slot)}` };
    }
  }
  const out = {};
  let filled = false;
  for (const slot of Object.keys(raw)) {
    const r = cleanPrices(raw[slot], `prices[${key}].${slot}`);
    if (r.error) return r;
    if (Object.keys(r.data).length > 0) {
      out[slot] = r.data;
      filled = true;
    }
  }
  if (!filled) return { data: null };
  return { data: out };
}

/** 时段：{ id, provider, name, ranges:[{from,to}] }；to 可早于 from（跨午夜）。 */
function cleanPeriod(raw, where) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: `${where} must be an object` };
  for (const field of Object.keys(raw)) {
    if (!['id', 'provider', 'name', 'ranges'].includes(field)) return { error: `unknown period field in ${where}: ${field}` };
  }
  const id = raw.id;
  if (typeof id !== 'string' || !PERIOD_ID_RE.test(id)) return { error: `${where}.id must match ${PERIOD_ID_RE}` };
  const provider = raw.provider;
  if (typeof provider !== 'string' || !provider || /\s/.test(provider) || provider.includes('/')) {
    return { error: `${where}.provider must be a non-empty provider id` };
  }
  const name = raw.name === undefined || raw.name === null ? id : raw.name;
  if (typeof name !== 'string' || !name.trim()) return { error: `${where}.name must be a non-empty string` };
  const ranges = raw.ranges;
  if (!Array.isArray(ranges) || ranges.length === 0) return { error: `${where}.ranges must be a non-empty array` };
  if (ranges.length > MAX_RANGES) return { error: `${where}.ranges has more than ${MAX_RANGES} entries` };
  const outRanges = [];
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)) return { error: `${where}.ranges[${i}] must be an object` };
    for (const f of Object.keys(r)) {
      if (f !== 'from' && f !== 'to') return { error: `unknown range field in ${where}.ranges[${i}]: ${f}` };
    }
    if (typeof r.from !== 'string' || !HHMM_RE.test(r.from)) return { error: `${where}.ranges[${i}].from must be HH:MM` };
    if (typeof r.to !== 'string' || !HHMM_RE.test(r.to)) return { error: `${where}.ranges[${i}].to must be HH:MM` };
    if (r.from === r.to) return { error: `${where}.ranges[${i}] must not be empty (from === to)` };
    outRanges.push({ from: r.from, to: r.to });
  }
  return { data: { id, provider, name: name.trim(), ranges: outRanges } };
}

/**
 * 校验并规整 data = { prices, periods, defaultKey? }。返回 { data } 或 { error }。
 */
export function normalizePricing(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'data must be an object' };
  for (const key of Object.keys(raw)) {
    if (!['prices', 'periods', 'defaultKey'].includes(key)) return { error: `unknown data key: ${key}` };
  }
  // periods
  const periods = [];
  if (raw.periods !== undefined && raw.periods !== null) {
    if (!Array.isArray(raw.periods)) return { error: 'periods must be an array' };
    if (raw.periods.length > MAX_PERIODS) return { error: `too many periods (max ${MAX_PERIODS})` };
    const ids = new Set();
    for (let i = 0; i < raw.periods.length; i++) {
      const r = cleanPeriod(raw.periods[i], `periods[${i}]`);
      if (r.error) return r;
      if (ids.has(r.data.id)) return { error: `duplicate period id: ${r.data.id}` };
      ids.add(r.data.id);
      periods.push(r.data);
    }
  }
  // prices
  const prices = {};
  if (raw.prices !== undefined && raw.prices !== null) {
    if (typeof raw.prices !== 'object' || Array.isArray(raw.prices)) return { error: 'prices must be an object' };
    const keys = Object.keys(raw.prices);
    if (keys.length > MAX_PRICES) return { error: `too many price entries (max ${MAX_PRICES})` };
    for (const key of keys) {
      if (!KEY_RE.test(key)) return { error: `bad price key: ${JSON.stringify(key)} (expected "<provider>/<model>")` };
      const r = cleanEntry(raw.prices[key], key, new Set(periods.map((p) => p.id)));
      if (r.error) return r;
      if (r.data) prices[key] = r.data;
    }
  }
  // defaultKey 必须指向已填价的键
  const defaultKey = typeof raw.defaultKey === 'string' && Object.prototype.hasOwnProperty.call(prices, raw.defaultKey)
    ? raw.defaultKey
    : undefined;
  return { data: { periods, prices, ...(defaultKey ? { defaultKey } : {}) } };
}

// ── domain spec（storageDomain） ────────────────────────────────

const pricesSchema = schema((raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'price entry must be an object';
  for (const slot of Object.keys(raw)) {
    if (slot !== 'base' && !PERIOD_ID_RE.test(slot)) return `bad slot ${slot}`;
    const r = cleanPrices(raw[slot], slot);
    if (r.error) return r.error;
  }
  return null;
}, 'prices record');

const periodsSchema = schema((raw) => cleanPeriod(raw, 'period').error ?? null, 'periods record');
const globalSchema = schema((raw) => {
  if (raw === undefined) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'global must be an object';
  for (const k of Object.keys(raw)) if (k !== 'defaultKey') return `unknown global key ${k}`;
  if (raw.defaultKey !== undefined && typeof raw.defaultKey !== 'string') return 'defaultKey must be a string';
  return null;
}, 'global');

/** 与 dsh-storage-domain 的 defineDomain 等价的形状校验，不依赖该包。 */
const DOMAIN_SPEC = (() => {
  const spec = {
    name: DOMAIN_NAME,
    version: DOMAIN_VERSION,
    layout: 'single',
    global: { schema: globalSchema, initial: {} },
    tables: { prices: { valueSchema: pricesSchema }, periods: { valueSchema: periodsSchema } },
  };
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(spec.name)) throw new Error(`domain name '${spec.name}' is invalid`);
  if (!Number.isInteger(spec.version) || spec.version < 0) throw new Error('domain version must be a non-negative integer');
  for (const t of Object.keys(spec.tables)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(t)) throw new Error(`table name '${t}' is invalid`);
  }
  if (spec.global.schema.safeParse(null).success) throw new Error('global schema must not accept null');
  return spec;
})();

// ── 快照 / 修订 ─────────────────────────────────────────────────

function emptyData() {
  return { periods: [], prices: {} };
}

/** 从 domain 读出 data 形态。 */
function readData(domain) {
  const prices = {};
  for (const [key, value] of domain.table('prices').entries()) prices[key] = value;
  const periods = [];
  for (const [, value] of domain.table('periods').entries()) periods.push(value);
  periods.sort((a, b) => (a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const g = domain.global.get() || {};
  const defaultKey = typeof g.defaultKey === 'string' && Object.prototype.hasOwnProperty.call(prices, g.defaultKey) ? g.defaultKey : undefined;
  return { periods, prices, ...(defaultKey ? { defaultKey } : {}) };
}

function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ── 模型目录 ─────────────────────────────────────────────────────

/** 枚举 `llm` 服务里全部已注册 provider 的模型目录；单个 provider 失败只跳过它。 */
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
  const seen = new Set();
  return models.filter((m) => (seen.has(m.key) ? false : (seen.add(m.key), true)));
}

// ── 旧文件迁移 ───────────────────────────────────────────────────

function resolveDshHome(env = process.env) {
  const raw = env && typeof env.DSH_HOME === 'string' ? env.DSH_HOME : '';
  const configured = raw.trim();
  if (configured) return { dir: configured, display: '$DSH_HOME' };
  return { dir: join(homedir(), '.dsh'), display: '~/.dsh' };
}

/**
 * domain 为空且旧文件存在 → 读入旧格式（{prices:{[key]:{input..}}} 或更早的 {currency,rules[]}）
 * 并写进 domain，旧文件改名 .migrated。任何失败只记日志，不影响正常使用。
 */
async function migrateLegacy(domain, logger) {
  const home = resolveDshHome();
  const legacy = join(home.dir, LEGACY_DIR, LEGACY_FILE);
  let content;
  try {
    content = await readFile(legacy, 'utf8');
  } catch {
    return false;
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return false;
  }
  // 旧 → 新：{ currency, rules[] } 或 { prices:{[key]:Prices} }
  const data = emptyData();
  if (parsed && Array.isArray(parsed.rules)) {
    for (const rule of parsed.rules) {
      if (!rule || typeof rule.match !== 'string' || !rule.match) continue;
      const entry = {};
      for (const f of PRICE_KEYS) if (typeof rule[f] === 'number') entry[f] = rule[f];
      if (Object.keys(entry).length) data.prices[rule.match] = { base: entry };
      if (rule.isDefault && data.prices[rule.match]) data.defaultKey = rule.match;
    }
  } else if (parsed && parsed.prices && typeof parsed.prices === 'object') {
    for (const key of Object.keys(parsed.prices)) {
      if (!KEY_RE.test(key)) continue;
      const r = cleanPrices(parsed.prices[key], key);
      if (!r.error && Object.keys(r.data).length) data.prices[key] = { base: r.data };
    }
    if (typeof parsed.defaultKey === 'string' && data.prices[parsed.defaultKey]) data.defaultKey = parsed.defaultKey;
  }
  const normalized = normalizePricing(data);
  if (normalized.error) return false;
  await writeData(domain, normalized.data);
  try {
    await rename(legacy, `${legacy}.migrated`);
  } catch (error) {
    logger?.warn?.(`[dsh-overhaul] cost-estimate: 旧文件已迁移但改名失败: ${String(error)}`);
  }
  logger?.info?.(`[dsh-overhaul] cost-estimate: 已把旧版 ${LEGACY_DIR}/${LEGACY_FILE} 迁移到 storageDomain`);
  return true;
}

// ── 读写 ─────────────────────────────────────────────────────────

/** 每个 apply 实例一份：打开的 domain、内存快照、修订号（domain 本身没有 revision 概念）。 */
function createStore() {
  // presetsApplied：内置预设每个实例只尝试补一次（见 handle 的 GET 分支）。
  return { domain: null, data: emptyData(), seq: 0, digest: '', presetsApplied: false };
}

function computeRevision(store) {
  return `${store.seq}-${store.digest}`;
}

function refreshDigest(store) {
  store.digest = fnv1a(stableStringify(store.data));
}

async function writeData(domain, data) {
  const pricesTable = domain.table('prices');
  const periodsTable = domain.table('periods');
  const existingPrices = new Set(pricesTable.keys());
  const existingPeriods = new Set(periodsTable.keys());
  const ops = [];
  for (const key of Object.keys(data.prices)) {
    ops.push(() => pricesTable.put(key, data.prices[key]));
    existingPrices.delete(key);
  }
  for (const key of existingPrices) ops.push(() => pricesTable.delete(key));
  for (const p of data.periods) {
    ops.push(() => periodsTable.put(p.id, p));
    existingPeriods.delete(p.id);
  }
  for (const id of existingPeriods) ops.push(() => periodsTable.delete(id));
  for (const op of ops) await op();
  const g = domain.global.get() || {};
  const nextGlobal = data.defaultKey ? { defaultKey: data.defaultKey } : {};
  if (stableStringify(g) !== stableStringify(nextGlobal)) await domain.global.set(nextGlobal);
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

async function handle(request, response, llm, store) {
  const method = request.method;
  if (method === 'HEAD') {
    response.writeHead(200, { 'Cache-Control': 'no-store', Allow: 'GET, HEAD, PUT' });
    response.end();
    return;
  }
  if (method === 'GET') {
    const models = await listCatalog(llm);
    // 内置预设：只补宿主当前实际注册、且用户完全没有接管的服务商（见 presets.js）。
    // 每个实例只尝试一次，避免用户删掉条目后每次 GET 都被补回（刷新页面才会再补，这是预期行为）。
    if (!store.presetsApplied) {
      store.presetsApplied = true;
      const liveProviderIds = new Set(models.map((m) => m.provider));
      const filled = applyBuiltinPresets(store.data, liveProviderIds);
      if (filled) {
        try {
          await writeData(store.domain, filled);
          store.data = readData(store.domain);
          store.seq += 1;
          refreshDigest(store);
        } catch (error) {
          console.warn('[dsh-overhaul] cost-estimate: 内置预设写入失败:', error);
        }
      }
    }
    sendJson(response, 200, { ok: true, revision: computeRevision(store), data: store.data, models });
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
  if (typeof body.expectedRevision === 'string' && body.expectedRevision !== computeRevision(store)) {
    sendJson(response, 409, { ok: false, error: 'conflict', current: { revision: computeRevision(store), data: store.data } });
    return;
  }

  await writeData(store.domain, normalized.data);
  store.data = normalized.data;
  store.seq += 1;
  refreshDigest(store);
  const models = await listCatalog(llm);
  sendJson(response, 200, { ok: true, revision: computeRevision(store), data: store.data, models });
}

// ── 插件入口 ─────────────────────────────────────────────────────

/**
 * 插件入口（子路径插件 dsh-overhaul/cost-estimate）。
 * config 由本行 Config 校验解析：当前无配置项（{}）。
 */
export function apply(ctx, config) {
  void config;
  const store = createStore();
  // 通过 DSH web 服务器暴露路由。无 webServer（headless profile）时保持惰性。
  // 不声明 auth → 默认 required（登录态）：单价配置影响所有页面的金额显示，必须鉴权。
  ctx.inject(['webServer'], (webCtx) => {
    // storageDomain / llm 都是可选服务，按请求惰性读取；缺失时分别为「无持久化」与「空目录」。
    const service = (name) => (typeof webCtx.get === 'function' ? webCtx.get(name) : webCtx[name]);
    const logger = typeof webCtx.get === 'function' ? webCtx.get('logger') : undefined;

    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          handler(request, response) {
            return (async () => {
              // 首次请求时打开 domain；已被外部（facility.closeAll）关掉的也重开。storageDomain 缺失则回 503。
              if (!store.domain || store.domain.closed) {
                store.domain = null;
                const storageDomain = service('storageDomain');
                if (!storageDomain) {
                  sendJson(response, 503, { ok: false, error: 'storageDomain unavailable' });
                  return;
                }
                let domain;
                try {
                  domain = await storageDomain.open(DOMAIN_SPEC);
                } catch (error) {
                  // 功能点被快速 off→on 时，上一个实例的 close 可能还没完成：复用 facility 里仍打开的同名 domain，
                  // 由本实例接管（上一个实例的 close 幂等、无害）。
                  if (error && error.code === 'already-open' && typeof storageDomain.get === 'function') {
                    domain = storageDomain.get(DOMAIN_NAME);
                  }
                  if (!domain) {
                    logger?.warn?.(`[dsh-overhaul] cost-estimate: 打开 domain 失败: ${String(error)}`);
                    throw error;
                  }
                }
                store.domain = domain;
                store.data = readData(domain);
                const empty = store.data.periods.length === 0 && Object.keys(store.data.prices).length === 0;
                if (empty) {
                  try {
                    if (await migrateLegacy(domain, logger)) store.data = readData(domain);
                  } catch (error) {
                    logger?.warn?.(`[dsh-overhaul] cost-estimate: 旧文件迁移失败: ${String(error)}`);
                  }
                }
                store.seq += 1;
                refreshDigest(store);
              }
              await handle(request, response, service('llm'), store);
            })().catch((error) => {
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

    // 卸载时关闭 domain（幂等）。
    webCtx.effect(() => () => {
      const domain = store.domain;
      store.domain = null;
      store.data = emptyData();
      store.presetsApplied = false;
      // 同步等待 close 完成，避免紧接着的新实例 open 撞上 already-open。
      return domain ? domain.close().catch(() => {}) : undefined;
    }, 'dsh-overhaul/cost-estimate: close domain');
  });
}

/** 测试辅助。 */
export const __testing = { DOMAIN_SPEC, readData, writeData, emptyData, createStore, computeRevision, handle };
