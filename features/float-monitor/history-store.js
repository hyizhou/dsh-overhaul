/**
 * Float Monitor —— 历史记录存储（分钟桶 → 按天一条记录 → storageDomain）。
 *
 * 采样循环（host.js）每 sampleIntervalMs 采一次，若把每个样本都落盘，2 秒一次
 * 一天就是 4 万多条，既没必要也写坏磁盘。这里按「分钟桶」聚合：每分钟结束把
 * 这一分钟内的样本压成一个桶（均值 + 峰值），追加到当天记录里再落盘一次：
 *
 *   domain  name = 'dsh_overhaul_monitor_history', version = 1, layout = 'per-record'
 *   table   days   key = 'd<YYYYMMDD>'（UTC 日期）  value = { day, buckets: Bucket[] }
 *
 *   Bucket = { t, n, cpu, cpuMax, mem, memMax, swap, swapMax, gpu, gpuMax, rx, tx, temp, batt, battMax, disk }
 *     t 桶起点（epoch ms，对齐到分钟）  n 样本数  cpu/mem/gpu 均值 %  *Max 峰值 %
 *     rx/tx 均值 KB/s  temp 最高 CPU 温度 ℃  batt/battMax 电池温度均值 / 峰值 ℃（有电池的设备才有）
 *     disk/swap 均值 %；无读数的指标为 null
 *
 * 为什么是 per-record、按天一条：JSON 后端 single 布局每次写入都重写整个 domain，
 * 而这里一分钟写一次、一天 1440 个桶（约 150 KB）；per-record 只重写当天那一个
 * 文件，旧日期文件落盘后再不碰。换成 SQLite 后端时 layout 被忽略，每次 put 就是一行
 * upsert，同样合适。
 *
 * 查询（query）把范围内各天的分钟桶按 stepSec 聚合成窗口（按样本数加权平均、
 * 峰值取最大），缺数据的窗口直接不输出，由前端画出断点。
 * 保留期（retentionDays）：打开时与跨天时删除更早的日期记录。
 *
 * 所有写入经同一条 promise 链串行；卸载时 close() 先把未满一分钟的桶落盘再关 domain。
 * storageDomain 服务缺失（headless profile）时退化为「不记录」，查询返回空。
 */

export const DOMAIN_NAME = 'dsh_overhaul_monitor_history';
const DOMAIN_VERSION = 1;
export const BUCKET_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 单日记录最多保留的桶数（1440 = 一天整，多出的来自时钟回拨等异常）。 */
const MAX_BUCKETS_PER_DAY = 1500;

// ── 校验器 ─────────────────────────────────────────────────────────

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
  return { parse(raw) { const r = run(raw); if (!r.success) throw r.error; return raw; }, safeParse: run };
}

const DAY_RE = /^d\d{8}$/;

function numOrNull(v, min, max) {
  // == null 同时接受 undefined：swap 字段晚于旧版本桶加入，读旧天记录时该字段缺失。
  return v == null || (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max);
}

const BUCKET_FIELDS = [
  ['cpu', 0, 100], ['cpuMax', 0, 100], ['mem', 0, 100], ['memMax', 0, 100],
  ['swap', 0, 100], ['swapMax', 0, 100],
  ['gpu', 0, 100], ['gpuMax', 0, 100], ['rx', 0, 1e9], ['tx', 0, 1e9], ['temp', -100, 500],
  ['batt', -100, 500], ['battMax', -100, 500],
  ['disk', 0, 100],
];

function checkBucket(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'bucket must be an object';
  if (!Number.isInteger(raw.t) || raw.t < 0) return 'bucket t must be a non-negative integer';
  if (!Number.isInteger(raw.n) || raw.n < 0) return 'bucket n must be a non-negative integer';
  for (const [k, min, max] of BUCKET_FIELDS) {
    if (!numOrNull(raw[k], min, max)) return `bucket ${k} must be a finite number or null`;
  }
  return null;
}

const bucketSchema = schema(checkBucket, 'bucket');
const recordSchema = schema((raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'day record must be an object';
  if (typeof raw.day !== 'string' || !DAY_RE.test(raw.day)) return 'day record key must be d<YYYYMMDD>';
  if (!Array.isArray(raw.buckets)) return 'day record buckets must be an array';
  for (const b of raw.buckets) {
    const e = checkBucket(b);
    if (e) return e;
  }
  return null;
}, 'day record');

/** 与 dsh-storage-domain 的 defineDomain 等价的形状校验，不依赖该包。 */
export const DOMAIN_SPEC = (() => {
  const spec = {
    name: DOMAIN_NAME,
    version: DOMAIN_VERSION,
    layout: 'per-record',
    tables: { days: { valueSchema: recordSchema } },
  };
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(spec.name)) throw new Error(`domain name '${spec.name}' is invalid`);
  if (!Number.isInteger(spec.version) || spec.version < 0) throw new Error('domain version must be a non-negative integer');
  return spec;
})();

