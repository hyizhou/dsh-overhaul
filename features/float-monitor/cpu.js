/**
 * Float Monitor —— CPU 占用：按后端自动选择，普通 Linux 的口径与结果不变。
 *
 *   procstat  /proc/stat 在真 procfs 上（见 procstats.js）。与 os.cpus() 同口径：
 *             busy = 1 − Δidle / Δ(user + nice + sys + irq + idle)。
 *   cpuidle   /sys/devices/system/cpu/cpuN/cpuidle/stateN/time：每核每个空闲状态的累计
 *             微秒数，内核给 /proc/stat 记 idle 列用的就是这套账。
 *             busy = 1 − ΣΔidle / (在线核数 × Δt)。PRoot-Distro 把 /proc/stat 换成了
 *             静态假文件，cpuidle 的 sysfs 却是真的，于是走这条；顺带给出每簇（按
 *             cpuinfo_max_freq 分簇，即 big.LITTLE）的占用与当前频率。
 *             空闲时长在核退出空闲态时才入账，跨采样点深睡的核会被短暂高估；
 *             2 秒窗口下实测误差 < 2%，整机聚合后可忽略。
 *   os        以上都没有（Windows / macOS，或 Linux 上两者都被封锁）：退回 os.cpus()。
 *
 * 在线核集合变化（热插拔）的那一次不做差分——计数不可比，busy 记 null。
 *
 * createCpuSource() → { backend, init, read(nowMs) }
 *   read → { busy: number|null, cores: number, clusters: [{ tier, cores, busy, maxMhz, curMhz }]|null }
 *   clusters 仅 cpuidle 后端且机器有 ≥ 2 个频率簇时给出。
 */
import * as os from 'node:os';
import { readFile, readdir } from 'node:fs/promises';
import { procFileIsReal, readRealProc } from './procstats.js';

const SYS_CPU = '/sys/devices/system/cpu';
/** 在线核列表的缓存时间：热插拨很少发生，但每次采样重读一次也只需一个文件。 */
const ONLINE_TTL_MS = 10_000;

const clampPct = (v) => Math.max(0, Math.min(100, v));

async function readTrim(path) {
  try {
    return (await readFile(path, 'utf-8')).trim();
  } catch {
    return null;
  }
}

/** '0-3,4,7' → [0, 1, 2, 3, 4, 7]；非法片段跳过。 */
function parseCpuList(text) {
  const out = [];
  for (const part of text.split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    for (let i = a; i <= b && out.length < 4096; i += 1) out.push(i);
  }
  return out;
}

/** /proc/stat 的 cpu 聚合行 → { idle, total }，total 口径同 os.cpus()。 */
function parseProcStat(text) {
  const line = text.split('\n').find((l) => l.startsWith('cpu '));
  if (!line) return null;
  const f = line.slice(4).trim().split(/\s+/).map(Number);
  if (f.length < 6 || f.slice(0, 6).some((n) => !Number.isFinite(n))) return null;
  const [user, nice, sys, idle, , irq] = f;
  return { idle, total: user + nice + sys + irq + idle };
}

// ── cpuidle 后端 ────────────────────────────────────────────────────────

/** 每核读数按 cpuinfo_max_freq 分簇（同簇共享一个调频策略），按频率升序编号 tier。 */
function summarizeClusters(ids, perCore, freq, meta) {
  const groups = new Map();
  ids.forEach((id, i) => {
    const maxMhz = meta.get(id)?.maxMhz ?? 0;
    const key = String(maxMhz);
    let g = groups.get(key);
    if (!g) {
      g = { maxMhz: maxMhz || null, cores: 0, busySum: 0, curMhz: null };
      groups.set(key, g);
    }
    g.cores += 1;
    g.busySum += perCore[i].busy;
    const f = freq.get(id);
    if (f !== undefined && (g.curMhz === null || f > g.curMhz)) g.curMhz = f;
  });
  if (groups.size < 2) return null;
  return [...groups.values()]
    .sort((a, b) => (a.maxMhz ?? 0) - (b.maxMhz ?? 0))
    .map((g, tier) => ({
      tier,
      cores: g.cores,
      busy: Math.round((g.busySum / g.cores) * 10) / 10,
      maxMhz: g.maxMhz,
      curMhz: g.curMhz,
    }));
}

