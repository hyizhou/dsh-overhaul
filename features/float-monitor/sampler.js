/**
 * Float Monitor —— 采样编排：把各读数来源拼成一个快照。
 *
 * CPU（cpu.js）、GPU（gpu.js）、温度（sensors.js）、网络（net.js）、电量（battery.js）、
 * load / uptime（procstats.js）各自按后端自动选择；Android 上若 adb 已连接（adb.js），
 * 网速、负载、电量 / 功率、GPU 频率优先取那条常驻流的 1 秒读数。这里只负责拼装快照与
 * 标注来源。采样节奏、历史落盘与 HTTP 路由见 host.js / history-store.js。
 *
 * createSampler(config) → { sampleOnce, start, stop }
 *   sampleOnce(): Promise<{ sample }>；start / stop 管理 adb 流的生命周期（无 adb 时为空操作）。
 *
 * 快照字段（可选字段只在有内容时出现）：
 *   t, cpu（% | null）, cpuCores, cpuClusters?（cpuidle 后端且多簇时）, mem, swap?, disk?,
 *   net?（有吞吐时）, temp?, gpu?, battery?,
 *   load（[1, 5, 15] | null）, loadEstimated?, uptimeSec（秒 | null）, hostname, platform, arch,
 *   device?（Android：{ name, android, soc }，来自 getprop）,
 *   sources { cpu, gpu?, load?, uptime? }, unavailable { cpu? }（原因码，供排查）
 */
import { readFile, statfs } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import * as os from 'node:os';
import { createCpuSource } from './cpu.js';
import { createGpuSource } from './gpu.js';
import { createBatterySource } from './battery.js';
import { createAdbSource } from './adb.js';
import { netBytes, summarizeNetDev } from './net.js';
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
    const constM = text.match(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm'));
    return constM ? Number(constM[1]) * 1024 : NaN;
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

const GETPROP = '/system/bin/getprop';
const prop = (key) => new Promise((resolve) => {
  execFile(GETPROP, [key], { timeout: 3000 }, (error, stdout) => resolve(error ? '' : String(stdout).trim()));
});

/** Android 机型信息（getprop 对普通应用放行，不需要 adb）；非 Android → null。 */
async function readDeviceInfo() {
  try {
    await statfs(GETPROP);
  } catch {
    return null;
  }
  const [market, model, brand, android, soc] = await Promise.all([
    prop('ro.product.marketname'),
    prop('ro.product.model'),
    prop('ro.product.brand'),
    prop('ro.build.version.release'),
    prop('ro.soc.model'),
  ]);
  const name = market || [brand, model].filter(Boolean).join(' ');
  if (!name) return null;
  return { name, android: android || null, soc: soc || null };
}

/**
 * 建一个采样器。config 为本行 Config 校验后的配置
 * （showSwap / showDisk / showNetwork / showTemperature / showGpu / showBattery /
 *   hostProcPath / networkCommand / adbEnabled / adbAddress）。
 */
export function createSampler(config) {
  const cpu = createCpuSource();
  const gpu = config.showGpu ? createGpuSource() : null;
  const battery = config.showBattery ? createBatterySource() : null;
  const adb = config.adbEnabled ? createAdbSource({ address: config.adbAddress }) : null;
  const loadEstimator = createLoadEstimator();
  /** Cached network facts (host /proc mount, container scope). */
  const netState = {};
  let prevNet = null;
  /** 机型信息，第一次需要时读一次。 */
  let devicePromise = null;

  /** One full sample of host resources. */
  const sampleOnce = async () => {
    const now = Date.now();
    // 电量读取是异步的 binder 调用，发起后不等它，读上一次的缓存。
    if (battery) void battery.poll(now);
    const reading = await cpu.read(now);
    // adb 流最近 5 秒内的记录；没有则为 null，各项退回各自的读取路径。
    const a = adb?.get() ?? null;

    // load：adb 真值 → 真 /proc/loadavg → 按 CPU 忙碌核数估算 → 非 Linux 退回 os。
    let load = a?.load ?? (await readLoadavg());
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
    const net = a?.netText ? await summarizeNetDev(a.netText, 'adb') : await netBytes(config, netState);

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
    sources.load = a?.load ? 'adb' : loadEstimated ? 'estimated' : load === null ? 'none' : 'proc';
    sources.uptime = uptime.source === 'none' ? (uptimeSec === null ? 'none' : 'os') : uptime.source;
    /** 原因码：cpu = 'no-source'。 */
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
      // Only report what really is the machine's traffic (host netns, adb,
      // a host /proc mount, or the user's command). Where none of them is
      // readable — a bridge-networked container, Android without adb —
      // emit no net at all and the UI drops the row: a rate that only looks
      // plausible is worse than no rate.
      if (net.scope === 'host') {
        const dt = prevNet ? (now - prevNet.t) / 1000 : 0;
        const p = prevNet?.bytes;
        // 来源切换（如 adb 流刚起来）时计数不可比：这一拍不报速率。
        const comparable = !!p && p.countedKey === net.countedKey && p.source === net.source;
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
    prevNet = { t: now, bytes: net, source: net.source };

    if (config.showTemperature) {
      const temps = await readTemps();
      sample.temp = temps.length ? summarizeTemps(temps) : null;
    }
    if (gpu) {
      // adb 流在读 gpubusy（读即清零）时，本地不再读，避免两个读者互相切短窗口。
      const g = a?.gpu ? { busy: a.gpu.busy, curMhz: null, maxMhz: null, actMhz: a.gpu.freqMhz, name: gpu.name, memBytes: a.gpu.memBytes } : await gpu.read(now);
      if (g) sample.gpu = g;
    }
    if (a?.battery) {
      sample.battery = a.battery;
    } else if (battery) {
      const b = battery.get();
      if (b) sample.battery = b;
    }
    if (!devicePromise) devicePromise = readDeviceInfo();
    const device = await devicePromise;
    if (device) sample.device = device;

    sample.sources = sources;
    if (Object.keys(unavailable).length) sample.unavailable = unavailable;
    return { sample };
  };

  return {
    sampleOnce,
    /** 启动 adb 流（不可用时为空操作）；由 host.js 在采样循环的 effect 里调用。 */
    async start() {
      if (adb) await adb.start();
    },
    /** 停止 adb 流并清理定时器。 */
    stop() {
      adb?.stop();
    },
  };
}
