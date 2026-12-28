/**
 * Float Monitor —— 采样编排：把各读数来源拼成一个快照。
 *
 * CPU（cpu.js）、GPU（gpu.js）、温度（sensors.js）、网络（net.js）、电量（battery.js）、
 * load / uptime（procstats.js）各自按后端自动选择；这里只负责拼装快照、标注来源与
 * 不可用原因。采样节奏、历史落盘与 HTTP 路由见 host.js / history-store.js。
 *
 * createSampler(config) → { sampleOnce(): Promise<{ sample }> }
 *   同步返回；来源探测在首次采样前完成。
 *
 * 快照字段（可选字段只在有内容时出现）：
 *   t, cpu（% | null）, cpuCores, cpuClusters?（cpuidle 后端且多簇时）, mem, swap?, disk?,
 *   net?（有吞吐时）, netIfaces?（无吞吐且 /proc/net 被封锁时）, temp?, gpu?, battery?,
 *   load（[1, 5, 15] | null）, loadEstimated?, uptimeSec（秒 | null）, hostname, platform, arch,
 *   sources { cpu, gpu?, load?, uptime? }, unavailable { cpu?, net? }（原因码，界面据此提示）
 */
import { readFile, statfs } from 'node:fs/promises';
import * as os from 'node:os';
import { createCpuSource } from './cpu.js';
import { createGpuSource } from './gpu.js';
import { createBatterySource } from './battery.js';
import { netBytes, netInterfaces } from './net.js';
import { readTemps, summarizeTemps } from './sensors.js';
import { createLoadEstimator, readLoadavg, readUptimeSec } from './procstats.js';

export { fmtBytes };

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

/** os.loadavg / os.uptime 只在非 Linux 平台作兜底：Linux 上它们读的正是可能被伪造的 /proc 文件。 */
const fallbackLoad = () => (os.platform() === 'linux' ? null : [...(os.loadavg?.() ?? [])].slice(0, 3));
const fallbackUptime = () => (os.platform() === 'linux' ? null : os.uptime());

/**
 * 建一个采样器。config 为本行 Config 校验后的配置
 * （showSwap / showDisk / showNetwork / showTemperature / showGpu / showBattery / hostProcPath / networkCommand）。
 */
export function createSampler(config) {
  const cpu = createCpuSource();
  const gpu = config.showGpu ? createGpuSource() : null;
  const battery = config.showBattery ? createBatterySource() : null;
  const loadEstimator = createLoadEstimator();
  /** Cached network facts (host /proc mount, container scope). */
  const netState = {};
  let prevNet = null;

  /** One full sample of host resources. */
  const sampleOnce = async () => {
    const now = Date.now();
    // 电量读取是异步的 binder 调用，发起后不等它，读上一次的缓存。
    if (battery) void battery.poll(now);
    const reading = await cpu.read(now);

    // load：真 /proc/loadavg 优先；不可信时有 CPU 读数就按忙碌核数估算，否则非 Linux 退回 os。
    let load = await readLoadavg();
    let loadEstimated = false;
    if (load === null) {
      if (Number.isFinite(reading.busy) && reading.cores > 0) {
        load = loadEstimator.update(reading.busy / 100, reading.cores, now);
        loadEstimated = true;
      } else {
        load = fallbackLoad();
      }
    }
    const uptime = await readUptimeSec();
    const uptimeSec = uptime.sec === null ? fallbackUptime() : Math.round(uptime.sec);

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
      cpu: reading.busy,
      cpuCores: reading.cores,
      mem,
      swap,
      load,
      uptimeSec,
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
    };
    const sources = { cpu: cpu.backend };
    if (gpu) sources.gpu = gpu.backend;
    sources.load = loadEstimated ? 'estimated' : load === null ? 'none' : 'proc';
    sources.uptime = uptime.source === 'none' ? (uptimeSec === null ? 'none' : 'os') : uptime.source;
    /** 原因码：cpu = 'no-source'，net = 'no-permission'。 */
    const unavailable = {};

    if (reading.clusters) sample.cpuClusters = reading.clusters;
    if (loadEstimated) sample.loadEstimated = true;
    // Linux 上连 os.cpus() 都给不出变化，说明没有任何可用的 CPU 计数器（非 Linux 平台的 os 后端是正常的）。
    if (reading.busy === null && cpu.backend === 'os' && os.platform() === 'linux') unavailable.cpu = 'no-source';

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
      // Only report what really is the machine's traffic (host netns, a
      // host /proc mount, or the user's command). Inside a bridge-networked
      // container nothing here carries the host's traffic: emit no net at all.
      if (net.scope === 'host') {
        const dt = prevNet ? (now - prevNet.t) / 1000 : 0;
        const p = prevNet?.bytes;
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
      } else if (net.scope === 'unknown' && net.source === 'none') {
        // /proc/net 被系统封锁（Android 对 Termux 隐藏）：拿不到吞吐量，改列网卡与地址。
        const ifaces = netInterfaces();
        if (ifaces.length) sample.netIfaces = ifaces;
        unavailable.net = 'no-permission';
      }
    }
    prevNet = { t: now, bytes: net };

    if (config.showTemperature) {
      const temps = await readTemps();
      sample.temp = temps.length ? summarizeTemps(temps) : null;
    }
    if (gpu) {
      const g = await gpu.read(now);
      if (g) sample.gpu = g;
    }
    if (battery) {
      const b = battery.get();
      if (b) sample.battery = b;
    }

    sample.sources = sources;
    if (Object.keys(unavailable).length) sample.unavailable = unavailable;
    return { sample };
  };

  return { sampleOnce };
}
