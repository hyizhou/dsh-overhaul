/**
 * Float Monitor —— adb 数据源（Android，可选）。
 *
 * 无 root 的 Android 对普通应用封锁了 /proc/net/dev、/proc/loadavg、power_supply 的电流电压、
 * kgsl 的频率 / 显存等节点；adb shell（uid 2000）通常被放行。本模块维持一条常驻 `adb shell`
 * 流：手机端一个 sh 循环每秒 cat 这些文件，以「# 行 + key=value 行 + /proc/net/dev 原文」
 * 为一个记录写到 stdout，Node 侧逐行解析。一个进程、零 Binder 调用，也不在 PRoot 下反复
 * 起进程；流断开或超时没有新记录就按退避重启。
 *
 * 前置条件：adb 可执行文件存在、已配对并连接（无线调试：adb pair / adb connect）。不满足时
 * available 为 false，采样器退回现有的 sysfs / cpuidle / termux-api 路径；非 Android 上没有
 * adb，本模块等于不存在。
 *
 * 设置页用到的 adb 子命令封装：adbDevices / adbConnect / adbPair（各起一次进程，不在采样路径上）。
 *
 * createAdbSource({ address, bin }) → { available, state, lastRecordAgeMs, start(), stop(), restart(), get() }
 *   get() → 最近 5 秒内的记录 { t, load, netText, battery, gpu } | null
 *     battery: { percent, status, temperature, powerW, battW, chargerW, healthPct, plugged }
 *              powerW 为整机功耗的估计：放电 = 电池功率；充电 = 充电器输入 − 充入电池
 *     gpu:     { busy, freqMhz, memBytes }（读不到的项为 null）
 */
import { access } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';

/** 超过这个时长没有新记录就视为流失效。 */
const TICK_TIMEOUT_MS = 5000;
const RECONNECT_MIN_MS = 3000;
const RECONNECT_MAX_MS = 60_000;

/**
 * 手机端循环（toybox sh）：每秒一个记录。只读，不写任何节点。
 * gpubusy 是「读即清零」的，这条流每秒读一次，窗口即 1 秒。
 */
const LOOP_SCRIPT = `
B=/sys/class/power_supply
G=/sys/class/kgsl/kgsl-3d0
while true; do
  echo '#'
  echo "load=$(cat /proc/loadavg 2>/dev/null)"
  echo "batt_status=$(cat $B/battery/status 2>/dev/null)"
  echo "batt_cap=$(cat $B/battery/capacity 2>/dev/null)"
  echo "batt_temp=$(cat $B/battery/temp 2>/dev/null)"
  echo "batt_cur=$(cat $B/battery/current_now 2>/dev/null)"
  echo "batt_volt=$(cat $B/battery/voltage_now 2>/dev/null)"
  echo "batt_health=$(cat $B/battery/health 2>/dev/null)"
  echo "batt_full=$(cat $B/battery/charge_full 2>/dev/null)"
  echo "batt_design=$(cat $B/battery/charge_full_design 2>/dev/null)"
  echo "usb_online=$(cat $B/usb/online 2>/dev/null)"
  echo "usb_cur=$(cat $B/usb/current_now 2>/dev/null)"
  echo "usb_volt=$(cat $B/usb/voltage_now 2>/dev/null)"
  echo "dc_online=$(cat $B/dc/online 2>/dev/null)"
  echo "dc_cur=$(cat $B/dc/current_now 2>/dev/null)"
  echo "dc_volt=$(cat $B/dc/voltage_now 2>/dev/null)"
  echo "gpu_busy=$(cat $G/gpubusy 2>/dev/null)"
  echo "gpu_pct=$(cat $G/gpu_busy_percentage 2>/dev/null)"
  echo "gpu_clk=$(cat $G/gpuclk 2>/dev/null)"
  echo "gpu_freq=$(cat $G/devfreq/cur_freq 2>/dev/null)"
  echo "gpu_mem=$(cat $G/page_alloc 2>/dev/null)"
  cat /proc/net/dev 2>/dev/null
  sleep 1
done
`;

const STATUS_MAP = {
  charging: 'CHARGING',
  discharging: 'DISCHARGING',
  full: 'FULL',
  'not charging': 'NOT_CHARGING',
};

const clampPct = (v) => Math.max(0, Math.min(100, v));
const round2 = (v) => Math.round(v * 100) / 100;
/** µA × µV → W。 */
const watts = (curUa, voltUv) => (Number.isFinite(curUa) && curUa !== 0 && Number.isFinite(voltUv) && voltUv > 0
  ? round2((Math.abs(curUa) * voltUv) / 1e12)
  : null);
/** 字符串里的第一个整数（如 "GPU clock: 580000000"）。 */
const firstInt = (s) => {
  const m = /-?\d+/.exec(String(s ?? ''));
  return m ? Number(m[0]) : NaN;
};

