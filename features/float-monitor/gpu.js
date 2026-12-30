/**
 * Float Monitor —— GPU 占用：按驱动后端自动选择。
 *
 *   i915  Intel 核显：/sys/class/drm/cardN/gt/gtN/ 下的全局读数。
 *         rc6_residency_ms 是 RC6 休眠驻留时长，「占用率 = 1 − Δ休眠 / Δ墙钟」是推算值：
 *         重负载和空闲两端基本准，轻负载因休眠切换开销偏高；频率为寄存器直接读数。
 *   kgsl  高通 Adreno（Android）：/sys/class/kgsl/kgsl-3d0/gpubusy 返回「自上次读取以来」
 *         的 busy total（毫秒），读即清零——按采样间隔轮询，窗口即采样间隔；GPU 休眠时
 *         为 "0 0"，按 0% 计。型号取 gpu_model（Adreno730v3 → Adreno 730）。频率 / 显存
 *         节点被系统权限封锁，不提供。
 *   none   两者都不可读 → read() 返回 null，快照不带 gpu 字段，UI 自动隐藏。
 *
 * 都是 sysfs 全局属性：容器内读到的就是宿主机 GPU。GPU 不会热插拔，探测一次即可。
 *
 * createGpuSource({ backends }) → { backend, name, init, read(nowMs) }
 *   read → { busy: number|null, curMhz, maxMhz, actMhz, name: string|null } | null
 */
import * as os from 'node:os';
import { readFile, readdir } from 'node:fs/promises';

const KGSL_DIR = '/sys/class/kgsl/kgsl-3d0';

const clampPct = (v) => Math.max(0, Math.min(100, v));

async function readTrim(path) {
  try {
    return (await readFile(path, 'utf-8')).trim();
  } catch {
    return null;
  }
}

/** 第一张 i915 卡的第一个 GT（有 rc6_residency_ms 的才算）；找不到 → null。 */
async function probeI915() {
  if (os.platform() !== 'linux') return null;
  try {
    const cards = (await readdir('/sys/class/drm')).filter((c) => /^card\d+$/.test(c)).sort();
    for (const card of cards) {
      let gts = [];
      try {
        gts = (await readdir(`/sys/class/drm/${card}/gt`)).filter((g) => /^gt\d+$/.test(g)).sort();
      } catch {
        continue; // 不是 i915 卡（没有 gt/），如 amdgpu、simpledrm
      }
      for (const g of gts) {
        const gt = `/sys/class/drm/${card}/gt/${g}`;
        if (Number.isFinite(Number(await readTrim(`${gt}/rc6_residency_ms`)))) return gt;
      }
    }
  } catch {
    /* 没有 /sys/class/drm */
  }
  return null;
}

/** 'Adreno730v3' → 'Adreno 730'；不认识的型号原样返回。 */
function prettifyModel(raw) {
  const m = /^([A-Za-z]+)(\d+)(?:v\d+)?$/.exec(raw ?? '');
  return m ? `${m[1]} ${m[2]}` : raw || null;
}

/** backends：按环境档案（env.js）给的候选清单依序探测，缺省 ['i915', 'kgsl']。 */
export function createGpuSource({ backends = ['i915', 'kgsl'] } = {}) {
  /** 'i915' | 'kgsl' | 'none'，探测完成后固定。 */
  let backend = null;
  let gtDir = null;
  let name = null;
  /** i915：上一次的 RC6 计数与时刻。 */
  let prevRc6 = null;
  let prevT = 0;

  const init = (async () => {
    if (os.platform() !== 'linux') return (backend = 'none');
    for (const b of backends) {
      if (b === 'i915') {
        gtDir = await probeI915();
        if (gtDir) return (backend = 'i915');
      }
      if (b === 'kgsl' && (await readTrim(`${KGSL_DIR}/gpubusy`)) !== null) {
        // 这次读取同时把 gpubusy 的窗口清零，首次正式读数不会被一段很长的旧窗口稀释。
        name = prettifyModel(await readTrim(`${KGSL_DIR}/gpu_model`));
        return (backend = 'kgsl');
      }
    }
    return (backend = 'none');
  })();

  return {
    get backend() {
      return backend;
    },
    /** kgsl 后端读到的型号（如 "Adreno 730"）；i915 / 无 GPU 为 null。 */
    get name() {
      return name;
    },
    init,
    async read(now) {
      await init;
      if (backend === 'i915') {
        const rc6 = Number(await readTrim(`${gtDir}/rc6_residency_ms`));
        if (!Number.isFinite(rc6)) return null;
        let busy = null;
        if (prevRc6 !== null && now > prevT) {
          const dRc6 = rc6 - prevRc6;
          const dt = (now - prevT) / 1000;
          busy = clampPct((1 - dRc6 / (dt * 1000)) * 100);
        }
        prevRc6 = rc6;
        prevT = now;
        const cur = Number(await readTrim(`${gtDir}/rps_cur_freq_mhz`));
        const max = Number(await readTrim(`${gtDir}/rps_max_freq_mhz`));
        const act = Number(await readTrim(`${gtDir}/rps_act_freq_mhz`));
        return {
          busy,
          curMhz: Number.isFinite(cur) ? Math.round(cur) : null,
          maxMhz: Number.isFinite(max) ? Math.round(max) : null,
          actMhz: Number.isFinite(act) ? Math.round(act) : null,
          name: null,
        };
      }
      if (backend === 'kgsl') {
        const text = await readTrim(`${KGSL_DIR}/gpubusy`);
        if (text === null) return null;
        const [busyMs, totalMs] = text.split(/\s+/).map(Number);
        if (!Number.isFinite(busyMs) || !Number.isFinite(totalMs)) return null;
        return {
          busy: totalMs > 0 ? clampPct((busyMs / totalMs) * 100) : 0,
          curMhz: null,
          maxMhz: null,
          actMhz: null,
          name,
        };
      }
      return null;
    },
  };
}