function createCpuidleBackend() {
  /** @type {Map<number, { states: string[], maxMhz: number|null }>} */
  const meta = new Map();
  let online = null;
  let onlineAt = 0;
  /** 上一次采样：{ t, key, idle: Map<id, µs> }。 */
  let prev = null;

  const readOnline = async (now) => {
    if (online && now - onlineAt < ONLINE_TTL_MS) return online;
    const text = await readTrim(`${SYS_CPU}/online`);
    const ids = text === null ? [] : parseCpuList(text);
    if (ids.length) {
      online = ids;
      onlineAt = now;
    }
    return online ?? [];
  };

  const metaOf = async (id) => {
    let m = meta.get(id);
    if (!m) {
      const dir = `${SYS_CPU}/cpu${id}`;
      let states = [];
      try {
        states = (await readdir(`${dir}/cpuidle`)).filter((s) => /^state\d+$/.test(s)).sort();
      } catch {
        /* 无 cpuidle 目录 */
      }
      const max = Number(await readTrim(`${dir}/cpufreq/cpuinfo_max_freq`));
      m = { states, maxMhz: Number.isFinite(max) && max > 0 ? Math.round(max / 1000) : null };
      meta.set(id, m);
    }
    return m;
  };

  /** 该核所有空闲状态的累计时长之和（µs）；一个都读不到 → null。 */
  const idleUs = async (id, m) => {
    let sum = 0;
    let ok = false;
    for (const s of m.states) {
      const v = Number(await readTrim(`${SYS_CPU}/cpu${id}/cpuidle/${s}/time`));
      if (Number.isFinite(v)) {
        sum += v;
        ok = true;
      }
    }
    return ok ? sum : null;
  };

  return {
    async read(now) {
      const ids = await readOnline(now);
      if (!ids.length) return { busy: null, cores: os.cpus().length || 1, clusters: null };
      const idle = new Map();
      const freq = new Map();
      for (const id of ids) {
        const m = await metaOf(id);
        const v = m.states.length ? await idleUs(id, m) : null;
        if (v !== null) idle.set(id, v);
        const cur = Number(await readTrim(`${SYS_CPU}/cpu${id}/cpufreq/scaling_cur_freq`));
        if (Number.isFinite(cur) && cur > 0) freq.set(id, Math.round(cur / 1000));
      }
      const key = ids.join(',');
      let busy = null;
      let clusters = null;
      const comparable = prev && prev.key === key && prev.idle.size === idle.size && now > prev.t;
      if (comparable) {
        const dtUs = (now - prev.t) * 1000;
        let sumIdle = 0;
        const perCore = ids.map((id) => {
          const d = idle.get(id) - prev.idle.get(id);
          sumIdle += d;
          return { id, busy: clampPct(100 - (d / dtUs) * 100) };
        });
        busy = clampPct(100 - (sumIdle / (idle.size * dtUs)) * 100);
        clusters = summarizeClusters(ids, perCore, freq, meta);
      }
      prev = { t: now, key, idle };
      return { busy, cores: idle.size || ids.length, clusters };
    },
  };
}

// ── 入口 ────────────────────────────────────────────────────────────────

/** os.cpus() 的聚合计数（口径同 procstat），仅作最后退路。 */
function osTimes() {
  let idle = 0;
  let total = 0;
  const list = os.cpus();
  for (const c of list) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, total, n: list.length };
}

export function createCpuSource() {
  const cpuidle = createCpuidleBackend();
  /** 'procstat' | 'cpuidle' | 'os'，探测完成后固定。 */
  let backend = null;
  let prevStat = null;
  let prevOs = null;
  let cores = 0;

  const init = (async () => {
    if (await procFileIsReal('/proc/stat')) return (backend = 'procstat');
    const hasSysfs = await readFile(`${SYS_CPU}/online`, 'utf-8').then(
      () => true,
      () => false,
    );
    return (backend = hasSysfs ? 'cpuidle' : 'os');
  })();

  return {
    get backend() {
      return backend;
    },
    init,
    async read(now) {
      await init;
      if (backend === 'procstat') {
        const text = await readRealProc('/proc/stat');
        const s = text === null ? null : parseProcStat(text);
        let busy = null;
        if (s && prevStat && now > prevStat.t) {
          const dTotal = s.total - prevStat.total;
          const dIdle = s.idle - prevStat.idle;
          if (dTotal > 0) busy = clampPct((1 - dIdle / dTotal) * 100);
        }
        prevStat = s ? { ...s, t: now } : null;
        const n = text === null ? 0 : (text.match(/^cpu\d+ /gm) ?? []).length;
        if (n) cores = n;
        return { busy, cores: cores || os.cpus().length, clusters: null };
      }
      if (backend === 'cpuidle') return cpuidle.read(now);
      const c = osTimes();
      let busy = null;
      if (prevOs && now > prevOs.t) {
        const dTotal = c.total - prevOs.total;
        if (dTotal > 0) busy = clampPct((1 - (c.idle - prevOs.idle) / dTotal) * 100);
      }
      prevOs = { ...c, t: now };
      return { busy, cores: c.n, clusters: null };
    },
  };
}
