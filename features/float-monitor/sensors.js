/**
 * Float Monitor —— 温度读数：hwmon / thermal_zone 与展示归类。
 * 由 sampler.js 调用；只负责「读数」与「归类」。
 *
 * 有 hwmon（x86 服务器、多数 PC）读 /sys/class/hwmon：芯片名与 label 直接可用，
 * coretemp / k10temp / zenpower 的 Package / Tctl 作 CPU 标题、各核心合成一行区间。
 * 没有 hwmon（Android / 多数 ARM 设备）退回 /sys/class/thermal/thermal_zone*，那里的
 * type 是内核区名（高通：cpu-0-0、cpuss-0、gpuss-0、battery…），按 ZONE_RULES 归类：
 * CPU 各簇的多个测点合成一行区间、同前缀的一组（cpuss / gpuss / mdmss…）合成一行；
 * 明显不是温度的区（vbat 是毫伏、ibat-lvl 是电流档位）直接丢弃。
 *
 * readTemps()        → [{ label, value, kind, group?, groupLabel? }]
 * summarizeTemps(x)  → { cpu, gpu, battery, disk, max, sensors: [{ label, value, kind, min?, count?, headline }] }
 */
import { readFile, readdir } from 'node:fs/promises';
import * as os from 'node:os';

export { readTemps, summarizeTemps };

/** 传感器合理性窗口（°C）：0 读数多来自未启用的输入，一并丢弃。 */
const TEMP_MIN = -20;
const TEMP_MAX = 200;

/** 常见 hwmon 芯片名 → 紧凑展示名（读数无 label 时兜底）。 */
const TEMP_CHIP_NAMES = {
  coretemp: 'CPU',
  k10temp: 'CPU',
  zenpower: 'CPU',
  nvme: 'NVMe',
  drivetemp: 'Disk',
  spd5118: 'DIMM',
  acpitz: 'ACPI',
};

/** 作 CPU 标题候选的类别：封装 / 子系统 / 各簇 / 各核心。 */
const CPU_KINDS = new Set(['cpu', 'cpu_core', 'cpu_cluster']);

/**
 * thermal_zone 区名规则（按序匹配，首条命中生效）。
 *   kind       归类；null = 其它
 *   label      展示名；省略则用区名（下划线换空格）
 *   group      同组测点合成一行区间（≥ 2 个才合并）；groupLabel 为合并后的展示名
 */
const ZONE_RULES = [
  // 高通：CPU 簇 N 的第 M 个测温点 → 每簇合成一行 "CPU0 / CPU1"
  { re: /^cpu-(\d+)-\d+$/, kind: 'cpu_cluster', group: (m) => `cpu-${m[1]}`, groupLabel: (m) => `CPU${m[1]}` },
  { re: /^cpuss(-\d+)?$/, kind: 'cpu', group: 'cpuss', groupLabel: 'CPU subsystem' },
  { re: /^gpuss(-\d+)?$/, kind: 'gpu', label: 'GPU', group: 'gpuss', groupLabel: 'GPU' },
  { re: /^gpu-?\d*$/, kind: 'gpu', label: 'GPU' },
  { re: /^ddr$/, kind: 'mem', label: 'Memory' },
  { re: /^battery$/, kind: 'battery', label: 'Battery' },
  { re: /^mdmss(-\d+)?$/, group: 'mdmss', groupLabel: 'Modem' },
  { re: /^aoss(-\d+)?$/, group: 'aoss', groupLabel: 'AOSS' },
  { re: /^nspss(-\d+)?$/, group: 'nspss', groupLabel: 'NSP' },
  { re: /^video$/, label: 'Video' },
];

/** 名字明显不是温度的 thermal_zone（电压毫伏、电流档位、裁剪值）。 */
const NOT_TEMPERATURE = /^(vbat|.*ibat.*|.*-lvl\d+|socd|isense_trim)$/i;

const round1 = (v) => Math.round(v * 10) / 10;

/** Read a sysfs file and trim it; missing files yield null. */
async function readTrim(path) {
  try {
    return (await readFile(path, 'utf-8')).trim();
  } catch {
    return null;
  }
}

