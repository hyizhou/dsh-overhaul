/**
 * dsh-float-monitor — Client half.
 *
 * Renders a semi-transparent, draggable capsule floating window in the
 * `shell.overlay` slot: collapsed it is a glanceable pill (CPU / memory),
 * tapping expands a detail panel with disk, network, load, uptime and a
 * CPU history sparkline. On narrow viewports the widget becomes a bottom
 * sheet so it stays usable on phones.
 *
 * Data arrives from the Host half through GET /api/float-monitor/snapshot.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-float-monitor',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useMemo } = React;

    const API = '/api/float-monitor/snapshot';
    const POLL_MS = 2500;
    const NARROW = '(max-width: 767px)';
    const POS_KEY = 'dsh-float-monitor:pos';
    // The capsule and the expanded panel share one stored position but have
    // very different sizes: dragging clamps to the element being dragged
    // (so the capsule can reach the screen edges), while the expanded
    // panel renders at a display-clamped position that keeps it fully
    // on screen.
    const PANEL_W = 300;
    const PANEL_H = 460;
    const CAPSULE_W = 200;
    const CAPSULE_H = 48;

    const zh = {
      title: '资源监控',
      cpu: 'CPU',
      memory: '内存',
      disk: '磁盘',
      network: '网络',
      load: '负载',
      uptime: '开机时长',
      host: '主机',
      cores: '核',
      expand: '展开资源详情',
      collapse: '收起',
      netDown: '↓',
      netUp: '↑',
      stale: '数据暂不可用',
      noData: '等待数据…',
      loadAria: '1/5/15 分钟负载',
    };
    const en = {
      title: 'Resource Monitor',
      cpu: 'CPU',
      memory: 'Memory',
      disk: 'Disk',
      network: 'Network',
      load: 'Load',
      uptime: 'Uptime',
      host: 'Host',
      cores: 'cores',
      expand: 'Expand resource details',
      collapse: 'Collapse',
      netDown: '↓',
      netUp: '↑',
      stale: 'Data unavailable',
      noData: 'Waiting for data…',
      loadAria: '1/5/15-minute load average',
    };

    /** Format seconds as e.g. "3d 4h" / "2h 15m" / "45m". */
    function fmtUptime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return '—';
      const d = Math.floor(sec / 86400);
      const h = Math.floor((sec % 86400) / 3600);
      const m = Math.floor((sec % 3600) / 60);
      if (d > 0) return `${d}d ${h}h`;
      if (h > 0) return `${h}h ${m}m`;
      return `${m}m`;
    }

    /** KB/s → KB/s or MB/s. */
    function fmtKbps(kbps) {
      if (kbps === null || kbps === undefined || !Number.isFinite(kbps)) return '—';
      if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
      return `${kbps.toFixed(0)} KB/s`;
    }

    function loadPos() {
      try {
        const raw = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null');
        if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
          return { x: raw.x, y: raw.y };
        }
      } catch {}
      return null;
    }

    function savePos(pos) {
      try {
        localStorage.setItem(POS_KEY, JSON.stringify(pos));
      } catch {}
    }

    /** Clamp a (x, y) origin so a box of w×h stays fully on screen. */
    function clampBox(x, y, w, h) {
      const vw = document.documentElement.clientWidth ?? window.innerWidth;
      const vh = document.documentElement.clientHeight ?? window.innerHeight;
      return {
        x: Math.max(8, Math.min(x, Math.max(8, vw - w - 8))),
        y: Math.max(8, Math.min(y, Math.max(8, vh - h - 8))),
      };
    }

    /** Usage bar colour: calm accent, amber past 70%, error past 90%. */
    function barColor(pct) {
      if (pct >= 90) return 'var(--dsw-alias-state-error-primary)';
      if (pct >= 70) return 'var(--dsw-alias-state-warning-primary, #e6a23c)';
      return 'var(--dsw-alias-state-business-primary)';
    }

    /** Live CPU history sparkline drawn from the host history ring. */
    function Sparkline({ history }) {
      const pts = (history ?? []).filter((p) => p && Number.isFinite(p.cpu));
      if (pts.length < 2) return null;
      const w = 100;
      const hgt = 32;
      const step = w / (pts.length - 1);
      const d = pts
        .map((p, i) => `${(i * step).toFixed(3)},${(100 - (p.cpu / 100) * hgt).toFixed(3)}`)
        .join(' ');
      return h('svg', {
        viewBox: `0 0 ${w} ${hgt}`,
        preserveAspectRatio: 'none',
        width: '100%',
        height: hgt,
        'aria-hidden': true,
        style: { display: 'block' },
      }, h('polyline', {
        points: d,
        fill: 'none',
        stroke: 'var(--dsw-alias-state-business-primary)',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        vectorEffect: 'non-scaling-stroke',
      }));
    }

    /** Collapsed pill: CPU / memory mini stats, draggable, tap to expand. */
    function Capsule({ sample, t, aria, onActivate, drag }) {
      const cpu = sample?.cpu;
      const mem = sample?.mem?.percent;
      return h('div', {
        className: 'fm-capsule',
        role: 'button',
        tabIndex: 0,
        'aria-label': aria,
        ...drag,
        onKeyDown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onActivate();
          }
        },
      },
        h('div', { className: 'fm-capsule-stat' },
          h('span', { className: 'fm-capsule-label' }, t('cpu')),
          h('span', { className: 'fm-capsule-value' }, Number.isFinite(cpu) ? `${Math.round(cpu)}%` : '—'),
          h('span', { className: 'fm-capsule-bar' },
            h('span', {
              className: 'fm-capsule-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, cpu ?? 0))}%`, background: barColor(cpu ?? 0) },
            })),
        ),
        h('span', { className: 'fm-capsule-sep' }),
        h('div', { className: 'fm-capsule-stat' },
          h('span', { className: 'fm-capsule-label' }, t('memory')),
          h('span', { className: 'fm-capsule-value' }, Number.isFinite(mem) ? `${Math.round(mem)}%` : '—'),
          h('span', { className: 'fm-capsule-bar' },
            h('span', {
              className: 'fm-capsule-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, mem ?? 0))}%`, background: barColor(mem ?? 0) },
            })),
        ),
      );
    }

    /** Expanded detail panel (desktop floating card / mobile bottom sheet). */
    function Panel({ sample, history, t, mobile, stale, onCollapse, drag }) {
      const s = sample;
      const row = (label, value, pct) => h('div', { className: 'fm-row' },
        h('div', { className: 'fm-row-head' },
          h('span', { className: 'fm-row-label' }, label),
          h('span', { className: 'fm-row-value' }, value),
        ),
        pct === undefined || pct === null || !Number.isFinite(pct)
          ? null
          : h('span', { className: 'fm-row-bar' },
            h('span', {
              className: 'fm-row-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, pct))}%`, background: barColor(pct) },
            })),
      );
      return h('div', {
        className: mobile ? 'fm-panel fm-panel-sheet' : 'fm-panel',
      },
        h('div', { className: 'fm-grabber', 'aria-hidden': true }),
        h('div', { className: 'fm-panel-head', ...(mobile ? {} : drag) },
          h('span', { className: 'fm-panel-title' }, t('title')),
          stale ? h('span', { className: 'fm-stale' }, t('stale')) : null,
          h('button', {
            type: 'button',
            className: 'fm-collapse',
            'aria-label': t('collapse'),
            onClick: onCollapse,
          }, '×'),
        ),
        h('div', { className: 'fm-spark' }, h(Sparkline, { history })),
        s
          ? h('div', { className: 'fm-rows' },
            row(t('cpu'), `${Math.round(s.cpu ?? 0)}% · ${s.cpuCores ?? '—'} ${t('cores')}`, s.cpu),
            row(t('memory'), `${s.mem?.fmtUsed} / ${s.mem?.fmtTotal}`, s.mem?.percent),
            s.disk ? row(t('disk'), `${s.disk.fmtUsed} / ${s.disk.fmtTotal}`, s.disk.percent) : null,
            s.net
              ? h('div', { className: 'fm-row fm-row-inline' },
                h('span', { className: 'fm-row-label' }, t('network')),
                h('span', { className: 'fm-row-value' },
                  `${t('netDown')} ${fmtKbps(s.net.rxKbps)} · ${t('netUp')} ${fmtKbps(s.net.txKbps)}`),
              )
              : null,
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('load')),
              h('span', { className: 'fm-row-value', title: t('loadAria') },
                (s.load ?? []).map((v) => (Number.isFinite(v) ? v.toFixed(2) : '—')).join(' / ') || '—'),
            ),
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('uptime')),
              h('span', { className: 'fm-row-value' }, fmtUptime(s.uptimeSec)),
            ),
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('host')),
              h('span', { className: 'fm-row-value fm-row-host' }, `${s.hostname} · ${s.platform}`),
            ),
          )
          : h('div', { className: 'fm-empty' }, t('noData')),
      );
    }

    function FloatMonitor(props) {
      const t = props.t;
      const [sample, setSample] = useState(null);
      const [history, setHistory] = useState([]);
      const [expanded, setExpanded] = useState(false);
      const [stale, setStale] = useState(false);
      const [pos, setPos] = useState(loadPos);
      const [narrow, setNarrow] = useState(
        () => typeof window !== 'undefined' && window.matchMedia?.(NARROW)?.matches,
      );
      const drag = useRef(null);

      // Narrow-viewport tracking + position clamping on resize.
      useEffect(() => {
        const mq = window.matchMedia?.(NARROW);
        const onMq = () => setNarrow(mq?.matches ?? false);
        mq?.addEventListener?.('change', onMq);
        const onResize = () => {
          setPos((p) => {
            if (!p) return p;
            // Keep the capsule (which renders at the stored position when
            // collapsed) inside the viewport; the expanded panel clamps
            // its own display position separately.
            const next = clampBox(p.x, p.y, CAPSULE_W, CAPSULE_H);
            return next.x === p.x && next.y === p.y ? p : next;
          });
        };
        window.addEventListener('resize', onResize);
        return () => {
          mq?.removeEventListener?.('change', onMq);
          window.removeEventListener('resize', onResize);
        };
      }, []);

      // Polling: one in-flight request at a time, paused while hidden.
      useEffect(() => {
        let stopped = false;
        let timer = null;
        let controller = null;
        const tick = async () => {
          if (stopped || document.hidden || controller) return;
          controller = new AbortController();
          try {
            const res = await fetch(API, { cache: 'no-store', signal: controller.signal });
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            if (stopped) return;
            if (data?.ok !== true || !data.sample) throw new Error('bad payload');
            setSample(data.sample);
            setHistory(Array.isArray(data.history) ? data.history : []);
            setStale(false);
          } catch {
            if (!stopped) setStale(true);
          } finally {
            controller = null;
          }
        };
        void tick();
        timer = setInterval(tick, POLL_MS);
        const onVisible = () => {
          if (!document.hidden) void tick();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          stopped = true;
          if (timer) clearInterval(timer);
          controller?.abort();
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, []);

      // Clamp a position restored from localStorage once on mount: the
      // window may have been resized since the position was saved.
      useEffect(() => {
        setPos((p) => {
          if (!p) return p;
          const next = clampBox(p.x, p.y, CAPSULE_W, CAPSULE_H);
          return next.x === p.x && next.y === p.y ? p : next;
        });
      }, []);

      // Escape collapses an expanded panel.
      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') setExpanded(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, []);

      // Pointer-drag: capture, move the fixed box under the pointer,
      // clamp to the viewport using the DRAGGED element's own size, so the
      // capsule can reach the screen edges. A still pointer is a tap.
      const beginDrag = useCallback((e) => {
        if (e.button !== undefined && e.button !== 0) return;
        // Never start a drag on a control: keep its click intact.
        if (e.target?.closest?.('button, a, input, textarea, select')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        // Dragging the expanded panel's head must clamp to the whole PANEL
        // box, not the head bar's own size, or the panel would slide off.
        const isPanelHead = e.currentTarget.classList?.contains('fm-panel-head');
        drag.current = {
          id: e.pointerId,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          offX: e.clientX - rect.left,
          offY: e.clientY - rect.top,
          w: isPanelHead ? PANEL_W : rect.width,
          h: isPanelHead ? PANEL_H : rect.height,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {}
      }, []);

      const moveDrag = useCallback((e) => {
        const node = drag.current;
        if (!node || node.id !== e.pointerId) return;
        if (!node.moved) {
          // Ignore jitter inside the tap slop: a still pointer is a tap.
          if (Math.hypot(e.clientX - node.startX, e.clientY - node.startY) < 4) return;
          node.moved = true;
        }
        const next = clampBox(e.clientX - node.offX, e.clientY - node.offY, node.w, node.h);
        setPos(next);
      }, []);

      const endDrag = useCallback((e) => {
        const node = drag.current;
        drag.current = null;
        if (!node || node.id !== e.pointerId) return;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
        if (node.moved) {
          setPos((p) => {
            if (p) savePos(p);
            return p;
          });
        } else {
          // A still pointer is a tap: expand (no-op when already expanded,
          // e.g. a tap on the expanded panel's drag header).
          setExpanded(true);
        }
      }, []);

      const toggle = useCallback(() => setExpanded((v) => !v), []);

      // Pointer handlers shared by the capsule and the expanded panel's head.
      const handlers = useMemo(
        () => ({
          onPointerDown: beginDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
        }),
        [beginDrag, moveDrag, endDrag],
      );

      // Display position: the capsule renders at its stored position (so it
      // can sit at the screen edges); the expanded panel renders at a
      // position clamped to the PANEL box, so the whole panel stays on
      // screen even when the capsule's stored position is near an edge.
      const vw = document.documentElement.clientWidth ?? window.innerWidth;
      const vh = document.documentElement.clientHeight ?? window.innerHeight;
      let style;
      if (narrow && expanded) {
        style = undefined; // CSS-anchored bottom sheet
      } else if (!pos) {
        if (expanded) {
          // Default anchor for the panel: bottom-right when it fits,
          // top-left on a short viewport so the panel's top is never cut.
          style = vw - 32 >= PANEL_W && vh - 32 >= PANEL_H
            ? { right: '16px', bottom: '16px' }
            : { left: '16px', top: '16px' };
        } else {
          style = { right: '16px', bottom: '16px' };
        }
      } else if (!expanded) {
        style = { left: `${pos.x}px`, top: `${pos.y}px` };
      } else {
        const d = clampBox(pos.x, pos.y, PANEL_W, PANEL_H);
        style = { left: `${d.x}px`, top: `${d.y}px` };
      }

      const rootClass = ['fm-root', expanded ? 'fm-root-expanded' : '', narrow ? 'fm-root-narrow' : '']
        .filter(Boolean)
        .join(' ');

      return h('div', {
        className: rootClass,
        style: narrow && expanded ? undefined : style,
      },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        expanded
          ? h(Panel, {
            sample,
            history,
            t,
            mobile: narrow,
            stale,
            onCollapse: () => setExpanded(false),
            drag: handlers,
          })
          : h(Capsule, {
            sample,
            t,
            aria: t('expand'),
            onActivate: toggle,
            drag: handlers,
          }),
      );
    }

    const CSS = `
.fm-root{position:fixed;z-index:30;pointer-events:auto;font-family:var(--dsw-font-family-text,inherit);color:var(--dsw-alias-label-primary)}
.fm-capsule{display:flex;align-items:center;gap:10px;box-sizing:border-box;width:max-content;min-height:44px;padding:7px 14px;border-radius:999px;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;background:color-mix(in srgb, var(--dsw-alias-bg-base) 66%, transparent);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-panel);backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(14px));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(14px));transition:box-shadow .15s}
.fm-capsule:hover{box-shadow:var(--dsw-elevation-prominent)}
.fm-root-narrow .fm-capsule{min-height:40px;padding:6px 12px}
.fm-capsule-stat{display:flex;flex-direction:column;gap:2px;min-width:52px}
.fm-capsule-label{font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em}
.fm-capsule-value{font-size:13px;font-weight:600;line-height:18px;font-variant-numeric:tabular-nums}
.fm-capsule-bar{height:3px;border-radius:2px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-2) 70%, transparent);overflow:hidden}
.fm-capsule-bar-fill{display:block;height:100%;border-radius:2px;transition:width .5s ease}
.fm-capsule-sep{width:1px;align-self:stretch;background:var(--dsw-alias-border-l2)}
.fm-panel{box-sizing:border-box;width:300px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 16px);overflow-y:auto;padding:10px 12px 12px;border-radius:var(--dsw-radius-xl,16px);background:color-mix(in srgb, var(--dsw-alias-bg-base) 78%, transparent);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-prominent);backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(18px));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(18px))}
.fm-panel *{user-select:text;-webkit-user-select:text}
.fm-grabber{display:none}
.fm-panel-head{display:flex;align-items:center;gap:8px;margin-bottom:6px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.fm-panel-title{font-size:13px;font-weight:600;flex:1;min-width:0;overflow-wrap:anywhere}
.fm-stale{font-size:10px;color:var(--dsw-alias-state-error-primary);flex:none}
.fm-collapse{width:24px;height:24px;border:none;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;cursor:pointer;flex:none}
.fm-collapse:hover{background:var(--dsw-alias-interactive-bg-hover)}
.fm-spark{margin:2px 0 8px}
.fm-rows{display:flex;flex-direction:column;gap:7px}
.fm-row{display:flex;flex-direction:column;gap:4px;min-width:0}
.fm-row-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;min-width:0}
.fm-row-label{font-size:11px;color:var(--dsw-alias-label-tertiary);flex:none;line-height:16px}
.fm-row-value{font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;text-align:right;min-width:0;overflow-wrap:anywhere;line-height:17px}
.fm-row-bar{height:4px;border-radius:2px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-2) 70%, transparent);overflow:hidden}
.fm-row-bar-fill{display:block;height:100%;border-radius:2px;transition:width .5s ease}
.fm-row-inline{flex-direction:row;align-items:baseline;justify-content:space-between}
.fm-row-host{white-space:normal;word-break:break-word;text-align:right}
.fm-empty{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:12px 0;text-align:center}
.fm-panel-sheet{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));top:auto;width:auto;max-height:min(70dvh,560px);overflow-y:auto;border-radius:var(--dsw-radius-xl,16px)}
.fm-panel-sheet .fm-grabber{display:block;width:36px;height:4px;border-radius:2px;background:var(--dsw-alias-border-l3);margin:2px auto 8px}
.fm-panel-sheet .fm-panel-head{cursor:default}
@media (prefers-reduced-transparency:reduce){.fm-capsule,.fm-panel{background:var(--dsw-alias-bg-base);backdrop-filter:none;-webkit-backdrop-filter:none}}
@media (pointer:coarse){.fm-capsule{min-height:44px}}
`;

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const NS = 'float-monitor';
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'float-monitor: dictionaries');
        const t = ctx.locale.bind(NS);
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-float-monitor',
            order: 100,
            locale: NS,
            inject: () => ({ t }),
          }, FloatMonitor),
        );
      },
    };
  },
});
