/**
 * Float Monitor —— Host 功能点（原 @local/dsh-float-monitor）。
 *
 * 按 sampleIntervalMs 采样 DSH Host 所在机器的系统资源
 * （CPU、内存、磁盘、网络、负载、开机时长、温度传感器），并通过 DSH web 服务器的
 * 匿名路由暴露最新快照与历史环形缓冲：
 *
 *   GET /api/float-monitor/snapshot
 *
 * Client 半体（client.js）轮询该路由并渲染半透明可拖拽胶囊浮窗。
 */

import { access, readFile, readdir, statfs } from 'node:fs/promises';
import * as os from 'node:os';

const API_PATH = '/api/float-monitor/snapshot';

const DEFAULTS = {
  sampleIntervalMs: 2000,
  historyPoints: 90,
  showDisk: true,
  showNetwork: true,
  showTemperature: true,
  showGpu: true,
  /** 宿主机 /proc 在容器内的只读挂载点；'' = 自动探测 /host/proc、/hostproc。 */
  hostProcPath: '',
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

      if (src.sampleIntervalMs !== undefined) {
        const v = Number(src.sampleIntervalMs);
        if (!Number.isFinite(v) || v < 500) {
          issues.push({ path: ['sampleIntervalMs'], message: 'must be a number ≥ 500' });
        } else {
          config.sampleIntervalMs = Math.floor(v);
        }
      }
      if (src.historyPoints !== undefined) {
        const v = Number(src.historyPoints);
        if (!Number.isFinite(v) || v < 8 || v > 720) {
          issues.push({ path: ['historyPoints'], message: 'must be a number between 8 and 720' });
        } else {
          config.historyPoints = Math.floor(v);
        }
      }
      if (src.showDisk !== undefined && typeof src.showDisk !== 'boolean') {
        issues.push({ path: ['showDisk'], message: 'must be a boolean' });
      } else {
        config.showDisk = src.showDisk !== false;
      }
      if (src.showNetwork !== undefined && typeof src.showNetwork !== 'boolean') {
        issues.push({ path: ['showNetwork'], message: 'must be a boolean' });
      } else {
        config.showNetwork = src.showNetwork !== false;
      }
      if (src.showTemperature !== undefined && typeof src.showTemperature !== 'boolean') {
        issues.push({ path: ['showTemperature'], message: 'must be a boolean' });
      } else {
        config.showTemperature = src.showTemperature !== false;
      }
      if (src.showGpu !== undefined && typeof src.showGpu !== 'boolean') {
        issues.push({ path: ['showGpu'], message: 'must be a boolean' });
      } else {
        config.showGpu = src.showGpu !== false;
      }
      if (src.hostProcPath !== undefined) {
        if (typeof src.hostProcPath !== 'string') {
          issues.push({ path: ['hostProcPath'], message: 'must be a string' });
        } else {
          const v = src.hostProcPath.trim().replace(/\/+$/, '');
          if (v && !v.startsWith('/')) {
            issues.push({ path: ['hostProcPath'], message: 'must be an absolute path' });
          } else {
            config.hostProcPath = v;
          }
        }
      }
      return issues.length ? { issues } : { value: config };
    },
  },
};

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

// ── 网络 ────────────────────────────────────────────────────────────────
//
// CPU / 内存 / 磁盘 / 温度读的是 /proc/stat、/proc/meminfo 这类文件，在 Docker
// 容器里看到的仍是宿主机全局值；网络命名空间却是对每个容器独立的——容器内的
// /proc/net/dev 只有它自己的 lo 和 veth（eth0），宿主机物理网口上的流量根本
// 不经过这里。于是出现「下载再猛，浮窗网速也只有几十 KB/s」。
//
// 应对：
//   1. 若容器内挂了宿主机 /proc 的只读副本（hostProcPath，或默认探测
//      /host/proc、/hostproc），就从那里读宿主机网口计数；
//   2. 读不到就干脆不输出 net——一个看似合理、实则只是容器自身几十 KB/s
//      的数字，比没有数字更误导；
//   3. 汇总时剔除 lo，并在有物理网卡时只累加物理网卡：docker0 / veth / br- /
//      bond / tun 这类虚拟设备上的流量是物理网口流量的「影子」，一起加会翻倍。

