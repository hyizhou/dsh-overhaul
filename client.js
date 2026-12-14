/**
 * dsh_oh — Client half（合并自 @local/skill-manager 与 @local/dsh-float-monitor）。
 *
 * 每个功能点是独立的 Loader 行（可在插件详情页「包含的组件」里单独开关）。
 * 宿主限制：一个包只能有一个 client 入口，所以三个功能的 UI 共用本文件；
 * 但文件内部按功能做**分段隔离**——每个功能在自己的闭包里定义，定义期的
 * 异常只让该功能缺席，不影响其它功能（见 defineFeature）。
 *
 * Client 周期期探测各功能点的 Host 路由是否存活：
 *   - /skill-manager/list            存活 → 挂载侧栏“技能”面板图标 + 主栏管理面板
 *   - /api/float-monitor/snapshot    存活 → 挂载 shell.overlay 半透明资源胶囊浮窗
 *   - /api/login-hider/ping          存活 → 禁用宿主 ui-settings-account；消失 → 恢复
 * （Girlfriend 预设为纯 Host 侧功能点，无需探测）
 * 组件开关翻转（路由出现/消失）后，页面会在数秒内自动挂载/卸载对应 UI。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-oh',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef, useMemo } = React;

    const FEATURES_POLL_MS = 5000;

    /**
     * 在隔离闭包里定义一个功能。define 抛错（定义期异常，如某个组件
     * 模块级求值失败）只让该功能返回 null，其它功能不受影响。
     * 返回的 feature 形如 { probe, register(ctx) }。
     */
    function defineFeature(id, define) {
      try {
        return define();
      } catch (error) {
        console.error(`[dsh-oh] feature "${id}" failed to define:`, error);
        return null;
      }
    }

    /**
     * 功能表：key 为功能名，value 为 defineFeature 的结果。
     * 每个功能自包含：探测路由、注册/卸载逻辑都在自己的闭包里，
     * 功能之间零引用。新增功能只需在此追加一项。
     */
    const FEATURES = {

    // ══════════════════════════════════════════════════════════════
    // Section 1: Skill Manager UI（技能管理器面板）
    // ================================================================

    skillManager: defineFeature('skillManager', function () {
    const SM_API = {
      async list() {
        const res = await fetch('/skill-manager/list');
        return res.json();
      },
      async add(name, description, body) {
        const res = await fetch('/skill-manager/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, description, body }),
        });
        return res.json();
      },
      async delete(directory, name) {
        const res = await fetch('/skill-manager/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ directory, name }),
        });
        return res.json();
      },
      async importZip(base64Data, filename) {
        const res = await fetch('/skill-manager/scan-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: base64Data, filename }),
        });
        return res.json();
      },
      async confirmZip(base64Data, filename) {
        const res = await fetch('/skill-manager/confirm-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: base64Data, filename }),
        });
        return res.json();
      },
      async scanGit(url, subdir) {
        const res = await fetch('/skill-manager/scan-git', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, subdir }),
        });
        return res.json();
      },
      async confirmGit(url, subdir) {
        const res = await fetch('/skill-manager/confirm-git', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, subdir }),
        });
        return res.json();
      },
    };

    function useIsMobile() {
      const [mobile, setMobile] = useState(
        typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches
      );
      useEffect(function () {
        const mq = window.matchMedia('(max-width: 768px)');
        const handler = function (e) { setMobile(e.matches); };
        mq.addEventListener('change', handler);
        return function () { mq.removeEventListener('change', handler); };
      }, []);
      return mobile;
    }

    // ── Theme styles（技能管理器 · sm-* 前缀）────────────────────

    const SM_CSS = `
.sm-page{height:100%;overflow-y:auto;scrollbar-gutter:stable;font-family:var(--dsw-font-family-text,inherit);color:var(--dsw-alias-label-primary)}
.sm-page-fill{display:flex;flex-direction:column;align-items:center;overflow-y:auto;overflow-x:hidden}
.sm-wrap{box-sizing:border-box;max-width:880px;margin:0 auto;padding:26px 24px 56px}
.sm-wrap-fill{box-sizing:border-box;width:100%;max-width:880px;flex:1;min-height:0;margin:0;display:flex;flex-direction:column;padding:26px 24px 16px}
.sm-head{display:flex;align-items:flex-start;gap:14px;margin-bottom:18px}
.sm-logo{width:42px;height:42px;border-radius:12px;flex:none;display:flex;align-items:center;justify-content:center;background:linear-gradient(140deg,var(--dsw-alias-button-primary-hover),var(--dsw-alias-button-primary-fill));box-shadow:0 3px 10px rgba(0,0,0,.16);color:var(--dsw-alias-label-primary-foreground)}
.sm-logo svg{width:21px;height:21px}
.sm-titles{flex:1;min-width:0}
.sm-head-actions{display:flex;gap:8px;flex:none;align-items:center}
.sm-title{font-size:19px;font-weight:700;line-height:1.3;margin:0}
.sm-sub{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin-top:3px;line-height:1.5}
.sm-actions{display:flex;gap:8px;flex:none;padding-top:2px}
.sm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:10px;font-size:13px;font-weight:500;cursor:pointer;border:1px solid transparent;padding:8px 14px;line-height:1.2;font-family:inherit;transition:background .15s,border-color .15s,box-shadow .15s,opacity .15s,filter .15s}
.sm-btn:disabled{opacity:.55;cursor:default}
.sm-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sm-btn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.sm-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);box-shadow:0 3px 12px rgba(0,0,0,.2)}
.sm-btn-ghost{background:transparent;border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.sm-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.sm-btn-danger{background:transparent;border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);color:var(--dsw-alias-state-error-primary)}
.sm-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.sm-btn-danger-solid{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}
.sm-btn-danger-solid:hover:not(:disabled){box-shadow:0 3px 12px color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent)}
.sm-search{position:relative;margin:0 0 18px}
.sm-search svg{position:absolute;left:11px;top:50%;transform:translateY(-50%);color:var(--dsw-alias-label-secondary)}
.sm-search input{width:100%;box-sizing:border-box;padding:9px 12px 9px 33px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;outline:none;font-family:inherit;transition:border-color .15s,box-shadow .15s}
.sm-search input:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,transparent)}
.sm-section{margin-bottom:22px}
.sm-sec-head{display:flex;align-items:center;gap:8px;margin-bottom:10px}
.sm-sec-title{font-size:13px;font-weight:600}
.sm-count{font-size:11px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-radius:999px;padding:1px 8px;line-height:16px}
.sm-chip{font-size:11px;border-radius:6px;padding:2px 8px;line-height:16px;border:1px solid;white-space:nowrap}
.sm-chip-success{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,transparent)}
.sm-chip-idle{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.sm-chip-error{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.sm-list{display:flex;flex-direction:column;gap:8px}
.sm-card{display:flex;align-items:center;gap:12px;padding:11px 14px;border-radius:12px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);cursor:pointer;transition:border-color .15s,background .15s,transform .15s,box-shadow .15s}
.sm-card:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);transform:translateY(-1px);box-shadow:0 4px 12px rgba(0,0,0,.09)}
.sm-card-main{flex:1;min-width:0}
.sm-name{font-size:14px;font-weight:600;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-desc{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-del{flex:none;display:inline-flex;align-items:center;gap:4px;opacity:0;border:none;background:transparent;color:var(--dsw-alias-state-error-primary);font-size:12px;cursor:pointer;padding:5px 9px;border-radius:8px;font-family:inherit;transition:opacity .15s,background .15s}
.sm-card:hover .sm-del{opacity:.85}
.sm-del:hover{opacity:1;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.sm-chevron{flex:none;width:14px;height:14px;color:var(--dsw-alias-label-secondary);opacity:0;transition:opacity .15s,transform .15s}
.sm-card:hover .sm-chevron{opacity:.7;transform:translateX(2px)}
@media (pointer:coarse){.sm-del{opacity:1}.sm-chevron{display:none}}
.sm-empty{border:1.5px dashed var(--dsw-alias-border-l2);border-radius:12px;padding:20px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px}
.sm-empty-sub{font-size:12px;opacity:.72;margin-top:4px}
.sm-skel{height:58px;border-radius:12px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);animation:sm-pulse 1.4s ease-in-out infinite}
.sm-skel+.sm-skel{margin-top:8px}
@keyframes sm-pulse{0%,100%{opacity:1}50%{opacity:.45}}
.sm-back{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:9px;padding:6px 12px;font-size:12.5px;cursor:pointer;margin-bottom:14px;font-family:inherit;transition:color .15s,background .15s,border-color .15s}
.sm-back:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
.sm-hero{display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:16px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);margin-bottom:14px}
.sm-hero-compact{padding:12px 14px;gap:8px;margin-bottom:14px}
.sm-confirm-inline{display:flex;gap:8px;flex:none;flex-wrap:wrap;justify-content:flex-end}
.sm-hero-desc{font-size:13px;color:var(--dsw-alias-label-secondary);line-height:1.6}
.sm-meta{display:flex;flex-wrap:wrap;gap:6px}
.sm-path{font-family:'SF Mono',Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-radius:8px;padding:4px 8px;word-break:break-all;line-height:1.5}
.sm-code{border-radius:14px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);overflow:hidden;margin-bottom:14px}
.sm-code-fill{flex:1;min-height:0;display:flex;flex-direction:column;margin-bottom:0}
.sm-code-head{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 60%,transparent)}
.sm-code-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-brand-primary);opacity:.7;flex:none}
.sm-code-name{font-family:'SF Mono',Consolas,monospace;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.sm-copy{margin-left:auto;display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:7px;padding:3px 9px;font-size:11.5px;cursor:pointer;font-family:inherit;transition:color .15s,background .15s}
.sm-copy:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.sm-pre{margin:0;padding:14px 16px;font-family:'SF Mono','Fira Code',Consolas,monospace;font-size:12.5px;line-height:1.75;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word;overflow-y:auto;max-height:56vh}
.sm-pre-fill{flex:1;min-height:0;max-height:none}
.sm-danger{display:flex;align-items:center;justify-content:space-between;gap:12px;border-radius:14px;padding:12px 16px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 25%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,transparent)}
.sm-danger-text{font-size:12.5px;color:var(--dsw-alias-label-secondary);line-height:1.5}
.sm-danger-text b{color:var(--dsw-alias-state-error-primary);font-weight:600}
.sm-danger-actions{display:flex;gap:8px;flex-shrink:0}
.sm-confirm{position:sticky;bottom:14px;display:flex;align-items:center;gap:12px;margin-top:14px;padding:12px 16px;border-radius:14px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1));border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);box-shadow:0 10px 30px rgba(0,0,0,.22)}
.sm-confirm-main{flex:1;min-width:0}
.sm-confirm-title{font-size:13px;font-weight:600;word-break:break-all}
.sm-confirm-sub{font-size:11.5px;color:var(--dsw-alias-label-secondary);margin-top:2px}
.sm-form{border-radius:16px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);padding:20px}
.sm-field{margin-bottom:16px}
.sm-field:last-child{margin-bottom:0}
.sm-label{display:flex;align-items:center;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-bottom:7px}
.sm-label-hint{margin-left:auto;font-weight:400;font-size:11.5px;color:color-mix(in srgb,var(--dsw-alias-label-secondary) 75%,transparent)}
.sm-input,.sm-textarea{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13.5px;outline:none;font-family:inherit;transition:border-color .15s,box-shadow .15s}
.sm-input:focus,.sm-textarea:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,transparent)}
.sm-textarea{font-family:'SF Mono','Fira Code',Consolas,monospace;font-size:13px;line-height:1.75;min-height:220px;resize:vertical}
.sm-form-fill{flex:1;min-height:0;display:flex;flex-direction:column}
.sm-textarea-fill{flex:1;min-height:60vh;resize:none}
.sm-textarea-desc{width:100%;min-height:0;resize:vertical;line-height:1.6}
.sm-field-err{margin-top:6px;font-size:12px;color:var(--dsw-alias-state-error-primary)}
.sm-foot{display:flex;align-items:center;gap:10px;margin-top:18px}
.sm-foot-hint{flex:1;font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5}
.sm-seg{display:inline-flex;gap:2px;padding:3px;border-radius:11px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);margin-bottom:16px}
.sm-seg-btn{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12.5px;font-weight:500;padding:6px 18px;border-radius:8px;cursor:pointer;font-family:inherit;transition:color .15s,background .15s,box-shadow .15s}
.sm-seg-btn:hover{color:var(--dsw-alias-label-primary)}
.sm-seg-on{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 1px 4px rgba(0,0,0,.14)}
.sm-drop{border:1.5px dashed var(--dsw-alias-border-l2);border-radius:14px;padding:38px 20px;text-align:center;cursor:pointer;background:transparent;transition:border-color .15s,background .15s}
.sm-drop:hover{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,transparent)}
.sm-drop-icon{color:color-mix(in srgb,var(--dsw-alias-label-secondary) 70%,transparent);margin-bottom:10px}
.sm-drop-title{font-size:14px;font-weight:600}
.sm-drop-sub{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:5px;line-height:1.6}
.sm-scan-sum{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;margin-bottom:10px}
.sm-scan-sum svg{color:var(--dsw-alias-state-success-primary);flex:none}
.sm-row-chip{flex:none}
.sm-spin{width:13px;height:13px;border-radius:50%;border:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 30%,transparent);border-top-color:var(--dsw-alias-brand-primary);animation:sm-rotate .7s linear infinite;flex:none}
@keyframes sm-rotate{to{transform:rotate(360deg)}}
.sm-toast{position:fixed;bottom:28px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:9px 16px;border-radius:12px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1));border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);font-size:13px;box-shadow:0 8px 28px rgba(0,0,0,.2);z-index:10000;max-width:86vw}
.sm-dot{width:8px;height:8px;border-radius:50%;flex:none}
@media (prefers-reduced-motion:reduce){.sm-card,.sm-btn,.sm-chevron{transition:none}.sm-card:hover{transform:none}.sm-skel{animation:none}}
@media (max-width:768px){
  .sm-wrap:not(.sm-wrap-fill){padding:16px 14px calc(28px + env(safe-area-inset-bottom,0px))}
  .sm-wrap-fill{padding:12px 12px calc(12px + env(safe-area-inset-bottom,0px))}
  /* 列表页头：标题独占一行，操作按钮平铺 */
  .sm-head{flex-wrap:wrap;gap:10px;margin-bottom:14px}
  .sm-head .sm-titles{flex-basis:100%;order:-1}
  .sm-actions{width:100%;padding-top:0}
  .sm-actions .sm-btn{flex:1;justify-content:center}
  /* 二级页头：返回+标题一行，操作区换行靠右 */
  .sm-head .sm-head-actions{flex-basis:100%;order:1;justify-content:flex-end;flex-wrap:wrap}
  .sm-head .sm-head-actions .sm-btn{flex:0 0 auto}
  .sm-title{font-size:17px;word-break:break-word}
  /* 触摸目标 ≥44px */
  .sm-btn{min-height:44px;padding:10px 16px}
  .sm-back{min-height:44px;padding:10px 14px}
  .sm-del{min-height:44px;min-width:44px;padding:10px 12px;justify-content:center;opacity:1}
  .sm-del-text{display:none}
  .sm-copy{min-height:44px;padding:8px 12px}
  .sm-card{padding:12px}
  .sm-card-main{min-width:0}
  .sm-name{word-break:break-word}
  .sm-hero{padding:14px}
  .sm-foot{flex-wrap:wrap;gap:10px}
  .sm-foot .sm-btn{flex:1;justify-content:center}
  .sm-textarea-fill{min-height:50vh}
  .sm-toast{bottom:calc(20px + env(safe-area-inset-bottom,0px))}
  /* 导入页 */
  .sm-seg{display:flex;width:100%}
  .sm-seg-btn{flex:1;min-height:40px;padding:8px 10px}
  .sm-drop{padding:26px 14px}
}
`;

    // ── Icons ───────────────────────────────────────────────────

    const IcShield = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '21', height: '21' },
      h('path', { d: 'M12 3L5 5.6v5.6c0 4.6 3 8.9 7 10.2 4-1.3 7-5.6 7-10.2V5.6L12 3z', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      h('path', { d: 'M9.2 11.8l2 2 3.6-4.2', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    const IcPlus = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '14', height: '14' },
      h('path', { d: 'M12 5v14M5 12h14', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }));

    const IcImport = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '14', height: '14' },
      h('path', { d: 'M12 3v10m0 0l-3.5-3.5M12 13l3.5-3.5M4.5 17.5V19A1.5 1.5 0 006 20.5h12a1.5 1.5 0 001.5-1.5v-1.5', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    const IcSearch = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '14', height: '14' },
      h('circle', { cx: '11', cy: '11', r: '6.5', stroke: 'currentColor', 'stroke-width': '1.8' }),
      h('path', { d: 'M16 16l4.5 4.5', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }));

    const IcChevron = () => h('svg', { className: 'sm-chevron', viewBox: '0 0 24 24', fill: 'none' },
      h('path', { d: 'M9.5 6l6 6-6 6', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    const IcBack = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '13', height: '13' },
      h('path', { d: 'M14.5 6l-6 6 6 6', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    const IcCopy = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '12', height: '12' },
      h('rect', { x: '9', y: '9', width: '11', height: '11', rx: '2', stroke: 'currentColor', 'stroke-width': '1.7' }),
      h('path', { d: 'M5 15H4.5A1.5 1.5 0 013 13.5v-9A1.5 1.5 0 014.5 3h9A1.5 1.5 0 0115 4.5V5', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round' }));

    const IcCheck = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '15', height: '15' },
      h('circle', { cx: '12', cy: '12', r: '8.5', stroke: 'currentColor', 'stroke-width': '1.7' }),
      h('path', { d: 'M8.5 12.3l2.4 2.4 4.6-5', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    const IcTrash = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '12', height: '12' },
      h('path', { d: 'M4.5 6.5h15M9.5 6V4.8c0-.7.6-1.3 1.3-1.3h2.4c.7 0 1.3.6 1.3 1.3V6M7 6.5l.8 12c.05.8.7 1.5 1.5 1.5h5.4c.8 0 1.45-.7 1.5-1.5l.8-12', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    const IcDoc = () => h('svg', { viewBox: '0 0 24 24', fill: 'none', width: '38', height: '38', className: 'sm-drop-icon' },
      h('path', { d: 'M13.5 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8.5L13.5 3z', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linejoin': 'round' }),
      h('path', { d: 'M13.5 3v5.5H19M9 12.5h6M9 16h4', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' }));

    // ── Shared bits ─────────────────────────────────────────────

    function SmToast({ toast }) {
      if (!toast) return null;
      const color = toast.kind === 'error'
        ? 'var(--dsw-alias-state-error-primary)'
        : toast.kind === 'info'
          ? 'var(--dsw-alias-brand-primary)'
          : 'var(--dsw-alias-state-success-primary)';
      return h('div', { className: 'sm-toast' },
        h('span', { className: 'sm-dot', style: { background: color } }),
        toast.msg);
    }

    /** 页面骨架：顶部 <style> + 居中列容器。fill=true 时表单类内容撑满面板。 */
    function SmPage(props) {
      return h('div', { className: 'sm-page' + (props.fill ? ' sm-page-fill' : '') },
        h('style', { dangerouslySetInnerHTML: { __html: SM_CSS } }),
        h('div', { className: 'sm-wrap' + (props.fill ? ' sm-wrap-fill' : '') }, props.children),
        h(SmToast, { toast: props.toast }));
    }

    /** 二级页统一页头：返回按钮 + 标题块 + 右侧操作区。 */
    function SmPageHead(props) {
      return h('div', { className: 'sm-head', style: { marginBottom: '14px', alignItems: 'center' } },
        h('button', { className: 'sm-back', style: { marginBottom: '0' }, onClick: props.onBack },
          h(IcBack), '返回'),
        h('div', { className: 'sm-titles' },
          h('h1', { className: 'sm-title' }, props.title),
          props.sub ? h('div', { className: 'sm-sub' }, props.sub) : null),
        props.children ? h('div', { className: 'sm-head-actions' }, props.children) : null);
    }

    // ── Detail view ─────────────────────────────────────────────

    function SkillDetailView(props) {
      var s = props.skill;
      var writable = s.directory === 'dsh';
      var confirming = props.pendingDelete !== null;
      var [copied, setCopied] = useState(false);

      var copyBody = async function () {
        try {
          await navigator.clipboard.writeText(s.body || '');
          setCopied(true);
          setTimeout(function () { setCopied(false); }, 1600);
        } catch (e) {
          props.onToast('复制失败，请手动选择复制', 'error');
        }
      };

      return h(SmPage, { fill: true, toast: props.toast },
        h(SmPageHead, {
          onBack: props.onBack,
          title: s.name, sub: '技能详情',
        },
          confirming
            ? h('div', { className: 'sm-confirm-inline' },
                h('button', { className: 'sm-btn sm-btn-ghost', onClick: props.onCancelDelete }, '取消'),
                h('button', { className: 'sm-btn sm-btn-danger-solid', onClick: props.onConfirmDelete }, h(IcTrash), '确认删除'))
            : h('button', { className: 'sm-btn sm-btn-danger', onClick: props.onRequestDelete, title: '删除技能' }, h(IcTrash), '删除技能')),
        h('div', { className: 'sm-hero sm-hero-compact' },
          h('div', { className: 'sm-hero-desc' }, s.description || '（无描述）'),
          h('div', { className: 'sm-meta' },
            h('span', { className: 'sm-chip sm-chip-idle' }, writable ? 'DSH 技能目录' : 'Agent 技能目录'),
            h('span', { className: 'sm-chip sm-chip-idle' }, s.format === 'bundle' ? '目录束' : '单文件'),
            h('span', { className: 'sm-path' }, s.source))),
        h('div', { className: 'sm-code sm-code-fill' },
          h('div', { className: 'sm-code-head' },
            h('span', { className: 'sm-code-dot' }),
            h('span', { className: 'sm-code-name' }, 'SKILL.md'),
            h('span', { style: { flex: '1' } }),
            h('button', { className: 'sm-copy', onClick: copyBody },
              copied ? h(IcCheck) : h(IcCopy), copied ? '已复制' : '复制')),
          h('pre', { className: 'sm-pre sm-pre-fill' }, s.body || '（空）')));
    }

    // ── Manual create view ──────────────────────────────────────

    const SM_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

    function ManualCreateView(props) {
      var [name, setName] = useState('');
      var [description, setDescription] = useState('');
      var [body, setBody] = useState('');
      var [creating, setCreating] = useState(false);
      var [touched, setTouched] = useState(false);

      var nameOk = SM_NAME_RE.test(name.trim());

      var handleSubmit = async function (e) {
        e.preventDefault();
        setTouched(true);
        if (!name.trim() || !nameOk) return;
        setCreating(true);
        try {
          var result = await SM_API.add(name.trim(), description.trim(), body.trim());
          if (result.ok) {
            props.onToast('已添加技能 "' + result.name + '"');
            props.onDone();
          } else {
            props.onToast('添加失败: ' + result.error, 'error');
          }
        } catch (err) {
          props.onToast('添加失败: ' + err.message, 'error');
        }
        setCreating(false);
      };

      return h(SmPage, { fill: true, toast: props.toast },
        h(SmPageHead, {
          onBack: props.onBack,
          title: '创建技能', sub: '保存到 DSH 技能目录 · 写完即可被新会话使用',
        }),
        h('form', { className: 'sm-form sm-form-fill', onSubmit: handleSubmit },
          h('div', { className: 'sm-field' },
            h('label', { className: 'sm-label' }, '技能名称',
              h('span', { className: 'sm-label-hint' }, 'kebab-case · 用作目录名')),
            h('input', {
              className: 'sm-input',
              type: 'text', placeholder: 'my-skill', autoFocus: true,
              value: name,
              onChange: function (e) { setName(e.target.value); },
            }),
            touched && !nameOk
              ? h('div', { className: 'sm-field-err' }, !name.trim() ? '技能名称不能为空' : '仅限小写字母、数字与连字符')
              : null),
          h('div', { className: 'sm-field' },
            h('label', { className: 'sm-label' }, '技能描述',
              h('span', { className: 'sm-label-hint' }, '可选 · 多行')),
            h('textarea', {
              className: 'sm-input sm-textarea-desc',
              rows: 2,
              placeholder: '说明这个技能做什么、什么时候该用它…',
              value: description,
              onChange: function (e) { setDescription(e.target.value); },
            })),
          h('div', { className: 'sm-field', style: { flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', marginBottom: '14px' } },
            h('label', { className: 'sm-label' }, '正文',
              h('span', { className: 'sm-label-hint' }, 'Markdown · 名称与描述会自动写入文件头，无需重复填写')),
            h('textarea', {
              className: 'sm-textarea sm-textarea-fill',
              placeholder: '# My Skill\n\n在这里写技能的正文内容…\n\n名称和描述由上方表单自动生成 frontmatter，请勿再写 --- 包裹的元数据。',
              value: body,
              onChange: function (e) { setBody(e.target.value); },
            })),
          h('div', { className: 'sm-foot' },
            h('div', { className: 'sm-foot-hint' }, '技能将保存到 DSH 技能目录（~/.dsh/skills），保存后立即可被新会话使用。'),
            h('button', { type: 'button', className: 'sm-btn sm-btn-ghost', onClick: props.onBack }, '取消'),
            h('button', {
              type: 'submit', className: 'sm-btn sm-btn-primary',
              disabled: creating || !name.trim() || !nameOk,
            },
              creating ? h('span', { className: 'sm-spin' }) : h(IcPlus),
              creating ? '创建中…' : '创建技能'))));
    }

    // ── Import view ─────────────────────────────────────────────

    function ImportView(props) {
      var [mode, setMode] = useState('zip');
      var [gitUrl, setGitUrl] = useState('');
      var [gitSubdir, setGitSubdir] = useState('');
      var [scanning, setScanning] = useState(false);
      var [confirming, setConfirming] = useState(false);
      var [scanned, setScanned] = useState(null);
      var [fileData, setFileData] = useState(null); // { base64, filename }
      var [fileName, setFileName] = useState('');
      var fileInputRef = useRef(null);

      var handleFileSelect = function (e) {
        var file = e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = async function () {
          var base64 = btoa(String.fromCharCode.apply(null, new Uint8Array(reader.result)));
          setFileData({ base64: base64, filename: file.name });
          setFileName(file.name);
          setScanned(null);
          setScanning(true);
          try {
            var result = await SM_API.importZip(base64, file.name);
            setScanned(result.skills || []);
          } catch (err) {
            props.onToast('扫描失败: ' + err.message, 'error');
            setFileData(null);
            setFileName('');
          }
          setScanning(false);
        };
        reader.readAsArrayBuffer(file);
      };

      var handleZipConfirm = async function () {
        if (!fileData) return;
        setConfirming(true);
        try {
          var result = await SM_API.confirmZip(fileData.base64, fileData.filename);
          if (result.ok) {
            props.onToast('导入成功: ' + result.imported + ' 个技能, 跳过 ' + result.skipped + ' 个');
            props.onDone();
          } else {
            props.onToast('导入失败: ' + result.error, 'error');
          }
        } catch (err) {
          props.onToast('导入失败: ' + err.message, 'error');
        }
        setConfirming(false);
      };

      var handleGitScan = async function (e) {
        e.preventDefault();
        if (!gitUrl.trim()) { props.onToast('请输入 Git 仓库地址', 'error'); return; }
        setScanning(true);
        setScanned(null);
        try {
          var result = await SM_API.scanGit(gitUrl.trim(), gitSubdir.trim());
          setScanned(result.skills || []);
        } catch (err) {
          props.onToast('扫描失败: ' + err.message, 'error');
        }
        setScanning(false);
      };

      var handleGitConfirm = async function () {
        setConfirming(true);
        try {
          var result = await SM_API.confirmGit(gitUrl.trim(), gitSubdir.trim());
          if (result.ok) {
            props.onToast('导入成功: ' + result.imported + ' 个技能, 跳过 ' + result.skipped + ' 个');
            props.onDone();
          } else {
            props.onToast('导入失败: ' + result.error, 'error');
          }
        } catch (err) {
          props.onToast('导入失败: ' + err.message, 'error');
        }
        setConfirming(false);
      };

      var importable = (scanned || []).filter(function (s) { return !s.willSkip; });

      var renderScan = function () {
        if (!scanned || scanned.length === 0) {
          return h('div', { className: 'sm-empty' },
            h('div', null, '未找到技能'),
            h('div', { className: 'sm-empty-sub' }, mode === 'zip' ? '压缩包里没有发现 SKILL.md 或同名 .md 文件' : '仓库中未发现技能文件，试试填写子目录'));
        }
        return h('div', null,
          h('div', { className: 'sm-scan-sum' },
            h(IcCheck),
            '扫描到 ' + scanned.length + ' 个技能 · 可导入 ' + importable.length + ' · 跳过 ' + (scanned.length - importable.length)),
          h('div', { className: 'sm-list' },
            scanned.map(function (s, i) {
              return h('div', { key: 'scan-' + i, className: 'sm-card', style: { cursor: 'default', transform: 'none' } },
                h('div', { className: 'sm-card-main' },
                  h('div', { className: 'sm-name' }, s.name),
                  h('div', { className: 'sm-desc' }, s.description || '（无描述）')),
                s.willSkip
                  ? h('span', { className: 'sm-chip sm-chip-error sm-row-chip' }, '跳过 · ' + (s.reason || '重复'))
                  : h('span', { className: 'sm-chip sm-chip-success sm-row-chip' }, '可导入'));
            })),
          importable.length > 0
            ? h('div', { className: 'sm-foot-bar' },
                h('div', { className: 'sm-foot-hint' }, '已存在的技能与非法名称会被自动跳过。'),
                h('button', {
                  className: 'sm-btn sm-btn-primary', onClick: mode === 'zip' ? handleZipConfirm : handleGitConfirm,
                  disabled: confirming,
                }, confirming ? h('span', { className: 'sm-spin' }) : h(IcImport),
                  confirming ? '导入中…' : '确认导入 ' + importable.length + ' 个技能'))
            : null);
      };

      return h(SmPage, { toast: props.toast },
        h(SmPageHead, {
          onBack: props.onBack,
          title: '导入技能', sub: '从 ZIP 包或 Git 仓库批量导入，先扫描预览再确认',
        }),
        h('div', { className: 'sm-seg' },
          h('button', {
            className: 'sm-seg-btn' + (mode === 'zip' ? ' sm-seg-on' : ''),
            onClick: function () { setMode('zip'); setScanned(null); },
          }, 'ZIP 包'),
          h('button', {
            className: 'sm-seg-btn' + (mode === 'git' ? ' sm-seg-on' : ''),
            onClick: function () { setMode('git'); setScanned(null); },
          }, 'Git 仓库')),
        scanned !== null
          ? renderScan()
          : mode === 'zip'
            ? h('div', null,
                h('div', {
                  className: 'sm-drop',
                  onClick: function () { fileInputRef.current && fileInputRef.current.click(); },
                },
                  h(IcDoc),
                  h('div', { className: 'sm-drop-title' }, scanning ? '正在扫描…' : (fileName || '点击选择 ZIP 文件')),
                  h('div', { className: 'sm-drop-sub' }, '支持包含 <name>/SKILL.md 或 <name>.md 的压缩包，可一次导入多个技能')),
                h('input', {
                  ref: fileInputRef, type: 'file', accept: '.zip',
                  style: { display: 'none' },
                  onChange: handleFileSelect,
                }))
            : h('form', { onSubmit: handleGitScan },
                h('div', { className: 'sm-form' },
                  h('div', { className: 'sm-field' },
                    h('label', { className: 'sm-label' }, 'Git 仓库地址'),
                    h('input', {
                      className: 'sm-input',
                      type: 'text', placeholder: 'https://github.com/user/repo.git',
                      value: gitUrl,
                      onChange: function (e) { setGitUrl(e.target.value); },
                    })),
                  h('div', { className: 'sm-field' },
                    h('label', { className: 'sm-label' }, '子目录',
                      h('span', { className: 'sm-label-hint' }, '可选 · 留空扫描仓库根目录')),
                    h('input', {
                      className: 'sm-input',
                      type: 'text', placeholder: 'skills/my-skill',
                      value: gitSubdir,
                      onChange: function (e) { setGitSubdir(e.target.value); },
                    })),
                  h('div', { className: 'sm-foot' },
                    h('div', { className: 'sm-foot-hint' }, '先扫描列出仓库中的技能，确认后再导入。'),
                    h('button', {
                      type: 'submit', className: 'sm-btn sm-btn-primary', disabled: scanning,
                    }, scanning ? h('span', { className: 'sm-spin' }) : h(IcSearch),
                      scanning ? '扫描中…' : '扫描技能')))));
    }

    // ── Main panel ──────────────────────────────────────────────

    function SkillManagerPanel() {
      var [skills, setSkills] = useState([]);
      var [loading, setLoading] = useState(true);
      var [toast, setToast] = useState(null);
      var [view, setView] = useState('list'); // 'list' | 'detail' | 'create' | 'import'
      var [selectedSkill, setSelectedSkill] = useState(null);
      var [pendingDelete, setPendingDelete] = useState(null); // { dir, name } | null
      var [query, setQuery] = useState('');
      var toastTimer = useRef(null);

      var showToast = useCallback(function (msg, kind) {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ msg: msg, kind: kind || 'success' });
        toastTimer.current = setTimeout(function () { setToast(null); }, 2600);
      }, []);

      var refresh = useCallback(async function () {
        setLoading(true);
        try {
          setSkills(await SM_API.list());
        } catch (e) {
          showToast('加载技能失败: ' + e.message, 'error');
        }
        setLoading(false);
      }, [showToast]);

      useEffect(function () { refresh(); }, [refresh]);

      var handleDelete = useCallback(async function (dir, name) {
        try {
          var result = await SM_API.delete(dir, name);
          if (result.ok) {
            showToast('已删除技能 "' + name + '"');
            refresh();
          } else {
            showToast('删除失败: ' + result.error, 'error');
          }
        } catch (e) {
          showToast('删除失败: ' + e.message, 'error');
        }
      }, [showToast, refresh]);

      var q = query.trim().toLowerCase();
      function matches(s) {
        return !q || s.name.toLowerCase().indexOf(q) !== -1 || (s.description || '').toLowerCase().indexOf(q) !== -1;
      }
      var dshSkills = skills.filter(function (s) { return s.directory === 'dsh' && matches(s); });
      var agentSkills = skills.filter(function (s) { return s.directory === 'agent' && matches(s); });

      function renderSection(title, list, dir, emptyHint) {
        return h('div', { className: 'sm-section', key: dir },
          h('div', { className: 'sm-sec-head' },
            h('span', { className: 'sm-sec-title' }, title),
            h('span', { className: 'sm-count' }, String(list.length))),
          loading
            ? h('div', null,
                h('div', { className: 'sm-skel' }),
                h('div', { className: 'sm-skel' }),
                h('div', { className: 'sm-skel' }))
            : list.length === 0
              ? h('div', { className: 'sm-empty' },
                  h('div', null, q ? '无匹配技能' : '暂无技能'),
                  h('div', { className: 'sm-empty-sub' }, q ? '换个关键词试试' : emptyHint))
              : h('div', { className: 'sm-list' },
                  list.map(function (s, i) {
                    return h('div', {
                      key: dir + '-' + s.name + '-' + i,
                      className: 'sm-card',
                      onClick: function () { setSelectedSkill(s); setView('detail'); },
                    },
                      h('div', { className: 'sm-card-main' },
                        h('div', { className: 'sm-name' }, s.name),
                        h('div', { className: 'sm-desc' }, s.description || '（无描述）')),
                      h('button', {
                        className: 'sm-del',
                        title: '删除技能', 'aria-label': '删除技能 ' + s.name,
                        onClick: function (e) { e.stopPropagation(); setPendingDelete({ dir: dir, name: s.name }); },
                      }, h(IcTrash), h('span', { className: 'sm-del-text' }, '删除')),
                      h(IcChevron));
                  })));
      }

      // ── Detail view ──
      if (view === 'detail' && selectedSkill) {
        var detailConfirming = pendingDelete !== null
          && pendingDelete.name === selectedSkill.name
          && pendingDelete.dir === selectedSkill.directory;
        return h(SkillDetailView, {
          skill: selectedSkill,
          pendingDelete: detailConfirming ? pendingDelete : null,
          toast: toast,
          onBack: function () { setView('list'); setPendingDelete(null); },
          onToast: showToast,
          onRequestDelete: function () { setPendingDelete({ dir: selectedSkill.directory, name: selectedSkill.name }); },
          onCancelDelete: function () { setPendingDelete(null); },
          onConfirmDelete: function () {
            var pd = pendingDelete;
            setPendingDelete(null);
            handleDelete(pd.dir, pd.name);
            setView('list');
          },
        });
      }

      // ── Manual create view ──
      if (view === 'create') {
        return h(ManualCreateView, {
          toast: toast,
          onBack: function () { setView('list'); },
          onDone: function () { setView('list'); refresh(); },
          onToast: showToast,
        });
      }

      // ── Import view ──
      if (view === 'import') {
        return h(ImportView, {
          toast: toast,
          onBack: function () { setView('list'); },
          onDone: function () { setView('list'); refresh(); },
          onToast: showToast,
        });
      }

      // ── List view ──
      return h(SmPage, { toast: toast },
        h('div', { className: 'sm-head' },
          h('div', { className: 'sm-logo' }, h(IcShield)),
          h('div', { className: 'sm-titles' },
            h('h1', { className: 'sm-title' }, '技能管理器'),
            h('div', { className: 'sm-sub' },
              loading && skills.length === 0
                ? '正在读取技能目录…'
                : '管理 DSH 与 Agent 技能目录 · 共 ' + skills.length + ' 个技能')),
          h('div', { className: 'sm-actions' },
            h('button', { className: 'sm-btn sm-btn-ghost', onClick: function () { setView('import'); } }, h(IcImport), '导入'),
            h('button', { className: 'sm-btn sm-btn-primary', onClick: function () { setView('create'); } }, h(IcPlus), '创建技能'))),
        skills.length > 0
          ? h('div', { className: 'sm-search' },
              h(IcSearch),
              h('input', {
                type: 'text', placeholder: '搜索技能名称或描述…', value: query,
                onChange: function (e) { setQuery(e.target.value); },
              }))
          : null,
        renderSection('DSH 技能目录', dshSkills, 'dsh', '点击右上角「创建技能」或「导入技能」开始'),
        renderSection('Agent 技能目录', agentSkills, 'agent', '该目录由外部工具维护'),
        pendingDelete
          ? h('div', { className: 'sm-confirm' },
              h('div', { className: 'sm-confirm-main' },
                h('div', { className: 'sm-confirm-title' }, '删除技能 "' + pendingDelete.name + '"？'),
                h('div', { className: 'sm-confirm-sub' }, '此操作不可撤销')),
              h('div', { className: 'sm-danger-actions' },
                h('button', { className: 'sm-btn sm-btn-ghost', onClick: function () { setPendingDelete(null); } }, '取消'),
                h('button', {
                  className: 'sm-btn sm-btn-danger-solid',
                  onClick: function () {
                    var pd = pendingDelete;
                    setPendingDelete(null);
                    handleDelete(pd.dir, pd.name);
                  },
                }, h(IcTrash), '确认删除')))
          : null);
    }

    // ── skill-manager：注册 + 探测 ────────────────────────────────

    /** 注册技能管理器 UI：侧栏图标 + 主栏面板。返回卸载函数。 */
    function registerSkillManagerUI(ctx) {
      try {
        const offIcon = ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'skills',
            order: 20,
            label: '技能',
          }, function SidebarIcon() {
            // Lightning + base line: matches the skill-manager bundle icon.
            return h('svg', {
              viewBox: '0 0 24 24', width: '20', height: '20',
              fill: 'none', style: { display: 'block' },
            },
              h('path', {
                d: 'M13.5 2L6 13h4.5L9.5 22 18 10.5h-4.5L13.5 2z',
                stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linejoin': 'round', fill: 'none',
              }),
              h('path', {
                d: 'M6 21h12',
                stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', opacity: '0.55',
              }),
            );
          });
        });
        const offMain = ctx.slots.inject('main', function () {
          return ctx.slots.register({
            name: 'main',
            key: 'skills',
          }, function MainPanel() {
            return h(SkillManagerPanel);
          });
        });
        return function () { offMain(); offIcon(); };
      } catch (error) {
        // 重复注册等竞态只降级为告警，不拖垮本模块的其余功能。
        console.warn('[dsh-oh] skill-manager UI 注册失败:', error);
        return null; // null = 未挂载，对账循环下一轮探测会重试
      }
    }

    return {
      probe: '/skill-manager/list',
      register: registerSkillManagerUI,
    };
    }), // ← skillManager

    // ══════════════════════════════════════════════════════════════
    // Section 2: Float Monitor UI（浮窗资源监控）
    // ================================================================

    floatMonitor: defineFeature('floatMonitor', function () {
    const FM_API = '/api/float-monitor/snapshot';
    const FM_POLL_MS = 2500;
    const FM_NARROW = '(max-width: 767px)';
    const FM_POS_KEY = 'dsh-float-monitor:pos';
    // The expanded panel keeps its own position, dragged independently from
    // the capsule (by the panel's head) and persisted separately, so
    // reopening shows the panel where the user left it.
    const FM_PANEL_POS_KEY = 'dsh-float-monitor:panel-pos';
    // The capsule and the expanded panel have very different sizes, so each
    // is clamped to its own box while dragging (so the capsule can reach
    // the screen edges) and while rendering (so neither hangs off screen).
    const FM_PANEL_W = 300;
    const FM_PANEL_H = 460;
    /** Safety timeout for the close transition; slightly above the CSS
     *  duration so the panel unmounts even if transitionend never fires. */
    const FM_LEAVE_MS = 260;
    /** Collapsed capsule (free-floating): two 28px gauges side by side. */
    const FM_CAPSULE_W = 68;
    const FM_CAPSULE_H = 36;
    /** Docked shapes. Top/bottom edges get a flat strip (gauges in a row);
     *  left/right edges get a slim strip (gauges stacked). */
    const FM_DOCK_H_STRIP = { w: 68, h: 34 }; // top / bottom
    const FM_DOCK_V_STRIP = { w: 36, h: 68 }; // left / right
    /** Snap zone: dropping the capsule within this distance of an edge
     *  docks it to that edge (nearest edge wins at corners). */
    const FM_DOCK_DIST = 24;
    const FM_EDGES = ['top', 'bottom', 'left', 'right'];

    const fmZh = {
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
    const fmEn = {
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
    function fmFmtUptime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return '—';
      const d = Math.floor(sec / 86400);
      const h = Math.floor((sec % 86400) / 3600);
      const m = Math.floor((sec % 3600) / 60);
      if (d > 0) return `${d}d ${h}h`;
      if (h > 0) return `${h}h ${m}m`;
      return `${m}m`;
    }

    /** KB/s → KB/s or MB/s. */
    function fmFmtKbps(kbps) {
      if (kbps === null || kbps === undefined || !Number.isFinite(kbps)) return '—';
      if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
      return `${kbps.toFixed(0)} KB/s`;
    }

    /** Restored position: { x, y, dock: null | 'top' }. */
    function fmLoadPos() {
      try {
        const raw = JSON.parse(localStorage.getItem(FM_POS_KEY) ?? 'null');
        if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
          return {
            x: raw.x,
            y: raw.y,
            dock: FM_EDGES.includes(raw.dock) ? raw.dock : null,
          };
        }
      } catch {}
      return null;
    }

    function fmSavePos(pos) {
      try {
        localStorage.setItem(FM_POS_KEY, JSON.stringify(pos));
      } catch {}
    }

    /** Restored panel position, clamped on mount; null → re-derive on open. */
    function fmLoadPanelPos() {
      try {
        const raw = JSON.parse(localStorage.getItem(FM_PANEL_POS_KEY) ?? 'null');
        if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
          const d = fmClampBox(raw.x, raw.y, FM_PANEL_W, FM_PANEL_H);
          return { x: d.x, y: d.y };
        }
      } catch {}
      return null;
    }

    function fmSavePanelPos(pos) {
      try {
        localStorage.setItem(FM_PANEL_POS_KEY, JSON.stringify(pos));
      } catch {}
    }

    /** Viewport size, excluding scrollbars. */
    function fmViewport() {
      return {
        vw: document.documentElement.clientWidth ?? window.innerWidth,
        vh: document.documentElement.clientHeight ?? window.innerHeight,
      };
    }

    /**
     * Usable viewport box. The top edge is pushed down by the host's
     * title-bar clearance (--dsh-frame-top-clearance: macOS traffic lights,
     * Windows caption) so nothing docks under window controls. In a plain
     * browser tab the variable is unset and the real top edge is used.
     * All other edges are the real viewport edges — no artificial margins.
     */
    function fmBounds() {
      const { vw, vh } = fmViewport();
      const raw = getComputedStyle(document.documentElement).getPropertyValue('--dsh-frame-top-clearance').trim();
      const n = raw ? parseFloat(raw) : 0;
      const top = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
      return { left: 0, top, right: vw, bottom: vh };
    }

    /** Box size of the capsule in its current mode (docked edge or free). */
    function fmCapsuleSize(dock) {
      if (dock === 'top' || dock === 'bottom') return FM_DOCK_H_STRIP;
      if (dock === 'left' || dock === 'right') return FM_DOCK_V_STRIP;
      return { w: FM_CAPSULE_W, h: FM_CAPSULE_H };
    }

    /** Clamp a (x, y) origin so a box of w×h stays fully inside bounds. */
    function fmClampBox(x, y, w, h) {
      const b = fmBounds();
      return {
        x: Math.max(b.left, Math.min(x, Math.max(b.left, b.right - w))),
        y: Math.max(b.top, Math.min(y, Math.max(b.top, b.bottom - h))),
      };
    }

    /**
     * Where the expanded panel opens: at the capsule it was tapped on. The
     * panel's top-left origin follows the capsule's own position, clamped
     * so the panel stays fully on screen — the panel thus "grows out of"
     * the float instead of teleporting to a fixed spot (used to be the
     * top-centre). `h` is the panel's measured height when known, so the
     * clamp is tight; a missing capsule position falls back to the
     * bottom-right corner.
     */
    function fmPanelAnchor(capsulePos, h) {
      const b = fmBounds();
      const x = capsulePos?.x ?? b.right - FM_PANEL_W - 16;
      const y = capsulePos?.y ?? b.bottom - (h ?? FM_PANEL_H) - 16;
      return fmClampBox(x, y, FM_PANEL_W, h ?? FM_PANEL_H);
    }

    /**
     * Snap origin for a capsule docked to `edge`. `along` is the desired
     * position on the other axis (the user's drop point); it is clamped to
     * the docked shape's extent so nothing hangs off-screen.
     */
    function fmDockOrigin(edge, x, y) {
      const b = fmBounds();
      const { w, h } = fmCapsuleSize(edge);
      const cx = Math.max(b.left, Math.min(x, Math.max(b.left, b.right - w)));
      const cy = Math.max(b.top, Math.min(y, Math.max(b.top, b.bottom - h)));
      switch (edge) {
        case 'top': return { x: cx, y: b.top };
        case 'bottom': return { x: cx, y: b.bottom - h };
        case 'left': return { x: b.left, y: cy };
        case 'right': return { x: b.right - w, y: cy };
        default: return { x: cx, y: cy };
      }
    }

    /**
     * Resolve a free-floating drop into a docked state. The nearest edge
     * (within FM_DOCK_DIST) wins; at a corner, the docked shape is also
     * pushed flush against the second-nearest edge so it sits IN the corner
     * instead of being dragged away from it by the shape change.
     */
    function fmResolveDrop(x, y) {
      const b = fmBounds();
      const size = fmCapsuleSize(null);
      const c = fmClampBox(x, y, size.w, size.h);
      const gaps = {
        left: c.x - b.left,
        right: b.right - (c.x + size.w),
        top: c.y - b.top,
        bottom: b.bottom - (c.y + size.h),
      };
      let edge = null;
      let best = FM_DOCK_DIST + 1;
      // Nearest edge wins; at a corner the smaller gap decides.
      for (const e of FM_EDGES) {
        if (gaps[e] < best) { best = gaps[e]; edge = e; }
      }
      if (!edge) return { x: c.x, y: c.y, dock: null };

      // Position along the other axis: by default keep the drop point. But
      // if the drop was also near the perpendicular edge, aim for that edge
      // so the (differently sized) docked shape still lands in the corner.
      let ax = c.x;
      let ay = c.y;
      const horizontal = edge === 'top' || edge === 'bottom';
      if (horizontal) {
        if (gaps.left < gaps.right && gaps.left < FM_DOCK_DIST) ax = b.left;
        else if (gaps.right <= gaps.left && gaps.right < FM_DOCK_DIST) ax = b.right;
      } else {
        if (gaps.top < gaps.bottom && gaps.top < FM_DOCK_DIST) ay = b.top;
        else if (gaps.bottom <= gaps.top && gaps.bottom < FM_DOCK_DIST) ay = b.bottom;
      }
      const o = fmDockOrigin(edge, ax, ay);
      return { x: o.x, y: o.y, dock: edge };
    }

    /** Usage bar colour: calm accent, amber past 70%, error past 90%. */
    function fmBarColor(pct) {
      if (pct >= 90) return 'var(--dsw-alias-state-error-primary)';
      if (pct >= 70) return 'var(--dsw-alias-state-warning-primary, #e6a23c)';
      return 'var(--dsw-alias-state-business-primary)';
    }

    /** Live CPU history sparkline drawn from the host history ring. */
    function FmSparkline({ history }) {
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

    /** Chip icon (CPU) and memory-stick icon, drawn inside the gauge rings. */
    const FmIcCpu = () => h('svg', { viewBox: '0 0 24 24', width: '11', height: '11', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true },
      h('rect', { x: '6', y: '6', width: '12', height: '12', rx: '2' }),
      h('path', { d: 'M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3' }),
    );
    const FmIcMem = () => h('svg', { viewBox: '0 0 24 24', width: '11', height: '11', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true },
      h('rect', { x: '2', y: '7', width: '20', height: '10', rx: '2' }),
      h('path', { d: 'M6 17v3M10 17v3M14 17v3M18 17v3M6 10v4M10 10v4M14 10v4M18 10v4' }),
    );

    /**
     * One ring gauge: an icon in the centre identifies the metric, the arc
     * shows usage. No digits — the exact number lives in the tooltip and in
     * the expanded panel. The arc animates smoothly as samples arrive.
     */
    function FmGauge({ kind, pct, label }) {
      const R = 11;
      const C = 2 * Math.PI * R;
      const v = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
      const unknown = !Number.isFinite(pct);
      return h('span', {
        className: `fm-gauge fm-gauge-${kind}`,
        title: Number.isFinite(pct) ? `${label} ${Math.round(pct)}%` : `${label} —`,
        'aria-label': `${label} ${Number.isFinite(pct) ? Math.round(pct) + '%' : '未知'}`,
        role: 'img',
      },
        h('svg', { viewBox: '0 0 28 28', width: '28', height: '28', 'aria-hidden': true },
          // Track
          h('circle', { cx: '14', cy: '14', r: String(R), fill: 'none', stroke: 'currentColor', 'stroke-width': '3', opacity: '0.18' }),
          // Arc: dasharray = circumference, dashoffset shrinks with usage.
          h('circle', {
            cx: '14', cy: '14', r: String(R), fill: 'none',
            stroke: fmBarColor(v), 'stroke-width': '3', 'stroke-linecap': 'round',
            'stroke-dasharray': String(C),
            'stroke-dashoffset': String(unknown ? C : C * (1 - v / 100)),
            transform: 'rotate(-90 14 14)',
            className: 'fm-gauge-arc',
          })),
        kind === 'cpu' ? h(FmIcCpu) : h(FmIcMem),
      );
    }

    /**
     * Collapsed capsule: two ring gauges side by side (CPU, memory), no
     * digits. Docked shapes only change arrangement and which corners are
     * square; the gauges themselves are identical.
     *   free           — pill, gauges in a row
     *   docked top/bot — flat strip, gauges in a row
     *   docked left/rt — slim strip, gauges stacked
     */
    function FmCapsule({ sample, t, aria, onActivate, drag, dock }) {
      const cpu = sample?.cpu;
      const mem = sample?.mem?.percent;
      const cls = ['fm-capsule'];
      if (dock) cls.push('fm-capsule-docked', `fm-dock-${dock}`);
      else cls.push('fm-capsule-free');
      return h('div', {
        className: cls.join(' '),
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
        h(FmGauge, { kind: 'cpu', pct: cpu, label: t('cpu') }),
        h(FmGauge, { kind: 'mem', pct: mem, label: t('memory') }),
      );
    }

    /** Expanded detail panel (desktop floating card / mobile bottom sheet). */
    function FmPanel({ sample, history, t, mobile, stale, phase, onCollapse, drag }) {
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
              style: { width: `${Math.max(0, Math.min(100, pct))}%`, background: fmBarColor(pct) },
            })),
      );
      const panelCls = [
        'fm-panel',
        mobile ? 'fm-panel-sheet' : '',
        `fm-panel-${phase}`,
      ].filter(Boolean).join(' ');
      const panel = h('div', {
        className: panelCls,
      },
        h('div', { className: 'fm-panel-head', ...(mobile ? {} : drag) },
          h('span', { className: 'fm-panel-title' }, t('title')),
          stale ? h('span', { className: 'fm-stale' }, t('stale')) : null,
          // Desktop keeps an explicit × ; the mobile sheet closes by tapping
          // the backdrop instead, so no button is rendered there.
          mobile ? null : h('button', {
            type: 'button',
            className: 'fm-collapse',
            'aria-label': t('collapse'),
            onClick: onCollapse,
          }, '×'),
        ),
        h('div', { className: 'fm-spark' }, h(FmSparkline, { history })),
        s
          ? h('div', { className: 'fm-rows' },
            row(t('cpu'), `${Math.round(s.cpu ?? 0)}% · ${s.cpuCores ?? '—'} ${t('cores')}`, s.cpu),
            row(t('memory'), `${s.mem?.fmtUsed} / ${s.mem?.fmtTotal}`, s.mem?.percent),
            s.disk ? row(t('disk'), `${s.disk.fmtUsed} / ${s.disk.fmtTotal}`, s.disk.percent) : null,
            s.net
              ? h('div', { className: 'fm-row fm-row-inline' },
                h('span', { className: 'fm-row-label' }, t('network')),
                h('span', { className: 'fm-row-value' },
                  `${t('netDown')} ${fmFmtKbps(s.net.rxKbps)} · ${t('netUp')} ${fmFmtKbps(s.net.txKbps)}`),
              )
              : null,
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('load')),
              h('span', { className: 'fm-row-value', title: t('loadAria') },
                (s.load ?? []).map((v) => (Number.isFinite(v) ? v.toFixed(2) : '—')).join(' / ') || '—'),
            ),
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('uptime')),
              h('span', { className: 'fm-row-value' }, fmFmtUptime(s.uptimeSec)),
            ),
            h('div', { className: 'fm-row fm-row-inline' },
              h('span', { className: 'fm-row-label' }, t('host')),
              h('span', { className: 'fm-row-value fm-row-host' }, `${s.hostname} · ${s.platform}`),
            ),
          )
          : h('div', { className: 'fm-empty' }, t('noData')),
      );

      // Mobile: a full-screen transparent backdrop closes the sheet on tap.
      // It carries the same phase class so it fades with the sheet.
      if (!mobile) return panel;
      return h('div', { className: `fm-sheet-wrap fm-sheet-${phase}` },
        h('div', {
          className: 'fm-sheet-backdrop',
          'aria-hidden': true,
          onClick: onCollapse,
        }),
        panel,
      );
    }

    function FloatMonitor(props) {
      const t = props.t;
      const [sample, setSample] = useState(null);
      const [history, setHistory] = useState([]);
      // User intent: the panel should be open. The DOM presence is `mounted`,
      // which lags `expanded` by the leave transition so closing can animate.
      const [expanded, setExpanded] = useState(false);
      const [mounted, setMounted] = useState(false);
      // 'entering' → (next frame) 'entered' → on close 'leaving' → unmount.
      const [phase, setPhase] = useState('entered');
      // The expanded panel's own position, kept separate from the capsule's
      // so the two can be dragged independently. null → re-derive from the
      // capsule when the panel opens; once set (dragged, or restored from
      // localStorage) it is reused so reopening shows the panel where the
      // user left it.
      const [panelPos, setPanelPos] = useState(() => fmLoadPanelPos());
      const [stale, setStale] = useState(false);
      // Restored position, or the default: docked flush at the bottom-right
      // corner (as if the user had dropped it there). Resolved lazily so the
      // viewport/bounds are read at mount time.
      const [pos, setPos] = useState(() => {
        const saved = fmLoadPos();
        if (saved) return saved;
        const b = fmBounds();
        const size = fmCapsuleSize(null);
        // Aim past the corner so both gaps clamp to 0 and 'bottom' wins.
        return fmResolveDrop(b.right - size.w, b.bottom - size.h);
      });
      const [narrow, setNarrow] = useState(
        () => typeof window !== 'undefined' && window.matchMedia?.(FM_NARROW)?.matches,
      );
      const drag = useRef(null);
      // Latest capsule position for the open effect below (its deps are
      // [expanded] only, so it must not close over a stale `pos`).
      const posRef = useRef(pos);
      posRef.current = pos;
      // The panel's measured height from the last time it was on screen
      // (content decides it; FM_PANEL_H is only the conservative fallback).
      // Used to clamp the anchor and drags tightly instead of assuming the
      // design height.
      const panelHRef = useRef(FM_PANEL_H);

      // Narrow-viewport tracking + position clamping on resize.
      useEffect(() => {
        const mq = window.matchMedia?.(FM_NARROW);
        const onMq = () => setNarrow(mq?.matches ?? false);
        mq?.addEventListener?.('change', onMq);
        const onResize = () => {
          setPos((p) => {
            if (!p) return p;
            // Keep the capsule (which renders at the stored position when
            // collapsed) inside the viewport; the expanded panel clamps its
            // own position separately. A docked capsule re-hugs its edge
            // at the new viewport width.
            const next = p.dock
              ? (() => {
                  // Docked: re-hug the same edge at the new viewport size.
                  const o = fmDockOrigin(p.dock, p.x, p.y);
                  return { x: o.x, y: o.y, dock: p.dock };
                })()
              : (() => {
                  const c = fmClampBox(p.x, p.y, FM_CAPSULE_W, FM_CAPSULE_H);
                  return { x: c.x, y: c.y, dock: null };
                })();
            return next.x === p.x && next.y === p.y && next.dock === p.dock ? p : next;
          });
          // Keep the panel's own (possibly dragged) position on screen too.
          setPanelPos((pp) => {
            if (!pp) return pp;
            const d = fmClampBox(pp.x, pp.y, FM_PANEL_W, FM_PANEL_H);
            return d.x === pp.x && d.y === pp.y ? pp : d;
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
            const res = await fetch(FM_API, { cache: 'no-store', signal: controller.signal });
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
        timer = setInterval(tick, FM_POLL_MS);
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
          const size = fmCapsuleSize(p.dock);
          const next = p.dock
            ? (() => { const o = fmDockOrigin(p.dock, p.x, p.y); return { x: o.x, y: o.y, dock: p.dock }; })()
            : (() => { const c = fmClampBox(p.x, p.y, size.w, size.h); return { x: c.x, y: c.y, dock: null }; })();
          return next.x === p.x && next.y === p.y && next.dock === p.dock ? p : next;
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
      //
      // Edge docking: while dragging, the capsule is treated as its FREE
      // size so the pointer maths is stable; the drop is then resolved by
      // fmResolveDrop (snap to an edge within range, else stay free). A
      // docked capsule that is dragged more than FM_UNDOCK_DIST away from
      // its edge becomes free again.
      const beginDrag = useCallback((e) => {
        if (e.button !== undefined && e.button !== 0) return;
        // Never start a drag on a control: keep its click intact.
        if (e.target?.closest?.('button, a, input, textarea, select')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        // Dragging the expanded panel's head must clamp to the whole PANEL
        // box, not the head bar's own size, or the panel would slide off.
        const isPanelHead = e.currentTarget.classList?.contains('fm-panel-head');
        const isCapsule = e.currentTarget.classList?.contains('fm-capsule');
        // Pointer offset inside the box the user actually sees; when a docked
        // capsule is picked up it immediately renders at free size, so map
        // the grab point proportionally into the free box.
        let offX = e.clientX - rect.left;
        let offY = e.clientY - rect.top;
        let w = isPanelHead ? FM_PANEL_W : rect.width;
        let h = isPanelHead ? panelHRef.current : rect.height;
        if (isPanelHead) {
          // The head sits inside the panel (below its padding); measure the
          // grab point against the whole panel box so the panel does not
          // jump when the drag starts.
          const panelRect = e.currentTarget.closest('.fm-panel')?.getBoundingClientRect();
          if (panelRect) {
            offX = e.clientX - panelRect.left;
            offY = e.clientY - panelRect.top;
          }
        }
        if (isCapsule) {
          const wasDocked = e.currentTarget.classList?.contains('fm-capsule-docked');
          if (wasDocked) {
            offX = Math.min(FM_CAPSULE_W - 12, Math.max(12, (offX / Math.max(1, rect.width)) * FM_CAPSULE_W));
            offY = Math.min(FM_CAPSULE_H - 12, Math.max(12, (offY / Math.max(1, rect.height)) * FM_CAPSULE_H));
          }
          w = FM_CAPSULE_W;
          h = FM_CAPSULE_H;
        }
        drag.current = {
          id: e.pointerId,
          moved: false,
          isCapsule,
          isPanelHead,
          startX: e.clientX,
          startY: e.clientY,
          offX,
          offY,
          w,
          h,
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
          // Picking up a docked capsule undocks it right away so it visibly
          // "peels off" the edge under the pointer.
          if (node.isCapsule) setPos((p) => (p?.dock ? { ...p, dock: null } : p));
        }
        if (node.isPanelHead) {
          // The panel follows its own head; the capsule's stored position
          // is left alone (the capsule is not on screen while expanded).
          setPanelPos(fmClampBox(e.clientX - node.offX, e.clientY - node.offY, node.w, node.h));
          return;
        }
        // Bounds have no artificial margin, so every edge is reachable
        // while dragging; docking itself is decided on drop.
        const next = fmClampBox(e.clientX - node.offX, e.clientY - node.offY, node.w, node.h);
        // Once a drag has started the capsule is free (docking is decided
        // on drop), so write dock: null unconditionally here.
        setPos({ x: next.x, y: next.y, dock: null });
      }, []);

      const endDrag = useCallback((e) => {
        const node = drag.current;
        drag.current = null;
        if (!node || node.id !== e.pointerId) return;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
        if (node.moved) {
          if (node.isCapsule) {
            setPos((p) => {
              if (!p) return p;
              const next = fmResolveDrop(p.x, p.y);
              fmSavePos(next);
              return next;
            });
          } else if (node.isPanelHead) {
            // Remember where the panel was left, for the next open.
            setPanelPos((pp) => {
              if (!pp) return pp;
              fmSavePanelPos(pp);
              return pp;
            });
          }
        } else {
          // A still pointer is a tap: expand (no-op when already expanded,
          // e.g. a tap on the expanded panel's drag header).
          setExpanded(true);
        }
      }, []);

      const toggle = useCallback(() => setExpanded((v) => !v), []);

      // Open/close transitions. Opening mounts the panel in the "entering"
      // pose and flips it to "entered" next frame; closing flips to "leaving"
      // and unmounts only after the CSS transition has played (or a safety
      // timeout, in case transitionend never fires, e.g. reduced motion).
      useEffect(() => {
        if (expanded) {
          setMounted(true);
          // The panel's opening spot is derived by the measurement effect
          // below (it knows the real content height); until then the
          // defensive render path anchors with the fallback height.
          setPhase('entering');
          const raf = requestAnimationFrame(() => requestAnimationFrame(() => setPhase('entered')));
          return () => cancelAnimationFrame(raf);
        }
        // Close from whatever phase we are in (even mid-enter): the panel
        // fades out from its current pose instead of finishing the enter.
        setPhase('leaving');
        const done = () => setMounted(false);
        const timer = setTimeout(done, FM_LEAVE_MS);
        return () => clearTimeout(timer);
      }, [expanded]);

      // Measure the panel's real height while it is mounted (the entering
      // pose still counts) and remember it for the next open's anchor clamp
      // and for dragging. A panel without its own position yet (first
      // open) gets its anchor HERE, with the measured height, so it opens
      // flush at the capsule instead of being clamped by the conservative
      // fallback height.
      useEffect(() => {
        if (!mounted || narrow) return;
        const el = document.querySelector('.fm-panel');
        if (!el) return;
        const h = el.offsetHeight;
        if (!Number.isFinite(h) || h <= 0) return;
        panelHRef.current = h;
        setPanelPos((pp) => {
          if (pp) {
            const d = fmClampBox(pp.x, pp.y, FM_PANEL_W, h);
            return d.x === pp.x && d.y === pp.y ? pp : d;
          }
          return fmPanelAnchor(posRef.current, h);
        });
      }, [mounted, narrow]);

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

      // Display position. Collapsed: the capsule sits at its stored point
      // (docked shapes hug their edge). Expanded (desktop): the panel opens
      // anchored to the capsule's corner (see fmPanelAnchor) and then keeps
      // its own dragged position.
      const vw = document.documentElement.clientWidth ?? window.innerWidth;
      const vh = document.documentElement.clientHeight ?? window.innerHeight;
      let style;
      // Layout follows DOM presence (mounted), not intent: during the leave
      // transition the panel is still on screen and keeps the panel layout.
      if (narrow && mounted) {
        style = undefined; // CSS-anchored bottom sheet
      } else if (!pos) {
        // Only reachable for the expanded panel before a position exists.
        style = vw - 32 >= FM_PANEL_W && vh - 32 >= FM_PANEL_H
          ? { right: '16px', bottom: '16px' }
          : { left: '16px', top: '16px' };
      } else if (!mounted) {
        style = { left: `${pos.x}px`, top: `${pos.y}px` };
      } else if (panelPos) {
        // The panel keeps its own (dragged or restored) position.
        style = { left: `${panelPos.x}px`, top: `${panelPos.y}px` };
      } else {
        // Defensive: expanded before the open effect derived an anchor.
        const d = fmPanelAnchor(pos, panelHRef.current);
        style = { left: `${d.x}px`, top: `${d.y}px` };
      }

      const rootClass = ['fm-root', mounted ? 'fm-root-expanded' : '', narrow ? 'fm-root-narrow' : '']
        .filter(Boolean)
        .join(' ');

      return h('div', {
        className: rootClass,
        style: narrow && mounted ? undefined : style,
      },
        h('style', { dangerouslySetInnerHTML: { __html: FM_CSS } }),
        mounted
          ? h(FmPanel, {
            sample,
            history,
            t,
            mobile: narrow,
            stale,
            phase,
            onCollapse: () => setExpanded(false),
            drag: handlers,
          })
          : h(FmCapsule, {
            sample,
            t,
            aria: t('expand'),
            onActivate: toggle,
            drag: handlers,
            dock: pos?.dock ?? null,
          }),
      );
    }

    const FM_CSS = `
.fm-root{position:fixed;z-index:30;width:max-content;height:auto;pointer-events:none;font-family:var(--dsw-font-family-text,inherit);color:var(--dsw-alias-label-primary)}
/* ── Capsule: shared shell ─────────────────────────────────────── */
.fm-capsule{pointer-events:auto;display:flex;align-items:center;justify-content:center;box-sizing:border-box;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;background:color-mix(in srgb, var(--dsw-alias-bg-base) 66%, transparent);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-panel);backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(14px));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(14px));transition:box-shadow .15s}
.fm-capsule:hover{box-shadow:var(--dsw-elevation-prominent)}
.fm-capsule-free{gap:4px;width:68px;height:36px;padding:0 4px;border-radius:999px}
/* Ring gauge: icon centred in an SVG ring; the arc is the usage. */
.fm-gauge{position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;color:var(--dsw-alias-label-secondary);flex:none}
.fm-gauge svg{display:block}
.fm-gauge svg+svg{position:absolute;inset:0;margin:auto}
.fm-gauge-arc{transition:stroke-dashoffset .6s ease,stroke .4s ease}
.fm-capsule:hover .fm-gauge{color:var(--dsw-alias-label-primary)}
/* Docked: shape follows the edge; only arrangement and square corners differ. */
.fm-capsule-docked{gap:4px;padding:0 4px;border-radius:10px}
.fm-dock-top,.fm-dock-bottom{width:68px;height:34px}
.fm-dock-top{border-top-left-radius:0;border-top-right-radius:0;border-top-color:transparent}
.fm-dock-bottom{border-bottom-left-radius:0;border-bottom-right-radius:0;border-bottom-color:transparent}
.fm-dock-left,.fm-dock-right{flex-direction:column;gap:2px;width:36px;height:68px;padding:4px 0}
.fm-dock-left{border-top-left-radius:0;border-bottom-left-radius:0;border-left-color:transparent}
.fm-dock-right{border-top-right-radius:0;border-bottom-right-radius:0;border-right-color:transparent}
.fm-panel{pointer-events:auto;box-sizing:border-box;width:300px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 16px);overflow-y:auto;padding:10px 12px 12px;border-radius:var(--dsw-radius-xl,16px);background:color-mix(in srgb, var(--dsw-alias-bg-base) 78%, transparent);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-prominent);backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(18px));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,-blur(18px));transform-origin:top center;transition:transform .22s cubic-bezier(.2,.8,.2,1),opacity .18s ease}
/* Open/close transitions: desktop drops down from slightly above on open and
   retracts back up on close; the mobile sheet slides up from below and back
   down. The phase class is flipped by JS (entering → entered → leaving). */
.fm-panel-entering{transform:translateY(-8px) scale(.94);opacity:0}
.fm-panel-entered{transform:none;opacity:1}
.fm-panel-leaving{transform:translateY(-8px) scale(.94);opacity:0;pointer-events:none;transition-duration:.16s}
.fm-panel-sheet.fm-panel-entering,.fm-panel-sheet.fm-panel-leaving{transform:translateY(24px)}
@media (prefers-reduced-motion:reduce){.fm-panel{transition:none}.fm-panel-entering,.fm-panel-leaving{transform:none;opacity:1}}
.fm-panel *{user-select:text;-webkit-user-select:text}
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
.fm-panel-sheet{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));top:auto;width:auto;max-height:min(70dvh,560px);overflow-y:auto;border-radius:var(--dsw-radius-xl,16px);z-index:31}
/* Mobile sheet backdrop: full-screen, transparent, closes on tap. Sits under
   the sheet (z-index 29 vs the root's 30) and fades with the sheet's phase. */
.fm-sheet-backdrop{position:fixed;inset:0;z-index:29;pointer-events:auto;background:transparent;transition:opacity .18s ease}
.fm-sheet-entering .fm-sheet-backdrop,.fm-sheet-leaving .fm-sheet-backdrop{opacity:0}
.fm-sheet-entered .fm-sheet-backdrop{opacity:1}
.fm-panel-sheet .fm-panel-head{cursor:default}
@media (prefers-reduced-transparency:reduce){.fm-capsule,.fm-panel{background:var(--dsw-alias-bg-base);backdrop-filter:none;-webkit-backdrop-filter:none}}
@media (pointer:coarse){.fm-capsule{position:relative}.fm-capsule::before{content:'';position:absolute;inset:-6px}}
`;

    // ── float-monitor：注册 + 探测 ───────────────────────────────

    /** 注册浮窗资源监控 UI：词典 + shell.overlay 胶囊浮窗。返回卸载函数。 */
    function registerFloatMonitorUI(ctx) {
      try {
        const NS = 'float-monitor';
        const offLocale = ctx.effect(
          () => ctx.locale.register(NS, { zh: fmZh, en: fmEn }),
          'dsh-oh: float-monitor dictionaries',
        );
        const t = ctx.locale.bind(NS);
        const offSlot = ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-oh-float-monitor',
            order: 100,
            locale: NS,
            inject: () => ({ t }),
          }, FloatMonitor),
        );
        return function () { offSlot(); offLocale(); };
      } catch (error) {
        console.warn('[dsh-oh] float-monitor UI 注册失败:', error);
        return null; // null = 未挂载，对账循环下一轮探测会重试
      }
    }

    return {
      probe: '/api/float-monitor/snapshot',
      register: registerFloatMonitorUI,
    };
    }), // ← floatMonitor

    // ══════════════════════════════════════════════════════════════
    // Section 2b: Login Hider（开关代理：禁用宿主账号相关插件组）
    //
    // 本组件开启时，禁用宿主的一组账号插件。翻转动作放在 Client 而不是
    // Host：Host 组件是在 HMR 事务里被加载的，setPluginEnabled 内部走
    // hmr.runExclusive 会以「事务不能嵌套」拒绝，且 ALS 上下文被所有异步
    // 分支继承，重试无效；Client 的 remote 调用从 gateway 根上下文进入，
    // 不在事务内。
    //
    // 依赖组（顺序有意义）：
    //   禁用：先禁依赖者 ui-account-notifications（硬 inject accountUi），再禁
    //         提供者 ui-settings-account。反过来做会让 notifications 卡在
    //         「waiting for activation」，插件页同步时报错。
    //
    // 卸载语义（不是对称的——刻意如此）：
    //   · 禁用完成后卸载 → 不恢复。宿主 writePluginEnabled 会把「启用且
    //     等于 bundle 默认」的行从 profile 里剪除，一旦恢复就再也持久化
    //     不住，重启后登录入口会回来。所以「关闭本组件」= 「不再维持禁用」，
    //     宿主行保持原状；要重新显示登录入口，去插件页手动开。
    //   · 禁用进行到一半被卸载 → 回滚已禁的部分，避免停在「只禁了依赖者、
    //     提供者还在」的中间态。
    //
    // 对账语义：探针路由存在 = 组件开着 → 禁用。只禁「原本开着的」。
    // ================================================================

    loginHider: defineFeature('loginHider', function () {
    const LH_PING = '/api/login-hider/ping';
    /** 禁用顺序（依赖者在前）。恢复时倒序。 */
    const LH_GROUP = [
      'include:ui-account-notifications',
      'include:ui-settings-account',
    ];

    /** Remote 调用统一返回 { ok, value } 或 { ok:false, error }；这里解包并统一抛错。 */
    async function lhRemote(promise) {
      const result = await promise;
      if (result && typeof result === 'object' && 'ok' in result) {
        if (!result.ok) throw new Error(result.error?.message ?? result.error?.diagnostic ?? JSON.stringify(result.error ?? result));
        return result.value;
      }
      return result;
    }

    async function lhSetEnabled(ctx, id, enabled) {
      const result = await lhRemote(ctx.remote.pluginManager.setPluginEnabled(id, enabled));
      if (result?.application === 'failed' || result?.error) {
        throw new Error(`${id}: ${result?.error?.message ?? result?.error?.diagnostic ?? result?.application ?? 'unknown'}`);
      }
      return result;
    }

    /** 读当前各行状态：Map<entryId, PluginInfo>。 */
    async function lhSnapshot(ctx) {
      const plugins = await lhRemote(ctx.remote.pluginManager.listPlugins());
      if (!Array.isArray(plugins)) throw new Error(`listPlugins 返回非数组: ${typeof plugins}`);
      return new Map(plugins.map((p) => [p.entryId, p]));
    }

    function registerLoginHider(ctx) {
      let disposed = false;
      /** 禁用流程是否已完整跑完（决定卸载时要不要回滚）。 */
      let settled = false;
      /** 本轮亲手关掉的行（仅供中途卸载时回滚）。 */
      const weDisabled = [];
      void (async () => {
        try {
          const snap = await lhSnapshot(ctx);
          if (disposed) return;
          for (const id of LH_GROUP) {
            const row = snap.get(id);
            if (!row) { console.warn('[dsh-oh] login-hider: 未找到目标插件行', id); continue; }
            if (row.enabled !== true) continue; // 本就禁用：不动，也不替别人开
            if (row.readOnlyReason) { console.warn(`[dsh-oh] login-hider: ${id} 不可修改（${row.readOnlyReason}），跳过`); continue; }
            await lhSetEnabled(ctx, id, false);
            weDisabled.push(id);
            if (disposed) break; // 中途卸载：回滚已禁的部分
          }
        } catch (error) {
          console.warn('[dsh-oh] login-hider: 禁用失败:', error?.message ?? error);
        }
        // 到这里要么完整跑完、要么出错、要么中途被卸载。只有"中途被卸载"
        // 才回滚：此时 settled 仍为 false 且 disposed 为 true。
        if (disposed) { await lhRollback(ctx, weDisabled); return; }
        settled = true;
      })();
      return function () {
        disposed = true;
        // 正常卸载（禁用已完成）：不恢复。宿主的 writePluginEnabled 会把
        // 「启用且等于 bundle 默认」的行从 profile 里剪除，一旦恢复就再也
        // 持久化不住，重启后登录入口会回来。所以关闭本组件只表示「不再
        // 维持禁用」，宿主行保持原状；要重新显示登录入口，去插件页手动开。
        if (settled) return;
        // 禁用尚未完成就被卸载：由上面的 async 收尾回滚（它持有列表）。
      };
    }

    /** 倒序回滚（依赖者在后）。逐行独立，一行失败不拖累其它行。 */
    async function lhRollback(ctx, weDisabled) {
      while (weDisabled.length) {
        const id = weDisabled.pop();
        try {
          await lhSetEnabled(ctx, id, true);
        } catch (error) {
          console.warn('[dsh-oh] login-hider: 回滚失败:', error?.message ?? error);
        }
      }
    }
    return {
      probe: LH_PING,
      register: registerLoginHider,
    };
    }), // ← loginHider

    }; // ← FEATURES

    // ══════════════════════════════════════════════════════════════
    // Section 3: 通用对账循环（只认 FEATURES 表，不含任何功能细节）
    // ================================================================

    // ── Plugin registration ───────────────────────────────────────

    return {
      // remote / remote.pluginManager：Login Hider 通过它翻转宿主账号插件
      // （cordis 访问守卫要求显式声明，否则报 "cannot get property without inject"）。
      inject: ['slots', 'locale', 'remote', 'remote.pluginManager'],
      apply: function (ctx) {
        /** 功能名 → 当前生效的卸载函数（null 表示未挂载）。 */
        const active = new Map(Object.keys(FEATURES).map((name) => [name, null]));

        const setFeature = function (name, enabled) {
          const current = active.get(name);
          if (enabled && !current) {
            const feature = FEATURES[name];
            if (feature) {
              // 注册失败（典型：cordis context 尚未激活，如页面加载竞态）必须
              // 返回 null 而不是 no-op：no-op 是真值，会让本功能永久占位、
              // 之后每 5 秒的探测都以为它已挂载而不再重试——UI 就再也不出现了。
              let off = null;
              try {
                off = feature.register(ctx);
              } catch (error) {
                console.warn(`[dsh-oh] feature "${name}" 注册异常:`, error);
              }
              if (off) active.set(name, off);
            }
          } else if (!enabled && current) {
            active.set(name, null);
            try { current(); } catch (error) { console.warn(`[dsh-oh] feature "${name}" 卸载失败:`, error); }
          }
        };

        const check = async function () {
          for (const [name, feature] of Object.entries(FEATURES)) {
            if (!feature) continue; // 定义失败的功能：跳过，不影响其它
            try {
              const res = await fetch(feature.probe, { method: 'HEAD', cache: 'no-store' });
              // 路由存在且可访问 → 组件已启用；404（组件关闭）→ 卸载 UI。
              setFeature(name, res.ok);
            } catch {
              /* Host 重载间隙或网络抖动：保持现状 */
            }
          }
        };

        ctx.effect(() => {
          void check();
          const timer = setInterval(() => void check(), FEATURES_POLL_MS);
          const onVisible = function () { if (!document.hidden) void check(); };
          document.addEventListener('visibilitychange', onVisible);
          return function () {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            for (const [name, off] of active) {
              if (!off) continue;
              active.set(name, null);
              try { off(); } catch (error) { console.warn(`[dsh-oh] feature "${name}" 卸载失败:`, error); }
            }
          };
        }, 'dsh-oh: component reconciliation');
      },
    };
  },
});