/** 一个记录的全部行 → 结构化读数；各分组读不到时为 null。 */
export function parseRecord(lines) {
  const kv = {};
  const netLines = [];
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    const eq = line.indexOf('=');
    if (eq > 0 && /^[\w]+$/.test(line.slice(0, eq))) {
      kv[line.slice(0, eq)] = line.slice(eq + 1).trim();
      continue;
    }
    if (line.includes(':')) netLines.push(line);
  }
  const load = kv.load ? kv.load.split(/\s+/).slice(0, 3).map(Number) : null;
  return {
    load: load && load.length === 3 && load.every(Number.isFinite) ? load : null,
    netText: netLines.length ? netLines.join('\n') : null,
    battery: kv.batt_status ? mapBattery(kv) : null,
    gpu: kv.gpu_busy !== undefined || kv.gpu_freq !== undefined || kv.gpu_clk !== undefined ? mapGpu(kv) : null,
  };
}

/** power_supply 读数 → 电池字段。方向以 status 为准，电流取绝对值。 */
export function mapBattery(kv) {
  const status = STATUS_MAP[String(kv.batt_status).toLowerCase()] ?? 'UNKNOWN';
  const percent = Number(kv.batt_cap);
  const temp = Number(kv.batt_temp);
  const battW = watts(Number(kv.batt_cur), Number(kv.batt_volt));
  // 充电器输入：usb（普通充电）与 dc（PD / 闪充）两路取在线且功率大的那个。
  let chargerW = null;
  for (const p of ['usb', 'dc']) {
    if (kv[`${p}_online`] !== '1') continue;
    const w = watts(Number(kv[`${p}_cur`]), Number(kv[`${p}_volt`]));
    if (w !== null && (chargerW === null || w > chargerW)) chargerW = w;
  }
  let powerW = null;
  if (status === 'DISCHARGING') powerW = battW;
  else if (status === 'CHARGING') powerW = chargerW !== null && battW !== null ? Math.max(0, round2(chargerW - battW)) : null;
  else powerW = chargerW;
  const full = Number(kv.batt_full);
  const design = Number(kv.batt_design);
  return {
    percent: Number.isFinite(percent) ? clampPct(percent) : null,
    status,
    temperature: temp > -1000 && temp < 3000 ? Math.round(temp) / 10 : null,
    powerW,
    battW,
    chargerW,
    healthPct: Number.isFinite(full) && Number.isFinite(design) && design > 0 ? clampPct(Math.round((full / design) * 100)) : null,
    health: kv.batt_health || null,
    plugged: chargerW !== null ? 'PLUGGED' : null,
  };
}

/** kgsl 读数 → GPU 字段。gpubusy（自上次读取的忙碌 / 总毫秒）优先，其次 gpu_busy_percentage。 */
export function mapGpu(kv) {
  const [busyMs, totalMs] = String(kv.gpu_busy ?? '').trim().split(/\s+/).map(Number);
  let busy = null;
  if (Number.isFinite(busyMs) && Number.isFinite(totalMs)) busy = totalMs > 0 ? clampPct((busyMs / totalMs) * 100) : 0;
  else if (Number.isFinite(firstInt(kv.gpu_pct))) busy = clampPct(firstInt(kv.gpu_pct));
  // devfreq/cur_freq 与 gpuclk 都是 Hz；万一来的是 kHz 也能纠正。
  const hz = Number.isFinite(firstInt(kv.gpu_freq)) ? firstInt(kv.gpu_freq) : firstInt(kv.gpu_clk);
  const freqMhz = Number.isFinite(hz) && hz > 0 ? Math.round(hz >= 1e6 ? hz / 1e6 : hz / 1e3) : null;
  const mem = firstInt(kv.gpu_mem);
  return { busy, freqMhz, memBytes: Number.isFinite(mem) && mem >= 1024 ? mem : null };
}

/** 可执行文件是否存在（PATH 里的命令也算）。 */
export async function binExists(bin) {
  if (bin.includes('/')) {
    try {
      await access(bin);
      return true;
    } catch {
      return false;
    }
  }
  return new Promise((resolve) => {
    execFile('/bin/sh', ['-c', `command -v ${JSON.stringify(bin)}`], (error) => resolve(!error));
  });
}

/** 跑一条 adb 子命令 → { ok, output }；超时或非零退出都算失败，stderr 并入 output。 */
function adbRun(bin, args, timeoutMs = 10_000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      const output = `${stdout ?? ''}${stderr ? `\n${stderr}` : ''}`.trim();
      resolve({ ok: !error, output: error && !output ? String(error.message) : output });
    });
  });
}