/** Well-known read-only mounts of the host's /proc inside a container. */
const HOST_PROC_CANDIDATES = ['/host/proc', '/hostproc'];

/** Interface names that merely mirror traffic already counted on a real NIC
 *  (bridges, veth, bonds, tunnels, container end-points …). Used only when
 *  sysfs cannot tell, i.e. for interfaces read from a host /proc mount. */
const VIRTUAL_IFACE =
  /^(?:lo|br|docker|veth|virbr|vmbr|vmnet|vmenet|lxc|lxdbr|flannel|weave|cbr|cni|podman|nerdctl|kube|cali|bond|tun|tap|vti|gre|gretap|erspan|ip6|sit|isatap|vxlan|geneve|ovs|datapath|wireguard|wg|wtunnel|tailscale|zerotier|zt|dummy|ifb|nlmon|teql|fwbr|fwpr|fwln|macvtap|macvlan|vcan|vnet)/;
/** VLAN sub-interface (`eth0.100`): same wire traffic as its parent. */
const VLAN_IFACE = /\.\d+$/;

/** iface name → physical? Entries for vanished names are dropped so a reused
 *  name gets re-checked. */
const physicalCache = new Map();

/** Real hardware NIC? sysfs knows when the interface lives in *this* netns:
 *  `/sys/class/net/<name>/device` exists only for real devices (PCI/USB/…),
 *  never for veth / bridge / bond / tun. Interfaces from a host /proc mount
 *  are invisible to this container's sysfs, so fall back to the name. */
async function isPhysicalIface(name) {
  const cached = physicalCache.get(name);
  if (cached !== undefined) return cached;
  let physical;
  try {
    await access(`/sys/class/net/${name}/device`);
    physical = true;
  } catch {
    let local = false;
    try {
      await access(`/sys/class/net/${name}`);
      local = true;
    } catch {
      /* not in this netns → came from the host /proc mount */
    }
    physical = !local && !VIRTUAL_IFACE.test(name) && !VLAN_IFACE.test(name);
  }
  physicalCache.set(name, physical);
  return physical;
}

/** Best effort: is this process running inside a container (Docker/Podman/LXC…)? */
async function inContainer() {
  if (process.env.container) return true;
  for (const marker of ['/.dockerenv', '/run/.containerenv']) {
    try {
      await access(marker);
      return true;
    } catch {
      /* next marker */
    }
  }
  if (/^[0-9a-f]{12}$/.test(os.hostname())) return true; // Docker's default hostname
  try {
    const text =
      (await readFile('/proc/1/cgroup', 'utf-8')) + '\n' + (await readFile('/proc/self/mountinfo', 'utf-8'));
    return /docker|containerd|podman|libpod|lxc|kubepods|cri-o|systemd-nspawn/i.test(text);
  } catch {
    return false;
  }
}

/** Does this netns show any real NIC? A bridge-networked container only has
 *  lo + a veth, so nothing here carries the host's traffic. */
async function netnsRestricted() {
  let names;
  try {
    names = await readdir('/sys/class/net');
  } catch {
    return false;
  }
  for (const name of names) {
    if (name === 'lo') continue;
    try {
      await access(`/sys/class/net/${name}/device`);
      return false;
    } catch {
      /* virtual interface, keep looking */
    }
  }
  return true;
}

/** Find the host's /proc mount: configured path first, then well-known ones.
 *  Probe `<root>/1/net/dev` — PID 1 of the host's procfs is the host init in
 *  the root netns. `<root>/net/dev` would NOT do: /proc/net is a symlink to
 *  self/net, and `self` is *this* process, i.e. the container's own netns —
 *  the very thing being worked around. */
