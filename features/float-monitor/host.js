/**
 * Float Monitor —— Host 功能点（子路径插件 dsh-overhaul/float-monitor）。
 *
 * 采样与读数在 sampler.js（编排）/ cpu.js / gpu.js / sensors.js / net.js / battery.js /
 * procstats.js；历史落盘在 history-store.js。
 * 本文件只做三件事：Config 校验、采样循环（含喂给历史存储器）、HTTP 路由：
 *
 *   GET  /api/float-monitor/snapshot           匿名。最新快照 + 内存里的实时环形缓冲（浮窗轮询）
 *   GET  /api/float-monitor/history?from&to&step  匿名。历史序列（与快照同一类资源读数），
 *                                              from/to 为 epoch ms，step 为聚合窗口秒数（≥60）
 *   POST /api/float-monitor/history/clear      登录态。清空全部历史记录
 *   GET  /api/float-monitor/settings           登录态。当前配置 + 环境 / adb 状态（设置页）
 *   POST /api/float-monitor/settings           登录态。校验后经 configEditor 写回本行 Config（见 settings.js）
 *   POST /api/float-monitor/adb/connect        登录态。adb connect { address? }，随即重连流
 *   POST /api/float-monitor/adb/pair           登录态。adb pair { address, code }
 *
 * 无 webServer（headless profile）时不注册路由；无 storageDomain 时历史不落盘、查询返回空，
 * 实时快照不受影响。
 */

import { createSampler } from './sampler.js';
import { createHistoryStore } from './history-store.js';
import { createSettingsService, readJson, SettingsError } from './settings.js';
import { ENVIRONMENT_IDS } from './env.js';

const API_PATH = '/api/float-monitor/snapshot';
const HISTORY_PATH = '/api/float-monitor/history';
const CLEAR_PATH = '/api/float-monitor/history/clear';
const SETTINGS_PATH = '/api/float-monitor/settings';
const ADB_CONNECT_PATH = '/api/float-monitor/adb/connect';
const ADB_PAIR_PATH = '/api/float-monitor/adb/pair';
/** 查询窗口上限，防止 step 过小、范围过大把序列撑爆。 */
const MAX_POINTS = 2000;
const MIN_STEP_SEC = 60;
const MAX_RANGE_MS = 100 * 24 * 3600 * 1000;
/** networkCommand 长度上限：一条短命令足够，也避免配置页塞进脚本。 */
const MAX_COMMAND_LEN = 512;

const DEFAULTS = {
  sampleIntervalMs: 2000,
  historyPoints: 90,
  showDisk: true,
  showSwap: true,
  showNetwork: true,
  showTemperature: true,
  showGpu: true,
  /** 显示电量（需要 Termux 的 termux-battery-status；命令不存在时自动不显示）。 */
  showBattery: true,
  /** 宿主机 /proc 在容器内的只读挂载点；'' = 自动探测 /host/proc、/hostproc。 */
  hostProcPath: '',
  /**
   * /proc/net 被封锁时提供网口计数的命令，输出须为 /proc/net/dev 格式
   * （如 `su -c cat /proc/net/dev`）；'' = 不使用。
   */
  networkCommand: '',
  /**
   * Android 上经 adb shell 读网速 / 负载 / 电量功率 / GPU 频率（需无线调试已配对连接）；
   * adbAddress 非空时每次连接前先 `adb connect <adbAddress>`，'' = 用 adb 服务里已有的设备。
   */
  adbEnabled: true,
  adbAddress: '',
  /**
   * 运行环境档案：'auto' = 启动时探测（PRoot / Android / Linux / Windows / macOS），
   * 也可强制指定为 env.js PROFILES 里的一个 id。
   */
  environment: 'auto',
  /** 是否把资源读数按分钟聚合后落盘（历史记录页的数据来源）。 */
  recordHistory: true,
  /** 历史记录保留天数，超期的日期记录自动删除。 */
  historyRetentionDays: 7,
};

