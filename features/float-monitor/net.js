/**
 * Float Monitor —— 网络读数：从宿主机 /proc（或本容器 /proc）读网口字节计数。
 * 由 sampler.js 调用；只负责「读数」。
 */
import { access, readFile, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as os from 'node:os';

export { netBytes };

const execFileAsync = promisify(execFile);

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
//   2. 两处都被封锁（Android 对 Termux 隐藏 /proc/net）时，若用户配置了
//      networkCommand，就用它的输出（须为 /proc/net/dev 格式，如 `su -c cat /proc/net/dev`）；
//   3. 读不到就干脆不输出 net——一个看似合理、实则只是容器自身几十 KB/s
//      的数字，比没有数字更误导；
//   4. 汇总时剔除 lo，并在有物理网卡时只累加物理网卡：docker0 / veth / br- /
//      bond / tun 这类虚拟设备上的流量是物理网口流量的「影子」，一起加会翻倍。

/** Well-known read-only mounts of the host's /proc inside a container. */
const HOST_PROC_CANDIDATES = ['/host/proc', '/hostproc'];

/** Interface names that merely mirror traffic already counted on a real NIC
 *  (bridges, veth, bonds, tunnels, container end-points …). Used only when
 *  sysfs cannot tell, i.e. for interfaces read from a host /proc mount or via adb.
 *  Android adds p2p / wifi-aware (virtual wi-fi) and rmnet_ipa / r_rmnet_* (the
 *  IPA-offload mirrors of rmnet_data*). */
const VIRTUAL_IFACE =
  /^(?:lo|br|docker|veth|virbr|vmbr|vmnet|vmenet|lxc|lxdbr|flannel|weave|cbr|cni|podman|nerdctl|kube|cali|bond|tun|tap|vti|gre|gretap|erspan|ip_|ip6|sit|isatap|tunl|vxlan|geneve|ovs|datapath|wireguard|wg|wtunnel|tailscale|zerotier|zt|dummy|ifb|nlmon|teql|fwbr|fwpr|fwln|macvtap|macvlan|vcan|vnet|p2p|wifi-aware|rmnet_ipa|r_rmnet_)/;
/** Names that are real NICs when sysfs is not reachable (adb source): Ethernet,
 *  Wi-Fi, and the rmnet_data* mobile-data interfaces. */
const PHYSICAL_IFACE = /^(?:eth|en|wlan|wl|rmnet_data|rmnet_usb|usb\d|lan)/;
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
 *   source: 'host-proc' | 'proc' | 'command' | 'netinterfaces' | 'none'
 *   scope:  'host' | 'container' | 'unsupported' | 'unknown'
 * `state` caches facts that cannot change while the process lives.
 * config.backends 限定了可用的来源（由环境档案给出，见 env.js），缺省全部。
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
  const allowed = new Set(config.backends ?? ['host-proc', 'proc', 'command']);
  if (allowed.has('host-proc') && state.hostProc === undefined) {
    state.hostProc = await resolveHostProc(config.hostProcPath);
  }

  let text = null;
  let source = 'none';
  if (allowed.has('host-proc') && state.hostProc) {
    try {
      text = await readFile(`${state.hostProc}/1/net/dev`, 'utf-8');
      source = 'host-proc';
    } catch {
      text = null; // mount vanished or unreadable → local view
    }
  }
  if (text === null && allowed.has('proc')) {
    try {
      text = await readFile('/proc/net/dev', 'utf-8');
      source = 'proc';
    } catch {
      text = null;
    }
  }
  // 最后手段：用户配置的命令。失败后一分钟内不再重试，避免每个采样周期都起一个进程。
  if (text === null && allowed.has('command') && config.networkCommand && Date.now() >= (state.cmdRetryAt ?? 0)) {
    try {
      const { stdout } = await execFileAsync('/bin/sh', ['-c', config.networkCommand], {
        timeout: 3000,
        maxBuffer: 256 * 1024,
      });
      text = stdout;
      source = 'command';
    } catch {
      state.cmdRetryAt = Date.now() + 60_000;
    }
  }
  if (text === null) return empty('unknown', 'none');
  return summarizeNetDev(text, source);
}

/**
 * /proc/net/dev 文本 → 一份网络读数（见 netBytes 的返回形状）。host-proc、用户命令与
 * adb shell 读到的都是宿主机视角，只有本容器 /proc 才需要判定命名空间。
 */
export async function summarizeNetDev(text, source) {
  const all = parseNetDev(text);
  const empty = (scope) => ({ rx: 0, tx: 0, ifaces: new Map(), countedKey: '', scope, source });
  if (all.size === 0) return empty('unknown');
  for (const name of physicalCache.keys()) if (!all.has(name)) physicalCache.delete(name);

  // Prefer real NICs. A host whose uplinks are all virtual (tunnel-only box,
  // a container) keeps the previous "everything but loopback" behaviour.
  // The adb source cannot probe this container's sysfs: decide by name.
  const byName = source === 'adb';
  const physical = [];
  for (const name of all.keys()) {
    if (name === 'lo') continue;
    const p = byName ? PHYSICAL_IFACE.test(name) && !VIRTUAL_IFACE.test(name) && !VLAN_IFACE.test(name) : await isPhysicalIface(name);
    if (p) physical.push(name);
  }
  const counted = physical.length ? physical : [...all.keys()].filter((n) => n !== 'lo');

  const r = { rx: 0, tx: 0, ifaces: new Map(), countedKey: counted.join('\n'), source, scope: 'host' };
  for (const name of counted) {
    const c = all.get(name);
    r.ifaces.set(name, c);
    r.rx += c.rx;
    r.tx += c.tx;
  }
  // host-proc、用户命令与 adb 读到的都是宿主机视角；只有本容器 /proc 才需要判定命名空间。
  if (source !== 'host-proc' && source !== 'command' && source !== 'adb') {
    if (state.scope === undefined) {
      state.scope = (await inContainer()) && (await netnsRestricted()) ? 'container' : 'host';
    }
    r.scope = state.scope;
  }
  return r;
}
