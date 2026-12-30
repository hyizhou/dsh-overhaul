/**
 * Float Monitor —— 运行环境档案。
 *
 * 先判定环境，再由档案给出每个指标的候选来源（有序清单）；清单内部仍按「读得到才算」逐个
 * 探测，全部不可用就不显示该指标。为 PRoot 写的那套（cpuidle、kgsl、thermal 高通映射、
 * termux-api、adb 流、伪造 /proc 的识别）只在 PRoot 档案下启用；普通 Linux 走原先的 x86
 * 路径（/proc/stat 即 os.cpus() 口径、i915、hwmon、/proc/net/dev），两者互不沾染。
 * 新环境 = PROFILES 加一条 + detectEnvironment 加一条判定，来源模块不用改。
 *
 * 档案字段（均为有序候选清单）：
 *   cpu      'procstat'（真 procfs 的 /proc/stat）| 'cpuidle'（sysfs 空闲计数）| 'os'（os.cpus()）
 *   gpu      'i915'（RC6 推算）| 'kgsl'（Adreno gpubusy）
 *   net      'adb'（常驻 adb shell 流）| 'host-proc'（挂载的宿主 /proc）| 'proc'（本地 /proc/net/dev）| 'command'
 *   battery  'termux-api'
 *   load     'adb' | 'procfs'（真 /proc/loadavg）| 'estimated'（按忙碌核数估算）| 'os'（os.loadavg()）
 *   uptime   'procfs'（真 /proc/uptime）| 'self-stat'（/proc/self/stat 反推）| 'os'（os.uptime()）
 *   device   'getprop'（Android 机型）| 'hostname'（主机名 · 内核）
 *
 * PRoot 的判定信号（命中任意一条）：
 *   - proot-distro 伪造 uname，release 形如 "6.17.0-PRoot-Distro"（os.release() 同步可得，最便宜）；
 *   - proot 的 loader 被映射进每个客户进程，/proc/self/maps 里有 libproot-loader / proot/helpers；
 *   - ptrace 模式下 tracer 就是 proot 进程；再兜底向上找父进程链。
 * Android 宿主的信号（不要求 PRoot）：ANDROID_ROOT 环境变量、/system/bin/getprop 存在。
 *
 * detectEnvironment(override) → Promise<{ id, label, evidence: string[] }>
 *   override 为 'auto'（探测）或某个档案 id（配置强制指定）。
 */
import * as os from 'node:os';
import { access, readFile } from 'node:fs/promises';

const readText = (path) => readFile(path, 'utf8').catch(() => '');

/** `/proc/<pid>/stat` 的父进程号：comm 可能含空格与括号，从最后一个 ')' 之后解析。 */
function ppidOf(statText) {
  const i = statText.lastIndexOf(')');
  if (i < 0) return 0;
  const ppid = Number(statText.slice(i + 2).split(' ')[1]);
  return Number.isInteger(ppid) && ppid > 0 ? ppid : 0;
}

/** 进程名：优先 comm，读不到时退回 stat 里括号内的名字。 */
async function commOf(pid) {
  const comm = (await readText(`/proc/${pid}/comm`)).trim();
  if (comm) return comm;
  const m = /^\d+ \((.*)\)/.exec(await readText(`/proc/${pid}/stat`));
  return m ? m[1] : '';
}

/** PRoot 的痕迹，按开销从小到大。 */
async function prootEvidence() {
  const hits = [];
  if (/proot/i.test(os.release())) hits.push(`uname release "${os.release()}"`);
  const mapped = /\/[^\s]*proot[^\s]*/i.exec(await readText('/proc/self/maps'));
  if (mapped) hits.push(`映射了 ${mapped[0].split('/').pop()}`);
  const tracer = Number(/^TracerPid:\s+(\d+)/m.exec(await readText('/proc/self/status'))?.[1] ?? 0);
  if (tracer > 0 && /^proot/i.test(await commOf(tracer))) hits.push(`tracer 是 proot(${tracer})`);
  if (!hits.length) {
    let pid = ppidOf(await readText('/proc/self/stat'));
    for (let i = 0; pid > 0 && i < 16; i++) {
      if (/^proot/i.test(await commOf(pid))) {
        hits.push(`父进程 ${pid} 是 proot`);
        break;
      }
      pid = ppidOf(await readText(`/proc/${pid}/stat`));
    }
  }
  return hits;
}

