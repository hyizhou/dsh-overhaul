/**
 * Float Monitor —— 传感器读数：Intel 核显（i915）占用与频率、hwmon / thermal_zone 温度。
 * 由 sampler.js 调用；只负责「读数」。
 */
import { access, readFile, readdir } from 'node:fs/promises';
import * as os from 'node:os';

export { probeI915, readTemps, summarizeTemps, readTrim };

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