const boolOpt = (src, config, issues, key) => {
  if (src[key] !== undefined && typeof src[key] !== 'boolean') issues.push({ path: [key], message: 'must be a boolean' });
  else config[key] = src[key] !== false;
};
const intOpt = (src, config, issues, key, min, max) => {
  if (src[key] === undefined) return;
  const v = Number(src[key]);
  if (!Number.isFinite(v) || v < min || v > max) issues.push({ path: [key], message: `must be a number between ${min} and ${max}` });
  else config[key] = Math.floor(v);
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
      intOpt(src, config, issues, 'sampleIntervalMs', 500, 3600_000);
      intOpt(src, config, issues, 'historyPoints', 8, 720);
      intOpt(src, config, issues, 'historyRetentionDays', 1, 90);
      boolOpt(src, config, issues, 'showDisk');
      boolOpt(src, config, issues, 'showSwap');
      boolOpt(src, config, issues, 'showNetwork');
      boolOpt(src, config, issues, 'showTemperature');
      boolOpt(src, config, issues, 'showGpu');
      boolOpt(src, config, issues, 'showBattery');
      boolOpt(src, config, issues, 'recordHistory');
      if (src.hostProcPath !== undefined) {
        if (typeof src.hostProcPath !== 'string') {
          issues.push({ path: ['hostProcPath'], message: 'must be a string' });
        } else {
          const v = src.hostProcPath.trim().replace(/\/+$/, '');
          if (v && !v.startsWith('/')) issues.push({ path: ['hostProcPath'], message: 'must be an absolute path' });
          else config.hostProcPath = v;
        }
      }
      if (src.networkCommand !== undefined) {
        if (typeof src.networkCommand !== 'string' || src.networkCommand.length > MAX_COMMAND_LEN) {
          issues.push({ path: ['networkCommand'], message: `must be a string of at most ${MAX_COMMAND_LEN} characters` });
        } else {
          config.networkCommand = src.networkCommand.trim();
        }
      }
      boolOpt(src, config, issues, 'adbEnabled');
      if (src.adbAddress !== undefined) {
        if (typeof src.adbAddress !== 'string' || src.adbAddress.length > 128) {
          issues.push({ path: ['adbAddress'], message: 'must be a string of at most 128 characters' });
        } else {
          config.adbAddress = src.adbAddress.trim();
        }
      }
      if (src.environment !== undefined) {
        if (!ENVIRONMENT_IDS.includes(src.environment)) {
          issues.push({ path: ['environment'], message: `must be one of: ${ENVIRONMENT_IDS.join(', ')}` });
        } else {
          config.environment = src.environment;
        }
      }
      return issues.length ? { issues } : { value: config };
    },
  },
};

// ── HTTP 辅助 ───────────────────────────────────────────────────────

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

/** 解析 history 查询参数；非法返回 null。 */
function parseHistoryQuery(url) {
  const from = Number(url.searchParams.get('from'));
  const to = Number(url.searchParams.get('to'));
  let step = Number(url.searchParams.get('step'));
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to - from > MAX_RANGE_MS) return null;
  if (!Number.isFinite(step) || step < MIN_STEP_SEC) step = MIN_STEP_SEC;
  // 范围 / 窗口 超过点数上限时自动放大窗口，保证响应体有界。
  if ((to - from) / (step * 1000) > MAX_POINTS) step = Math.ceil((to - from) / 1000 / MAX_POINTS);
  step = Math.ceil(step / MIN_STEP_SEC) * MIN_STEP_SEC;
  return { from, to, step };
}

// ── 入口 ────────────────────────────────────────────────────────────

/**
 * config 由本行 Config 校验解析：
 * { sampleIntervalMs, historyPoints, show*, hostProcPath, networkCommand, adbEnabled, adbAddress, environment,
 *   recordHistory, historyRetentionDays }
 */
