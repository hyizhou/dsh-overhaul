/**
 * dsh-overhaul — Client half（合并自 @local/skill-manager 与 @local/dsh-float-monitor）。
 *
 * 每个功能点是独立的 Loader 行（可在插件详情页「包含的组件」里单独开关）。
 * 宿主限制：一个包只能有一个 client 入口，所以三个功能的 UI 共用本文件；
 * 但文件内部按功能做**分段隔离**——每个功能在自己的闭包里定义，定义期的
 * 异常只让该功能缺席，不影响其它功能（见 defineFeature）。
 *
 * Client 周期期探测各功能点的 Host 路由是否存活：
 *   - /skill-manager/list            存活 → 挂载侧栏“技能”面板图标 + 主栏管理面板
 *   - /api/float-monitor/snapshot    存活 → 挂载 shell.overlay 半透明资源胶囊浮窗
 *   - /api/message-retry/config      存活 → 上一轮消息加「编辑」/「重试」按钮
 *   - /api/personalization/agents-md 存活 → 设置导航加「个性化」页（编辑全局 AGENTS.md）
 * （Login Hider 为纯 Host 侧功能点，无需 Client 探测——
 *   它的宿主插件翻转由包根 index.js 挂载的 features/login-hider/sync.js
 *   监听 plugin-manager/operation 完成，不再依赖浏览器页面）
 * 组件开关翻转（路由出现/消失）后，页面会在数秒内自动挂载/卸载对应 UI。
 */

