/**
 * Float Monitor —— Host 功能点（原 @local/dsh-float-monitor）。
 *
 * 按 sampleIntervalMs 采样 DSH Host 所在机器的系统资源
 * （CPU、内存、磁盘、网络、负载、开机时长），并通过 DSH web 服务器的
 * 匿名路由暴露最新快照与历史环形缓冲：
 *
 *   GET /api/float-monitor/snapshot
 *
 * Client 半体（client.js）轮询该路由并渲染半透明可拖拽胶囊浮窗。
 */

import { readFile, statfs } from 'node:fs/promises';
import * as os from 'node:os';

const API_PATH = '/api/float-monitor/snapshot';

const DEFAULTS = {
  sampleIntervalMs: 2000,
  historyPoints: 90,
  showDisk: true,
  showNetwork: true,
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

      if (src.sampleIntervalMs !== undefined) {
        const v = Number(src.sampleIntervalMs);
        if (!Number.isFinite(v) || v < 500) {
          issues.push({ path: ['sampleIntervalMs'], message: 'must be a number ≥ 500' });
        } else {
          config.sampleIntervalMs = Math.floor(v);
        }
      }
      if (src.historyPoints !== undefined) {
        const v = Number(src.historyPoints);
        if (!Number.isFinite(v) || v < 8 || v > 720) {
          issues.push({ path: ['historyPoints'], message: 'must be a number between 8 and 720' });
        } else {
          config.historyPoints = Math.floor(v);
        }
      }
      if (src.showDisk !== undefined && typeof src.showDisk !== 'boolean') {
        issues.push({ path: ['showDisk'], message: 'must be a boolean' });
      } else {
        config.showDisk = src.showDisk !== false;
      }
      if (src.showNetwork !== undefined && typeof src.showNetwork !== 'boolean') {
        issues.push({ path: ['showNetwork'], message: 'must be a boolean' });
      } else {
        config.showNetwork = src.showNetwork !== false;
      }
      return issues.length ? { issues } : { value: config };
    },
  },
};

/** Sum the busy/idle CPU times across every core. */
function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    const sum = t.user + t.nice + t.sys + t.irq + t.idle;
    idle += t.idle;
    total += sum;
  }
  return { idle, total };
}

/** Bytes → human-readable string, e.g. 12.3 GB. */
function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[u]}`;
}

/** Total RX/TX bytes: Linux /proc/net/dev when available, else interface counters. */
async function netBytes() {
  if (os.platform() === 'linux') {
    try {
      const text = await readFile('/proc/net/dev', 'utf-8');
      let rx = 0;
      let tx = 0;
      for (const line of text.split('\n').slice(1)) {
        const parts = line.trim().split(/:/);
        if (parts.length !== 2) continue;
        const fields = parts[1].trim().split(/\s+/).map(Number);
        if (fields.length < 10 || fields.some((n) => !Number.isFinite(n))) continue;
        rx += fields[0]; // rx bytes
        tx += fields[8]; // tx bytes
      }
      if (rx > 0 || tx > 0) return { rx, tx };
    } catch {
      /* fall through */
    }
  }
  let rx = 0;
  let tx = 0;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const iface of list) {
      if (iface.internal) continue;
      rx += iface.rx_bytes ?? 0;
      tx += iface.tx_bytes ?? 0;
    }
  }
  return { rx, tx };
}

/**
 * 插件入口（子路径插件 @local/dsh-oh/float-monitor）。
 * config 由本行 Config 校验解析：{ sampleIntervalMs, historyPoints, showDisk, showNetwork }
 */
export function apply(ctx, config) {
  let prev = null;
  /** @type {{t:number,cpu:number|null,mem:number}[]} */
  const history = [];
  let latest = null;

  const pushHistory = (s) => {
    history.push({ t: s.t, cpu: s.cpu, mem: s.mem.percent });
    const cap = config.historyPoints;
    if (history.length > cap) history.splice(0, history.length - cap);
  };

  /** One full sample of host resources. */
  const sampleOnce = async () => {
    const now = Date.now();
    const cpus = os.cpus().length;
    const c = cpuTimes();
    let cpu = null;
    if (prev?.cpuTimes) {
      const dTotal = c.total - prev.cpuTimes.total;
      const dIdle = c.idle - prev.cpuTimes.idle;
      if (dTotal > 0) cpu = Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100));
    }
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);
    const mem = {
      total: totalMem,
      used: usedMem,
      avail: freeMem,
      percent: totalMem > 0 ? (usedMem / totalMem) * 100 : 0,
      fmtTotal: fmtBytes(totalMem),
      fmtUsed: fmtBytes(usedMem),
    };
    const net = await netBytes();
    const sample = {
      t: now,
      cpu,
      cpuCores: cpus,
      mem,
      load: [...(os.loadavg?.() ?? [])].slice(0, 3),
      uptimeSec: Math.round(os.uptime()),
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
    };
    if (config.showDisk) {
      try {
        const s = await statfs('/');
        const total = s.bsize * s.blocks;
        const avail = s.bsize * s.bavail;
        sample.disk = {
          total,
          used: Math.max(0, total - s.bsize * s.bfree),
          avail,
          percent: total > 0 ? ((total - avail) / total) * 100 : 0,
          fmtTotal: fmtBytes(total),
          fmtUsed: fmtBytes(Math.max(0, total - s.bsize * s.bfree)),
        };
      } catch {
        sample.disk = null;
      }
    }
    if (config.showNetwork) {
      const dt = prev ? (now - prev.sample.t) / 1000 : 0;
      const dRx = prev && dt > 0 ? Math.max(0, (net.rx - prev.netBytes.rx) / dt / 1024) : null;
      const dTx = prev && dt > 0 ? Math.max(0, (net.tx - prev.netBytes.tx) / dt / 1024) : null;
      sample.net = {
        rxKbps: dRx,
        txKbps: dTx,
        fmtRx: dRx === null ? '—' : `${dRx.toFixed(1)} KB/s`,
        fmtTx: dTx === null ? '—' : `${dTx.toFixed(1)} KB/s`,
      };
    }
    return { sample, cpuTimes: c, netBytes: net };
  };

  const tick = async () => {
    try {
      const next = await sampleOnce();
      prev = next;
      latest = next.sample;
      pushHistory(latest);
    } catch {
      /* keep the last good sample on transient errors */
    }
  };

  ctx.effect(
    () => {
      void tick();
      const timer = setInterval(() => void tick(), config.sampleIntervalMs);
      return () => clearInterval(timer);
    },
    'dsh-oh/float-monitor: sampling loop',
  );

  // 通过 DSH web 服务器暴露快照。无 webServer（headless profile）时保持惰性。
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          auth: 'anonymous',
          handler(request, response) {
            if (request.method !== 'GET' && request.method !== 'HEAD') {
              response.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
              response.end();
              return;
            }
            response.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            });
            if (request.method === 'HEAD') {
              response.end();
              return;
            }
            response.end(
              JSON.stringify({
                ok: true,
                t: latest?.t ?? null,
                sample: latest,
                history,
              }),
            );
          },
        }),
      'dsh-oh/float-monitor: snapshot route',
    );
  });
}
