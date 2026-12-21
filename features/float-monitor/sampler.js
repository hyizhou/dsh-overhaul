/**
 * Float Monitor —— 采样器：读取 DSH Host 所在机器的系统资源。
 *
 * CPU / 内存 / 负载来自 os，swap 与磁盘来自 /proc 与 statfs；网络见 net.js，GPU（i915）/ 温度见 sensors.js。
 * 这里只负责「读数」，不负责采样节奏、历史落盘与 HTTP 路由（见 host.js / history-store.js）。
 *
 * createSampler(config) → { sampleOnce(): Promise<{ sample, cpuTimes, netBytes, rc6Ms }> }
 *   sample 即路由下发给 Client 的快照；其余字段是下一次采样做差分要用的原始计数。
 */
import { readFile, statfs } from 'node:fs/promises';
import * as os from 'node:os';
import { netBytes } from './net.js';
import { probeI915, readTemps, summarizeTemps, readTrim } from './sensors.js';

export { fmtBytes };
/** Sum the busy/idle CPU times across every core. */
function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    const sum = t.user + t.nice + t.sys + t.irq + t.idle;
    idle += t.idle;
    total += sum;
  }
  return { idle, total };
}

/** Bytes → human-readable string, e.g. 12.3 GB. */
function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[u]}`;
}

/**
 * Swap 读数：/proc/meminfo 的 SwapTotal / SwapFree（kB → 字节）。
 * procfs 不按容器隔离，容器内读到的也是宿主机全局值，无需 hostProcPath；
 * 没启用 swap（SwapTotal=0）或读不到 /proc（非 Linux）时返回 null，UI 据此隐藏该行。
 */
async function readSwap() {
  if (os.platform() !== 'linux') return null;
  let text;
  try {
    text = await readFile('/proc/meminfo', 'utf-8');
  } catch {
    return null;
  }
  const kb = (key) => {
    const m = text.match(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm'));
    return m ? Number(m[1]) * 1024 : NaN;
  };
  const total = kb('SwapTotal');
  if (!Number.isFinite(total) || total <= 0) return null;
  const free = kb('SwapFree');
  const used = Math.max(0, Math.min(total, total - (Number.isFinite(free) ? free : 0)));
  return {
    total,
    used,
    avail: Number.isFinite(free) ? free : null,
    percent: (used / total) * 100,
    fmtTotal: fmtBytes(total),
    fmtUsed: fmtBytes(used),
  };
}

/**
 * 建一个采样器。config 为本行 Config 校验后的配置
 * （showSwap / showDisk / showNetwork / showTemperature / showGpu / hostProcPath）。
 */
export function createSampler(config) {
  let prev = null;
  /** Cached network facts (host /proc mount, container scope). */
  const netState = {};
  /** Cached GPU sysfs path. */
  const gpuState = { probed: false, card: null };

  /** One full sample of host resources. */
  const sampleOnce = async () => {
    const now = Date.now();
    let rc6Ms = null;
    const cpus = os.cpus().length;
    const c = cpuTimes();
    let cpu = null;
    if (prev?.cpuTimes) {
      const dTotal = c.total - prev.cpuTimes.total;
      const dIdle = c.idle - prev.cpuTimes.idle;
      if (dTotal > 0) cpu = Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100));
    }
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);
    const mem = {
      total: totalMem,
      used: usedMem,
      avail: freeMem,
      percent: totalMem > 0 ? (usedMem / totalMem) * 100 : 0,
      fmtTotal: fmtBytes(totalMem),
      fmtUsed: fmtBytes(usedMem),
    };
    const swap = config.showSwap ? await readSwap() : null;
    const net = await netBytes(config, netState);
    const sample = {
      t: now,
      cpu,
      cpuCores: cpus,
      mem,
      swap,
      load: [...(os.loadavg?.() ?? [])].slice(0, 3),
      uptimeSec: Math.round(os.uptime()),
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
    };
    if (config.showDisk) {
      try {
        const s = await statfs('/');
        const total = s.bsize * s.blocks;
        const avail = s.bsize * s.bavail;
        sample.disk = {
          total,
          used: Math.max(0, total - s.bsize * s.bfree),
          avail,
          percent: total > 0 ? ((total - avail) / total) * 100 : 0,
          fmtTotal: fmtBytes(total),
          fmtUsed: fmtBytes(Math.max(0, total - s.bsize * s.bfree)),
        };
      } catch {
        sample.disk = null;
      }
    }
    if (config.showNetwork) {
      // Only report what really is the machine's traffic (host netns, or a
      // host /proc mount). Inside a bridge-networked container nothing here
      // carries the host's traffic: emit no net at all, the UI drops the row.
      if (net.scope === 'host') {
        const dt = prev ? (now - prev.sample.t) / 1000 : 0;
        const p = prev?.netBytes;
        // If the counted interface set changed since last time the counter delta
        // is meaningless (the sum jumps whenever a NIC appears or vanishes):
        // report "—" for this one sample instead of a spike.
        const comparable = !!p && p.countedKey === net.countedKey;
        const rate = (cur, before) =>
          p && dt > 0 && comparable && before !== undefined ? Math.max(0, (cur - before) / dt / 1024) : null;
        const interfaces = [];
        for (const [name, c] of net.ifaces) {
          const before = p?.ifaces?.get(name);
          interfaces.push({ name, rxKbps: rate(c.rx, before?.rx), txKbps: rate(c.tx, before?.tx) });
        }
        interfaces.sort((a, b) => (b.rxKbps ?? 0) + (b.txKbps ?? 0) - ((a.rxKbps ?? 0) + (a.txKbps ?? 0)));
        sample.net = {
          rxKbps: rate(net.rx, p?.rx),
          txKbps: rate(net.tx, p?.tx),
          interfaces: interfaces.slice(0, 6),
        };
      }
    }
    if (config.showTemperature) {
      const temps = await readTemps();
      sample.temp = temps.length ? summarizeTemps(temps) : null;
    }
    if (config.showGpu) {
      const gt = await probeI915(gpuState);
      const rc6 = gt ? Number(await readTrim(`${gt}/rc6_residency_ms`)) : NaN;
      if (gt && Number.isFinite(rc6)) {
        const dRc6 = Number.isFinite(prev?.rc6Ms) ? rc6 - prev.rc6Ms : null;
        const dt = prev ? (now - prev.sample.t) / 1000 : 0;
        const busy = dRc6 !== null && dt > 0 ? Math.max(0, Math.min(100, (1 - dRc6 / (dt * 1000)) * 100)) : null;
        const cur = Number(await readTrim(`${gt}/rps_cur_freq_mhz`));
        const max = Number(await readTrim(`${gt}/rps_max_freq_mhz`));
        const act = Number(await readTrim(`${gt}/rps_act_freq_mhz`));
        sample.gpu = {
          busy,
          curMhz: Number.isFinite(cur) ? Math.round(cur) : null,
          maxMhz: Number.isFinite(max) ? Math.round(max) : null,
          actMhz: Number.isFinite(act) ? Math.round(act) : null,
        };
        rc6Ms = rc6;
      }
    }
    const next = { sample, cpuTimes: c, netBytes: net, rc6Ms };
    prev = next;
    return next;
  };

  return { sampleOnce };
}