async function resolveHostProc(configured) {
  const roots = configured ? [configured, ...HOST_PROC_CANDIDATES] : HOST_PROC_CANDIDATES;
  for (const root of roots) {
    try {
      await access(`${root}/1/net/dev`);
      return root;
    } catch {
      /* next candidate */
    }
  }
  return null;
}

/** /proc/net/dev → Map<iface, { rx, tx }> in bytes. */
function parseNetDev(text) {
  const ifaces = new Map();
  for (const line of text.split('\n').slice(1)) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const name = line.slice(0, idx).trim();
    const fields = line.slice(idx + 1).trim().split(/\s+/).map(Number);
    if (!name || fields.length < 10 || fields.some((n) => !Number.isFinite(n))) continue;
    ifaces.set(name, { rx: fields[0], tx: fields[8] });
  }
  return ifaces;
}

/**
 * One network reading: headline RX/TX byte counters (sum of the counted
 * interfaces), those interfaces' own counters, and where the numbers come from.
 *   source: 'host-proc' | 'proc' | 'netinterfaces' | 'none'
 *   scope:  'host' | 'container' | 'unsupported' | 'unknown'
 * `state` caches facts that cannot change while the process lives.
 */
async function netBytes(config, state) {
  const empty = (scope, source) => ({ rx: 0, tx: 0, ifaces: new Map(), countedKey: '', scope, source });
  if (os.platform() !== 'linux') {
    // Node's os.networkInterfaces() carries no byte counters; this stays 0.
    const r = empty('unsupported', 'netinterfaces');
    for (const list of Object.values(os.networkInterfaces())) {
      for (const iface of list) {
        if (iface.internal) continue;
        r.rx += iface.rx_bytes ?? 0;
        r.tx += iface.tx_bytes ?? 0;
      }
    }
    return r;
  }
  if (state.hostProc === undefined) state.hostProc = await resolveHostProc(config.hostProcPath);

  let text = null;
  let source = 'none';
  if (state.hostProc) {
    try {
      text = await readFile(`${state.hostProc}/1/net/dev`, 'utf-8');
      source = 'host-proc';
    } catch {
      text = null; // mount vanished or unreadable → local view
    }
  }
  if (text === null) {
    try {
      text = await readFile('/proc/net/dev', 'utf-8');
      source = 'proc';
    } catch {
      return empty('unknown', 'none');
    }
  }

  const all = parseNetDev(text);
  if (all.size === 0) return empty('unknown', source);
  for (const name of physicalCache.keys()) if (!all.has(name)) physicalCache.delete(name);

  // Prefer real NICs. A host whose uplinks are all virtual (tunnel-only box,
  // a container) keeps the previous "everything but loopback" behaviour.
  const physical = [];
  for (const name of all.keys()) {
    if (name !== 'lo' && (await isPhysicalIface(name))) physical.push(name);
  }
  const counted = physical.length ? physical : [...all.keys()].filter((n) => n !== 'lo');

  const r = { rx: 0, tx: 0, ifaces: new Map(), countedKey: counted.join('\n'), source, scope: 'host' };
  for (const name of counted) {
    const c = all.get(name);
    r.ifaces.set(name, c);
    r.rx += c.rx;
    r.tx += c.tx;
  }
  if (source !== 'host-proc') {
    if (state.scope === undefined) {
      state.scope = (await inContainer()) && (await netnsRestricted()) ? 'container' : 'host';
    }
    r.scope = state.scope;
  }
  return r;
}

// ── GPU（i915）──────────────────────────────────────────────────────────
//
// Intel 核显（i915 驱动）在 /sys/class/drm/cardN/gt/gtN/ 下暴露全局读数：
//   rc6_residency_ms   GPU RC6 休眠驻留时长——「占用率 = 1 − Δ休眠/Δ墙钟」
//                      是推算值：重负载和空闲两端基本准，轻负载因休眠切换
//                      开销偏高；这是本部署（无 debugfs、PID 隔离使 fdinfo
//                      只见容器进程）里唯一可得的整机占用信号。
//   rps_cur/act_freq_mhz  当前请求/实际频率——寄存器直接读数，无推算。
// 只支持 i915；amdgpu（gpu_busy_percent）与 NVIDIA 另是接口，未实现。