window.__ModuleLoader__.load({
  id: 'dsh-overhaul',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } = React;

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
        console.error(`[dsh-overhaul] feature "${id}" failed to define:`, error);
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
        console.warn('[dsh-overhaul] skill-manager UI 注册失败:', error);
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
    // Single floating window with two shapes (collapsed capsule ↔ expanded card).
    // Expanding morphs the capsule container in-place; dragging either shape
    // moves the same window and updates the single persisted position.
    const FM_PANEL_W = 300;
    const FM_PANEL_MARGIN = 8;
    /** Morph transition durations (ms); JS fallback timers add a small buffer
     *  so the state machine settles even if transitionend does not fire. */
    const FM_EXPAND_MS = 240;
    const FM_COLLAPSE_MS = 200;
    const FM_LEAVE_MS = 260; // mobile sheet close safety timeout
    /** Collapsed capsule (free-floating): CPU + memory gauges side by side,
     *  plus a third thermometer ring while the host reports temperatures. */
    const FM_CAPSULE_W = 68;
    const FM_CAPSULE_W_TEMP = 92; // 3 × 28px gauge + 2 × 4px gap
    const FM_CAPSULE_H = 36;
    /** Docked shapes. Top/bottom edges get a flat strip (gauges in a row);
     *  left/right edges get a slim strip (gauges stacked). Same temp growth. */
    const FM_DOCK_H = 34; // strip height, top / bottom
    const FM_DOCK_V_W = 36; // strip width, left / right
    /** Whether the host currently reports temperatures; fmCapsuleSize grows
     *  every capsule shape by one ring in that case. Single-instance UI. */
    let fmHasTemp = false;
    /** Snap zone: dropping the capsule within this distance of an edge
     *  docks it to that edge (nearest edge wins at corners). */
    const FM_DOCK_DIST = 24;
    const FM_EDGES = ['top', 'bottom', 'left', 'right'];

    const fmZh = {
      title: '资源监控',
      cpu: 'CPU',
      memory: '内存',
      disk: '磁盘',
      gpu: 'GPU',
      network: '网络',
      temperature: '温度',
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
      core: '核心',
      tempMax: '最高',
    };
    const fmEn = {
      title: 'Resource Monitor',
      cpu: 'CPU',
      memory: 'Memory',
      disk: 'Disk',
      gpu: 'GPU',
      network: 'Network',
      temperature: 'Temp',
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
      core: 'Core',
      tempMax: 'Max',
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

    /** °C → "45.0 °C"; unknown → "—". */
    function fmFmtTemp(v) {
      return Number.isFinite(v) ? `${v.toFixed(1)} °C` : '—';
    }

    /** "37% · 550/750 MHz"; missing readings degrade to "—" / fewer parts.
     *  In RC6 sleep the freq registers read 0 — meaningless, so omit that part. */
    function fmGpuText(g) {
      const parts = [Number.isFinite(g.busy) ? `${Math.round(g.busy)}%` : '—'];
      const act = Number.isFinite(g.actMhz) && g.actMhz > 0 ? g.actMhz
        : Number.isFinite(g.curMhz) && g.curMhz > 0 ? g.curMhz : null;
      if (act !== null) {
        parts.push(Number.isFinite(g.maxMhz) ? `${act}/${g.maxMhz} MHz` : `${act} MHz`);
      }
      return parts.join(' · ');
    }

    /** Map a temperature onto the 0–100 gauge arc (20 °C … 100 °C). */
    function fmTempPct(v) {
      return Number.isFinite(v) ? ((v - 20) / 80) * 100 : NaN;
    }

    /** Row-head value for the temperature block: say which reading it is. */
    function fmTempHead(temp, t) {
      if (Number.isFinite(temp?.cpu)) return `${t('cpu')} ${fmFmtTemp(temp.cpu)}`;
      if (Number.isFinite(temp?.max)) return `${t('tempMax')} ${fmFmtTemp(temp.max)}`;
      return '—';
    }

    /** Every sensor the host reports, one per line. The headline sensor is
     *  already in the row head; per-core readings collapse into a single
     *  min–max line so a 32-core box does not turn into 32 rows. */
    function FmTempList({ temp, t }) {
      const cores = [];
      const items = [];
      for (const s of temp?.sensors ?? []) {
        if (s.headline) continue;
        if (s.kind === 'cpu_core') cores.push(s);
        else items.push([s.label, fmFmtTemp(s.value)]);
      }
      if (cores.length >= 3) {
        const nums = cores.map((s) => Number(/(\d+)\s*$/.exec(s.label)?.[1]));
        const vals = cores.map((s) => s.value);
        const span = nums.every(Number.isFinite) ? `${Math.min(...nums)}–${Math.max(...nums)}` : `×${cores.length}`;
        items.unshift([`${t('core')} ${span}`, `${Math.round(Math.min(...vals))}–${Math.round(Math.max(...vals))} °C`]);
      } else {
        items.unshift(...cores.map((s) => [s.label.replace(/^core\s+/i, `${t('core')} `), fmFmtTemp(s.value)]));
      }
      return h('div', { className: 'fmon-temp-list' },
        items.map(([name, value]) =>
          h('div', { className: 'fmon-temp-item', key: name },
            h('span', { className: 'fmon-temp-name', title: name }, name),
            h('span', { className: 'fmon-temp-val' }, value))));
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
      const w = fmHasTemp ? FM_CAPSULE_W_TEMP : FM_CAPSULE_W;
      if (dock === 'top' || dock === 'bottom') return { w, h: FM_DOCK_H };
      if (dock === 'left' || dock === 'right') return { w: FM_DOCK_V_W, h: w };
      return { w, h: FM_CAPSULE_H };
    }

    function fmPrefersReducedMotion() {
      return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    }

    /** Sum horizontal/vertical border thickness on an element (handles 1x & 2x DPR). */
    function fmBorderBox(el) {
      if (!el) return { bw: 2, bh: 2 };
      const cs = getComputedStyle(el);
      return {
        bw: (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0),
        bh: (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0),
      };
    }

    function fmPanelWidth() {
      const b = fmBounds();
      return Math.max(200, Math.min(FM_PANEL_W, b.right - b.left - FM_PANEL_MARGIN * 2));
    }

    /** Clamp a (x, y) origin so a box of w×h stays fully inside bounds. */
    function fmClampBox(x, y, w, h) {
      const b = fmBounds();
      return {
        x: Math.max(b.left, Math.min(x, Math.max(b.left, b.right - w))),
        y: Math.max(b.top, Math.min(y, Math.max(b.top, b.bottom - h))),
      };
    }

    /** Usable origin range for the expanded window inside viewport bounds. */
    function fmPanelRange(panelW, panelH) {
      const b = fmBounds();
      const padX = Math.min(FM_PANEL_MARGIN, Math.max(0, Math.floor((b.right - b.left - panelW) / 2)));
      const padY = Math.min(FM_PANEL_MARGIN, Math.max(0, Math.floor((b.bottom - b.top - panelH) / 2)));
      const minX = b.left + padX;
      const maxX = Math.max(minX, b.right - padX - panelW);
      const minY = b.top + padY;
      const maxY = Math.max(minY, b.bottom - padY - panelH);
      return { minX, maxX, minY, maxY };
    }

    /** Clamp an expanded window origin so it stays comfortably on screen. */
    function fmClampPanel(x, y, panelW, panelH) {
      const r = fmPanelRange(panelW, panelH);
      return {
        x: Math.round(Math.max(r.minX, Math.min(x, r.maxX))),
        y: Math.round(Math.max(r.minY, Math.min(y, r.maxY))),
      };
    }

    /** Exact pixel rect of a collapsed capsule at `capsulePos`. */
    function fmCapsuleRect(capsulePos) {
      const size = fmCapsuleSize(capsulePos?.dock ?? null);
      const b = fmBounds();
      const x = capsulePos ? capsulePos.x : b.right - size.w;
      const y = capsulePos ? capsulePos.y : b.bottom - size.h;
      return { x, y, w: size.w, h: size.h };
    }

    /**
     * Derive the expanded window's rect from the collapsed capsule's position.
     *
     * Maps the capsule's relative position within its usable viewport range
     * linearly onto the expanded window's usable range:
     *   - corners → expands inward from that corner
     *   - edge midpoints → expands inward, centred along that edge
     *   - viewport centre → expands symmetrically around itself
     *
     * Continuous across the whole viewport, keeps the capsule inside/hugged
     * by the expanded box, and has an exact round-trip inverse.
     */
    function fmPanelRectFromCapsule(capsulePos, panelW, panelH) {
      const b = fmBounds();
      const cap = fmCapsuleSize(capsulePos?.dock ?? null);
      const cMinX = b.left;
      const cMaxX = Math.max(cMinX, b.right - cap.w);
      const cMinY = b.top;
      const cMaxY = Math.max(cMinY, b.bottom - cap.h);
      const cx = capsulePos ? Math.max(cMinX, Math.min(capsulePos.x, cMaxX)) : cMaxX;
      const cy = capsulePos ? Math.max(cMinY, Math.min(capsulePos.y, cMaxY)) : cMaxY;
      const tx = cMaxX > cMinX ? (cx - cMinX) / (cMaxX - cMinX) : 0.5;
      const ty = cMaxY > cMinY ? (cy - cMinY) / (cMaxY - cMinY) : 0.5;
      const pr = fmPanelRange(panelW, panelH);
      return {
        x: Math.round(pr.minX + tx * (pr.maxX - pr.minX)),
        y: Math.round(pr.minY + ty * (pr.maxY - pr.minY)),
        w: panelW,
        h: panelH,
      };
    }

    /**
     * Inverse of fmPanelRectFromCapsule: after dragging the expanded window,
     * derive the matching capsule position (and edge dock, if near an edge) so
     * collapsing folds the window down right where the user moved it.
     */
    function fmCapsulePosFromPanel(panelRect, fallbackPos) {
      const b = fmBounds();
      const cap = fmCapsuleSize(null);
      const pr = fmPanelRange(panelRect.w, panelRect.h);
      const cMinX = b.left;
      const cMaxX = Math.max(cMinX, b.right - cap.w);
      const cMinY = b.top;
      const cMaxY = Math.max(cMinY, b.bottom - cap.h);
      const x = pr.maxX > pr.minX
        ? Math.round(cMinX + Math.max(0, Math.min(1, (panelRect.x - pr.minX) / (pr.maxX - pr.minX))) * (cMaxX - cMinX))
        : (fallbackPos?.x ?? cMaxX);
      const y = pr.maxY > pr.minY
        ? Math.round(cMinY + Math.max(0, Math.min(1, (panelRect.y - pr.minY) / (pr.maxY - pr.minY))) * (cMaxY - cMinY))
        : (fallbackPos?.y ?? cMaxY);
      return fmResolveDrop(x, y);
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
    const FmIcTemp = () => h('svg', { viewBox: '0 0 24 24', width: '11', height: '11', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true },
      h('path', { d: 'M14 14.76V5a2 2 0 0 0-4 0v9.76a4 4 0 1 0 4 0z' }),
    );

    /**
     * One ring gauge: an icon in the centre identifies the metric, the arc
     * shows usage. No digits — the exact number lives in the tooltip and in
     * the expanded panel. The arc animates smoothly as samples arrive.
     */
    function FmGauge({ kind, pct, label, text }) {
      const R = 11;
      const C = 2 * Math.PI * R;
      const v = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
      const unknown = !Number.isFinite(pct);
      const shown = text ?? (Number.isFinite(pct) ? `${Math.round(pct)}%` : '—');
      return h('span', {
        className: `fmon-gauge fmon-gauge-${kind}`,
        title: `${label} ${shown}`,
        'aria-label': `${label} ${shown}`,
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
            className: 'fmon-gauge-arc',
          })),
        kind === 'cpu' ? h(FmIcCpu) : kind === 'temp' ? h(FmIcTemp) : h(FmIcMem),
      );
    }

    /** Expanded resource detail contents, shared by desktop morph card and mobile sheet. */
    function FmPanelBody({ sample, history, t, mobile, stale, onCollapse, drag }) {
      const s = sample;
      const row = (label, value, pct) => h('div', { className: 'fmon-row' },
        h('div', { className: 'fmon-row-head' },
          h('span', { className: 'fmon-row-label' }, label),
          h('span', { className: 'fmon-row-value' }, value),
        ),
        pct === undefined || pct === null || !Number.isFinite(pct)
          ? null
          : h('span', { className: 'fmon-row-bar' },
            h('span', {
              className: 'fmon-row-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, pct))}%`, background: fmBarColor(pct) },
            })),
      );
      return h('div', { className: 'fmon-panel-inner' },
        h('div', { className: 'fmon-panel-head', ...(mobile ? {} : drag) },
          h('span', { className: 'fmon-panel-title' }, t('title')),
          stale ? h('span', { className: 'fmon-stale' }, t('stale')) : null,
          // Desktop keeps an explicit × ; the mobile sheet closes by tapping
          // the backdrop instead, so no button is rendered there.
          mobile ? null : h('button', {
            type: 'button',
            className: 'fmon-collapse',
            'aria-label': t('collapse'),
            onClick: onCollapse,
          }, '×'),
        ),
        h('div', { className: 'fmon-spark' }, h(FmSparkline, { history })),
        s
          ? h('div', { className: 'fmon-rows' },
            row(t('cpu'), `${Math.round(s.cpu ?? 0)}% · ${s.cpuCores ?? '—'} ${t('cores')}`, s.cpu),
            row(t('memory'), `${s.mem?.fmtUsed} / ${s.mem?.fmtTotal}`, s.mem?.percent),
            s.disk ? row(t('disk'), `${s.disk.fmtUsed} / ${s.disk.fmtTotal}`, s.disk.percent) : null,
            s.net
              ? h('div', { className: 'fmon-row' },
                h('div', { className: 'fmon-row-head' },
                  h('span', { className: 'fmon-row-label' }, t('network')),
                  h('span', { className: 'fmon-row-value' },
                    `${t('netDown')} ${fmFmtKbps(s.net.rxKbps)} · ${t('netUp')} ${fmFmtKbps(s.net.txKbps)}`),
                ),
                // The host only sends net when it can really see the machine's
                // traffic. Multi-NIC hosts list which physical interface carries
                // what (idle ones included) so a "wrong NIC" suspicion is
                // checkable at a glance.
                (s.net.interfaces?.length ?? 0) >= 2
                  ? h('div', { className: 'fmon-row-sub' },
                      s.net.interfaces.slice(0, 4)
                        .map((i) => `${i.name} ${t('netDown')} ${fmFmtKbps(i.rxKbps)} ${t('netUp')} ${fmFmtKbps(i.txKbps)}`)
                        .join(' · ') + (s.net.interfaces.length > 4 ? ` …${s.net.interfaces.length - 4}` : ''))
                  : null,
              )
              : null,
            s.gpu
              ? row(t('gpu'), fmGpuText(s.gpu), s.gpu.busy)
              : null,
            // Status block: plain readings without bars. Temperature belongs
            // with the other live readouts (right after network), not between
            // the usage bars above; every sensor is listed under the headline.
            s.temp
              ? h('div', { className: 'fmon-row' },
                h('div', { className: 'fmon-row-head' },
                  h('span', { className: 'fmon-row-label' }, t('temperature')),
                  h('span', { className: 'fmon-row-value' }, fmTempHead(s.temp, t)),
                ),
                h(FmTempList, { temp: s.temp, t }),
                )
              : null,
            h('div', { className: 'fmon-row fmon-row-inline' },
              h('span', { className: 'fmon-row-label' }, t('load')),
              h('span', { className: 'fmon-row-value', title: t('loadAria') },
                (s.load ?? []).map((v) => (Number.isFinite(v) ? v.toFixed(2) : '—')).join(' / ') || '—'),
            ),
            h('div', { className: 'fmon-row fmon-row-inline' },
              h('span', { className: 'fmon-row-label' }, t('uptime')),
              h('span', { className: 'fmon-row-value' }, fmFmtUptime(s.uptimeSec)),
            ),
            h('div', { className: 'fmon-row fmon-row-inline' },
              h('span', { className: 'fmon-row-label' }, t('host')),
              h('span', { className: 'fmon-row-value fmon-row-host' }, `${s.hostname} · ${s.platform}`),
            ),
          )
          : h('div', { className: 'fmon-empty' }, t('noData')),
      );
    }

    function FloatMonitor(props) {
      const t = props.t;
      const [sample, setSample] = useState(null);
      const [history, setHistory] = useState([]);
      // Derived sample values. Declared before every effect below: the
      // clamp effect's deps array reads `hasTemp` during render.
      const hasTemp = !!(sample?.temp);
      const tempC = sample?.temp ? (sample.temp.cpu ?? sample.temp.max) : null;
      fmHasTemp = hasTemp;
      // User intent: expanded vs collapsed.
      const [expanded, setExpanded] = useState(false);
      // Desktop single-window morph state machine:
      // 'collapsed' → 'pre-expand' → 'expanding' → 'expanded' → 'pre-collapse' → 'collapsing' → 'collapsed'
      const [deskPhase, setDeskPhase] = useState('collapsed');
      const [morphBox, setMorphBox] = useState(null);
      const [morphInnerW, setMorphInnerW] = useState(FM_PANEL_W - 2);
      const [panelRect, setPanelRect] = useState(null);
      // Mobile bottom-sheet presence and phase (narrow viewports only).
      const [mobileMounted, setMobileMounted] = useState(false);
      const [mobilePhase, setMobilePhase] = useState('entered');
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
      const shellRef = useRef(null);
      const panelInnerRef = useRef(null);
      const posRef = useRef(pos);
      posRef.current = pos;
      const panelRectRef = useRef(panelRect);
      panelRectRef.current = panelRect;
      const deskPhaseRef = useRef(deskPhase);
      deskPhaseRef.current = deskPhase;
      // True once the user has dragged the currently expanded window;
      // untouched panels keep their exact original capsule dock/pos on close.
      const panelDraggedRef = useRef(false);
      // Dock shape classes preserved across the morph start/end frames.
      const expandStartDockRef = useRef(null);
      const collapseDockRef = useRef(null);
      const collapseTargetRef = useRef(null);
      const narrowRef = useRef(narrow);
      narrowRef.current = narrow;

      // Narrow-viewport tracking + position clamping on resize.
      useEffect(() => {
        const mq = window.matchMedia?.(FM_NARROW);
        const onMq = () => setNarrow(mq?.matches ?? false);
        mq?.addEventListener?.('change', onMq);
        const onResize = () => {
          let latestPos = posRef.current;
          setPos((p) => {
            if (!p) return p;
            const next = p.dock
              ? (() => {
                  const o = fmDockOrigin(p.dock, p.x, p.y);
                  return { x: o.x, y: o.y, dock: p.dock };
                })()
              : (() => {
                  const size = fmCapsuleSize(null);
                  const c = fmClampBox(p.x, p.y, size.w, size.h);
                  return { x: c.x, y: c.y, dock: null };
                })();
            latestPos = next;
            return next.x === p.x && next.y === p.y && next.dock === p.dock ? p : next;
          });
          if (!narrowRef.current && deskPhaseRef.current === 'expanded') {
            const el = shellRef.current;
            const w = fmPanelWidth();
            const h = el?.offsetHeight || panelRectRef.current?.h || 340;
            setPanelRect((prev) => {
              if (!prev) return prev;
              const next = panelDraggedRef.current
                ? { ...fmClampPanel(prev.x, prev.y, w, h), w, h }
                : fmPanelRectFromCapsule(latestPos, w, h);
              panelRectRef.current = next;
              return next.x === prev.x && next.y === prev.y && next.w === prev.w && next.h === prev.h
                ? prev
                : next;
            });
          }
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

      // Clamp a position restored from localStorage (on mount, and whenever
      // the temperature gauge appears/disappears and reshapes the capsule):
      // the window may have been resized since the position was saved.
      useEffect(() => {
        setPos((p) => {
          if (!p) return p;
          const size = fmCapsuleSize(p.dock);
          const next = p.dock
            ? (() => { const o = fmDockOrigin(p.dock, p.x, p.y); return { x: o.x, y: o.y, dock: p.dock }; })()
            : (() => { const c = fmClampBox(p.x, p.y, size.w, size.h); return { x: c.x, y: c.y, dock: null }; })();
          return next.x === p.x && next.y === p.y && next.dock === p.dock ? p : next;
        });
      }, [hasTemp]);

      // Escape collapses an expanded panel.
      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') setExpanded(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, []);

      // Pointer-drag shared by the collapsed shell and the expanded head.
      // Dragging either shape moves the same floating window; dragging the
      // expanded head updates the persisted capsule position on drop so
      // collapsing folds down in-place where the user placed the window.
      const beginDrag = useCallback((e) => {
        if (e.button !== undefined && e.button !== 0) return;
        // Never start a drag on a control: keep its click intact.
        if (e.target?.closest?.('button, a, input, textarea, select')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const isPanelHead = e.currentTarget.classList?.contains('fmon-panel-head');
        const isCapsule = e.currentTarget.classList?.contains('fmon-shell-collapsed');
        if (!isPanelHead && !isCapsule) return;
        let offX = e.clientX - rect.left;
        let offY = e.clientY - rect.top;
        let w = rect.width;
        let h = rect.height;
        if (isPanelHead) {
          const shellRect = shellRef.current?.getBoundingClientRect();
          if (!shellRect) return;
          offX = e.clientX - shellRect.left;
          offY = e.clientY - shellRect.top;
          w = Math.round(shellRect.width);
          h = Math.round(shellRect.height);
        }
        if (isCapsule) {
          const size = fmCapsuleSize(null);
          const wasDocked = e.currentTarget.classList?.contains('fmon-shell-docked');
          if (wasDocked) {
            offX = Math.min(size.w - 12, Math.max(12, (offX / Math.max(1, rect.width)) * size.w));
            offY = Math.min(size.h - 12, Math.max(12, (offY / Math.max(1, rect.height)) * size.h));
          }
          w = size.w;
          h = size.h;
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
          if (node.isCapsule) setPos((p) => (p?.dock ? { ...p, dock: null } : p));
          if (node.isPanelHead) panelDraggedRef.current = true;
        }
        if (node.isPanelHead) {
          const next = fmClampPanel(e.clientX - node.offX, e.clientY - node.offY, node.w, node.h);
          const nextRect = { x: next.x, y: next.y, w: node.w, h: node.h };
          panelRectRef.current = nextRect;
          setPanelRect(nextRect);
          return;
        }
        const next = fmClampBox(e.clientX - node.offX, e.clientY - node.offY, node.w, node.h);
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
          } else if (node.isPanelHead && panelRectRef.current) {
            // Keep the single persisted window position in sync with the
            // dragged expanded box so collapsing and reloads stay right here.
            const nextPos = fmCapsulePosFromPanel(panelRectRef.current, posRef.current);
            posRef.current = nextPos;
            setPos(nextPos);
            fmSavePos(nextPos);
          }
        } else if (node.isCapsule) {
          setExpanded(true);
        }
      }, []);

      const toggle = useCallback(() => setExpanded((v) => !v), []);

      // Coordinate open/close transitions across desktop (in-place single-window
      // morph) and mobile (bottom sheet).
      useEffect(() => {
        if (narrow) {
          // Mobile viewport: bottom sheet slides up/down; desktop morph idle.
          if (deskPhaseRef.current !== 'collapsed') setDeskPhase('collapsed');
          if (expanded) {
            setMobileMounted(true);
            setMobilePhase('entering');
            let raf1 = 0;
            let raf2 = 0;
            raf1 = requestAnimationFrame(() => {
              raf2 = requestAnimationFrame(() => setMobilePhase('entered'));
            });
            return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
          }
          if (!mobileMounted) return;
          setMobilePhase('leaving');
          const timer = setTimeout(() => setMobileMounted(false), FM_LEAVE_MS);
          return () => clearTimeout(timer);
        }

        // Desktop viewport: ensure mobile sheet is closed.
        if (mobileMounted) setMobileMounted(false);
        const cur = deskPhaseRef.current;
        if (expanded) {
          if (cur === 'pre-expand' || cur === 'expanding' || cur === 'expanded') return;
          const el = shellRef.current;
          const startBox = el
            ? (() => {
                const r = el.getBoundingClientRect();
                return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
              })()
            : fmCapsuleRect(posRef.current);
          const targetW = fmPanelWidth();
          const { bw } = fmBorderBox(el);
          panelDraggedRef.current = false;
          expandStartDockRef.current = posRef.current?.dock ?? null;
          setMorphBox(startBox);
          setMorphInnerW(Math.max(120, Math.round(targetW - bw)));
          setDeskPhase('pre-expand');
        } else {
          if (cur === 'collapsed' || cur === 'pre-collapse' || cur === 'collapsing') return;
          const el = shellRef.current;
          const fromBox = el
            ? (() => {
                const r = el.getBoundingClientRect();
                return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
              })()
            : (panelRectRef.current ?? fmCapsuleRect(posRef.current));
          // If Escape closed while mid-drag, finalize the dragged position.
          if (drag.current?.isPanelHead && drag.current.moved) {
            drag.current = null;
            const nextPos = fmCapsulePosFromPanel(fromBox, posRef.current);
            posRef.current = nextPos;
            setPos(nextPos);
            fmSavePos(nextPos);
          }
          const targetPos = posRef.current;
          const targetBox = fmCapsuleRect(targetPos);
          if (fmPrefersReducedMotion()) {
            setDeskPhase('collapsed');
            return;
          }
          const { bw } = fmBorderBox(el);
          collapseDockRef.current = targetPos?.dock ?? null;
          collapseTargetRef.current = targetBox;
          setMorphBox(fromBox);
          setMorphInnerW(Math.max(120, Math.round(fromBox.w - bw)));
          setDeskPhase('pre-collapse');
        }
      }, [expanded, narrow]);

      // Phase 1 → 2 for desktop expand/collapse: measure exact panel height
      // synchronously before paint, then launch the CSS geometry morph.
      useLayoutEffect(() => {
        if (narrow) return;
        if (deskPhase === 'pre-expand') {
          const shellEl = shellRef.current;
          const innerEl = panelInnerRef.current;
          const b = fmBounds();
          const targetW = fmPanelWidth();
          const { bh } = fmBorderBox(shellEl);
          const maxH = Math.max(120, b.bottom - b.top - FM_PANEL_MARGIN * 2);
          const rawH = innerEl ? Math.ceil(innerEl.offsetHeight + bh) : 340;
          const targetH = Math.min(rawH, maxH);
          const target = fmPanelRectFromCapsule(posRef.current, targetW, targetH);
          panelRectRef.current = target;
          if (fmPrefersReducedMotion()) {
            setPanelRect(target);
            setDeskPhase('expanded');
            return;
          }
          let raf1 = 0;
          let raf2 = 0;
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              setPanelRect(target);
              setMorphBox(target);
              setDeskPhase('expanding');
            });
          });
          return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
        }
        if (deskPhase === 'pre-collapse') {
          let raf1 = 0;
          let raf2 = 0;
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              if (collapseTargetRef.current) setMorphBox(collapseTargetRef.current);
              setDeskPhase('collapsing');
            });
          });
          return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
        }
      }, [deskPhase, narrow]);

      // Safety fallback timers so morph phases settle even if transitionend is missed.
      useEffect(() => {
        if (narrow) return;
        if (deskPhase !== 'expanding' && deskPhase !== 'collapsing') return;
        const ms = deskPhase === 'expanding' ? FM_EXPAND_MS + 80 : FM_COLLAPSE_MS + 80;
        const target = deskPhase === 'expanding' ? 'expanded' : 'collapsed';
        const timer = setTimeout(() => setDeskPhase(target), ms);
        return () => clearTimeout(timer);
      }, [deskPhase, narrow]);

      // While expanded on desktop, if content height changes (e.g. first sample
      // arrives replacing "Waiting for data…"), keep the window anchored/clamped.
      useLayoutEffect(() => {
        if (narrow || deskPhase !== 'expanded') return;
        const el = shellRef.current;
        if (!el) return;
        const syncHeight = () => {
          const w = Math.round(el.offsetWidth);
          const h = Math.round(el.offsetHeight);
          if (w <= 0 || h <= 0) return;
          setPanelRect((prev) => {
            if (!prev || (prev.w === w && prev.h === h)) return prev;
            const next = panelDraggedRef.current
              ? { ...fmClampPanel(prev.x, prev.y, w, h), w, h }
              : fmPanelRectFromCapsule(posRef.current, w, h);
            panelRectRef.current = next;
            return next.x === prev.x && next.y === prev.y && next.w === prev.w && next.h === prev.h
              ? prev
              : next;
          });
        };
        syncHeight();
        if (typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(syncHeight);
        ro.observe(el);
        return () => ro.disconnect();
      }, [narrow, deskPhase]);

      const onShellTransitionEnd = useCallback((e) => {
        if (e.target !== shellRef.current) return;
        if (e.propertyName !== 'width' && e.propertyName !== 'height') return;
        if (deskPhaseRef.current === 'expanding') setDeskPhase('expanded');
        else if (deskPhaseRef.current === 'collapsing') setDeskPhase('collapsed');
      }, []);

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

      const onCollapse = useCallback(() => setExpanded(false), []);
      const cpu = sample?.cpu;
      const mem = sample?.mem?.percent;

      // Mobile bottom sheet branch (narrow viewport while open/closing).
      if (narrow && mobileMounted) {
        return h('div', { className: 'fmon-root fmon-root-narrow fmon-root-expanded' },
          h('style', { dangerouslySetInnerHTML: { __html: FM_CSS } }),
          h('div', { className: `fmon-sheet-wrap fmon-sheet-${mobilePhase}` },
            h('div', {
              className: 'fmon-sheet-backdrop',
              'aria-hidden': true,
              onClick: onCollapse,
            }),
            h('div', { className: `fmon-panel fmon-panel-sheet fmon-panel-${mobilePhase}` },
              h(FmPanelBody, {
                sample,
                history,
                t,
                mobile: true,
                stale,
                onCollapse,
                drag: {},
              }),
            ),
          ),
        );
      }

      // Single unified floating window (desktop collapsed/morphing/expanded,
      // and mobile collapsed capsule).
      const phase = narrow ? 'collapsed' : deskPhase;
      const capRect = fmCapsuleRect(pos);
      const activeDock = phase === 'pre-expand'
        ? expandStartDockRef.current
        : phase === 'collapsing'
          ? collapseDockRef.current
          : (pos?.dock ?? null);
      const isCapsuleShape = phase === 'collapsed' || phase === 'pre-expand' || phase === 'collapsing';
      const isMorphing = phase === 'expanding' || phase === 'collapsing';
      const isMorphClip = phase !== 'collapsed' && phase !== 'expanded';
      const showCapsuleLayer = phase !== 'expanded';
      const showPanelLayer = !narrow && phase !== 'collapsed';

      const shellClasses = ['fmon-shell'];
      if (isCapsuleShape) {
        shellClasses.push('fmon-shell-collapsed');
        if (activeDock) shellClasses.push('fmon-shell-docked', `fmon-dock-${activeDock}`);
        else shellClasses.push('fmon-shell-free');
      } else {
        shellClasses.push('fmon-shell-panel');
        if (phase === 'expanded') shellClasses.push('fmon-shell-open');
      }
      if (isMorphClip) shellClasses.push('fmon-shell-morph-clip');
      if (isMorphing) shellClasses.push('fmon-shell-morphing');
      if (phase === 'collapsing') shellClasses.push('fmon-shell-collapsing');
      if (phase === 'pre-collapse' || phase === 'collapsing') shellClasses.push('fmon-shell-no-pointer');

      let shellStyle;
      if (phase === 'collapsed') {
        shellStyle = { left: `${capRect.x}px`, top: `${capRect.y}px`, width: `${capRect.w}px`, height: `${capRect.h}px` };
      } else if (phase === 'expanded' && panelRect) {
        const b = fmBounds();
        const maxH = Math.max(120, b.bottom - b.top - FM_PANEL_MARGIN * 2);
        shellStyle = { left: `${panelRect.x}px`, top: `${panelRect.y}px`, width: `${panelRect.w}px`, maxHeight: `${maxH}px` };
      } else {
        const box = morphBox ?? capRect;
        shellStyle = { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` };
      }

      const capsuleDockOrient = (phase === 'expanding' ? expandStartDockRef.current : activeDock);
      const capsuleLayerClasses = [
        'fmon-layer-capsule',
        capsuleDockOrient === 'left' || capsuleDockOrient === 'right' ? 'fmon-layer-capsule-col' : 'fmon-layer-capsule-row',
        phase === 'expanding' ? 'fmon-layer-capsule-fadeout'
          : phase === 'pre-collapse' ? 'fmon-layer-capsule-off'
          : phase === 'collapsing' ? 'fmon-layer-capsule-fadein'
          : 'fmon-layer-capsule-on',
      ].join(' ');

      const panelLayerClasses = [
        'fmon-layer-panel',
        phase === 'expanded' ? 'fmon-layer-panel-flow' : 'fmon-layer-panel-abs',
        phase === 'pre-expand' ? 'fmon-layer-panel-off'
          : phase === 'expanding' ? 'fmon-layer-panel-fadein'
          : phase === 'collapsing' ? 'fmon-layer-panel-fadeout'
          : 'fmon-layer-panel-on',
      ].join(' ');

      const shellProps = {
        ref: shellRef,
        className: shellClasses.join(' '),
        style: shellStyle,
        onTransitionEnd: onShellTransitionEnd,
        ...(phase === 'collapsed'
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': t('expand'),
              'aria-expanded': false,
              ...handlers,
              onKeyDown: (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggle();
                }
              },
            }
          : {
              role: 'region',
              'aria-label': t('title'),
            }),
      };

      const rootClass = ['fmon-root', phase !== 'collapsed' ? 'fmon-root-expanded' : '', narrow ? 'fmon-root-narrow' : '']
        .filter(Boolean)
        .join(' ');

      return h('div', { className: rootClass },
        h('style', { dangerouslySetInnerHTML: { __html: FM_CSS } }),
        h('div', shellProps,
          showCapsuleLayer
            ? h('div', { className: capsuleLayerClasses, 'aria-hidden': phase !== 'collapsed' },
                h(FmGauge, { kind: 'cpu', pct: cpu, label: t('cpu') }),
                h(FmGauge, { kind: 'mem', pct: mem, label: t('memory') }),
                hasTemp
                  ? h(FmGauge, {
                      kind: 'temp',
                      pct: fmTempPct(tempC),
                      label: t('temperature'),
                      text: Number.isFinite(tempC) ? `${tempC.toFixed(1)}°C` : '—',
                    })
                  : null,
              )
            : null,
          showPanelLayer
            ? h('div', {
                ref: panelInnerRef,
                className: panelLayerClasses,
                style: phase === 'expanded' ? undefined : { width: `${morphInnerW}px` },
              },
                h(FmPanelBody, {
                  sample,
                  history,
                  t,
                  mobile: false,
                  stale,
                  onCollapse,
                  drag: phase === 'expanded' ? handlers : {},
                }),
              )
            : null,
        ),
      );
    }

    const FM_CSS = `
.fmon-root{position:fixed;z-index:30;width:0;height:0;pointer-events:none;font-family:var(--dsw-font-family-text,inherit);color:var(--dsw-alias-label-primary)}
/* ── Unified floating window shell (capsule ↔ expanded card) ───── */
.fmon-shell{position:fixed;z-index:30;pointer-events:auto;box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l2);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.fmon-shell-collapsed{cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;background:color-mix(in srgb, var(--dsw-alias-bg-base) 28%, transparent);box-shadow:var(--dsw-elevation-panel);transition:box-shadow .15s}
.fmon-shell-collapsed:hover{box-shadow:var(--dsw-elevation-prominent)}
.fmon-shell-collapsed:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
/* 18px on 36px height is an identical pill to 999px, and interpolates cleanly to 16px. */
.fmon-shell-free{border-radius:18px}
.fmon-shell-docked{border-radius:10px}
.fmon-dock-top{border-radius:0 0 10px 10px;border-top-color:transparent}
.fmon-dock-bottom{border-radius:10px 10px 0 0;border-bottom-color:transparent}
.fmon-dock-left{border-radius:0 10px 10px 0;border-left-color:transparent}
.fmon-dock-right{border-radius:10px 0 0 10px;border-right-color:transparent}
.fmon-shell-panel{border-radius:var(--dsw-radius-xl,16px);background:color-mix(in srgb, var(--dsw-alias-bg-base) 40%, transparent);box-shadow:var(--dsw-elevation-prominent)}
.fmon-shell-open{height:auto;overflow-x:hidden;overflow-y:auto}
.fmon-shell-morph-clip{overflow:hidden}
.fmon-shell-no-pointer{pointer-events:none}
.fmon-shell-morphing{transition:left .24s cubic-bezier(.22,1,.36,1),top .24s cubic-bezier(.22,1,.36,1),width .24s cubic-bezier(.22,1,.36,1),height .24s cubic-bezier(.22,1,.36,1),border-radius .24s cubic-bezier(.22,1,.36,1),border-color .2s ease,background-color .2s ease,box-shadow .2s ease}
.fmon-shell-collapsing{transition-duration:.2s;transition-timing-function:cubic-bezier(.4,0,.2,1)}
/* Inner cross-fade layers */
.fmon-layer-capsule{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.fmon-layer-capsule-row{flex-direction:row;gap:4px}
.fmon-layer-capsule-col{flex-direction:column;gap:2px}
.fmon-layer-capsule-on{opacity:1}
.fmon-layer-capsule-off{opacity:0}
.fmon-layer-capsule-fadeout{opacity:0;transition:opacity .09s ease}
.fmon-layer-capsule-fadein{opacity:1;transition:opacity .13s ease .06s}
.fmon-layer-panel{box-sizing:border-box}
.fmon-layer-panel-abs{position:absolute;top:0;left:0;pointer-events:none}
.fmon-layer-panel-flow{position:relative;width:100%}
.fmon-layer-panel-on{opacity:1}
.fmon-layer-panel-off{opacity:0}
.fmon-layer-panel-fadein{opacity:1;transition:opacity .16s ease .05s}
.fmon-layer-panel-fadeout{opacity:0;transition:opacity .09s ease}
/* Ring gauge: icon centred in an SVG ring; the arc is the usage. */
.fmon-gauge{position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;color:var(--dsw-alias-label-secondary);flex:none}
.fmon-gauge svg{display:block}
.fmon-gauge svg+svg{position:absolute;inset:0;margin:auto}
.fmon-gauge-arc{transition:stroke-dashoffset .6s ease,stroke .4s ease}
.fmon-shell-collapsed:hover .fmon-gauge{color:var(--dsw-alias-label-primary)}
/* Panel inner body (shared by desktop expanded shell and mobile sheet) */
.fmon-panel-inner{box-sizing:border-box;padding:10px 12px 12px}
.fmon-panel-inner *{user-select:text;-webkit-user-select:text}
.fmon-panel-head{display:flex;align-items:center;gap:8px;margin-bottom:6px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.fmon-panel-title{font-size:13px;font-weight:600;flex:1;min-width:0;overflow-wrap:anywhere}
.fmon-stale{font-size:10px;color:var(--dsw-alias-state-error-primary);flex:none}
.fmon-collapse{width:24px;height:24px;border:none;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;cursor:pointer;flex:none}
.fmon-collapse:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.fmon-collapse:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.fmon-spark{margin:2px 0 8px}
.fmon-rows{display:flex;flex-direction:column;gap:7px}
.fmon-row{display:flex;flex-direction:column;gap:4px;min-width:0}
.fmon-row-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;min-width:0}
.fmon-row-label{font-size:11px;color:var(--dsw-alias-label-tertiary);flex:none;line-height:16px}
.fmon-row-value{font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;text-align:right;min-width:0;overflow-wrap:anywhere;line-height:17px}
.fmon-row-bar{height:4px;border-radius:2px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-2) 70%, transparent);overflow:hidden}
.fmon-row-bar-fill{display:block;height:100%;border-radius:2px;transition:width .5s ease}
.fmon-row-inline{flex-direction:row;align-items:baseline;justify-content:space-between}
.fmon-row-host{white-space:normal;word-break:break-word;text-align:right}
.fmon-row-sub{font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.fmon-temp-list{display:flex;flex-direction:column;gap:1px;padding-left:2px}
.fmon-temp-item{display:flex;justify-content:space-between;align-items:baseline;gap:10px;min-width:0;font-size:11px;line-height:15px}
.fmon-temp-name{color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmon-temp-val{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;flex:none}
.fmon-empty{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:12px 0;text-align:center}
/* Mobile bottom sheet + backdrop */
.fmon-panel-sheet{pointer-events:auto;box-sizing:border-box;position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));top:auto;width:auto;max-height:min(70dvh,560px);overflow-y:auto;border-radius:var(--dsw-radius-xl,16px);background:color-mix(in srgb, var(--dsw-alias-bg-base) 40%, transparent);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-prominent);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);z-index:31;transition:transform .22s cubic-bezier(.2,.8,.2,1),opacity .18s ease}
.fmon-panel-sheet.fmon-panel-entering,.fmon-panel-sheet.fmon-panel-leaving{transform:translateY(24px);opacity:0}
.fmon-panel-sheet.fmon-panel-leaving{pointer-events:none;transition-duration:.16s}
.fmon-panel-sheet.fmon-panel-entered{transform:none;opacity:1}
.fmon-sheet-backdrop{position:fixed;inset:0;z-index:29;pointer-events:auto;background:transparent;transition:opacity .18s ease}
.fmon-sheet-entering .fmon-sheet-backdrop,.fmon-sheet-leaving .fmon-sheet-backdrop{opacity:0}
.fmon-sheet-entered .fmon-sheet-backdrop{opacity:1}
.fmon-panel-sheet .fmon-panel-head{cursor:default}
@media (prefers-reduced-motion:reduce){.fmon-shell-morphing,.fmon-layer-capsule-fadeout,.fmon-layer-capsule-fadein,.fmon-layer-panel-fadein,.fmon-layer-panel-fadeout,.fmon-panel-sheet,.fmon-sheet-backdrop{transition:none}.fmon-panel-sheet.fmon-panel-entering,.fmon-panel-sheet.fmon-panel-leaving{transform:none;opacity:1}}
@media (prefers-reduced-transparency:reduce){.fmon-shell,.fmon-panel-sheet{background:var(--dsw-alias-bg-base);backdrop-filter:none;-webkit-backdrop-filter:none}}
@media (pointer:coarse){.fmon-shell-collapsed::before{content:'';position:absolute;inset:-6px}}
`;

    // ── float-monitor：注册 + 探测 ───────────────────────────────

    /** 注册浮窗资源监控 UI：词典 + shell.overlay 胶囊浮窗。返回卸载函数。 */
    function registerFloatMonitorUI(ctx) {
      try {
        const NS = 'float-monitor';
        const offLocale = ctx.effect(
          () => ctx.locale.register(NS, { zh: fmZh, en: fmEn }),
          'dsh-overhaul: float-monitor dictionaries',
        );
        const t = ctx.locale.bind(NS);
        const offSlot = ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-overhaul-float-monitor',
            order: 100,
            locale: NS,
            inject: () => ({ t }),
          }, FloatMonitor),
        );
        return function () { offSlot(); offLocale(); };
      } catch (error) {
        console.warn('[dsh-overhaul] float-monitor UI 注册失败:', error);
        return null; // null = 未挂载，对账循环下一轮探测会重试
      }
    }

    return {
      probe: '/api/float-monitor/snapshot',
      register: registerFloatMonitorUI,
    };
    }), // ← floatMonitor

    // ══════════════════════════════════════════════════════════════
    // Section 3: Message Retry UI（消息编辑与重试，Fork 分支式）
    // ================================================================

    messageRetry: defineFeature('messageRetry', function () {
    const MR_API = '/api/message-retry/config';
    const NS = 'message-retry';

    const mrZh = {
      edit: '编辑',
      retry: '重试',
      confirm: '发送',
      cancel: '取消',
      editTitle: '编辑并重新发送',
      retryTitle: '重新生成上一轮回复',
      runningHint: '生成中不可用',
      failed: '操作失败，请重试',
    };
    const mrEn = {
      edit: 'Edit',
      retry: 'Retry',
      confirm: 'Send',
      cancel: 'Cancel',
      editTitle: 'Edit and resend',
      retryTitle: 'Regenerate the last reply',
      runningHint: 'Not available while generating',
      failed: 'Action failed, please retry',
    };

    // ── 快照选择辅助：从 Chat 节点表里读消息 ────────────────────

    /** 该用户消息的纯文本（只取文本段；附件/图片段不随分支携带）。 */
    function mrTextOf(content) {
      if (!Array.isArray(content)) return '';
      return content
        .filter(function (b) { return b && (b.type === 'text' || b.kind === 'text') && typeof b.text === 'string'; })
        .map(function (b) { return b.text; })
        .join('\n');
    }

    /** 按 messageId 找持久用户消息节点（{kind:'user', data:{messageId, seq, content}}）。 */
    function mrFindUserNode(snapshot, messageId) {
      const values = snapshot.nodes.values();
      for (let i = 0; i < values.length; i++) {
        const node = values[i];
        if (node && node.kind === 'user' && node.data && node.data.messageId === messageId) return node;
      }
      return null;
    }

    /** 当前（已加载窗口内）最后一条用户消息的 seq；无则 null。 */
    function mrLastUserSeq(snapshot) {
      let best = null;
      const values = snapshot.nodes.values();
      for (let i = 0; i < values.length; i++) {
        const node = values[i];
        if (node && node.kind === 'user' && node.data && typeof node.data.seq === 'number') {
          if (best === null || node.data.seq > best) best = node.data.seq;
        }
      }
      return best;
    }

    /** 持久化、已完成的助手消息节点（data.finalNode 带 messageId/seq）中的最后一条 seq。 */
    function mrLastAssistantSeq(snapshot) {
      let best = null;
      const values = snapshot.nodes.values();
      for (let i = 0; i < values.length; i++) {
        const node = values[i];
        if (node && node.kind === 'assistant-step' && node.data && node.data.finalNode
          && typeof node.data.finalNode.seq === 'number') {
          if (best === null || node.data.finalNode.seq > best) best = node.data.finalNode.seq;
        }
      }
      return best;
    }

    /** lastUserSeq 之后是否存在 steering（中途 steer 追加指令）节点。 */
    function mrHasSteeringAfter(snapshot, seq) {
      const values = snapshot.nodes.values();
      for (let i = 0; i < values.length; i++) {
        const node = values[i];
        if (node && node.kind === 'steering' && node.data
          && typeof node.data.seq === 'number' && node.data.seq > seq) return true;
      }
      return false;
    }

    /** 按 messageId 找完成的助手消息节点。 */
    function mrFindAssistantNode(snapshot, messageId) {
      const values = snapshot.nodes.values();
      for (let i = 0; i < values.length; i++) {
        const node = values[i];
        if (node && node.kind === 'assistant-step' && node.data && node.data.finalNode
          && node.data.finalNode.messageId === messageId) return node;
      }
      return null;
    }

    /** 该助手消息之前、seq 最大（即同轮触发）的那条用户消息节点。 */
    function mrUserBefore(snapshot, assistantSeq) {
      let best = null;
      const values = snapshot.nodes.values();
      for (let i = 0; i < values.length; i++) {
        const node = values[i];
        if (node && node.kind === 'user' && node.data && typeof node.data.seq === 'number'
          && node.data.seq < assistantSeq) {
          if (best === null || node.data.seq > best.data.seq) best = node;
        }
      }
      return best;
    }

    // ── 核心流程：从该用户消息之前 fork 出子会话并重发 ───────────

    /**
     * 在保留的会话绑定上发送 prompt（mode='queue'，与内置发送一致；
     * 不传空数组——空数组是原生 retry 续跑语义）。
     * fork 完成后子会话尚未被主视图打开，因此用 sessions.using 独立
     * 保留一次绑定，等初始 open 完成后再 prompt。
     */
    function mrPromptOn(svc, id, text) {
      const run = async function (ref) {
        await ref.ready;
        const result = await ref.binding.session.prompt([{ type: 'text', text: text }], 'queue');
        if (result && result.ok === false) {
          throw new Error((result.error && (result.error.message || result.error.code)) || 'prompt rejected');
        }
      };
      if (typeof svc.sessions.using === 'function') {
        return svc.sessions.using(id, { source: 'controllerOperation' }, run);
      }
      const ref = svc.sessions.retain(id, { source: 'controllerOperation' });
      return run(ref).finally(function () { ref.release(); });
    }

    /**
     * Fork 分支式重发：atSeq 为包含式边界，故取 userMsgSeq - 1，
     * 把该用户消息之前的事件前缀复制为子会话，再在子会话上发新文本。
     * userMsgSeq === 0（该用户消息是会话第一条事件）时无前缀可 fork
     * （fork 边界要求真实存在的非负 seq），退路为新建会话（会复用
     * 可复用的空白会话）后 prompt。
     * 错误一律向上抛给调用方展示。
     */
    async function mrResendFromBefore(svc, sessionId, userMsgSeq, text) {
      if (!svc || !svc.uiWorkspace || !svc.sessions) throw new Error('message-retry services unavailable');
      if (typeof text !== 'string' || text.trim() === '') throw new Error('message-retry: empty text');
      if (userMsgSeq > 0) {
        const childId = await svc.uiWorkspace.forkSession(sessionId, undefined, { atSeq: userMsgSeq - 1 });
        await mrPromptOn(svc, childId, text);
        svc.uiWorkspace.openSession(childId);
        return childId;
      }
      // 首条消息边界：新建会话时继承当前会话所属 workspace（与宿主
      // navigation.ts 的 session→workspace 反查一致），避免落到默认 workspace。
      let workspaceId;
      try {
        const items = svc.workspaces && svc.workspaces.list ? svc.workspaces.list.getSnapshot().items : [];
        for (let i = 0; i < items.length; i++) {
          if (items[i] && Array.isArray(items[i].sessionIds) && items[i].sessionIds.indexOf(sessionId) >= 0) {
            workspaceId = items[i].workspaceId;
            break;
          }
        }
      } catch (error) { /* 反查失败则交由宿主默认行为 */ }
      const newId = await svc.sessions.create(workspaceId ? { workspaceId: workspaceId } : undefined);
      await mrPromptOn(svc, newId, text);
      svc.uiWorkspace.openSession(newId);
      return newId;
    }

    // ── 样式（一次性注入，主题 token 与 IconActions 对齐）────────

    const MR_CSS = `