/** Android 宿主的痕迹（原生 Termux 与 PRoot 都有）。 */
async function androidEvidence() {
  const hits = [];
  if (process.env.ANDROID_ROOT) hits.push(`ANDROID_ROOT=${process.env.ANDROID_ROOT}`);
  try {
    await access('/system/bin/getprop');
    hits.push('/system/bin/getprop 存在');
  } catch {
    /* 非 Android */
  }
  return hits;
}

/** 没有 /proc 与 sysfs 的平台：只有 Node 自带的 os 模块可用。 */
const OS_ONLY = {
  cpu: ['os'], gpu: [], net: [], battery: [], load: ['os'], uptime: ['os'], device: 'hostname',
};

export const PROFILES = {
  /** Termux 的 proot-distro 容器：/proc/stat、loadavg、uptime 是静态假文件，/proc/net 与 power_supply 被封锁。 */
  proot: {
    label: 'PRoot 容器（Termux / Android）',
    cpu: ['cpuidle', 'os'],
    gpu: ['kgsl', 'i915'],
    net: ['adb', 'host-proc', 'proc', 'command'],
    battery: ['termux-api'],
    load: ['adb', 'procfs', 'estimated'],
    uptime: ['procfs', 'self-stat'],
    device: 'getprop',
  },
  /** 原生 Termux（无 PRoot）：/proc 是真的，但 /proc/net、power_supply 同样对应用封锁。 */
  android: {
    label: 'Android（Termux 原生）',
    cpu: ['procstat', 'cpuidle', 'os'],
    gpu: ['kgsl', 'i915'],
    net: ['adb', 'host-proc', 'proc', 'command'],
    battery: ['termux-api'],
    load: ['adb', 'procfs', 'estimated'],
    uptime: ['procfs', 'self-stat'],
    device: 'getprop',
  },
  /** 普通 Linux（x86 / 服务器 / 原生 ARM）：原先的路径，不带任何 Android 相关来源。 */
  linux: {
    label: 'Linux',
    cpu: ['procstat', 'os'],
    gpu: ['i915'],
    net: ['host-proc', 'proc', 'command'],
    battery: [],
    load: ['procfs', 'os'],
    uptime: ['procfs', 'os'],
    device: 'hostname',
  },
  windows: { label: 'Windows', ...OS_ONLY },
  darwin: { label: 'macOS', ...OS_ONLY },
  other: { label: '其它', ...OS_ONLY },
};

export const ENVIRONMENT_IDS = ['auto', ...Object.keys(PROFILES)];

/**
 * 判定运行环境。override = 'auto' 时探测；否则必须是 PROFILES 里的一个 id。
 * 返回 evidence 供排查（命中的信号）。
 */
export async function detectEnvironment(override = 'auto') {
  if (override && override !== 'auto') {
    if (!PROFILES[override]) throw new Error(`unknown environment profile: ${override}`);
    return { id: override, label: PROFILES[override].label, profile: PROFILES[override], evidence: ['配置指定'] };
  }
  const platform = os.platform();
  if (platform !== 'linux') {
    const id = PROFILES[platform] ? platform : 'other';
    return { id, label: PROFILES[id].label, profile: PROFILES[id], evidence: [`${platform} ${os.release()}`] };
  }
  const proot = await prootEvidence();
  if (proot.length) return { id: 'proot', label: PROFILES.proot.label, profile: PROFILES.proot, evidence: proot };
  const android = await androidEvidence();
  if (android.length) return { id: 'android', label: PROFILES.android.label, profile: PROFILES.android, evidence: android };
  return { id: 'linux', label: PROFILES.linux.label, profile: PROFILES.linux, evidence: [] };
}

/** 测试辅助。 */
export const __testing = { ppidOf, prootEvidence, androidEvidence };