/** `adb devices` → [{ serial, state }]；adb 不在或失败 → []。 */
export async function adbDevices(bin = 'adb') {
  const r = await adbRun(bin, ['devices']);
  if (!r.ok) return [];
  return r.output
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 2)
    .map(([serial, state]) => ({ serial, state }));
}

/** `adb connect host:port`（无线调试的连接端口）。 */
export const adbConnect = (bin, address) => adbRun(bin, ['connect', address]);
/** `adb pair host:port code`（配对码一分钟内有效；配对端口与连接端口不同）。 */
export const adbPair = (bin, address, code) => adbRun(bin, ['pair', address, code], 20_000);

/**
 * 建数据源。bin 缺省为 PATH 里的 adb；address 非空时每次连接前先 `adb connect <address>`。
 */
export function createAdbSource(opts = {}) {
  const bin = opts.bin ?? 'adb';
  const address = (opts.address ?? '').trim();
  /** 'idle' | 'starting' | 'running' | 'backoff' | 'unavailable' */
  let state = 'idle';
  let child = null;
  let lastTickAt = 0;
  let latest = null;
  let restartTimer = null;
  let backoff = RECONNECT_MIN_MS;
  let stopped = true;
  let watchdog = null;

  const scheduleRestart = () => {
    if (stopped) return;
    state = 'backoff';
    restartTimer = setTimeout(() => {
      restartTimer = null;
      void connect();
    }, backoff);
    backoff = Math.min(RECONNECT_MAX_MS, backoff * 2);
  };

  const teardown = () => {
    if (child) {
      child.removeAllListeners();
      child.stdout?.removeAllListeners();
      child.stderr?.removeAllListeners();
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
      child = null;
    }
  };

  const connect = async () => {
    if (stopped) return;
    state = 'starting';
    if (address) {
      await new Promise((resolve) => execFile(bin, ['connect', address], { timeout: 10_000 }, () => resolve()));
      if (stopped) return;
    }
    state = 'running';
    // -T 关掉 PTY：否则输出带 \r\n，且 toybox sh 在 PTY 下行为不同。
    const proc = spawn(bin, ['shell', '-T', LOOP_SCRIPT], { stdio: ['ignore', 'pipe', 'pipe'] });
    child = proc;
    /** 当前记录的行与其起始时刻（'#' 行到达时记）。 */
    let pending = [];
    let pendingSince = 0;
    let buffer = '';
    const flush = () => {
      if (!pending.length) return;
      try {
        latest = { t: pendingSince, ...parseRecord(pending) };
        lastTickAt = pendingSince;
        backoff = RECONNECT_MIN_MS;
      } catch {
        /* 一条坏记录不影响下一条 */
      }
      pending = [];
    };
    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        if (line === '#') {
          flush();
          pendingSince = Date.now();
          continue;
        }
        pending.push(line);
      }
    });
    // stderr 只用来观察（未授权 / 无设备等），不参与逻辑。
    proc.stderr.on('data', () => {});
    proc.on('error', () => {
      teardown();
      scheduleRestart();
    });
    proc.on('exit', () => {
      teardown();
      scheduleRestart();
    });
  };

  // 看门狗：流还在但没有新记录 → 重连。
  const startWatchdog = () => {
    watchdog = setInterval(() => {
      if (stopped) return;
      if (child && lastTickAt && Date.now() - lastTickAt > TICK_TIMEOUT_MS * 2) {
        teardown();
        scheduleRestart();
      }
    }, TICK_TIMEOUT_MS);
  };

  const init = (async () => {
    if (!(await binExists(bin))) {
      state = 'unavailable';
      return false;
    }
    return true;
  })();

  return {
    init,
    get available() {
      return state !== 'unavailable';
    },
    get state() {
      return state;
    },
    /** 最近一条记录距今的毫秒数；从未收到 → null。 */
    get lastRecordAgeMs() {
      return lastTickAt ? Date.now() - lastTickAt : null;
    },
    /** 最近 TICK_TIMEOUT_MS 内的记录；流没起来或过期 → null。 */
    get() {
      if (!latest || Date.now() - latest.t > TICK_TIMEOUT_MS) return null;
      return latest;
    },
    async start() {
      if (!(await init)) return false;
      stopped = false;
      if (!watchdog) startWatchdog();
      void connect();
      return true;
    },
    stop() {
      stopped = true;
      if (restartTimer) clearTimeout(restartTimer);
      restartTimer = null;
      if (watchdog) clearInterval(watchdog);
      watchdog = null;
      teardown();
      latest = null;
      lastTickAt = 0;
      state = 'idle';
    },
    /** 已启动的流停掉再起一次（设置页「连接」后立即重连，不等退避）。 */
    async restart() {
      if (stopped) return false;
      this.stop();
      return this.start();
    },
  };
}

/** 测试辅助。 */
export const __testing = { parseRecord, mapBattery, mapGpu, LOOP_SCRIPT };