.mr-action{display:inline-flex;align-items:center;justify-content:center;width:calc(28px + var(--dsh-content-font-delta,0px));height:calc(28px + var(--dsh-content-font-delta,0px));padding:6px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.mr-action svg{width:calc(15px + var(--dsh-content-font-delta,0px));height:calc(15px + var(--dsh-content-font-delta,0px))}
@media (hover:hover){.mr-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
.mr-action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mr-action[data-unavailable]{cursor:default;opacity:.4}
.mr-failed{font-size:11px;color:var(--dsw-alias-state-error-primary);white-space:nowrap;margin-left:2px}
.mr-editor{position:fixed;z-index:60;box-sizing:border-box;width:min(520px,90vw);display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-base);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.18))}
.mr-editor-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.mr-editor textarea{box-sizing:border-box;width:100%;min-height:72px;max-height:220px;resize:vertical;padding:8px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5}
.mr-editor textarea:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.mr-editor-actions{display:flex;justify-content:flex-end;gap:8px}
.mr-btn{padding:4px 12px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}
.mr-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mr-btn-solid{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-brand,#fff)}
.mr-btn:disabled{opacity:.5;cursor:default}
.mr-editor-error{font-size:11px;color:var(--dsw-alias-state-error-primary)}
`;

    /** 注入一次样式；返回清理函数。 */
    function mrInjectStyle() {
      const el = document.createElement('style');
      el.setAttribute('data-dsh-overhaul', 'message-retry');
      el.textContent = MR_CSS;
      document.head.appendChild(el);
      return function () { el.remove(); };
    }

    // ── 「编辑」按钮（仅最后一条用户消息渲染）────────────────────

    function MrEditButton(props) {
      const messageId = props.messageId;
      const useChat = props.useChat;
      const useInput = props.useInput;
      const useSession = props.useSession;
      const t = props.t;
      const resend = props.resend;

      const seq = useChat(useCallback(function (s) {
        const node = mrFindUserNode(s, messageId);
        return node ? node.data.seq : null;
      }, [messageId]));
      const lastSeq = useChat(useCallback(function (s) {
        const last = mrLastUserSeq(s);
        // 最后一轮若有 steer（中途追加指令）消息，不渲染「编辑」：
        // 分支 fork 会静默丢掉 steer，「重试」不受影响。
        return last === null ? { last: null, steered: false } : { last: last, steered: mrHasSteeringAfter(s, last) };
      }, []));
      const text = useChat(useCallback(function (s) {
        const node = mrFindUserNode(s, messageId);
        return node ? mrTextOf(node.data.content) : '';
      }, [messageId]));
      const phase = useInput ? useInput(function (s) { return s.phase; }) : 'plain';
      const running = useSession ? useSession(function (s) { return s.running; }) : false;

      const [open, setOpen] = useState(false);
      const [draft, setDraft] = useState('');
      const [anchor, setAnchor] = useState(null);
      const [busy, setBusy] = useState(false);
      const [failed, setFailed] = useState(false);
      const taRef = useRef(null);
      const btnRef = useRef(null);

      const unavailable = running || phase !== 'plain';

      useEffect(function () {
        if (open && taRef.current) taRef.current.focus();
      }, [open]);

      // 只在「当前会话最后一条用户消息」上渲染。
      if (seq === null || seq !== lastSeq.last || lastSeq.steered || text === '') return null;

      const openEditor = function () {
        const rect = btnRef.current ? btnRef.current.getBoundingClientRect() : null;
        setAnchor(rect ? { top: rect.bottom + 6, left: rect.left } : null);
        setDraft(text);
        setFailed(false);
        setOpen(true);
      };
      const close = function () { setOpen(false); setAnchor(null); };

      const submit = function () {
        if (busy) return;
        const next = draft;
        if (next.trim() === '') return;
        setBusy(true);
        setFailed(false);
        resend(seq, next).then(function () {
          close();
        }).catch(function (error) {
          console.error('[dsh-overhaul] message-retry 编辑重发失败:', error);
          setBusy(false);
          setFailed(true);
        });
      };

      const onKeyDown = function (e) {
        // IME 组合输入（中文/日文选字）期间的 Enter/Esc 不触发提交/取消。
        if (e.nativeEvent && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) return;
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); close(); }
      };

      const style = anchor
        ? { top: Math.min(anchor.top, (window.innerHeight || 800) - 180), left: Math.max(8, Math.min(anchor.left, (window.innerWidth || 1200) - 540)) }
        : { top: 120, left: 120 };

      return h(React.Fragment, null,
        h('span', { title: unavailable ? t('runningHint') : t('editTitle') },
          h('button', {
            type: 'button',
            ref: btnRef,
            className: 'mr-action',
            'aria-label': t('edit'),
            'data-unavailable': unavailable || undefined,
            disabled: unavailable,
            onClick: unavailable ? undefined : openEditor,
          },
            // 铅笔图标
            h('svg', { viewBox: '0 0 24 24', fill: 'none', style: { display: 'block' } },
              h('path', {
                d: 'M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z',
                stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linejoin': 'round',
              }),
              h('path', { d: 'M13.5 6.5l3 3', stroke: 'currentColor', 'stroke-width': '1.6' })),
          )),
        open
          ? h('div', { className: 'mr-editor', style: style, onClick: function (e) { e.stopPropagation(); } },
              h('div', { className: 'mr-editor-title' }, t('editTitle')),
              h('textarea', {
                ref: taRef,
                value: draft,
                onChange: function (e) { setDraft(e.target.value); },
                onKeyDown: onKeyDown,
                spellCheck: false,
              }),
              failed ? h('div', { className: 'mr-editor-error' }, t('failed')) : null,
              h('div', { className: 'mr-editor-actions' },
                h('button', { type: 'button', className: 'mr-btn', onClick: close }, t('cancel')),
                h('button', { type: 'button', className: 'mr-btn mr-btn-solid', disabled: busy, onClick: submit }, t('confirm'))))
          : null,
      );
    }

    // ── 「重试」按钮（仅最后一轮最后一条完成的助手消息渲染）──────

    function MrRetryButton(props) {
      const messageId = props.messageId;
      const useChat = props.useChat;
      const useSession = props.useSession;
      const t = props.t;
      const resend = props.resend;

      const info = useChat(useCallback(function (s) {
        const node = mrFindAssistantNode(s, messageId);
        if (!node) return { mine: null, last: mrLastAssistantSeq(s), userSeq: null, userText: '' };
        const mine = node.data.finalNode.seq;
        const user = mrUserBefore(s, mine);
        return {
          mine: mine,
          last: mrLastAssistantSeq(s),
          userSeq: user ? user.data.seq : null,
          userText: user ? mrTextOf(user.data.content) : '',
        };
      }, [messageId]));
      const running = useSession ? useSession(function (s) { return s.running; }) : false;

      const [busy, setBusy] = useState(false);
      const [failed, setFailed] = useState(false);
      const failTimer = useRef(null);
      useEffect(function () {
        return function () { if (failTimer.current) clearTimeout(failTimer.current); };
      }, []);

      // 找不到对应完成消息、或它不是最后一条、或找不到触发用户消息/文本为空 → 不渲染。
      if (!info || info.mine === null || info.mine !== info.last) return null;
      if (info.userSeq === null || info.userText.trim() === '') return null;

      const onRetry = function () {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        resend(info.userSeq, info.userText).then(function () {
          setBusy(false);
        }).catch(function (error) {
          console.error('[dsh-overhaul] message-retry 重试失败:', error);
          setBusy(false);
          setFailed(true);
          if (failTimer.current) clearTimeout(failTimer.current);
          failTimer.current = setTimeout(function () { setFailed(false); }, 3000);
        });
      };

      return h(React.Fragment, null,
        h('span', { title: running ? t('runningHint') : t('retryTitle') },
          h('button', {
            type: 'button',
            className: 'mr-action',
            'aria-label': t('retry'),
            'data-unavailable': running || undefined,
            disabled: running || busy,
            onClick: running ? undefined : onRetry,
          },
            // 环形箭头图标
            h('svg', { viewBox: '0 0 24 24', fill: 'none', style: { display: 'block' } },
              h('path', {
                d: 'M20 12a8 8 0 1 1-2.34-5.66',
                stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round',
              }),
              h('path', {
                d: 'M20 3v4h-4',
                stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
              })),
          )),
        failed ? h('span', { className: 'mr-failed' }, t('failed')) : null,
      );
    }

    // ── 注册 + 探测 ─────────────────────────────────────────────

    /** 注册消息编辑与重试 UI。返回卸载函数（同步）。 */
    function registerMessageRetryUI(ctx) {
      const disposes = [];
      let disposed = false;
      const keep = function (fn, label) {
        // 注册句柄统一经 ctx.effect 包裹，享受框架生命周期管理。
        try {
          const off = ctx.effect(fn, label);
          if (typeof off === 'function') disposes.push(off);
          else if (off && typeof off.dispose === 'function') disposes.push(function () { off.dispose(); });
        } catch (error) {
          console.warn('[dsh-overhaul] message-retry effect 注册失败:', label, error);
        }
      };

      // uiWorkspace / sessions 不在插件根 inject 列表里（根只声明
      // slots/locale），用 ctx.inject 动态借用，把服务引用存入 svc。
      const svc = { uiWorkspace: null, sessions: null, workspaces: null };
      try {
        const fiber = ctx.inject(['uiWorkspace', 'sessions'], function (scope) {
          svc.uiWorkspace = scope.uiWorkspace;
          svc.sessions = scope.sessions;
        });
        if (fiber && typeof fiber.dispose === 'function') {
          disposes.push(function () { try { fiber.dispose(); } catch (e) { /* 已结束时忽略 */ } });
        }
      } catch (error) {
        console.warn('[dsh-overhaul] message-retry 服务注入失败:', error);
      }
      // 可选借用 workspaces（workspace 挂载缺失时不影响其它服务）：
      // 用于首条消息边界新建会话时继承当前会话所属 workspace。
      try {
        const wsFiber = ctx.inject(['workspaces'], function (scope) {
          svc.workspaces = scope.workspaces;
        });
        if (wsFiber && typeof wsFiber.dispose === 'function') {
          disposes.push(function () { try { wsFiber.dispose(); } catch (e) { /* 已结束时忽略 */ } });
        }
      } catch (error) { /* 无 workspaces 服务时跳过 */ }

      const t = ctx.locale.bind(NS);

      keep(function () { return ctx.locale.register(NS, { zh: mrZh, en: mrEn }); },
        'dsh-overhaul: message-retry dictionaries');
      disposes.push(mrInjectStyle());

      // 配置异步获取；期间被卸载则不再注册（同步 dispose 已生效）。
      void (async function () {
        let enableEdit = true;
        let enableRetry = true;
        try {
          const res = await fetch(MR_API, { cache: 'no-store' });
          if (res.ok) {
            const config = await res.json();
            enableEdit = config.enableEdit !== false;
            enableRetry = config.enableRetry !== false;
          }
        } catch (error) {
          console.warn('[dsh-overhaul] message-retry 配置获取失败，按全启用处理:', error);
        }
        if (disposed) return;

        if (enableEdit) {
          keep(function () {
            return ctx.slots.inject('conversation.chat.user-actions', function () {
              return ctx.slots.register({
                name: 'conversation.chat.user-actions',
                id: 'dsh-overhaul-message-retry-edit',
                order: 20,
                locale: NS,
                inject: function (sessionId) {
                  return {
                    t: t,
                    sessionId: sessionId,
                    resend: function (userMsgSeq, text) {
                      return mrResendFromBefore(svc, sessionId, userMsgSeq, text);
                    },
                  };
                },
              }, MrEditButton);
            });
          }, 'dsh-overhaul: message-retry edit action');
        }

        if (enableRetry) {
          keep(function () {
            return ctx.slots.inject('conversation.chat.assistant-actions', function () {
              return ctx.slots.register({
                name: 'conversation.chat.assistant-actions',
                id: 'dsh-overhaul-message-retry-retry',
                order: 20,
                locale: NS,
                inject: function (sessionId) {
                  return {
                    t: t,
                    sessionId: sessionId,
                    resend: function (userMsgSeq, text) {
                      return mrResendFromBefore(svc, sessionId, userMsgSeq, text);
                    },
                  };
                },
              }, MrRetryButton);
            });
          }, 'dsh-overhaul: message-retry retry action');
        }
      })();

      return function () {
        disposed = true;
        while (disposes.length) {
          const off = disposes.pop();
          try { off(); } catch (error) { console.warn('[dsh-overhaul] message-retry 卸载失败:', error); }
        }
      };
    }

    return {
      probe: MR_API,
      register: registerMessageRetryUI,
    };
    }), // ← messageRetry

    // ══════════════════════════════════════════════════════════════
    // Section 5: Personalization（设置 → 个性化：编辑全局 AGENTS.md）
    // ================================================================

    personalization: defineFeature('personalization', function () {
    const PZ_API = '/api/personalization/agents-md';
    const NS = 'personalization';
    const SECTION_ID = 'dsh-overhaul-personalization';

    const pzZh = {
      navTitle: '个性化',
      title: '个性化',
      intro: '编辑 DSH 的全局指令文件。每个会话开始时都会把它注入给模型，对所有工作区生效。',
      fileLabel: '文件',
      fileMissing: '文件尚不存在，首次保存时自动创建。',
      budget: '指令预算 {budget} 字节',
      overBudget: '已超出 {budget} 字节预算，超出部分在会话中会被截断。',
      bytes: '{bytes} 字节',
      loading: '正在读取文件…',
      loadFailed: '读取失败：{error}',
      unsaved: '有未保存的修改',
      inSync: '与文件一致',
      saved: '已保存',
      saveFailed: '保存失败：{error}',
      conflict: '文件在编辑期间被外部修改，为避免静默覆盖，本次未保存。',
      conflictCurrent: '磁盘上的文件现在是 {bytes} 字节，修改于 {time}。',
      reload: '重新加载',
      reloadConfirm: '重新加载会丢弃当前未保存的修改，是否继续？',
      overwrite: '仍要保存（覆盖外部修改）',
      revert: '撤销修改',
      save: '保存',
      saving: '保存中…',
      shortcutHint: 'Ctrl/⌘ + S 保存',
      editorLabel: '全局指令 AGENTS.md 内容',
      effectHint: '只在点击「保存」时写入，不会自动保存。保存后对新会话立即生效；已打开的会话会在下一次读写文件后刷新。',
    };
    const pzEn = {
      navTitle: 'Personalization',
      title: 'Personalization',
      intro: 'Edit the DSH global instruction file. It is injected into every session when the session starts and applies to all workspaces.',
      fileLabel: 'File',
      fileMissing: 'The file does not exist yet; it is created on the first save.',
      budget: 'Instruction budget {budget} bytes',
      overBudget: 'Over the {budget}-byte budget; the excess is truncated inside sessions.',
      bytes: '{bytes} bytes',
      loading: 'Loading file…',
      loadFailed: 'Failed to load: {error}',
      unsaved: 'Unsaved changes',
      inSync: 'In sync with the file',
      saved: 'Saved',
      saveFailed: 'Save failed: {error}',
      conflict: 'The file was modified elsewhere while you were editing. Nothing was saved to avoid a silent overwrite.',
      conflictCurrent: 'The file on disk is now {bytes} bytes, modified at {time}.',
      reload: 'Reload',
      reloadConfirm: 'Reloading discards your unsaved changes. Continue?',
      overwrite: 'Save anyway (overwrite external changes)',
      revert: 'Discard changes',
      save: 'Save',
      saving: 'Saving…',
      shortcutHint: 'Ctrl/⌘ + S to save',
      editorLabel: 'Global instruction AGENTS.md content',
      effectHint: 'Nothing is written until you click Save. New sessions pick the change up immediately; open sessions refresh after their next file read or write.',
    };

    /**
     * 跨页面切换保留的草稿（设置导航切到别的页再切回来不丢）。
     * text === null 表示没有未保存修改；baseRevision 是草稿基于的文件版本。
     */
    const draftBox = { text: null, baseRevision: null };

    // ── 样式（一次性注入，主题 token 与官方设置页对齐）──────────

    const PZ_CSS = `
 .ohpz-section{display:flex;flex-direction:column;gap:24px;width:100%;min-width:0;max-width:760px;padding:8px 0;color:var(--dsw-alias-label-primary)}
 .ohpz-title{margin:0;font-size:18px;line-height:28px;font-weight:500}
 .ohpz-intro{margin:0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-tertiary)}
 .ohpz-card{display:flex;flex-direction:column;gap:12px;min-width:0;padding:14px 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}
 .ohpz-meta{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
 .ohpz-meta code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-primary)}
 .ohpz-warn{color:var(--dsw-alias-state-warn-label)}
 .ohpz-editor{box-sizing:border-box;width:100%;min-height:320px;max-height:60vh;resize:vertical;padding:10px 12px;border-radius:var(--dsw-radius-md,8px);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;tab-size:2}
 .ohpz-editor:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
 .ohpz-foot{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap}
 .ohpz-status{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
 .ohpz-status[data-dirty]{color:var(--dsw-alias-state-warn-label)}
 .ohpz-status[data-saved]{color:var(--dsw-alias-state-success-primary)}
 .ohpz-status[data-error]{color:var(--dsw-alias-state-error-primary)}
 .ohpz-actions{display:flex;gap:8px;margin-left:auto}
 .ohpz-btn{padding:5px 14px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
 @media(hover:hover){.ohpz-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
 .ohpz-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
 .ohpz-btn:disabled{opacity:.5;cursor:default}
 /* 与官方 Button 的 primary 变体同一组 token：深色模式下 primary-fill 是浅色、
    前景随之变深，用 label-on-color 会出现"白字配浅底"而看不见。 */
 .ohpz-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
 @media(hover:hover){.ohpz-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground)}}
 .ohpz-conflict{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,8px);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label)}