/** Find the first i915 card's first GT once; GPUs do not hot-plug here. */
async function probeI915(state) {
  if (state.probed) return state.card;
  state.probed = true;
  if (os.platform() !== 'linux') return null;
  try {
    for (const card of (await readdir('/sys/class/drm')).filter((c) => /^card\d+$/.test(c)).sort()) {
      let gts = [];
      try {
        gts = (await readdir(`/sys/class/drm/${card}/gt`)).filter((g) => /^gt\d+$/.test(g)).sort();
      } catch {
        continue; // not an i915 card (no gt/), e.g. amdgpu or simpledrm
      }
      for (const g of gts) {
        const gt = `/sys/class/drm/${card}/gt/${g}`;
        if (Number.isFinite(Number(await readTrim(`${gt}/rc6_residency_ms`)))) {
          state.card = gt;
          return gt;
        }
      }
    }
  } catch {
    /* no /sys/class/drm */
  }
  return null;
}

/** 传感器合理性窗口（°C）：0 读数多来自未启用的输入，一并丢弃。 */
const TEMP_MIN = -20;
const TEMP_MAX = 200;

/** 常见芯片名 → 紧凑展示名（读数无 label 时兜底）。 */
const TEMP_CHIP_NAMES = {
  coretemp: 'CPU',
  k10temp: 'CPU',
  zenpower: 'CPU',
  nvme: 'NVMe',
  drivetemp: 'Disk',
  spd5118: 'DIMM',
  acpitz: 'ACPI',
};

/** Read a sysfs file and trim it; missing files yield null. */
async function readTrim(path) {
  try {
    return (await readFile(path, 'utf-8')).trim();
  } catch {
    return null;
  }
}

/** Normalize one hwmon/thermal reading into a compact sensor record. */
function tempSensor(chip, label, value) {
  const l = (label ?? '').trim();
  let kind = null;
  if (/coretemp|k10temp|zenpower/i.test(chip)) {
    if (/^(package|tdie|tctl)/i.test(l)) kind = 'cpu';
    else if (/^core \d+/i.test(l)) kind = 'cpu_core';
  } else if (/nvme|drivetemp/i.test(chip)) {
    kind = 'disk';
  }
  let name = l;
  if (/^package/i.test(name)) name = 'Package';
  else if (!name || /^(composite|edge)$/i.test(name)) {
    name = TEMP_CHIP_NAMES[chip.toLowerCase()] ?? (/^iwlwifi/.test(chip) ? 'WiFi' : chip);
  }
  return { label: name, value: Math.round(value * 10) / 10, kind };
}

/**
 * Read every temperature sensor (°C) from Linux hwmon, falling back to
 * thermal_zone when no hwmon is exposed (e.g. some containers). Returns
 * [] on non-Linux or when nothing readable exists.
 */
