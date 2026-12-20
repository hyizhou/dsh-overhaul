/**
 * dsh-overhaul —— 浮窗资源监控「历史记录」页（包内 chunk：client.float-history.js）。
 *
 * 由 client.js 的 floatMonitor 功能在用户第一次切到「历史」页时经
 * require.async('./client.float-history.js') 按需加载，再同步 require 取得导出。
 * 注册格式遵循 DSH client-modules 的包内 chunk 约定：
 *   id = 包名，chunk = 'client.<name>.js'，factory 返回模块导出。
 *
 * 页面内容：时间范围切换（1 小时 / 6 小时 / 24 小时 / 7 天）→ 折线图（占用类指标
 * 共用 0–100% 坐标；网络、温度各自独立小图）→ 悬停读数 → 期间均值 / 峰值 → 清空。
 * 数据来自 GET /api/float-monitor/history?from&to&step（Host 按窗口聚合好的分钟桶）。
 * 文案经入口的 float-monitor 词典（props.t）获取；样式只用主题 token。
 */
window.__ModuleLoader__.load({
  id: 'dsh-overhaul',
  chunk: 'client.float-history.js',
  deps: [],
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useMemo, useRef } = React;

    const API = '/api/float-monitor/history';
    const REFRESH_MS = 60_000;
    /** 范围 → 时长与聚合窗口（秒）；窗口数控制在几十到一百多个点。 */
    const RANGES = [
      { id: '1h', ms: 3600_000, step: 60, label: 'range1h' },
      { id: '6h', ms: 6 * 3600_000, step: 300, label: 'range6h' },
      { id: '24h', ms: 24 * 3600_000, step: 900, label: 'range24h' },
      { id: '7d', ms: 7 * 24 * 3600_000, step: 3600, label: 'range7d' },
    ];
    const RANGE_IDS = RANGES.map((r) => r.id);
    const PCT_SERIES = [
      { key: 'cpu', label: 'cpu', color: 'var(--dsw-alias-state-business-primary)' },
      { key: 'mem', label: 'memory', color: '#8e7cc3' },
      { key: 'gpu', label: 'gpu', color: '#2fa8a0' },
    ];
    const COLORS = {
      rx: '#3b82f6', tx: '#f59e0b', temp: '#e06c4a',
    };

    // ── 格式化 ───────────────────────────────────────────────────────

    function fmtKbps(kbps) {
      if (!Number.isFinite(kbps)) return '—';
      if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
      return `${kbps.toFixed(0)} KB/s`;
    }
    const fmtPct = (v) => (Number.isFinite(v) ? `${Math.round(v)}%` : '—');
    const fmtTemp = (v) => (Number.isFinite(v) ? `${v.toFixed(1)} °C` : '—');
    const pad = (n) => String(n).padStart(2, '0');
    function fmtTime(ms, withDate) {
      const d = new Date(ms);
      return withDate ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    /** 序列的均值 / 峰值（跳过 null）。 */
    function stats(points, key, maxKey) {
      let sum = 0, n = 0, max = null;
      for (const p of points) {
        if (p[key] === null || p[key] === undefined) continue;
        sum += p[key]; n += 1;
        const m = maxKey ? (p[maxKey] ?? p[key]) : p[key];
        max = max === null ? m : Math.max(max, m);
      }
      return { avg: n ? sum / n : null, max };
    }

    /** 把点序列切成若干连续段：值为 null 或时间断档（> 1.5 窗口）处断开。 */
    function segments(points, key, step) {
      const segs = [];
      let cur = [];
      let prevT = null;
      for (const p of points) {
        const has = p[key] !== null && p[key] !== undefined;
        const continuous = has && prevT !== null && p.t - prevT <= step * 1500;
        if (has && (continuous || !cur.length)) {
          cur.push(p);
          prevT = p.t;
        } else {
          if (cur.length) segs.push(cur);
          cur = has ? [p] : [];
          prevT = has ? p.t : null;
        }
      }
      if (cur.length) segs.push(cur);
      return segs;
    }

    /** 向上取整到「好看」的上限。 */
    function niceMax(v) {
      if (!(v > 0)) return 1;
      const pow = Math.pow(10, Math.floor(Math.log10(v)));
      for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (v <= m * pow) return m * pow;
      return 10 * pow;
    }

    // ── 折线图 ───────────────────────────────────────────────────────

    /**
     * 通用折线图。series: [{ key, color, maxKey? }]；yMax 固定或自动。
     * 悬停显示竖线 + 读数；读数框放在图外（由父组件统一渲染）。
     */
    function FhChart({ points, series, step, yMax: yMaxProp, yFmt, height, onHover, hoverT, t }) {
      const W = 400;
      const PAD = { l: 34, r: 8, t: 8, b: 18 };
      const iw = W - PAD.l - PAD.r;
      const ih = height - PAD.t - PAD.b;
      // X domain: the queried range, widened when it holds a single sample so
      // ticks do not collapse onto one another.
      let from = points[0]?.t ?? 0;
      let to = points[points.length - 1]?.t ?? 1;
      if (to - from < step * 1000) {
        const half = (step * 1000 - (to - from)) / 2;
        from -= half;
        to += half;
      }
      const x = (ms) => PAD.l + (to > from ? ((ms - from) / (to - from)) * iw : iw / 2);
      const yMax = yMaxProp ?? niceMax(Math.max(1, ...points.flatMap((p) => series.map((s) => p[s.maxKey ?? s.key] ?? p[s.key] ?? 0))));
      const y = (v) => PAD.t + ih - (Math.max(0, Math.min(yMax, v)) / yMax) * ih;

      const paths = series.map((s) => ({
        ...s,
        segs: segments(points, s.key, step).map((seg) => {
          const d = seg.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(2)},${y(p[s.key]).toFixed(2)}`).join('');
          const base = y(0);
          const area = `${d}L${x(seg[seg.length - 1].t).toFixed(2)},${base.toFixed(2)}L${x(seg[0].t).toFixed(2)},${base.toFixed(2)}Z`;
          return { d, area };
        }),
      }));

      const gridY = yMaxProp ? [0.25, 0.5, 0.75] : [0.5];
      const ticks = useMemo(() => {
        const out = [];
        for (let i = 0; i <= 4; i++) out.push(from + ((to - from) * i) / 4);
        return out;
      }, [from, to]);
      const withDate = to - from > 26 * 3600_000;

      const onMove = (e) => {
        if (!points.length || !onHover) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const target = from + ratio * (to - from);
        let best = points[0];
        for (const p of points) if (Math.abs(p.t - target) < Math.abs(best.t - target)) best = p;
        onHover(best.t);
      };
      const hover = hoverT !== null && hoverT !== undefined ? points.find((p) => p.t === hoverT) : null;

      return h('svg', { viewBox: `0 0 ${W} ${height}`, width: '100%', height, style: { display: 'block' },
        onPointerMove: onMove, onPointerLeave: () => onHover?.(null) },
        // 网格与 y 轴标签
        ...gridY.map((g) => h('line', { key: `g${g}`, x1: PAD.l, x2: W - PAD.r, y1: PAD.t + ih * g, y2: PAD.t + ih * g,
          stroke: 'var(--dsw-alias-border-l2)', 'stroke-width': 0.5, 'stroke-dasharray': '2 3' })),
        h('text', { x: PAD.l - 4, y: PAD.t + 6, textAnchor: 'end', className: 'fhm-axis' }, yFmt(yMax)),
        ...gridY.map((g) => h('text', { key: `gl${g}`, x: PAD.l - 4, y: PAD.t + ih * g + 3, textAnchor: 'end', className: 'fhm-axis' }, yFmt(yMax * (1 - g)))),
        h('text', { x: PAD.l - 4, y: PAD.t + ih + 3, textAnchor: 'end', className: 'fhm-axis' }, yFmt(0)),
        // x 轴标签
        ...ticks.map((ms, i) => h('text', { key: `t${i}`, x: x(ms), y: height - 4,
          textAnchor: i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle', className: 'fhm-axis' }, fmtTime(ms, withDate))),
        // 面积 + 折线
        ...paths.flatMap((s, si) => [
          ...s.segs.map((seg, i) => h('path', { key: `a${si}-${i}`, d: seg.area, fill: s.color, opacity: 0.08 })),
          ...s.segs.map((seg, i) => h('path', { key: `l${si}-${i}`, d: seg.d, fill: 'none', stroke: s.color, 'stroke-width': 1.5,
            strokeLinejoin: 'round', strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' })),
        ]),
        // 悬停竖线与点
        hover
          ? [
            h('line', { key: 'hl', x1: x(hover.t), x2: x(hover.t), y1: PAD.t, y2: PAD.t + ih, stroke: 'var(--dsw-alias-label-tertiary)', 'stroke-width': 1, 'stroke-dasharray': '3 3' }),
            ...series.filter((s) => hover[s.key] !== null && hover[s.key] !== undefined)
              .map((s) => h('circle', { key: `hp${s.key}`, cx: x(hover.t), cy: y(hover[s.key]), r: 3, fill: s.color })),
          ]
          : [],
      );
    }

    /** 一个指标区：标题 + 均值/峰值 + 图例 + 图。 */
    function FhBlock({ title, points, series, step, yMax, yFmt, height, hoverT, setHoverT, t }) {
      return h('div', { className: 'fhm-block' },
        h('div', { className: 'fhm-block-head' },
          h('span', { className: 'fhm-block-title' }, title),
          h('span', { className: 'fhm-legend' },
            series.map((s) => h('span', { key: s.key, className: 'fhm-legend-item' },
              h('i', { className: 'fhm-dot', style: { background: s.color } }),
              t(s.label),
              (() => { const st = stats(points, s.key, s.maxKey); return h('span', { className: 'fhm-stat' }, `${t('avg')} ${yFmt(st.avg)} · ${t('peak')} ${yFmt(st.max)}`); })(),
            ))),
        ),
        h(FhChart, { points, series, step, yMax, yFmt, height, hoverT, onHover: setHoverT, t }),
      );
    }

    // ── 悬停读数 ─────────────────────────────────────────────────────

    function FhTooltip({ point, t, withDate }) {
      if (!point) return null;
      const row = (label, v) => h('div', { key: label, className: 'fhm-tip-row' }, h('span', null, label), h('b', null, v));
      return h('div', { className: `fhm-tip${point.__left ? '' : ' fhm-tip-right'}` },
        h('div', { className: 'fhm-tip-time' }, fmtTime(point.t, withDate)),
        row(t('cpu'), fmtPct(point.cpu)), row(t('memory'), fmtPct(point.mem)),
        point.gpu !== null ? row(t('gpu'), fmtPct(point.gpu)) : null,
        point.rx !== null ? row(t('network'), `↓ ${fmtKbps(point.rx)} · ↑ ${fmtKbps(point.tx)}`) : null,
        point.temp !== null ? row(t('temperature'), fmtTemp(point.temp)) : null,
      );
    }

    // ── 页面 ─────────────────────────────────────────────────────────

    function FmHistoryPanel({ t, stale }) {
      const [rangeId, setRangeId] = useState(() => {
        try { const v = localStorage.getItem('dsh-float-monitor:range'); return RANGE_IDS.includes(v) ? v : '1h'; } catch { return '1h'; }
      });
      const [data, setData] = useState(null); // { points, from, to, step, recorded, retentionDays }
      const [status, setStatus] = useState('loading'); // loading | ready | error
      const [hoverT, setHoverT] = useState(null);
      const [confirmClear, setConfirmClear] = useState(false);
      const [busy, setBusy] = useState(false);
      const range = RANGES.find((r) => r.id === rangeId) ?? RANGES[0];

      const load = useCallback(async (signal) => {
        const to = Date.now();
        const from = to - range.ms;
        const res = await fetch(`${API}?from=${from}&to=${to}&step=${range.step}`, { cache: 'no-store', signal });
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        if (body?.ok !== true || !Array.isArray(body.points)) throw new Error('bad payload');
        setData({ ...body, from, to });
        setStatus('ready');
      }, [range]);

      useEffect(() => {
        const controller = new AbortController();
        setStatus((s) => (s === 'ready' ? s : 'loading'));
        load(controller.signal).catch((e) => { if (e.name !== 'AbortError') setStatus('error'); });
        const timer = setInterval(() => { if (!document.hidden) load(controller.signal).catch(() => {}); }, REFRESH_MS);
        const onVis = () => { if (!document.hidden) load(controller.signal).catch(() => {}); };
        document.addEventListener('visibilitychange', onVis);
        return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', onVis); };
      }, [load]);

      const pickRange = (id) => {
        setRangeId(id);
        try { localStorage.setItem('dsh-float-monitor:range', id); } catch {}
      };

      const clear = async () => {
        setBusy(true);
        try {
          const res = await fetch(`${API}/clear`, { method: 'POST' });
          if (!res.ok || !(await res.json())?.ok) throw new Error(String(res.status));
          setConfirmClear(false);
          await load();
        } catch { setStatus('error'); } finally { setBusy(false); }
      };

      const points = data?.points ?? [];
      const has = (key) => points.some((p) => p[key] !== null && p[key] !== undefined);
      const withDate = (data?.to ?? 0) - (data?.from ?? 0) > 26 * 3600_000;
      const hover = hoverT !== null ? points.find((p) => p.t === hoverT) : null;
      const hoverPoint = hover
        ? { ...hover, __left: points.length > 1 && (hover.t - points[0].t) / (points[points.length - 1].t - points[0].t) < 0.55 }
        : null;

      return h('div', { className: 'fhm fhm-mounted' },
        h('style', { dangerouslySetInnerHTML: { __html: HISTORY_CSS } }),
        h('div', { className: 'fhm-ranges', role: 'tablist', 'aria-label': t('historyRange') },
          RANGES.map((r) => h('button', { key: r.id, type: 'button', role: 'tab', 'aria-selected': r.id === rangeId,
            className: `fhm-range${r.id === rangeId ? ' fhm-range-on' : ''}`, onClick: () => pickRange(r.id) }, t(r.label))),
          h('span', { className: 'fhm-spacer' }),
          status === 'ready' && data
            ? h('button', { type: 'button', className: 'fhm-clear', title: t('clearHistory'),
                'aria-label': t('clearHistory'), onClick: () => setConfirmClear(true) }, '🗑')
            : null,
        ),
        confirmClear
          ? h('div', { className: 'fhm-confirm' },
              h('span', null, t('clearConfirm')),
              h('button', { type: 'button', className: 'fhm-btn fhm-btn-danger', disabled: busy, onClick: clear }, t('clearYes')),
              h('button', { type: 'button', className: 'fhm-btn', disabled: busy, onClick: () => setConfirmClear(false) }, t('clearNo')),
            )
          : null,
        status === 'loading' ? h('div', { className: 'fhm-empty' }, t('loadingHistory')) : null,
        status === 'error' ? h('div', { className: 'fhm-empty' }, t('historyError')) : null,
        status === 'ready' && data
          ? (points.length
              ? h('div', { className: 'fhm-charts', onPointerLeave: () => setHoverT(null) },
                  h('div', { className: 'fhm-pct' },
                    h(FhBlock, { title: t('usageTitle'), points, series: PCT_SERIES.filter((s) => s.key !== 'gpu' || has('gpu')),
                      step: data.step, yMax: 100, yFmt: fmtPct, height: 150, hoverT, setHoverT, t }),
                    hoverPoint ? h(FhTooltip, { point: hoverPoint, t, withDate }) : null),
                  has('rx') || has('tx')
                    ? h(FhBlock, { title: t('network'), points,
                        series: [
                          ...(has('rx') ? [{ key: 'rx', label: 'netDown', color: COLORS.rx }] : []),
                          ...(has('tx') ? [{ key: 'tx', label: 'netUp', color: COLORS.tx }] : []),
                        ], step: data.step, yFmt: fmtKbps, height: 100, hoverT, setHoverT, t })
                    : null,
                  has('temp')
                    ? h(FhBlock, { title: t('temperature'), points, series: [{ key: 'temp', label: 'tempMax', color: COLORS.temp }],
                        step: data.step, yFmt: fmtTemp, height: 100, hoverT, setHoverT, t })
                    : null,
                  h('div', { className: 'fhm-foot' },
                    data.recorded === false ? h('span', { className: 'fhm-warn' }, t('recordingOff')) : null,
                    h('span', null, t('retentionNote').replace('{days}', String(data.retentionDays ?? '—'))),
                    stale ? h('span', { className: 'fhm-warn' }, t('stale')) : null),
                )
              : h('div', { className: 'fhm-empty' },
                  h('div', null, t('noHistory')),
                  h('div', { className: 'fhm-hint' }, data.recorded === false ? t('recordingOff') : t('noHistoryHint'))))
          : null,
      );
    }

    const HISTORY_CSS = `
.fhm{position:relative;font-family:var(--dsw-font-family-text,inherit);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px}
.fhm *{box-sizing:border-box}
.fhm-ranges{display:flex;align-items:center;gap:2px;margin-bottom:8px;padding:2px;border-radius:8px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-2) 70%, transparent)}
.fhm-range{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-weight:500;padding:2px 8px;border-radius:6px;cursor:pointer;white-space:nowrap}
.fhm-range:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.fhm-range-on{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel,0 1px 2px rgba(0,0,0,.08))}
.fhm-range:focus-visible,.fhm-btn:focus-visible,.fhm-clear:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.fhm-spacer{flex:1}
.fhm-clear{width:24px;height:24px;border:none;border-radius:999px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font-size:12px;line-height:1;flex:none}
.fhm-clear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-state-error-primary)}
.fhm-confirm{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 8px;padding:6px 8px;border-radius:8px;border:.5px solid var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-secondary)}
.fhm-confirm span{flex:1;min-width:120px}
.fhm-btn{border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;padding:2px 10px;border-radius:6px;cursor:pointer}
.fhm-btn:disabled{opacity:.5;cursor:default}
.fhm-btn-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.fhm-block{margin-bottom:8px}
.fhm-block-head{display:flex;flex-direction:column;gap:3px;margin-bottom:2px}
.fhm-block-title{font-weight:600;font-size:12px}
.fhm-legend{display:flex;flex-wrap:wrap;gap:2px 12px;color:var(--dsw-alias-label-tertiary)}
.fhm-legend-item{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.fhm-dot{display:inline-block;width:7px;height:7px;border-radius:50%;flex:none}
.fhm-stat{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.fhm-axis{font-size:9px;fill:var(--dsw-alias-label-tertiary);font-family:inherit}
.fhm-pct{position:relative}
.fhm-tip{position:absolute;top:46px;left:40px;z-index:2;pointer-events:none;min-width:132px;padding:6px 8px;border-radius:8px;background:var(--dsw-alias-bg-base);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-panel);font-size:11px}
.fhm-tip-right{left:auto;right:12px}
.fhm-tip-time{color:var(--dsw-alias-label-tertiary);margin-bottom:2px;font-variant-numeric:tabular-nums}
.fhm-tip-row{display:flex;justify-content:space-between;gap:10px;font-variant-numeric:tabular-nums}
.fhm-tip-row b{font-weight:500}
.fhm-empty{padding:16px 0;text-align:center;color:var(--dsw-alias-label-tertiary)}
.fhm-hint{font-size:10px;margin-top:4px;color:var(--dsw-alias-label-tertiary)}
.fhm-foot{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;color:var(--dsw-alias-label-tertiary);font-size:10px;padding-top:2px}
.fhm-warn{color:var(--dsw-alias-state-error-primary)}
`;

    return { FmHistoryPanel };
  },
});