export function apply(ctx, config) {
  const sampler = createSampler(config);
  /** @type {{t:number,cpu:number|null,mem:number}[]} 实时环形缓冲（随快照下发） */
  const history = [];
  let latest = null;

  const historyStore = createHistoryStore({
    getStorageDomain: () => (typeof ctx.get === 'function' ? ctx.get('storageDomain') : ctx.storageDomain),
    warn: (msg) => {
      const logger = typeof ctx.get === 'function' ? ctx.get('logger') : null;
      if (logger?.warn) logger.warn(msg);
      else console.warn(msg);
    },
    retentionDays: config.historyRetentionDays,
  });
  const settings = createSettingsService({
    ctx,
    config,
    sampler,
    validate: (candidate) => Config['~standard'].validate(candidate),
  });

  const tick = async () => {
    try {
      const next = await sampler.sampleOnce();
      latest = next.sample;
      history.push({ t: latest.t, cpu: latest.cpu, mem: latest.mem.percent });
      const cap = config.historyPoints;
      if (history.length > cap) history.splice(0, history.length - cap);
      if (config.recordHistory) historyStore.ingest(latest);
    } catch {
      /* keep the last good sample on transient errors */
    }
  };

  ctx.effect(
    () => {
      void sampler.start();
      void tick();
      const timer = setInterval(() => void tick(), config.sampleIntervalMs);
      // 卸载：停掉 adb 流、把未满一分钟的桶落盘并关闭 domain（关闭前的最后一次写入，不阻塞卸载流程）。
      return () => {
        clearInterval(timer);
        sampler.stop();
        return historyStore.close();
      };
    },
    'dsh-overhaul/float-monitor: sampling loop',
  );

  // 通过 DSH web 服务器暴露路由。无 webServer（headless profile）时保持惰性。
  ctx.inject(['webServer'], (webCtx) => {
    const route = (path, extra, handler, label) =>
      webCtx.effect(
        () => webCtx.webServer.register({ kind: 'exact', path, ...extra, handler }),
        label,
      );

    route(API_PATH, { auth: 'anonymous' }, (request, response) => {
      if (request.method !== 'GET' && request.method !== 'HEAD') return sendJson(response, 405, { ok: false });
      if (request.method === 'HEAD') {
        response.writeHead(200, { 'Cache-Control': 'no-store' });
        return response.end();
      }
      sendJson(response, 200, { ok: true, t: latest?.t ?? null, sample: latest, history });
    }, 'dsh-overhaul/float-monitor: snapshot route');

    route(HISTORY_PATH, { auth: 'anonymous' }, (request, response) => {
      (async () => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return sendJson(response, 405, { ok: false });
        if (request.method === 'HEAD') {
          response.writeHead(200, { 'Cache-Control': 'no-store' });
          return response.end();
        }
        const q = parseHistoryQuery(new URL(request.url ?? '/', 'http://x'));
        if (!q) return sendJson(response, 400, { ok: false, error: 'bad range' });
        const { points, partial } = await historyStore.query(q.from, q.to, q.step);
        sendJson(response, 200, {
          ok: true,
          from: q.from,
          to: q.to,
          step: q.step,
          partial,
          recorded: historyStore.enabled,
          retentionDays: historyStore.retentionDays,
          points,
        });
      })().catch((error) => sendJson(response, 500, { ok: false, error: String(error?.message ?? error) }));
    }, 'dsh-overhaul/float-monitor: history route');

    // 清空是写操作：按 DSH 规范走默认的登录态鉴权。
    route(CLEAR_PATH, {}, (request, response) => {
      (async () => {
        if (request.method !== 'POST') return sendJson(response, 405, { ok: false });
        const deleted = await historyStore.clear();
        sendJson(response, 200, { ok: true, deleted });
      })().catch((error) => sendJson(response, 500, { ok: false, error: String(error?.message ?? error) }));
    }, 'dsh-overhaul/float-monitor: history clear route');

    // 设置页：读当前配置 / 环境探测 / adb 状态；写回经 configEditor，组件随后重启。
    // 错误统一按 SettingsError 的 status 回，其它异常 500。
    const settingsRoute = (path, label, run) =>
      route(path, {}, (request, response) => {
        (async () => {
          if (request.method !== 'POST' && request.method !== 'GET') return sendJson(response, 405, { ok: false });
          const body = request.method === 'POST' ? await readJson(request) : {};
          const data = await run(body);
          sendJson(response, 200, { ok: true, ...data });
        })().catch((error) => {
          const status = error instanceof SettingsError ? error.status : 500;
          sendJson(response, status, { ok: false, error: String(error?.message ?? error), issues: error?.issues });
        });
      }, label);

    settingsRoute(SETTINGS_PATH, 'dsh-overhaul/float-monitor: settings route', (body) =>
      (Object.keys(body).length ? settings.update(body) : settings.read()));
    settingsRoute(ADB_CONNECT_PATH, 'dsh-overhaul/float-monitor: adb connect route', (body) => settings.adbConnect(body.address));
    settingsRoute(ADB_PAIR_PATH, 'dsh-overhaul/float-monitor: adb pair route', (body) => settings.adbPair(body.address, body.code));
  });
}

export { DEFAULTS };