async function readTemps() {
  if (os.platform() !== 'linux') return [];
  const sensors = [];
  let hwmons = [];
  try {
    hwmons = await readdir('/sys/class/hwmon');
  } catch {
    /* fall through to thermal_zone */
  }
  for (const hw of hwmons) {
    const base = `/sys/class/hwmon/${hw}`;
    const chip = (await readTrim(`${base}/name`)) ?? hw;
    let files = [];
    try {
      files = await readdir(base);
    } catch {
      continue;
    }
    for (const f of files) {
      const m = /^temp(\d+)_input$/.exec(f);
      if (!m) continue;
      const value = Number((await readTrim(`${base}/${f}`)) ?? NaN) / 1000;
      if (!Number.isFinite(value) || value <= 0 || value < TEMP_MIN || value > TEMP_MAX) continue;
      sensors.push(tempSensor(chip, await readTrim(`${base}/temp${m[1]}_label`), value));
    }
  }
  if (!sensors.length) {
    let zones = [];
    try {
      zones = await readdir('/sys/class/thermal');
    } catch {
      return [];
    }
    for (const z of zones) {
      if (!/^thermal_zone\d+$/.test(z)) continue;
      const base = `/sys/class/thermal/${z}`;
      const chip = (await readTrim(`${base}/type`)) ?? z;
      const value = Number((await readTrim(`${base}/temp`)) ?? NaN) / 1000;
      if (!Number.isFinite(value) || value <= 0 || value < TEMP_MIN || value > TEMP_MAX) continue;
      sensors.push(tempSensor(chip, '', value));
    }
  }
  return sensors;
}

/** Headline CPU/disk readings plus the full sensor list, per-core included,
 *  ordered CPU → cores → disks → everything else. The sensor the headline
 *  comes from is flagged so the UI need not print it twice. */
function summarizeTemps(sensors) {
  const hottest = (kind) => {
    let pick = null;
    for (const s of sensors) if (s.kind === kind && (!pick || s.value > pick.value)) pick = s;
    return pick;
  };
  const cpu = hottest('cpu') ?? hottest('cpu_core');
  const disk = hottest('disk');
  const rank = (s) => (s === cpu ? 0 : s.kind === 'cpu_core' ? 1 : s.kind === 'disk' ? 2 : 3);
  return {
    cpu: cpu?.value ?? null,
    disk: disk?.value ?? null,
    max: Math.max(...sensors.map((s) => s.value)),
    sensors: [...sensors]
      .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'en', { numeric: true }))
      .slice(0, 128)
      .map((s) => ({ ...s, headline: s === cpu })),
  };
}

/**
 * 插件入口（子路径插件 dsh-overhaul/float-monitor）。
 * config 由本行 Config 校验解析：
 * { sampleIntervalMs, historyPoints, showDisk, showNetwork, showTemperature, showGpu, hostProcPath }
 */
export function apply(ctx, config) {
  let prev = null;
  /** Cached network facts (host /proc mount, container scope). */
  const netState = {};
  /** Cached GPU sysfs path. */
  const gpuState = { probed: false, card: null };
  /** @type {{t:number,cpu:number|null,mem:number}[]} */
  const history = [];
  let latest = null;

  const pushHistory = (s) => {
    history.push({ t: s.t, cpu: s.cpu, mem: s.mem.percent });
    const cap = config.historyPoints;
    if (history.length > cap) history.splice(0, history.length - cap);
  };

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
    const net = await netBytes(config, netState);
    const sample = {
      t: now,
      cpu,
      cpuCores: cpus,
      mem,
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
    return { sample, cpuTimes: c, netBytes: net, rc6Ms };
  };

  const tick = async () => {
    try {
      const next = await sampleOnce();
      prev = next;
      latest = next.sample;
      pushHistory(latest);
    } catch {
      /* keep the last good sample on transient errors */
    }
  };

  ctx.effect(
    () => {
      void tick();
      const timer = setInterval(() => void tick(), config.sampleIntervalMs);
      return () => clearInterval(timer);
    },
    'dsh-overhaul/float-monitor: sampling loop',
  );

  // 通过 DSH web 服务器暴露快照。无 webServer（headless profile）时保持惰性。
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          auth: 'anonymous',
          handler(request, response) {
            if (request.method !== 'GET' && request.method !== 'HEAD') {
              response.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
              response.end();
              return;
            }
            response.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            });
            if (request.method === 'HEAD') {
              response.end();
              return;
            }
            response.end(
              JSON.stringify({
                ok: true,
                t: latest?.t ?? null,
                sample: latest,
                history,
              }),
            );
          },
        }),
      'dsh-overhaul/float-monitor: snapshot route',
    );
  });
}
