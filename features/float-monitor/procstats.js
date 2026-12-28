/**
 * Float Monitor —— /proc 真伪判定 + load / uptime 的替代读数。
 *
 * 有些环境会把 /proc 节点换成磁盘上的静态文件（Android Termux 的 PRoot-Distro 为让
 * top / htop 不报错，把 /proc/stat、/proc/loadavg、/proc/uptime、/proc/vmstat 绑定成写死
 * 的常量），而真文件又被系统权限封锁。真 /proc 节点一定在 procfs 上，所以用 statfs 的
 * 文件系统类型判定（PROC_SUPER_MAGIC）：假文件一律按「不可读」处理，调用方换别的来源
 * 或在界面上标注原因，绝不把常量当实时值展示。
 *
 *   procFileIsReal(path)   path 是否在真 procfs 上（结果缓存）
 *   readRealProc(path)     读真 procfs 文本；假文件 / 读不到 → null
 *   readLoadavg()          [1, 5, 15] 分钟负载；/proc/loadavg 不可信 → null
 *   readUptimeSec()        开机秒数 { sec, source }；/proc/uptime 不可信时由 /proc/self/stat 的
 *                          starttime（自开机起的滴答数）反推进程启动时刻 → 开机时刻（source 'self-stat'）
 *   createLoadEstimator()  用「忙碌核数」做 1 / 5 / 15 分钟指数平均，近似 load
 */
import { readFile, statfs } from 'node:fs/promises';

/** procfs 在 statfs 里的 f_type。 */
export const PROC_SUPER_MAGIC = 0x9fa0;
/** /proc 里以「时钟滴答」计的字段（如 starttime）每秒 100 滴答，主流 Linux 发行版一致。 */
const CLK_TCK = 100;

const realCache = new Map();

/** path 是否在真 procfs 上。不存在 / statfs 不可用按「不可用」处理；结果缓存。 */
export async function procFileIsReal(path) {
  const cached = realCache.get(path);
  if (cached !== undefined) return cached;
  let real = false;
  try {
    const s = await statfs(path);
    real = s.type === PROC_SUPER_MAGIC;
  } catch {
    real = false;
  }
  realCache.set(path, real);
  return real;
}

/** 读真 procfs 文本；假文件 / 读不到 → null。 */
export async function readRealProc(path) {
  if (!(await procFileIsReal(path))) return null;
  try {
    return await readFile(path, 'utf-8');
  } catch {
    return null;
  }
}

/** [1, 5, 15] 分钟负载；/proc/loadavg 不可信或格式异常 → null。 */
export async function readLoadavg() {
  const text = await readRealProc('/proc/loadavg');
  if (text === null) return null;
  const parts = text.trim().split(/\s+/).slice(0, 3).map(Number);
  return parts.length === 3 && parts.every(Number.isFinite) ? parts : null;
}

/** 开机秒数：{ sec, source }；source = 'proc'（真 /proc/uptime）| 'self-stat'（反推）；都没有 → { sec: null, source: 'none' }。 */
export async function readUptimeSec() {
  const text = await readRealProc('/proc/uptime');
  if (text !== null) {
    const v = Number(text.split(/\s+/)[0]);
    if (Number.isFinite(v) && v >= 0) return { sec: v, source: 'proc' };
  }
  const derived = await uptimeFromSelfStat();
  return derived === null ? { sec: null, source: 'none' } : { sec: derived, source: 'self-stat' };
}

/**
 * 由本进程的 starttime 反推开机时刻：starttime 是进程启动时「自开机起的滴答数」，
 * 而进程启动的墙钟时刻 = 现在 − process.uptime()，两者相减即开机墙钟。
 * /proc/self/* 是本进程自己的 procfs 节点，不会被整文件绑定替换。
 */
async function uptimeFromSelfStat() {
  try {
    const text = await readFile('/proc/self/stat', 'utf-8');
    const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/);
    const starttimeTicks = Number(fields[19]); // 第 22 字段（comm 之后的第 20 个）
    if (!Number.isFinite(starttimeTicks) || starttimeTicks < 0) return null;
    const startedAt = Date.now() - process.uptime() * 1000;
    const bootAt = startedAt - (starttimeTicks / CLK_TCK) * 1000;
    return Math.max(0, (Date.now() - bootAt) / 1000);
  } catch {
    return null;
  }
}

/**
 * 负载估算器：Linux 的 load 是「可运行 + 不可中断等待的任务数」的指数平均，这里以
 * 「忙碌核数 = 忙碌比例 × 核数」近似该数量，按 1 / 5 / 15 分钟时间常数做连续指数衰减。
 * 首次 update 直接以当前值起步；没有 CPU 读数时不更新、保留上次结果。
 */
export function createLoadEstimator() {
  const TAU_SEC = [60, 300, 900];
  let cur = null;
  let lastMs = null;
  return {
    update(busyFrac, cores, nowMs) {
      if (!Number.isFinite(busyFrac) || !Number.isFinite(cores) || cores <= 0) return cur;
      const n = Math.max(0, busyFrac) * cores;
      if (cur === null || lastMs === null) {
        cur = [n, n, n];
      } else {
        const dt = Math.min(Math.max((nowMs - lastMs) / 1000, 0), 120);
        cur = cur.map((v, i) => v + (n - v) * (1 - Math.exp(-dt / TAU_SEC[i])));
      }
      lastMs = nowMs;
      return cur;
    },
  };
}