.ohpz-conflict-current{color:var(--dsw-alias-label-secondary)}
 .ohpz-conflict-actions{display:flex;gap:8px;flex-wrap:wrap}
 .ohpz-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
 .ohpz-state{padding:24px 0;text-align:center;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
 .ohpz-state-actions{display:flex;justify-content:center;gap:8px;margin-top:10px}
 `;

    /** 注入一次样式；返回清理函数。 */
    function pzInjectStyle() {
      const el = document.createElement('style');
      el.setAttribute('data-dsh-overhaul', 'personalization');
      el.textContent = PZ_CSS;
      document.head.appendChild(el);
      return function () { el.remove(); };
    }

    // ── 导航图标（settings.section.icon，id 与 section 一致）──────

    function PzNavIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16;
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, style: { display: 'block' },
      },
        // 文档
        h('path', {
          d: 'M6 3h8l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
          stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linejoin': 'round',
        }),
        h('path', { d: 'M14 3v4h4', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }),
        h('path', { d: 'M8.5 12h5M8.5 15.5h3', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' }),
        // 星芒
        h('path', {
          d: 'M18.2 13.6l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z',
          fill: 'currentColor', stroke: 'none',
        }));
    }

    // ── 设置页：全局 AGENTS.md 编辑器 ─────────────────────────────

    /** UTF-8 字节数（与 Host 的 Buffer.byteLength 口径一致）。 */
    function pzByteLength(text) {
      return new TextEncoder().encode(text).length;
    }

    /** 把 Host 的 revision（"<mtimeMs>-<size>"）讲成人话；解析不了就只说字节数。 */
    function pzDescribeSnapshot(snapshot, t) {
      if (!snapshot) return '';
      const bytes = typeof snapshot.bytes === 'number' ? snapshot.bytes : null;
      const matched = typeof snapshot.revision === 'string' ? /^(\d+)-(\d+)$/.exec(snapshot.revision) : null;
      if (matched) {
        let time;
        try { time = new Date(Number(matched[1])).toLocaleString(); } catch (error) { time = matched[1]; }
        return t('conflictCurrent', { bytes: bytes === null ? Number(matched[2]) : bytes, time: time });
      }
      return bytes === null ? '' : t('bytes', { bytes: bytes });
    }

    function PersonalizationSection(props) {
      const t = props.t;

      /** 最近一次从 Host 拿到的文件快照。 */
      const serverRef = useRef(null);
      const [server, setServer] = useState(null);
      const [draft, setDraft] = useState(function () { return draftBox.text; });
      const [status, setStatus] = useState('loading'); // loading | ready | error
      const [loadError, setLoadError] = useState('');
      const [saving, setSaving] = useState(false);
      const [conflict, setConflict] = useState(null);  // 409 时的最新快照
      const [notice, setNotice] = useState(null);      // { kind: 'saved'|'error', text }
      const mountedRef = useRef(true);
      useEffect(function () {
        mountedRef.current = true;
        return function () { mountedRef.current = false; };
      }, []);

      const load = useCallback(async function () {
        setStatus('loading');
        setLoadError('');
        try {
          const res = await fetch(PZ_API, { cache: 'no-store' });
          const data = await res.json().catch(function () { return null; });
          if (!res.ok || !data || data.ok !== true) {
            throw new Error((data && data.error) || ('HTTP ' + res.status));
          }
          if (!mountedRef.current) return;
          serverRef.current = data;
          setServer(data);
          // 有保留的草稿则继续编辑草稿（外部改动在保存时以 409 提示）。
          if (draftBox.text === null) setDraft(data.content);
          setStatus('ready');
        } catch (error) {
          if (!mountedRef.current) return;
          setLoadError((error && error.message) || String(error));
          setStatus('error');
        }
      }, []);

      useEffect(function () { void load(); }, [load]);

      const dirty = status === 'ready' && draft !== null && draft !== server.content;
      const draftBytes = draft === null ? 0 : pzByteLength(draft);
      const budget = server && typeof server.budgetBytes === 'number' ? server.budgetBytes : 65536;
      const overBudget = draftBytes > budget;

      const onChange = function (e) {
        const next = e.target.value;
        if (draftBox.baseRevision === null && server) draftBox.baseRevision = server.revision;
        draftBox.text = next === server.content ? null : next;
        setDraft(next);
        setNotice(null);
      };

      /** 写入磁盘。force=true 跳过并发检查（用户在冲突提示里明确选择覆盖）。 */
      const save = useCallback(async function (force) {
        if (saving || status !== 'ready' || draft === null || server === null) return;
        // 冲突未决时只接受明确点击的「仍要保存」，Ctrl/⌘+S 不绕过。
        if (!force && conflict) return;
        if (!force && !dirty) return;
        setSaving(true);
        setNotice(null);
        try {
          const body = { content: draft };
          if (!force) body.expectedRevision = draftBox.baseRevision || server.revision;
          const res = await fetch(PZ_API, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify(body),
          });
          const data = await res.json().catch(function () { return null; });
          if (!mountedRef.current) return;
          if (res.status === 409) {
            setConflict((data && data.current) || null);
            return;
          }
          if (!res.ok || !data || data.ok !== true) {
            throw new Error((data && data.error) || ('HTTP ' + res.status));
          }
          serverRef.current = data;
          setServer(data);
          setDraft(data.content);
          setConflict(null);
          draftBox.text = null;
          draftBox.baseRevision = null;
          setNotice({ kind: 'saved', text: t('saved') });
        } catch (error) {
          if (!mountedRef.current) return;
          setNotice({ kind: 'error', text: t('saveFailed', { error: (error && error.message) || String(error) }) });
        } finally {
          if (mountedRef.current) setSaving(false);
        }
      }, [saving, status, draft, server, dirty, conflict, t]);

      /** 放弃修改，回到当前已加载的文件内容。 */
      const revert = function () {
        draftBox.text = null;
        draftBox.baseRevision = null;
        setDraft(server.content);
        setConflict(null);
        setNotice(null);
      };

      /** 从磁盘重新读取（有未保存修改时先确认）。 */
      const reload = function () {
        if (dirty && !window.confirm(t('reloadConfirm'))) return;
        draftBox.text = null;
        draftBox.baseRevision = null;
        setDraft(null);
        setConflict(null);
        setNotice(null);
        void load();
      };

      const onKeyDown = function (e) {
        // Ctrl/⌘+S：显式保存（本页唯一的写入入口）。
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 's') {
          e.preventDefault();
          void save(false);
          return;
        }
        // 有选区时 Tab 在选区处插入制表符（缩进多行）；光标折叠时放行，
        // 让键盘用户能 Tab 出编辑器（Shift+Tab 始终放行）。
        if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
          && e.target && e.target.selectionStart !== e.target.selectionEnd) {
          const ta = e.target;
          const start = ta.selectionStart;
          const end = ta.selectionEnd;
          const next = ta.value.slice(0, start) + '\t' + ta.value.slice(end);
          e.preventDefault();
          onChange({ target: { value: next } });
          // 受控值更新后再恢复光标。
          requestAnimationFrame(function () {
            ta.selectionStart = ta.selectionEnd = start + 1;
          });
        }
      };

      // ── 渲染 ───────────────────────────────────────────────────

      let statusText;
      let statusKind = '';
      if (status === 'ready') {
        if (notice) {
          statusText = notice.text;
          statusKind = notice.kind === 'saved' ? 'saved' : 'error';
        } else if (conflict) {
          statusText = t('unsaved');
          statusKind = 'dirty';
        } else if (dirty) {
          statusText = t('unsaved');
          statusKind = 'dirty';
        } else {
          statusText = t('inSync');
        }
      }

      let body;
      if (status === 'loading') {
        body = h('div', { className: 'ohpz-state', role: 'status' }, t('loading'));
      } else if (status === 'error') {
        body = h('div', { className: 'ohpz-state', role: 'alert' },
          t('loadFailed', { error: loadError }),
          h('div', { className: 'ohpz-state-actions' },
            h('button', { type: 'button', className: 'ohpz-btn', onClick: reload }, t('reload'))));
      } else {
        const meta = [];
        if (server.display) {
          meta.push(h('span', { key: 'file' }, t('fileLabel'), ' ', h('code', null, server.display)));
        }
        meta.push(h('span', { key: 'bytes' }, t('bytes', { bytes: draftBytes })));
        if (overBudget) {
          meta.push(h('span', { key: 'budget', className: 'ohpz-warn', role: 'alert' }, t('overBudget', { budget: budget })));
        } else {
          meta.push(h('span', { key: 'budget' }, t('budget', { budget: budget })));
        }
        if (!server.exists) {
          meta.push(h('span', { key: 'missing', className: 'ohpz-warn' }, t('fileMissing')));
        }

        body = h('div', { className: 'ohpz-card' },
          h('div', { className: 'ohpz-meta' }, meta),
          h('textarea', {
            className: 'ohpz-editor',
            value: draft,
            onChange: onChange,
            onKeyDown: onKeyDown,
            spellCheck: false,
            'aria-label': t('editorLabel'),
            readOnly: saving,
          }),
          conflict
            ? h('div', { className: 'ohpz-conflict', role: 'alert' },
                h('div', null, t('conflict')),
                pzDescribeSnapshot(conflict, t)
                  ? h('div', { className: 'ohpz-conflict-current' }, pzDescribeSnapshot(conflict, t))
                  : null,
                h('div', { className: 'ohpz-conflict-actions' },
                  h('button', { type: 'button', className: 'ohpz-btn', disabled: saving, onClick: reload }, t('reload')),
                  h('button', { type: 'button', className: 'ohpz-btn', disabled: saving, onClick: function () { void save(true); } }, t('overwrite'))))
            : null,
          h('div', { className: 'ohpz-foot' },
            h('span', {
              className: 'ohpz-status',
              'data-dirty': statusKind === 'dirty' || undefined,
              'data-saved': statusKind === 'saved' || undefined,
              'data-error': statusKind === 'error' || undefined,
              'aria-live': 'polite',
            }, statusText, dirty && !conflict ? h('span', { className: 'ohpz-shortcut' }, ' · ', t('shortcutHint')) : null),
            h('div', { className: 'ohpz-actions' },
              dirty
                ? h('button', { type: 'button', className: 'ohpz-btn', disabled: saving, onClick: revert }, t('revert'))
                : null,
              h('button', {
                type: 'button',
                className: 'ohpz-btn ohpz-btn-primary',
                // 冲突时主按钮停用：覆盖或放弃只能在冲突提示里二选一。
                disabled: saving || !dirty || !!conflict,
                onClick: function () { void save(false); },
              }, saving ? t('saving') : t('save')))));
      }

      return h('div', { className: 'ohpz-section' },
        h('h2', { className: 'ohpz-title' }, t('title')),
        h('p', { className: 'ohpz-intro' }, t('intro')),
        body,
        status === 'ready' ? h('p', { className: 'ohpz-hint' }, t('effectHint')) : null,
      );
    }

    // ── 注册 + 探测 ─────────────────────────────────────────────

    /** 注册「个性化」设置页。返回卸载函数（同步）。 */
    function registerPersonalizationUI(ctx) {
      const disposes = [];
      const keep = function (fn, label) {
        try {
          const off = ctx.effect(fn, label);
          if (typeof off === 'function') disposes.push(off);
          else if (off && typeof off.dispose === 'function') disposes.push(function () { off.dispose(); });
        } catch (error) {
          console.warn('[dsh-overhaul] personalization effect 注册失败:', label, error);
        }
      };

      const t = ctx.locale.bind(NS);

      keep(function () { return ctx.locale.register(NS, { zh: pzZh, en: pzEn }); },
        'dsh-overhaul: personalization dictionaries');
      disposes.push(pzInjectStyle());

      // 有未保存修改时拦截刷新/关闭页面（切换设置页不会卸载页面，草稿会保留）。
      const onBeforeUnload = function (e) {
        if (draftBox.text === null) return;
        e.preventDefault();
        e.returnValue = '';
      };
      window.addEventListener('beforeunload', onBeforeUnload);
      disposes.push(function () { window.removeEventListener('beforeunload', onBeforeUnload); });

      keep(function () {
        return ctx.slots.inject('settings.section', function () {
          return ctx.slots.register({
            name: 'settings.section',
            id: SECTION_ID,
            // 官方页：账号 -10、通用 0、模型 10、插件 15、agent-presets 20；
            // 本页排在「模型」与「插件」之间。
            order: 12,
            label: function () { return t('navTitle'); },
            locale: NS,
            inject: function () { return { t: t }; },
          }, PersonalizationSection);
        });
      }, 'dsh-overhaul: personalization settings section');

      keep(function () {
        return ctx.slots.inject('settings.section.icon', function () {
          return ctx.slots.register({
            name: 'settings.section.icon',
            id: SECTION_ID,
            locale: NS,
          }, PzNavIcon);
        });
      }, 'dsh-overhaul: personalization settings icon');

      return function () {
        while (disposes.length) {
          const off = disposes.pop();
          try { off(); } catch (error) { console.warn('[dsh-overhaul] personalization 卸载失败:', error); }
        }
      };
    }

    return {
      probe: PZ_API,
      register: registerPersonalizationUI,
    };
    }), // ← personalization

    }; // ← FEATURES

    // ══════════════════════════════════════════════════════════════
    // Section 3: 通用对账循环（只认 FEATURES 表，不含任何功能细节）
    // ================================================================

    // ── Plugin registration ───────────────────────────────────────

    return {
      inject: ['slots', 'locale'],
      apply: function (ctx) {
        /** 功能名 → 当前生效的卸载函数（null 表示未挂载）。 */
        const active = new Map(Object.keys(FEATURES).map((name) => [name, null]));

        const setFeature = function (name, enabled) {
          const current = active.get(name);
          if (enabled && !current) {
            const feature = FEATURES[name];
            if (feature) {
              // 注册失败返回 null 而不是 no-op，确保下轮探测会自动重试。
              let off = null;
              try {
                off = feature.register(ctx);
              } catch (error) {
                console.warn(`[dsh-overhaul] feature "${name}" 注册异常:`, error);
              }
              if (off) active.set(name, off);
            }
          } else if (!enabled && current) {
            active.set(name, null);
            try { current(); } catch (error) { console.warn(`[dsh-overhaul] feature "${name}" 卸载失败:`, error); }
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
              try { off(); } catch (error) { console.warn(`[dsh-overhaul] feature "${name}" 卸载失败:`, error); }
            }
          };
        }, 'dsh-overhaul: component reconciliation');
      },
    };
  },
});