// ── 时间工具 ────────────────────────────────────────────────────────

export function dayKeyOf(ms) {
  const d = new Date(Math.floor(ms / DAY_MS) * DAY_MS);
  const p = (n) => String(n).padStart(2, '0');
  return `d${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
}

export function bucketStart(ms) {
  return Math.floor(ms / BUCKET_MS) * BUCKET_MS;
}

/** 范围 [from, to) 经过的全部日期键。 */
export function dayKeysBetween(from, to) {
  const keys = [];
  for (let d = Math.floor(from / DAY_MS) * DAY_MS; d < to; d += DAY_MS) keys.push(dayKeyOf(d));
  return keys;
}

// ── 桶 ──────────────────────────────────────────────────────────────

/** 新的累计器：sum 累加、max 取峰、cnt 计有读数的样本数。 */
function newAcc(t) {
  return { t, n: 0, cpuSum: 0, cpuMax: 0, cpuCnt: 0, memSum: 0, memMax: 0, gpuSum: 0, gpuMax: 0, gpuCnt: 0,
    swapSum: 0, swapMax: 0, swapCnt: 0, rxSum: 0, rxCnt: 0, txSum: 0, txCnt: 0, tempMax: null,
    battSum: 0, battMax: null, battCnt: 0, diskSum: 0, diskCnt: 0 };
}

/** 电池温度（°C）：Termux:API 的读数优先，其次 thermal 的 battery 区；没有 → null。 */
function batteryTempOf(s) {
  const api = Number(s?.battery?.temperature);
  if (Number.isFinite(api)) return api;
  const zone = s?.temp?.battery;
  return Number.isFinite(zone) ? zone : null;
}

/** 把一个快照累进累计器。缺读数的指标跳过（不计入分母）。 */
function addSample(acc, s) {
  acc.n += 1;
  if (Number.isFinite(s.cpu)) { acc.cpuSum += s.cpu; acc.cpuMax = Math.max(acc.cpuMax, s.cpu); acc.cpuCnt += 1; }
  const mem = s.mem?.percent;
  if (Number.isFinite(mem)) { acc.memSum += mem; acc.memMax = Math.max(acc.memMax, mem); }
  const swap = s.swap?.percent;
  if (Number.isFinite(swap)) { acc.swapSum += swap; acc.swapMax = Math.max(acc.swapMax, swap); acc.swapCnt += 1; }
  const gpu = s.gpu?.busy;
  if (Number.isFinite(gpu)) { acc.gpuSum += gpu; acc.gpuMax = Math.max(acc.gpuMax, gpu); acc.gpuCnt += 1; }
  const rx = s.net?.rxKbps;
  if (Number.isFinite(rx)) { acc.rxSum += rx; acc.rxCnt += 1; }
  const tx = s.net?.txKbps;
  if (Number.isFinite(tx)) { acc.txSum += tx; acc.txCnt += 1; }
  const temp = s.temp?.cpu ?? s.temp?.max;
  if (Number.isFinite(temp)) acc.tempMax = acc.tempMax === null ? temp : Math.max(acc.tempMax, temp);
  const batt = batteryTempOf(s);
  if (batt !== null) { acc.battSum += batt; acc.battMax = acc.battMax === null ? batt : Math.max(acc.battMax, batt); acc.battCnt += 1; }
  const disk = s.disk?.percent;
  if (Number.isFinite(disk)) { acc.diskSum += disk; acc.diskCnt += 1; }
}

const r1 = (v) => Math.round(v * 10) / 10;

/** 累计器 → 落盘的桶。 */
function finalize(acc) {
  const avg = (sum, cnt) => (cnt > 0 ? r1(sum / cnt) : null);
  return {
    t: acc.t,
    n: acc.n,
    cpu: avg(acc.cpuSum, acc.cpuCnt),
    cpuMax: acc.cpuCnt > 0 ? r1(acc.cpuMax) : null,
    mem: avg(acc.memSum, acc.n),
    memMax: acc.n > 0 ? r1(acc.memMax) : null,
    swap: avg(acc.swapSum, acc.swapCnt),
    swapMax: acc.swapCnt > 0 ? r1(acc.swapMax) : null,
    gpu: avg(acc.gpuSum, acc.gpuCnt),
    gpuMax: acc.gpuCnt > 0 ? r1(acc.gpuMax) : null,
    rx: avg(acc.rxSum, acc.rxCnt),
    tx: avg(acc.txSum, acc.txCnt),
    temp: acc.tempMax === null ? null : r1(acc.tempMax),
    batt: avg(acc.battSum, acc.battCnt),
    battMax: acc.battCnt > 0 ? r1(acc.battMax) : null,
    disk: avg(acc.diskSum, acc.diskCnt),
  };
}

// ── 聚合 ────────────────────────────────────────────────────────────

/**
 * 把分钟桶按 stepSec 的窗口聚合。窗口以 from 为原点对齐；每个窗口输出
 * { t, n, ...与桶同名的字段 }；没有样本的窗口不输出。导出供测试。
 */
export function aggregate(minuteBuckets, from, stepSec) {
  const stepMs = Math.max(1, stepSec) * 1000;
  const windows = new Map();
  for (const b of minuteBuckets) {
    if (!b || !Number.isFinite(b.t) || b.t < from || !Number.isFinite(b.n) || b.n <= 0) continue;
    const w = from + Math.floor((b.t - from) / stepMs) * stepMs;
    let acc = windows.get(w);
    if (!acc) {
      acc = newAcc(w);
      windows.set(w, acc);
    }
    // 把桶当作「n 个相同样本」累进：均值按 n 加权，峰值取最大。
    const n = b.n;
    acc.n += n;
    if (b.cpu !== null) { acc.cpuSum += b.cpu * n; acc.cpuMax = Math.max(acc.cpuMax, b.cpuMax ?? b.cpu); acc.cpuCnt += n; }
    if (b.mem !== null) { acc.memSum += b.mem * n; acc.memMax = Math.max(acc.memMax, b.memMax ?? b.mem); }
    if (b.swap != null) { acc.swapSum += b.swap * n; acc.swapMax = Math.max(acc.swapMax, b.swapMax ?? b.swap); acc.swapCnt += n; }
    if (b.gpu !== null) { acc.gpuSum += b.gpu * n; acc.gpuMax = Math.max(acc.gpuMax, b.gpuMax ?? b.gpu); acc.gpuCnt += n; }
    if (b.rx !== null) { acc.rxSum += b.rx * n; acc.rxCnt += n; }
    if (b.tx !== null) { acc.txSum += b.tx * n; acc.txCnt += n; }
    if (b.temp !== null) acc.tempMax = acc.tempMax === null ? b.temp : Math.max(acc.tempMax, b.temp);
    if (b.batt !== null) {
      acc.battSum += b.batt * n;
      const bm = b.battMax ?? b.batt;
      acc.battMax = acc.battMax === null ? bm : Math.max(acc.battMax, bm);
      acc.battCnt += n;
    }
    if (b.disk !== null) { acc.diskSum += b.disk * n; acc.diskCnt += n; }
  }
  return [...windows.keys()].sort((a, b) => a - b).map((t) => finalize(windows.get(t)));
}

// ── 存储器 ──────────────────────────────────────────────────────────

/**
 * 建历史存储器。
 * @param {object} opts
 * @param {() => any} opts.getStorageDomain  惰性取 storageDomain 服务（缺失返回 undefined）
 * @param {(msg: string) => void} [opts.warn]  警告日志
 * @param {number} opts.retentionDays  保留天数
 */
export function createHistoryStore(opts) {
  const getStorageDomain = opts.getStorageDomain;
  const warn = opts.warn ?? (() => {});
  let retentionDays = opts.retentionDays;

  /** @type {{ domain: any|null, opening: Promise|null, disabled: boolean }} */
  const st = { domain: null, opening: null, disabled: false };
  /** 当前日期键与其已关闭的桶（内存为准，落盘是其副本）。 */
  let day = null;
  let buckets = [];
  /** 正在累计的桶。 */
  let acc = null;
  /** 串行化落盘的 promise 链。 */
  let chain = Promise.resolve();
  let closed = false;

  const ensureOpen = () => {
    if (st.domain) return Promise.resolve(st.domain);
    if (st.disabled) return Promise.resolve(null);
    if (!st.opening) {
      st.opening = (async () => {
        const storageDomain = getStorageDomain();
        if (!storageDomain) {
          st.disabled = true;
          return null;
        }
        let domain;
        try {
          domain = await storageDomain.open(DOMAIN_SPEC);
        } catch (error) {
          // 功能点快速 off→on 时上一个实例的 close 可能还没完成：接管仍打开的同名 domain。
          if (error && error.code === 'already-open' && typeof storageDomain.get === 'function') {
            domain = storageDomain.get(DOMAIN_NAME);
          }
          if (!domain) throw error;
        }
        st.domain = domain;
        await purge(domain);
        return domain;
      })().catch((error) => {
        warn(`[dsh-overhaul] float-monitor: 打开历史 domain 失败，历史记录暂停: ${String(error)}`);
        st.disabled = true;
        return null;
      });
    }
    return st.opening;
  };

  /** 删除保留期之外的日期记录。 */
  const purge = async (domain) => {
    const cutoff = dayKeyOf(Date.now() - retentionDays * DAY_MS);
    const table = domain.table('days');
    const stale = [...table.keys()].filter((k) => k < cutoff);
    if (stale.length) await table.deleteMany(stale);
  };

  /** 把当前日的桶（含未满一分钟的）切到新的日期。 */
  const switchDay = async (key) => {
    day = key;
    buckets = [];
    const domain = await ensureOpen();
    if (!domain) return;
    const rec = domain.table('days').get(key);
    if (rec && Array.isArray(rec.buckets)) buckets = rec.buckets.slice();
  };

  /** 把累计器收口成一个桶并追加。 */
  const closeAcc = () => {
    if (!acc || acc.n === 0) { acc = null; return; }
    const b = finalize(acc);
    acc = null;
    const i = buckets.findIndex((x) => x.t === b.t);
    if (i >= 0) buckets[i] = b;
    else buckets.push(b);
    buckets.sort((x, y) => x.t - y.t);
    if (buckets.length > MAX_BUCKETS_PER_DAY) buckets.splice(0, buckets.length - MAX_BUCKETS_PER_DAY);
  };

  /** 落盘某一天的桶快照（串行）；调用时即固定 key 与内容，避免跨天切换后串写。 */
  const flush = (key = day, snap = buckets) => {
    chain = chain.then(async () => {
      const domain = await ensureOpen();
      if (!domain || !key) return;
      await domain.table('days').put(key, { day: key, buckets: snap.slice() });
    }).catch((error) => warn(`[dsh-overhaul] float-monitor: 历史落盘失败: ${String(error)}`));
    return chain;
  };

  return {
    /** 是否在持久化记录（domain 不可用时为 false）。 */
    get enabled() { return !st.disabled; },
    get retentionDays() { return retentionDays; },
    /** 配置热更新后调整保留期并立刻清理一次。 */
    setRetentionDays(days) {
      retentionDays = days;
      if (st.domain) void purge(st.domain).catch(() => {});
    },

    /** 采样循环每采一次调用一次。 */
    ingest(sample) {
      if (closed || !sample || !Number.isFinite(sample.t)) return;
      const start = bucketStart(sample.t);
      const key = dayKeyOf(sample.t);
      if (acc && acc.t !== start) {
        closeAcc();
        if (key !== day) {
          void flush(day, buckets);
          void switchDay(key);
        } else void flush();
      }
      if (!acc) {
        if (day === null) void switchDay(key);
        acc = newAcc(start);
      }
      if (start < acc.t) { acc = newAcc(start); } // 时钟回拨：从新的分钟重来
      addSample(acc, sample);
    },

    /**
     * 查询 [from, to) 内按 stepSec 聚合的序列。
     * 返回 { points, partial }；partial 表示最后一个点来自未满一分钟的桶。
     */
    async query(from, to, stepSec) {
      await chain;
      await ensureOpen();
      const f = Math.max(0, Math.floor(from));
      const t = Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(to));
      const minute = [];
      for (const key of dayKeysBetween(f, t)) {
        if (key === day) {
          minute.push(...buckets);
          if (acc && acc.n > 0) minute.push(finalize(acc));
        } else if (st.domain) {
          const rec = st.domain.table('days').get(key);
          if (rec) minute.push(...rec.buckets);
        }
      }
      const points = aggregate(minute, f, stepSec);
      return { points, partial: !!acc && acc.n > 0 };
    },

    /** 已记录的日期数（含当前日）。 */
    async stats() {
      await chain;
      await ensureOpen();
      let days = 0;
      if (st.domain) days = [...st.domain.table('days').keys()].length;
      if (day && !st.domain) days = buckets.length ? 1 : 0;
      return { enabled: !st.disabled, retentionDays, days };
    },

    /** 清空全部历史。返回删除的记录数。 */
    async clear() {
      acc = null;
      buckets = [];
      await chain;
      const domain = await ensureOpen();
      if (!domain) return 0;
      const keys = [...domain.table('days').keys()];
      if (keys.length) await domain.table('days').deleteMany(keys);
      return keys.length;
    },

    /** 卸载：收口当前桶、落盘、关闭 domain。 */
    async close() {
      closed = true;
      closeAcc();
      await flush();
      const domain = st.domain;
      st.domain = null;
      st.opening = null;
      if (domain) await domain.close().catch(() => {});
    },
  };
}

/** 测试辅助。 */
export const __testing = { aggregate, finalize, newAcc, addSample, recordSchema, bucketSchema, dayKeyOf };