/** Normalize one hwmon reading into a compact sensor record. */
function hwmonSensor(chip, label, value) {
  const l = (label ?? '').trim();
  let kind = null;
  if (/coretemp|k10temp|zenpower/i.test(chip)) {
    if (/^(package|tdie|tctl)/i.test(l)) kind = 'cpu';
    else if (/^core \d+/i.test(l)) kind = 'cpu_core';
  } else if (/nvme|drivetemp/i.test(chip)) {
    kind = 'disk';
  } else if (/^bat(tery|\d+)*$/i.test(chip)) {
    kind = 'battery'; // 笔记本电池（BAT0）
  }
  let name = l;
  if (/^package/i.test(name)) name = 'Package';
  else if (kind === 'battery' && (!name || /^temp\d*$/i.test(name))) name = 'Battery';
  else if (!name || /^(composite|edge)$/i.test(name)) {
    name = TEMP_CHIP_NAMES[chip.toLowerCase()] ?? (/^iwlwifi/.test(chip) ? 'WiFi' : chip);
  }
  return { label: name, value: round1(value), kind };
}

/** Normalize one thermal_zone reading via ZONE_RULES. */
function zoneSensor(type, value) {
  for (const rule of ZONE_RULES) {
    const m = rule.re.exec(type);
    if (!m) continue;
    const s = { label: rule.label ?? type.replace(/_/g, ' '), value: round1(value), kind: rule.kind ?? null };
    if (rule.group) {
      s.group = typeof rule.group === 'function' ? rule.group(m) : rule.group;
      s.groupLabel = typeof rule.groupLabel === 'function' ? rule.groupLabel(m) : rule.groupLabel ?? s.label;
    }
    return s;
  }
  return { label: type.replace(/_/g, ' '), value: round1(value), kind: null };
}

/**
 * Read every temperature sensor (°C) from Linux hwmon, falling back to
 * thermal_zone when no hwmon is exposed (e.g. some containers, Android).
 * Returns [] on non-Linux or when nothing readable exists.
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
      sensors.push(hwmonSensor(chip, await readTrim(`${base}/temp${m[1]}_label`), value));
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
      const type = (await readTrim(`${base}/type`)) ?? z;
      if (NOT_TEMPERATURE.test(type)) continue;
      const value = Number((await readTrim(`${base}/temp`)) ?? NaN) / 1000;
      if (!Number.isFinite(value) || value <= 0 || value < TEMP_MIN || value > TEMP_MAX) continue;
      sensors.push(zoneSensor(type, value));
    }
  }
  return sensors;
}

/**
 * Headline CPU / GPU / disk readings plus the sensor list for display.
 * Sensors sharing a group (≥ 2) collapse into one min–max line; the sensor the
 * CPU headline comes from is flagged so the UI need not print it twice.
 * Order: CPU headline → other CPU → GPU → disks → everything else.
 */
function summarizeTemps(sensors) {
  const groups = new Map();
  const singles = [];
  for (const s of sensors) {
    if (!s.group) {
      singles.push(s);
      continue;
    }
    let g = groups.get(s.group);
    if (!g) {
      g = { label: s.groupLabel ?? s.label, kind: s.kind, value: s.value, min: s.value, count: 0 };
      groups.set(s.group, g);
    }
    g.count += 1;
    g.value = Math.max(g.value, s.value);
    g.min = Math.min(g.min, s.value);
  }
  const list = [];
  for (const g of groups.values()) {
    list.push(g.count >= 2 ? g : { label: g.label, kind: g.kind, value: g.value });
  }
  list.push(...singles);

  const hottest = (kinds) => {
    let pick = null;
    for (const s of list) if (kinds.has(s.kind) && (!pick || s.value > pick.value)) pick = s;
    return pick;
  };
  const cpu = hottest(CPU_KINDS);
  const gpu = hottest(new Set(['gpu']));
  const battery = hottest(new Set(['battery']));
  const disk = hottest(new Set(['disk']));
  const rank = (s) =>
    s === cpu ? 0 : CPU_KINDS.has(s.kind) ? 1 : s.kind === 'gpu' ? 2 : s.kind === 'disk' ? 3 : 4;
  return {
    cpu: cpu?.value ?? null,
    gpu: gpu?.value ?? null,
    battery: battery?.value ?? null,
    disk: disk?.value ?? null,
    max: list.length ? Math.max(...list.map((s) => s.value)) : null,
    sensors: [...list]
      .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'en', { numeric: true }))
      .slice(0, 128)
      .map((s) => ({ ...s, headline: s === cpu })),
  };
}
