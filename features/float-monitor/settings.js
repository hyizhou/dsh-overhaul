/**
 * Float Monitor —— 设置页的 Host 侧：读当前配置与环境 / adb 状态、校验并写回组件 Config、adb 操作。
 *
 * 配置的单一来源是本行 Config（cordis.patch.yml）。写回走 DSH 的 configEditor：
 * `editor.edit(entry, current => ({ ...current, ...patch }))`——只改给出的字段，其余保持用户文件原样；
 * 写入后 Loader 重新协调，组件按新配置重启、采样器重建，页面随后重新读取。当前 profile 没有
 * configEditor 或取不到本行 entry（无法保存）时 read() 报 editable=false、update() 抛 cannot-edit。
 *
 * 路由（host.js 注册，均需登录态）：
 *   GET  /api/float-monitor/settings       → read()
 *   POST /api/float-monitor/settings       body = 要改的字段 → update(body)
 *   POST /api/float-monitor/adb/connect    body = { address? } → adbConnect(address)
 *   POST /api/float-monitor/adb/pair       body = { address, code } → adbPair(address, code)
 *
 * createSettingsService({ ctx, config, sampler, validate }) → { read, update, adbConnect, adbPair }
 */
import { PROFILES } from './env.js';
import { adbDevices, adbPair as runAdbPair } from './adb.js';

/** 可从页面修改的 Config 字段。 */
const EDITABLE = [
  'environment', 'adbEnabled', 'adbAddress',
  'showDisk', 'showSwap', 'showNetwork', 'showTemperature', 'showGpu', 'showBattery',
  'sampleIntervalMs', 'historyPoints', 'recordHistory', 'historyRetentionDays',
  'networkCommand', 'hostProcPath',
];
/** host:port（无线调试的地址形如 localhost:37xxx 或 192.168.31.161:37xxx）。 */
const ADDRESS_RE = /^[A-Za-z0-9.\-]+:\d{1,5}$/;
const CODE_RE = /^\d{6}$/;
/** adb devices 的结果缓存时间：页面轮询时不必每次起进程。 */
const DEVICES_TTL_MS = 10_000;

class SettingsError extends Error {
  constructor(message, status, extra) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

/** 读请求体 JSON；超过上限或不是 JSON → 抛错（由路由转 400）。 */
export function readJson(request, maxBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        reject(new SettingsError('body too large', 413));
        request.destroy();
      }
    });
    request.on('end', () => {
      if (body.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(body);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        resolve(parsed);
      } catch {
        reject(new SettingsError('body must be a JSON object', 400));
      }
    });
    request.on('error', (error) => reject(new SettingsError(String(error?.message ?? error), 400)));
  });
}

/** 档案表 → 页面预览用的来源清单（不含日志用的 label）。 */
const profilesForClient = () =>
  Object.fromEntries(Object.entries(PROFILES).map(([id, p]) => [id, {
    cpu: p.cpu, gpu: p.gpu, net: p.net, battery: p.battery, load: p.load, uptime: p.uptime, device: p.device,
  }]));

export function createSettingsService({ ctx, config, sampler, validate }) {
  const editor = () => (typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined);
  const entry = () => ctx.fiber?.entry;
  let devicesCache = { at: 0, list: [] };

  const devices = async () => {
    if (Date.now() - devicesCache.at < DEVICES_TTL_MS) return devicesCache.list;
    const list = await adbDevices();
    devicesCache = { at: Date.now(), list };
    return list;
  };

  return {
    /** { config, env: { id, evidence, forced }, adb: { …sampler.adbStatus(), devices }, profiles, editable }。 */
    async read() {
      const env = await sampler.ready;
      const [adb, list] = await Promise.all([sampler.adbStatus(), devices()]);
      return {
        config: { ...config },
        env: { id: env.id, evidence: env.evidence, forced: config.environment !== 'auto' },
        adb: { ...adb, devices: list },
        profiles: profilesForClient(),
        editable: !!(editor() && entry()),
      };
    },

    /**
     * 校验并写回。patch 里只认 EDITABLE 字段；用「当前生效配置 + patch」过一遍 Config 校验，
     * 有问题抛 400 并带 issues；通过后交给 configEditor。返回实际写入的字段名。
     */
    async update(patch) {
      const ed = editor();
      const ent = entry();
      if (!ed || !ent) throw new SettingsError('cannot-edit', 501);
      const next = {};
      for (const key of EDITABLE) {
        if (patch[key] !== undefined) next[key] = patch[key];
      }
      if (!Object.keys(next).length) return { changed: [] };
      const result = validate({ ...config, ...next });
      if (result.issues) {
        throw new SettingsError('invalid config', 400, { issues: result.issues });
      }
      await ed.edit(ent, (current) => ({ ...current, ...next }));
      return { changed: Object.keys(next) };
    },

    /** `adb connect`：地址取参数，没给则用配置里的；流已启动时随即重连。 */
    async adbConnect(address) {
      const target = String(address ?? '').trim() || config.adbAddress;
      if (!target) throw new SettingsError('no address', 400);
      if (!ADDRESS_RE.test(target)) throw new SettingsError('bad address', 400);
      const r = await sampler.adbConnect(target);
      devicesCache = { at: 0, list: [] };
      return { ...r, devices: await devices() };
    },

    /** `adb pair`：配对码 6 位数字，一分钟内有效；配对成功后仍需 connect（端口不同）。 */
    async adbPair(address, code) {
      const target = String(address ?? '').trim();
      const pin = String(code ?? '').trim();
      if (!ADDRESS_RE.test(target)) throw new SettingsError('bad address', 400);
      if (!CODE_RE.test(pin)) throw new SettingsError('bad code', 400);
      return runAdbPair('adb', target, pin);
    },
  };
}

export { EDITABLE, SettingsError };
