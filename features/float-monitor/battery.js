/**
 * Float Monitor —— 电量（可选来源）：Android Termux 的 termux-battery-status。
 *
 * 需要 Termux 侧装了 termux-api 包与 Termux:API 应用；命令不存在时 available 为 false，
 * 快照不带 battery 字段，界面整行不显示。
 *
 * 命令是一次 Android binder 调用（PRoot 下 100–300 ms），不能在采样主循环里同步等待：
 * poll() 发起请求、同一时刻只有一个在途，get() 只读缓存；连续失败 3 次后暂停 10 分钟再试
 * （例如用户暂时撤销了 Termux:API 的权限）。
 *
 * createBatterySource() → { available, get(), poll(nowMs) }
 *   值形状：{ percent, status: 'CHARGING'|'DISCHARGING'|'FULL'|'NOT_CHARGING'|'UNKNOWN',
 *            temperature: °C|null, health: string|null, plugged: string|null }
 */
import { access } from 'node:fs/promises';
import { execFile } from 'node:child_process';

/** 已知安装位置：Termux 标准前缀，以及 $PREFIX（Termux 自身环境下才有）。 */
const CANDIDATES = ['/data/data/com.termux/files/usr/bin/termux-battery-status'];
if (process.env.PREFIX) CANDIDATES.push(`${process.env.PREFIX}/bin/termux-battery-status`);

/** 缓存有效期：电量变化慢，30 秒刷一次足够。 */
const TTL_MS = 30_000;
const MAX_FAILS = 3;
const FAIL_PAUSE_MS = 10 * 60_000;
const SPAWN_TIMEOUT_MS = 4000;

const STATUSES = new Set(['CHARGING', 'DISCHARGING', 'FULL', 'NOT_CHARGING']);
const PLUGGED = new Set(['PLUGGED_AC', 'PLUGGED_USB', 'PLUGGED_WIRELESS', 'UNPLUGGED']);

/** termux-battery-status 的 JSON → 快照字段；没有百分比视为无效。 */
function normalize(stdout) {
  let raw;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  const percent = Number(raw?.percentage);
  if (!Number.isFinite(percent)) return null;
  const status = String(raw?.status ?? '').toUpperCase();
  // temperature 一般已是 °C（如 39.4）；旧版 Termux:API 给的是 0.1 °C 的整数（如 334），
  // 电池不可能到 60 °C，整数达到这个量级即按十分度换算。
  let temp = Number(raw?.temperature);
  if (Number.isInteger(temp) && temp >= 60) temp /= 10;
  return {
    percent: Math.max(0, Math.min(100, percent)),
    status: STATUSES.has(status) ? status : 'UNKNOWN',
    temperature: temp > -100 && temp < 300 ? Math.round(temp * 10) / 10 : null,
    health: typeof raw?.health === 'string' && raw.health ? raw.health : null,
    plugged: PLUGGED.has(raw?.plugged) ? raw.plugged : null,
  };
}

export function createBatterySource() {
  let cmd = null;
  /** 找到命令为止；探测完成后 cmd 固定（null = 不可用）。 */
  const init = (async () => {
    for (const c of CANDIDATES) {
      try {
        await access(c);
        cmd = c;
        break;
      } catch {
        /* 下一个候选 */
      }
    }
    return cmd;
  })();
  /** @type {{ value: object|null, at: number, inflight: Promise|null, fails: number, pausedUntil: number }} */
  const st = { value: null, at: 0, inflight: null, fails: 0, pausedUntil: 0 };

  return {
    init,
    get available() {
      return cmd !== null;
    },
    /** 最近一次有效读数（同步，不阻塞采样）；没有 → null。 */
    get() {
      return st.value;
    },
    /**
     * 距上次请求超过 TTL 且无在途请求时发起一次读取；否则返回在途请求（可能为 null）。
     * 不抛错：失败只记数。
     */
    async poll(nowMs) {
      await init;
      if (!cmd || st.inflight || nowMs - st.at < TTL_MS || nowMs < st.pausedUntil) return st.inflight;
      st.at = nowMs;
      st.inflight = new Promise((resolve) => {
        execFile(cmd, [], { timeout: SPAWN_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 }, (error, stdout) => {
          st.inflight = null;
          const value = error ? null : normalize(String(stdout ?? ''));
          if (value) {
            st.value = value;
            st.fails = 0;
          } else {
            st.fails += 1;
            if (st.fails >= MAX_FAILS) st.pausedUntil = Date.now() + FAIL_PAUSE_MS;
          }
          resolve(value);
        });
      });
      return st.inflight;
    },
  };
}
