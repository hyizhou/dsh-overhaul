/**
 * dsh-overhaul — Client half（合并自 @local/skill-manager 与 @local/dsh-float-monitor）。
 *
 * 每个功能点是独立的 Loader 行（可在插件详情页「包含的组件」里单独开关）。
 * 宿主限制：一个包只能有一个 client 入口，所以各功能的 UI 共用本文件；
 * 但文件内部按功能做**分段隔离**——每个功能在自己的闭包里定义，定义期的
 * 异常只让该功能缺席，不影响其它功能（见 defineFeature）。
 *
 * Client 周期期探测各功能点的 Host 路由是否存活：
 *   - /skill-manager/ping             存活 → 挂载侧栏“技能”面板图标 + 主栏管理面板
 *   - /api/float-monitor/snapshot    存活 → 挂载 shell.overlay 半透明资源胶囊浮窗
 *   - /api/global-prompt/agents-md 存活 → 设置导航加「全局提示词」页（编辑全局 AGENTS.md）
 *   - /api/cost-estimate/pricing     存活 → 设置导航加「金额预估」页（模型单价），
 *                                      并在用量弹窗里注入预估金额行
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
    const { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo, useId } = React;

    // 组件对账（HEAD 探测）的轮询间隔。它只服务「组件开关后 UI 跟随」与
    // 「Host 重载后恢复 UI」两件事，都容忍十几秒延迟；而手机上页面长开时，
    // 每 5 秒 × 每功能点一个 HEAD 请求会持续唤醒无线电，是浮窗之外最大的
    // 耗电项，故放宽到 15 秒，且页面隐藏时完全暂停（见下方对账循环）。
    const FEATURES_POLL_MS = 15000;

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
    // ── API ─────────────────────────────────────────────────────

    const SM_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    const SCRIPT_EXT_RE = /\.(sh|bash|zsh|fish|ps1|bat|cmd|py|js|mjs|cjs|ts|rb|go|rs|java|c|cpp|php|pl|lua|r)$/i;
    const MAX_RENDER_LINES = 5000;
    const UPLOAD_MAX_BYTES = 32 * 1024 * 1024;

    /** fetch + JSON；非 2xx 也返回 { status, ok, data }，让调用方处理 409 等业务状态。 */
    async function smFetch(url, method, body) {
      const res = await fetch(url, {
        method: method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      return { status: res.status, ok: res.ok, data: data };
    }

    function smUrl(path, params) {
      const q = new URLSearchParams();
      for (const k of Object.keys(params || {})) {
        if (params[k] !== undefined && params[k] !== null) q.set(k, params[k]);
      }
      const s = q.toString();
      return path + (s ? '?' + s : '');
    }

    const SM_API = {
      list: () => fetch('/skill-manager/list', { cache: 'no-store' }).then(r => r.json()),
      add: (payload) => smFetch('/skill-manager/add', 'POST', payload),
      deleteSkill: (directory, name) => smFetch('/skill-manager/delete', 'POST', { directory, name }),
      convert: (directory, name) => smFetch('/skill-manager/convert', 'POST', { directory, name }),
      files: (directory, name) => smFetch(smUrl('/skill-manager/files', { directory, name }), 'GET'),
      file: (directory, name, path) => smFetch(smUrl('/skill-manager/file', { directory, name, path }), 'GET'),
      // expectedRevision: string = 期望存在且版本一致；null = 期望不存在（新建）；undefined = 不检查
      save: (directory, name, path, content, expectedRevision, executable) =>
        smFetch('/skill-manager/file', 'PUT', { directory, name, path, content, expectedRevision, executable }),
      // expectedRevision: null = 目标必须不存在（默认安全）| undefined = 覆盖
      upload: (directory, name, path, data, executable, expectedRevision) =>
        smFetch('/skill-manager/upload', 'POST', { directory, name, path, data, executable, expectedRevision }),
      mkdir: (directory, name, path) => smFetch('/skill-manager/mkdir', 'POST', { directory, name, path }),
      move: (directory, name, from, to) => smFetch('/skill-manager/move', 'POST', { directory, name, from, to }),
      deleteFile: (directory, name, path, recursive) =>
        smFetch('/skill-manager/delete-file', 'POST', { directory, name, path, recursive: !!recursive }),
      chmod: (directory, name, path, executable) => smFetch('/skill-manager/chmod', 'POST', { directory, name, path, executable }),
      rawUrl: (directory, name, path, download) =>
        smUrl('/skill-manager/file/raw', { directory, name, path, download: download ? '1' : undefined }),
      exportUrl: (directory, name) => smUrl('/skill-manager/export', { directory, name }),
    };

    function smError(r, fallback) {
      return (r && r.data && r.data.error) || fallback || ('HTTP ' + (r ? r.status : '?'));
    }

    // ── 小工具 ──────────────────────────────────────────────────

    function fmtBytes(n) {
      if (n === null || n === undefined || isNaN(n)) return '';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1024 / 1024).toFixed(1) + ' MB';
    }

    function fmtTime(ms) {
      if (!ms) return '';
      try {
        const d = new Date(ms);
        const sameYear = d.getFullYear() === new Date().getFullYear();
        const date = d.toLocaleDateString([], sameYear ? { month: '2-digit', day: '2-digit' } : { year: 'numeric', month: '2-digit', day: '2-digit' });
        return date + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch (e) { return ''; }
    }

    function baseName(p) {
      const i = (p || '').lastIndexOf('/');
      return i === -1 ? p : p.slice(i + 1);
    }

    function dirName(p) {
      const i = (p || '').lastIndexOf('/');
      return i === -1 ? '' : p.slice(0, i);
    }

    function joinPath(dir, name) {
      return dir ? dir + '/' + name : name;
    }

    function extOf(p) {
      const b = baseName(p);
      const i = b.lastIndexOf('.');
      return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
    }

    function isScriptPath(p) {
      return SCRIPT_EXT_RE.test(baseName(p));
    }

    /** 同源登录态下载：走 <a download>，cookie 自动带上。 */
    function triggerDownload(url, filename) {
      const a = document.createElement('a');
      a.href = url;
      if (filename) a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }

    function arrayBufferToBase64(buf) {
      const bytes = new Uint8Array(buf);
      const CH = 0x8000;
      let out = '';
      for (let i = 0; i < bytes.length; i += CH) {
        out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
      }
      return btoa(out);
    }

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

    /** 新建技能的 SKILL.md 模板：名称随目录名同步，描述留给用户填。 */
    function skillTemplate(name) {
      const n = name || '';
      return '---\nname: ' + n + '\ndescription: \n---\n\n# ' + (n || '技能名称') + '\n\n'
        + '## 何时使用\n\n描述这个技能做什么、什么情况下该用它。\n\n'
        + '## 步骤\n\n1. \n\n'
        + '## 参考材料\n\n- `references/` 里放按需阅读的详细文档\n- `scripts/` 里放可直接执行的脚本\n';
    }

    // ── Theme styles（技能管理器 · sm-* 前缀）────────────────────

    const SM_CSS = `
.sm-page{height:100%;overflow-y:auto;scrollbar-gutter:stable;font-family:var(--dsw-font-family-text,inherit);color:var(--dsw-alias-label-primary)}
.sm-page-fill{display:flex;flex-direction:column;align-items:center;overflow-y:auto;overflow-x:hidden}
.sm-wrap{box-sizing:border-box;max-width:880px;margin:0 auto;padding:26px 24px 56px}
.sm-wrap-fill{box-sizing:border-box;width:100%;max-width:880px;flex:1;min-height:0;margin:0;display:flex;flex-direction:column;padding:26px 24px 16px}
.sm-wrap-wide{max-width:1200px}
.sm-wrap-fill.sm-wrap-wide{max-width:1200px}
.sm-head{display:flex;align-items:flex-start;gap:14px;margin-bottom:18px}
.sm-logo{width:42px;height:42px;border-radius:12px;flex:none;display:flex;align-items:center;justify-content:center;background:linear-gradient(140deg,var(--dsw-alias-button-primary-hover),var(--dsw-alias-button-primary-fill));box-shadow:0 3px 10px rgba(0,0,0,.16);color:var(--dsw-alias-label-primary-foreground)}
.sm-logo svg{width:21px;height:21px}
.sm-titles{flex:1;min-width:0}
.sm-head-actions{display:flex;gap:8px;flex:none;align-items:center}
.sm-title{font-size:19px;font-weight:700;line-height:1.3;margin:0}
.sm-sub{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin-top:3px;line-height:1.5}
.sm-sub-code{font-family:'SF Mono',ui-monospace,Consolas,monospace;font-size:11.5px;color:var(--dsw-alias-label-primary);word-break:break-all}
.sm-sec-where{font-family:'SF Mono',ui-monospace,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);opacity:.85;margin-left:2px}
.sm-actions{display:flex;gap:8px;flex:none;padding-top:2px}
.sm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:10px;font-size:13px;font-weight:500;cursor:pointer;border:1px solid transparent;padding:8px 14px;line-height:1.2;font-family:inherit;transition:background .15s,border-color .15s,box-shadow .15s,opacity .15s,filter .15s}
.sm-btn:disabled{opacity:.55;cursor:default}
.sm-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sm-btn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.sm-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);box-shadow:0 3px 12px rgba(0,0,0,.2)}
.sm-btn-ghost{background:transparent;border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.sm-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.sm-btn-sm{padding:5px 10px;font-size:12px;border-radius:8px}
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
.sm-chip{font-size:11px;border-radius:6px;padding:2px 8px;line-height:16px;border:1px solid;white-space:nowrap;display:inline-flex;align-items:center;gap:4px}
.sm-chip-success{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,transparent)}
.sm-chip-idle{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.sm-chip-error{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.sm-chip-warn{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent)}
.sm-chip svg{flex:none}
.sm-list{display:flex;flex-direction:column;gap:8px}
.sm-card{display:flex;align-items:center;gap:12px;padding:11px 14px;border-radius:12px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);cursor:pointer;transition:border-color .15s,background .15s,transform .15s,box-shadow .15s}
.sm-card:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);transform:translateY(-1px);box-shadow:0 4px 12px rgba(0,0,0,.09)}
.sm-card-main{flex:1;min-width:0}
.sm-name{font-size:14px;font-weight:600;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-name-dir{font-size:11px;color:var(--dsw-alias-label-secondary);font-weight:400;margin-left:6px;font-family:'SF Mono',Consolas,monospace}
.sm-desc{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-chips-row{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.sm-del{flex:none;display:inline-flex;align-items:center;gap:4px;opacity:0;border:none;background:transparent;color:var(--dsw-alias-state-error-primary);font-size:12px;cursor:pointer;padding:5px 9px;border-radius:8px;font-family:inherit;transition:opacity .15s,background .15s}
.sm-card:hover .sm-del{opacity:.85}
.sm-del:hover{opacity:1;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.sm-chevron{flex:none;width:14px;height:14px;color:var(--dsw-alias-label-secondary);opacity:0;transition:opacity .15s,transform .15s}
.sm-card:hover .sm-chevron{opacity:.7;transform:translateX(2px)}
@media (pointer:coarse){.sm-del{opacity:1}.sm-chevron{display:none}.sm-wb-row-act{display:flex}}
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
.sm-input-mono{font-family:'SF Mono',Consolas,monospace;font-size:12.5px}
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
/* ── 技能工作台 ── */
.sm-wb{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px}
.sm-wb-body{flex:1;min-height:0;display:grid;grid-template-columns:260px minmax(0,1fr);gap:12px}
.sm-wb-tree{display:flex;flex-direction:column;min-height:0;border-radius:14px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.sm-wb-tree-head{display:flex;align-items:center;gap:8px;padding:9px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:12px;font-weight:600;min-width:0}
.sm-wb-tree-head-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:'SF Mono',Consolas,monospace}
.sm-wb-tree-scroll{flex:1;min-height:0;overflow:auto;padding:6px 4px}
.sm-wb-tree-foot{display:flex;gap:6px;padding:8px;border-top:1px solid var(--dsw-alias-border-l1);flex-wrap:wrap}
.sm-wb-row{display:flex;align-items:center;gap:6px;padding:4px 8px;border-radius:8px;font-size:12.5px;cursor:pointer;user-select:none;color:var(--dsw-alias-label-primary);min-height:28px}
.sm-wb-row:hover{background:var(--dsw-alias-bg-layer-2)}
.sm-wb-row-on,.sm-wb-row-on:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}
.sm-wb-row svg{flex:none;color:var(--dsw-alias-label-secondary)}
.sm-wb-row-skill svg{color:var(--dsw-alias-brand-primary)}
.sm-wb-row-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:'SF Mono',Consolas,monospace;font-size:12px}
.sm-wb-row-size{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.sm-wb-row-act{display:none;gap:2px}
.sm-wb-row:hover .sm-wb-row-act,.sm-wb-row-on .sm-wb-row-act{display:flex}
.sm-wb-act{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);border-radius:6px;cursor:pointer;padding:0}
.sm-wb-act:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.sm-wb-act-danger:hover{color:var(--dsw-alias-state-error-primary)}
.sm-wb-act-on{color:var(--dsw-alias-brand-primary)}
.sm-wb-chevron{transition:transform .15s}
.sm-wb-chevron-open{transform:rotate(90deg)}
.sm-wb-dirty{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary);flex:none}
.sm-wb-ext{font-size:10px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l2);border-radius:4px;padding:0 4px;line-height:14px;white-space:nowrap}
.sm-wb-main{display:flex;flex-direction:column;min-height:0;border-radius:14px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.sm-wb-main-head{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 60%,transparent);flex-wrap:wrap}
.sm-wb-main-path{font-family:'SF Mono',Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.sm-wb-main-meta{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--dsw-alias-label-secondary);flex:1;min-width:0;flex-wrap:wrap}
.sm-wb-main-act{display:flex;gap:6px;flex:none;flex-wrap:wrap}
.sm-wb-main-body{flex:1;min-height:0;overflow:auto;position:relative}
.sm-wb-main-body.drag{outline:2px dashed var(--dsw-alias-brand-primary);outline-offset:-8px}
.sm-wb-pre-wrap{display:flex;min-width:100%;width:max-content}
.sm-wb-gutter{flex:none;padding:12px 8px 12px 12px;text-align:right;color:color-mix(in srgb,var(--dsw-alias-label-secondary) 65%,transparent);font-family:'SF Mono','Fira Code',Consolas,monospace;font-size:12px;line-height:1.7;user-select:none;background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 50%,transparent);border-right:1px solid var(--dsw-alias-border-l1);min-width:44px;white-space:pre}
.sm-wb-pre{margin:0;padding:12px 16px;font-family:'SF Mono','Fira Code',Consolas,monospace;font-size:12px;line-height:1.7;white-space:pre;color:var(--dsw-alias-label-primary);flex:none}
.sm-wb-pre-note{padding:8px 16px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.sm-wb-editor{display:block;width:100%;height:100%;box-sizing:border-box;border:none;outline:none;resize:none;padding:12px 16px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:'SF Mono','Fira Code',Consolas,monospace;font-size:12.5px;line-height:1.7;white-space:pre;overflow:auto;tab-size:2}
.sm-wb-img{display:block;max-width:100%;padding:16px;margin:0 auto}
.sm-wb-center{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:200px;height:100%;padding:30px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px;box-sizing:border-box}
.sm-wb-center-title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.sm-wb-center-sub{font-size:12px;line-height:1.6}
.sm-wb-center-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.sm-wb-foot{display:flex;align-items:center;justify-content:flex-end;gap:10px;padding:8px 12px;border-top:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 60%,transparent);flex-wrap:wrap}
.sm-wb-status{flex:1;font-size:12px;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:6px;min-width:0}
.sm-wb-status[data-dirty]{color:var(--dsw-alias-brand-primary)}
.sm-wb-status[data-error]{color:var(--dsw-alias-state-error-primary)}
.sm-wb-conflict{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-top:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,transparent);font-size:12.5px;line-height:1.5}
.sm-wb-conflict-actions{display:flex;gap:8px;flex-wrap:wrap}
.sm-wb-conflict b{font-weight:600}
.sm-wb-name{display:flex;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap}
.sm-wb-name label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.sm-wb-name .sm-input{flex:1;min-width:200px}
.sm-wb-name-err{flex-basis:100%;font-size:12px;color:var(--dsw-alias-state-error-primary)}
.sm-wb-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}
.sm-wb-check input{margin:0}
.sm-modal-mask{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:10001;padding:16px}
.sm-modal{width:100%;max-width:460px;border-radius:16px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1));border:1px solid var(--dsw-alias-border-l2);box-shadow:0 20px 60px rgba(0,0,0,.35);padding:18px;color:var(--dsw-alias-label-primary)}
.sm-modal-title{font-size:14px;font-weight:700;margin-bottom:6px}
.sm-modal-sub{font-size:12px;color:var(--dsw-alias-label-secondary);margin-bottom:12px;line-height:1.5}
.sm-modal-sub code{font-family:'SF Mono',Consolas,monospace;font-size:11.5px;color:var(--dsw-alias-label-primary)}
.sm-modal-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}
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
  .sm-btn-sm{min-height:36px;padding:8px 12px}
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
  /* 工作台：树在上（限高可滚），内容在下 */
  .sm-wb-body{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}
  .sm-wb-tree{max-height:32vh}
  .sm-wb-row-act{display:flex}
  .sm-wb-act{width:32px;height:32px}
  .sm-wb-main-head{gap:6px}
  .sm-wb-main-act{width:100%}
  .sm-wb-main-act .sm-btn{flex:1}
}
`;

    // ── Icons ───────────────────────────────────────────────────

    const svg = (children, props) => h('svg', Object.assign({
      viewBox: '0 0 24 24', fill: 'none', width: '14', height: '14',
    }, props || {}), children);
    const stroke = (d, extra) => h('path', Object.assign({
      d: d, stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }, extra || {}));

    const IcShield = () => svg([
      stroke('M12 3L5 5.6v5.6c0 4.6 3 8.9 7 10.2 4-1.3 7-5.6 7-10.2V5.6L12 3z'),
      stroke('M9.2 11.8l2 2 3.6-4.2'),
    ], { width: '21', height: '21' });

    const IcPlus = () => svg([stroke('M12 5v14M5 12h14', { 'stroke-width': '2' })]);
    const IcImport = () => svg([stroke('M12 3v10m0 0l-3.5-3.5M12 13l3.5-3.5M4.5 17.5V19A1.5 1.5 0 006 20.5h12a1.5 1.5 0 001.5-1.5v-1.5')]);
    const IcSearch = () => svg([
      h('circle', { cx: '11', cy: '11', r: '6.5', stroke: 'currentColor', 'stroke-width': '1.8' }),
      stroke('M16 16l4.5 4.5'),
    ]);
    const IcChevron = () => svg([stroke('M9.5 6l6 6-6 6', { 'stroke-width': '2' })], { className: 'sm-chevron' });
    const IcBack = () => svg([stroke('M14.5 6l-6 6 6 6', { 'stroke-width': '2' })], { width: '13', height: '13' });
    const IcCopy = () => svg([
      h('rect', { x: '9', y: '9', width: '11', height: '11', rx: '2', stroke: 'currentColor', 'stroke-width': '1.7' }),
      stroke('M5 15H4.5A1.5 1.5 0 013 13.5v-9A1.5 1.5 0 014.5 3h9A1.5 1.5 0 0115 4.5V5', { 'stroke-width': '1.7' }),
    ], { width: '12', height: '12' });
    const IcCheck = () => svg([
      h('circle', { cx: '12', cy: '12', r: '8.5', stroke: 'currentColor', 'stroke-width': '1.7' }),
      stroke('M8.5 12.3l2.4 2.4 4.6-5', { 'stroke-width': '1.7' }),
    ], { width: '15', height: '15' });
    const IcTrash = () => svg([stroke('M4.5 6.5h15M9.5 6V4.8c0-.7.6-1.3 1.3-1.3h2.4c.7 0 1.3.6 1.3 1.3V6M7 6.5l.8 12c.05.8.7 1.5 1.5 1.5h5.4c.8 0 1.45-.7 1.5-1.5l.8-12', { 'stroke-width': '1.6' })], { width: '12', height: '12' });
    const IcDoc = () => svg([
      stroke('M13.5 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8.5L13.5 3z', { 'stroke-width': '1.5' }),
      stroke('M13.5 3v5.5H19M9 12.5h6M9 16h4', { 'stroke-width': '1.5' }),
    ], { width: '38', height: '38', className: 'sm-drop-icon' });
    const IcFile = () => svg([stroke('M13.5 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8.5L13.5 3z'), stroke('M13.5 3v5.5H19')], { width: '13', height: '13' });
    const IcFolder = () => svg([stroke('M3.5 7A1.5 1.5 0 015 5.5h4l2 2.5h8A1.5 1.5 0 0120.5 9.5V18a1.5 1.5 0 01-1.5 1.5H5A1.5 1.5 0 013.5 18V7z')], { width: '13', height: '13' });
    const IcScript = () => svg([stroke('M5 8l4 4-4 4'), stroke('M12 17h7', { 'stroke-width': '2' })], { width: '13', height: '13' });
    const IcImage = () => svg([h('rect', { x: '4', y: '4.5', width: '16', height: '15', rx: '2', stroke: 'currentColor', 'stroke-width': '1.6' }), h('circle', { cx: '9', cy: '9.5', r: '1.5', stroke: 'currentColor', 'stroke-width': '1.4' }), stroke('M4.5 16.5l4-4 3 3 3.5-4 4.5 5', { 'stroke-width': '1.6' })], { width: '13', height: '13' });
    const IcEdit = () => svg([stroke('M4 20h4l10.5-10.5a2.1 2.1 0 00-3-3L5 17v3z'), stroke('M13.5 7.5l3 3')], { width: '13', height: '13' });
    const IcDownload = () => svg([stroke('M12 4v11m0 0l-4-4m4 4l4-4'), stroke('M5 19.5h14')]);
    const IcUpload = () => svg([stroke('M12 15V4m0 0L8 8m4-4l4 4'), stroke('M5 19.5h14')]);
    const IcRefresh = () => svg([stroke('M19 12a7 7 0 01-11.9 5'), stroke('M5 12a7 7 0 0111.9-5'), stroke('M17 3v4h-4'), stroke('M7 21v-4h4')]);
    const IcZip = () => svg([stroke('M13.5 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8.5L13.5 3z'), stroke('M10 4h1.5M10 7h1.5M10 10h1.5M10 13h1.5'), h('rect', { x: '9.5', y: '15.5', width: '2.5', height: '2.5', rx: '.5', stroke: 'currentColor', 'stroke-width': '1.4' })]);
    const IcLock = () => svg([h('rect', { x: '5', y: '10.5', width: '14', height: '10', rx: '2', stroke: 'currentColor', 'stroke-width': '1.7' }), stroke('M8 10.5V8a4 4 0 018 0v2.5', { 'stroke-width': '1.7' })], { width: '13', height: '13' });
    const IcWarn = () => svg([stroke('M12 4l9 16H3L12 4z'), stroke('M12 10v4.5', { 'stroke-width': '2' }), h('circle', { cx: '12', cy: '17.3', r: '.9', fill: 'currentColor' })], { width: '15', height: '15' });
    const IcInfo = () => svg([h('circle', { cx: '12', cy: '12', r: '8.5', stroke: 'currentColor', 'stroke-width': '1.7' }), stroke('M12 11v5.5', { 'stroke-width': '1.9' }), h('circle', { cx: '12', cy: '8', r: '1', fill: 'currentColor' })], { width: '15', height: '15' });
    const IcX = () => svg([stroke('M6 6l12 12M18 6L6 18', { 'stroke-width': '2' })]);
    const IcBolt = () => svg([stroke('M13 3L5 13.5h5L10.5 21 19 10.5h-5L13 3z', { 'stroke-width': '1.6' })], { width: '12', height: '12' });
    const IcLink = () => svg([stroke('M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1.5 1.5'), stroke('M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1.5-1.5')], { width: '12', height: '12' });
    const IcNewFolder = () => svg([stroke('M3.5 7A1.5 1.5 0 015 5.5h4l2 2.5h8A1.5 1.5 0 0120.5 9.5V18a1.5 1.5 0 01-1.5 1.5H5A1.5 1.5 0 013.5 18V7z'), stroke('M12 11v5M9.5 13.5h5')], { width: '13', height: '13' });
    const IcNewFile = () => svg([stroke('M13.5 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8.5L13.5 3z'), stroke('M13.5 3v5.5H19'), stroke('M12 11.5v5M9.5 14h5')], { width: '13', height: '13' });

    const IcSkillMd = () => svg([
      stroke('M13.5 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8.5L13.5 3z'),
      stroke('M13.5 3v5.5H19M8.5 13h7M8.5 16.5h4.5'),
    ], { width: '13', height: '13' });
    const IcTreeChevron = () => svg([stroke('M9.5 6l6 6-6 6', { 'stroke-width': '2' })], { width: '12', height: '12' });

    /** 按扩展名给文件选图标。 */
    function FileIcon(props) {
      const p = props.path;
      const ext = extOf(p);
      if (p === 'SKILL.md') return h(IcSkillMd);
      if (isScriptPath(p)) return h(IcScript);
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif'].indexOf(ext) !== -1) return h(IcImage);
      return h(IcFile);
    }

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

    /** 页面骨架：顶部 <style> + 居中列容器。fill=true 时表单类内容撑满面板；wide=true 放宽到 1200px。 */
    function SmPage(props) {
      const cls = 'sm-wrap' + (props.fill ? ' sm-wrap-fill' : '') + (props.wide ? ' sm-wrap-wide' : '');
      return h('div', { className: 'sm-page' + (props.fill ? ' sm-page-fill' : '') },
        h('style', { dangerouslySetInnerHTML: { __html: SM_CSS } }),
        h('div', { className: cls }, props.children),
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

    /** 模态对话框：遮罩点击 / Esc 关闭。 */
    function SmDialog(props) {
      useEffect(function () {
        const onKey = function (e) { if (e.key === 'Escape') props.onClose(); };
        window.addEventListener('keydown', onKey);
        return function () { window.removeEventListener('keydown', onKey); };
      }, [props.onClose]);
      return h('div', { className: 'sm-modal-mask', onClick: function (e) { if (e.target === e.currentTarget) props.onClose(); } },
        h('div', { className: 'sm-modal', role: 'dialog', 'aria-modal': 'true' },
          h('div', { className: 'sm-modal-title' }, props.title),
          props.sub ? h('div', { className: 'sm-modal-sub' }, props.sub) : null,
          props.children));
    }

    /** 路径输入对话框（新建文件 / 新建目录 / 重命名共用）。 */
    function PathDialog(props) {
      const [value, setValue] = useState(props.initial || '');
      const [executable, setExecutable] = useState(props.executableDefault || false);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const trimmed = value.trim().replace(/^\/+|\/+$/g, '');
      const valid = trimmed.length > 0 && !/\.\.(\/|$)/.test(trimmed) && !trimmed.includes('\\');
      const looksLikeScript = isScriptPath(trimmed);

      const submit = async function (e) {
        e.preventDefault();
        if (!valid || busy) return;
        setBusy(true);
        setError('');
        try {
          await props.onSubmit(trimmed, executable);
        } catch (err) {
          setError((err && err.message) || String(err));
        }
        setBusy(false);
      };

      return h(SmDialog, { title: props.title, sub: props.sub, onClose: busy ? function () {} : props.onClose },
        h('form', { onSubmit: submit },
          h('div', { className: 'sm-field' },
            h('input', {
              className: 'sm-input sm-input-mono', type: 'text', autoFocus: true,
              placeholder: props.placeholder, value: value, spellCheck: false,
              onChange: function (e) { setValue(e.target.value); },
            }),
            error ? h('div', { className: 'sm-field-err' }, error)
              : (value && !valid) ? h('div', { className: 'sm-field-err' }, '路径需为相对路径，不能包含 .. 或反斜杠') : null),
          props.allowExecutable
            ? h('label', { className: 'sm-wb-check', style: { marginBottom: '8px' } },
                h('input', { type: 'checkbox', checked: executable, onChange: function (e) { setExecutable(e.target.checked); } }),
                h(IcBolt), '可执行（chmod +x，供 SKILL.md 里 ./scripts/... 直接调用）',
                looksLikeScript ? null : h('span', { className: 'sm-label-hint' }, '通常只有脚本需要'))
            : null,
          h('div', { className: 'sm-modal-actions' },
            h('button', { type: 'button', className: 'sm-btn sm-btn-ghost', disabled: busy, onClick: props.onClose }, '取消'),
            h('button', { type: 'submit', className: 'sm-btn sm-btn-primary', disabled: busy || !valid },
              busy ? h('span', { className: 'sm-spin' }) : null, props.submitLabel || '确定'))));
    }

    // ── 文件树 ───────────────────────────────────────────────────

    /** 把扁平路径列表拼成树；每层排序：SKILL.md → 目录 → 文件，各自字母序。 */
    function buildTree(entries) {
      const root = { name: '', path: '', type: 'dir', children: new Map() };
      const ensureDir = function (path, name) {
        const segs = path.split('/');
        let node = root;
        let acc = '';
        for (let i = 0; i < segs.length; i++) {
          acc = acc ? acc + '/' + segs[i] : segs[i];
          if (!node.children.has(segs[i])) {
            node.children.set(segs[i], { name: segs[i], path: acc, type: 'dir', children: new Map() });
          }
          node = node.children.get(segs[i]);
        }
        return node;
      };
      for (const e of entries) {
        const segs = e.path.split('/');
        const parent = segs.length > 1 ? ensureDir(segs.slice(0, -1).join('/')) : root;
        const name = segs[segs.length - 1];
        if (e.type === 'dir') {
          const existing = parent.children.get(name);
          const node = existing || { name: name, path: e.path, type: 'dir', children: new Map() };
          node.symlink = !!e.symlink;
          node.external = !!e.external;
          parent.children.set(name, node);
        } else {
          parent.children.set(name, {
            name: name, path: e.path, type: 'file', size: e.size, mtime: e.mtime,
            executable: !!e.executable, symlink: !!e.symlink, external: !!e.external, broken: !!e.broken,
          });
        }
      }
      const sortLevel = function (node) {
        if (node.type === 'file') return;
        const kids = Array.from(node.children.values());
        kids.sort(function (a, b) {
          const rank = function (n) { return n.path === 'SKILL.md' ? 0 : n.type === 'dir' ? 1 : 2; };
          const ra = rank(a); const rb = rank(b);
          if (ra !== rb) return ra - rb;
          return a.name.localeCompare(b.name, undefined, { numeric: true });
        });
        node.children = kids;
        kids.forEach(sortLevel);
      };
      sortLevel(root);
      return root;
    }

    function countFiles(node) {
      if (node.type === 'file') return 1;
      let n = 0;
      for (const c of node.children) n += countFiles(c);
      return n;
    }

    // ── 技能工作台（查看 / 创建 同一页面，按模式开关功能）─────────

    /**
     * props:
     *   mode: 'edit' | 'create'
     *   skill（edit）：列表项；writable / format / issues 都从这里读
     *   onBack, onToast, toast
     *   onSkillChanged()：SKILL.md / 结构变化后让父级刷新列表
     *   onCreated(name)（create）：创建成功后父级选中并切到 edit 模式
     *   pendingDelete / onRequestDelete / onCancelDelete / onConfirmDelete（edit）
     */
    function SkillWorkbench(props) {
      const isCreate = props.mode === 'create';
      const skill = props.skill || null;
      const directory = skill ? skill.directory : 'dsh';
      const name = skill ? skill.name : '';
      const writable = !isCreate && !!skill.writable;
      const isFlat = !isCreate && skill.format === 'flat';
      const canEditFiles = writable && !isFlat;    // 目录束才有附属文件可管
      const readOnly = !isCreate && !skill.writable;
      const onToast = props.onToast;
      const onSkillChanged = props.onSkillChanged;

      // 刷新计数器：文件操作后让树 / 当前文件重新加载
      const [treeSeq, setTreeSeq] = useState(0);
      const [fileSeq, setFileSeq] = useState(0);

      // ── create 模式状态 ──
      const [newName, setNewName] = useState('');
      const [newTouched, setNewTouched] = useState(false);
      const [newRaw, setNewRaw] = useState(function () { return skillTemplate(''); });
      const [rawTouched, setRawTouched] = useState(false);
      const [creating, setCreating] = useState(false);
      const newNameTrim = newName.trim();
      const nameOk = SM_NAME_RE.test(newNameTrim);

      const onNewNameChange = function (e) {
        const next = e.target.value;
        const prev = newNameTrim;
        setNewName(next);
        // 用户没手改过正文时，模板里的 name / 标题跟着目录名走
        if (!rawTouched) setNewRaw(skillTemplate(next.trim()));
        void prev;
      };

      // ── edit 模式状态 ──
      const [tree, setTree] = useState(null);           // { entries, ignored, truncated }
      const [treeLoading, setTreeLoading] = useState(false);
      const [collapsed, setCollapsed] = useState({});
      const [selected, setSelected] = useState('SKILL.md');
      const [file, setFile] = useState(null);           // GET file 快照
      const [fileStatus, setFileStatus] = useState(isCreate ? 'ready' : 'loading'); // loading | ready | error
      const [fileError, setFileError] = useState('');
      const [drafts, setDrafts] = useState({});         // path -> 未保存正文
      const [editing, setEditing] = useState({});       // path -> true
      const [saving, setSaving] = useState(false);
      const [conflict, setConflict] = useState(null);   // 409 载荷 { error, current }
      const [leaveAsk, setLeaveAsk] = useState(false);
      const [dialog, setDialog] = useState(null);       // { kind, path? }
      const [confirmDelete, setConfirmDelete] = useState(null); // { path, recursive }
      const [uploadAsk, setUploadAsk] = useState(null);  // { files, targetDir, names } 同名文件待用户决定
      const [dragOver, setDragOver] = useState(false);
      const [copied, setCopied] = useState(false);
      const uploadRef = useRef(null);
      const mountedRef = useRef(true);
      useEffect(function () {
        mountedRef.current = true;
        return function () { mountedRef.current = false; };
      }, []);

      const isEditing = !!editing[selected];
      const draft = drafts[selected];
      const currentContent = file && file.kind === 'text' ? file.content : '';
      const dirty = isEditing && typeof draft === 'string' && draft !== currentContent;
      const anyDirty = Object.keys(drafts).some(function (p) {
        return typeof drafts[p] === 'string' && drafts[p] !== null;
      });
      const treeRoot = useMemo(function () { return tree ? buildTree(tree.entries || []) : null; }, [tree]);
      const selectedNode = useMemo(function () {
        if (!treeRoot || !selected) return null;
        const segs = selected.split('/');
        let node = treeRoot;
        for (let i = 0; i < segs.length; i++) {
          node = node.children.find(function (c) { return c.name === segs[i]; });
          if (!node) return null;
        }
        return node;
      }, [treeRoot, selected]);

      // ── 加载：树 / 当前文件 ──
      const loadTree = useCallback(async function () {
        if (isCreate) return;
        setTreeLoading(true);
        try {
          const r = await SM_API.files(directory, name);
          if (!mountedRef.current) return;
          if (r.ok && r.data && r.data.ok) setTree(r.data);
          else throw new Error(smError(r, '加载文件树失败'));
        } catch (e) {
          if (mountedRef.current) onToast('加载文件树失败: ' + (e.message || e), 'error');
        }
        if (mountedRef.current) setTreeLoading(false);
      }, [isCreate, directory, name, onToast]);

      useEffect(function () { void loadTree(); }, [loadTree, treeSeq]);

      useEffect(function () {
        if (isCreate) return;
        let cancelled = false;
        setFileStatus('loading');
        setFileError('');
        setConflict(null);
        SM_API.file(directory, name, selected).then(function (r) {
          if (cancelled) return;
          if (!r.ok || !r.data || r.data.ok === false) {
            setFile(null);
            setFileStatus('error');
            setFileError(smError(r, '读取失败'));
            return;
          }
          setFile(r.data);
          setFileStatus('ready');
        }).catch(function (e) {
          if (cancelled) return;
          setFile(null);
          setFileStatus('error');
          setFileError(e.message || String(e));
        });
        return function () { cancelled = true; };
      }, [isCreate, directory, name, selected, fileSeq]);

      // 有未保存草稿时拦截刷新 / 关闭页面
      useEffect(function () {
        const onBeforeUnload = function (e) {
          if (!anyDirty) return;
          e.preventDefault();
          e.returnValue = '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return function () { window.removeEventListener('beforeunload', onBeforeUnload); };
      }, [anyDirty]);

      const expandParents = function (path) {
        setCollapsed(function (prev) {
          const next = Object.assign({}, prev);
          let d = dirName(path);
          while (d) { delete next[d]; d = dirName(d); }
          return next;
        });
      };

      // ── 保存（edit 模式） ──
      // mode: 'check' = 带 revision 校验（默认）| 'force' = 覆盖外部修改 | 'recreate' = 文件被删后用草稿重建
      const save = useCallback(async function (mode) {
        mode = mode || 'check';
        if (saving || !file || file.kind !== 'text' || typeof draft !== 'string') return;
        if (mode === 'check' && (conflict || !dirty)) return;
        setSaving(true);
        try {
          const expected = mode === 'force' ? undefined : mode === 'recreate' ? null : file.revision;
          const r = await SM_API.save(directory, name, selected, draft, expected);
          if (!mountedRef.current) return;
          if (r.status === 409) { setConflict(r.data || { error: 'conflict' }); return; }
          if (!r.ok || !r.data || !r.data.ok) throw new Error(smError(r, '保存失败'));
          const fresh = await SM_API.file(directory, name, selected);
          setFile(fresh.ok && fresh.data && fresh.data.ok ? fresh.data : Object.assign({}, file, {
            content: draft, revision: r.data.revision, size: r.data.size, mtime: r.data.mtime, executable: r.data.executable,
          }));
          setDrafts(function (prev) { const next = Object.assign({}, prev); delete next[selected]; return next; });
          setEditing(function (prev) { const next = Object.assign({}, prev); delete next[selected]; return next; });
          setConflict(null);
          onToast(selected === 'SKILL.md' ? '已保存 SKILL.md · 宿主下次查找技能即生效' : '已保存 ' + selected);
          setTreeSeq(function (n) { return n + 1; });
          if (selected === 'SKILL.md') onSkillChanged();
        } catch (e) {
          if (mountedRef.current) onToast('保存失败: ' + (e.message || e), 'error');
        } finally {
          if (mountedRef.current) setSaving(false);
        }
      }, [saving, file, draft, conflict, dirty, directory, name, selected, onToast, onSkillChanged]);

      const revert = function () {
        setDrafts(function (prev) { const next = Object.assign({}, prev); delete next[selected]; return next; });
        setEditing(function (prev) { const next = Object.assign({}, prev); delete next[selected]; return next; });
        setConflict(null);
      };

      const onDraftChange = function (e) {
        const next = e.target.value;
        setConflict(null);
        setDrafts(function (prev) {
          const n = Object.assign({}, prev);
          n[selected] = next === currentContent ? null : next;
          return n;
        });
      };

      const onKeyDown = function (e) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 's') {
          e.preventDefault();
          void save('check');
          return;
        }
        // 有选区时 Tab 在选区处插入制表符（缩进多行）；光标折叠时放行
        if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
          && e.target && e.target.selectionStart !== e.target.selectionEnd) {
          const ta = e.target;
          const start = ta.selectionStart;
          const end = ta.selectionEnd;
          const next = ta.value.slice(0, start) + '\t' + ta.value.slice(end);
          e.preventDefault();
          onDraftChange({ target: { value: next } });
          requestAnimationFrame(function () { ta.selectionStart = ta.selectionEnd = start + 1; });
        }
      };

      // ── 创建（create 模式） ──
      const handleCreate = useCallback(async function () {
        setNewTouched(true);
        if (!nameOk || creating) return;
        setCreating(true);
        try {
          const r = await SM_API.add({ name: newNameTrim, raw: newRaw });
          if (!mountedRef.current) return;
          if (!r.ok || !r.data || !r.data.ok) throw new Error(smError(r, '创建失败'));
          onToast('已创建技能「' + r.data.name + '」，可以继续添加脚本与引用文件');
          props.onCreated(r.data.name);
        } catch (e) {
          if (mountedRef.current) onToast('创建失败: ' + (e.message || e), 'error');
        } finally {
          if (mountedRef.current) setCreating(false);
        }
      }, [nameOk, creating, newNameTrim, newRaw, onToast, props.onCreated]);

      // ── 文件操作（edit 模式，仅可写目录束） ──
      const afterMutation = function (selectPath, editIt) {
        setTreeSeq(function (n) { return n + 1; });
        if (selectPath) {
          expandParents(selectPath);
          setSelected(selectPath);
          setFileSeq(function (n) { return n + 1; });
          if (editIt) setEditing(function (prev) { return Object.assign({}, prev, { [selectPath]: true }); });
        }
        props.onSkillChanged();
      };

      const handleNewFile = async function (path, executable) {
        const r = await SM_API.save(directory, name, path, '', null, executable || undefined);
        if (r.status === 409) throw new Error('已存在同名文件：' + path);
        if (!r.ok || !r.data || !r.data.ok) throw new Error(smError(r, '新建失败'));
        setDialog(null);
        setDrafts(function (prev) { return Object.assign({}, prev, { [path]: '' }); });
        afterMutation(path, true);
      };

      const handleNewDir = async function (path) {
        const r = await SM_API.mkdir(directory, name, path);
        if (r.status === 409) throw new Error('已存在：' + path);
        if (!r.ok || !r.data || !r.data.ok) throw new Error(smError(r, '新建目录失败'));
        setDialog(null);
        afterMutation(path, false);
      };

      const handleRename = async function (from, to) {
        const r = await SM_API.move(directory, name, from, to);
        if (r.status === 409) throw new Error('目标已存在：' + to);
        if (!r.ok || !r.data || !r.data.ok) throw new Error(smError(r, '重命名失败'));
        setDialog(null);
        const wasSelected = selected === from || selected.startsWith(from + '/');
        const nextSel = wasSelected ? to + selected.slice(from.length) : selected;
        setDrafts(function (prev) {
          const next = {};
          for (const k of Object.keys(prev)) next[k === from || k.startsWith(from + '/') ? to + k.slice(from.length) : k] = prev[k];
          return next;
        });
        setEditing(function (prev) {
          const next = {};
          for (const k of Object.keys(prev)) next[k === from || k.startsWith(from + '/') ? to + k.slice(from.length) : k] = prev[k];
          return next;
        });
        afterMutation(nextSel, false);
      };

      const handleDeleteEntry = async function (path, recursive) {
        const r = await SM_API.deleteFile(directory, name, path, recursive);
        if (r.status === 409 && r.data && r.data.error === 'not-empty') {
          setConfirmDelete({ path: path, recursive: true });
          return;
        }
        if (!r.ok || !r.data || !r.data.ok) {
          setConfirmDelete(null);
          props.onToast('删除失败: ' + smError(r, ''), 'error');
          return;
        }
        setConfirmDelete(null);
        const wasUnder = selected === path || selected.startsWith(path + '/');
        if (wasUnder) setSelected('SKILL.md');
        afterMutation(null, false);
        props.onToast('已删除 ' + path);
      };

      const handleChmod = async function (path, executable) {
        const r = await SM_API.chmod(directory, name, path, executable);
        if (!r.ok || !r.data || !r.data.ok) { props.onToast('设置失败: ' + smError(r, ''), 'error'); return; }
        setFile(function (f) { return f ? Object.assign({}, f, { executable: executable }) : f; });
        setTreeSeq(function (n) { return n + 1; });
      };

      /**
       * 上传：默认不覆盖已存在文件（expectedRevision:null → 409 exists）；
       * 有同名文件时先弹窗，让用户选「跳过已存在」或「全部覆盖」（覆盖 = 不带 revision）。
       */
      const handleUpload = async function (fileList, targetDir, decision) {
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        if (!decision) {
          const known = (tree && tree.entries) || [];
          const clash = files.filter(function (f) {
            const p = joinPath(targetDir || '', f.name);
            return known.some(function (e) { return e.type === 'file' && e.path === p; });
          });
          if (clash.length > 0) { setUploadAsk({ files: files, targetDir: targetDir, names: clash.map(function (f) { return f.name; }) }); return; }
        }
        const overwrite = decision === 'overwrite';
        if (decision) setUploadAsk(null);
        let done = 0; let failed = 0; let lastErr = '';
        for (const f of files) {
          if (f.size > UPLOAD_MAX_BYTES) { failed++; lastErr = f.name + ' 超过 32 MiB'; continue; }
          try {
            const buf = await f.arrayBuffer();
            const path = joinPath(targetDir || '', f.name);
            if (!overwrite && ((tree && tree.entries) || []).some(function (e) { return e.type === 'file' && e.path === path; })) continue; // 跳过已存在
            const r = await SM_API.upload(directory, name, path, arrayBufferToBase64(buf), isScriptPath(f.name), overwrite ? undefined : null);
            if (r.status === 409) { failed++; lastErr = f.name + ' 已存在'; continue; }
            if (!r.ok || !r.data || !r.data.ok) { failed++; lastErr = f.name + ': ' + smError(r, ''); continue; }
            done++;
          } catch (e) {
            failed++; lastErr = f.name + ': ' + (e.message || e);
          }
        }
        const first = files[0];
        const skipped = files.length - done - failed;
        if (done > 0) afterMutation(joinPath(targetDir || '', first.name), false);
        if (failed) props.onToast('上传 ' + done + ' 个，失败 ' + failed + ' 个（' + lastErr + '）', 'error');
        else props.onToast('已上传 ' + done + ' 个文件到 ' + (targetDir || '技能根目录') + (skipped > 0 ? '，跳过 ' + skipped + ' 个已存在' : ''));
      };

      const handleConvert = async function () {
        const r = await SM_API.convert(directory, name);
        if (!r.ok || !r.data || !r.data.ok) { props.onToast('转换失败: ' + smError(r, ''), 'error'); return; }
        props.onToast('已转换成目录形式，现在可以添加脚本与引用文件');
        props.onSkillChanged();
        setTreeSeq(function (n) { return n + 1; });
        setFileSeq(function (n) { return n + 1; });
      };

      // ── 导航 ──
      const requestBack = function () {
        if (anyDirty) { setLeaveAsk(true); return; }
        props.onBack();
      };

      const selectPath = function (path, isDir) {
        if (path === selected) return;
        setSelected(path);
        setConflict(null);
        if (!isDir) setFileSeq(function (n) { return n + 1; });
      };

      const copyContent = async function () {
        try {
          await navigator.clipboard.writeText(typeof draft === 'string' && isEditing ? draft : currentContent);
          setCopied(true);
          setTimeout(function () { setCopied(false); }, 1600);
        } catch (e) {
          props.onToast('复制失败，请手动选择复制', 'error');
        }
      };

      // ── 渲染：文件树 ──
      const renderTree = function (node, depth) {
        return node.children.map(function (child) {
          const isDir = child.type === 'dir';
          const isOn = selected === child.path;
          const isOpen = !collapsed[child.path];
          const hasDraft = typeof drafts[child.path] === 'string' && drafts[child.path] !== null;
          return h('div', { key: child.path },
            h('div', {
              className: 'sm-wb-row' + (isOn ? ' sm-wb-row-on' : '') + (child.path === 'SKILL.md' ? ' sm-wb-row-skill' : ''),
              style: { paddingLeft: (8 + depth * 14) + 'px' },
              title: child.external ? '符号链接指向技能目录之外，不可读' : child.broken ? '断开的符号链接' : child.path,
              onClick: function () {
                if (isDir) {
                  setCollapsed(function (prev) { const n = Object.assign({}, prev); if (n[child.path]) delete n[child.path]; else n[child.path] = true; return n; });
                  selectPath(child.path, true);
                } else if (child.external || child.broken) {
                  props.onToast(child.external ? '该符号链接指向技能目录之外，不予读取' : '断开的符号链接', 'error');
                } else {
                  selectPath(child.path, false);
                }
              },
            },
              isDir
                ? h('span', { className: 'sm-wb-chevron' + (isOpen ? ' sm-wb-chevron-open' : '') }, h(IcTreeChevron))
                : h(FileIcon, { path: child.path }),
              h('span', { className: 'sm-wb-row-name' }, child.name),
              child.external ? h(IcLink) : null,
              hasDraft ? h('span', { className: 'sm-wb-dirty', title: '有未保存修改' }) : null,
              child.executable ? h('span', { className: 'sm-wb-ext', title: '可执行' }, 'x') : null,
              isDir
                ? h('span', { className: 'sm-wb-row-size' }, String(countFiles(child)))
                : h('span', { className: 'sm-wb-row-size' }, fmtBytes(child.size)),
              h('span', { className: 'sm-wb-row-act' },
                isDir || child.external || child.broken ? null : h('button', {
                  className: 'sm-wb-act', title: '下载', onClick: function (e) { e.stopPropagation(); triggerDownload(SM_API.rawUrl(directory, name, child.path, true), child.name); },
                }, h(IcDownload)),
                writable && child.path !== 'SKILL.md'
                  ? h('span', { style: { display: 'contents' } },
                      h('button', {
                        className: 'sm-wb-act', title: '重命名 / 移动', onClick: function (e) { e.stopPropagation(); setDialog({ kind: 'rename', path: child.path }); },
                      }, h(IcEdit)),
                      h('button', {
                        className: 'sm-wb-act sm-wb-act-danger', title: '删除',
                        onClick: function (e) { e.stopPropagation(); setConfirmDelete({ path: child.path, recursive: false }); },
                      }, h(IcTrash)))
                  : null)),
            isDir && isOpen ? renderTree(child, depth + 1) : null);
        });
      };

      const fileEntries = ((tree && tree.entries) || []).filter(function (e) { return e.type === 'file'; });
      const totalBytes = fileEntries.reduce(function (n, e) { return n + (e.size || 0); }, 0);
      const treeFooter = !canEditFiles
        ? null
        : h('div', { className: 'sm-wb-tree-foot' },
            h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: function () { setDialog({ kind: 'new-file', dir: selectedNode && selectedNode.type === 'dir' ? selectedNode.path : '' }); } }, h(IcNewFile), '新建文件'),
            h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: function () { if (uploadRef.current) uploadRef.current.click(); } }, h(IcUpload), '上传'),
            h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: function () { setDialog({ kind: 'new-dir', dir: selectedNode && selectedNode.type === 'dir' ? selectedNode.path : '' }); } }, h(IcNewFolder), '目录'),
            h('input', {
              ref: uploadRef, type: 'file', multiple: true, style: { display: 'none' },
              onChange: function (e) { void handleUpload(e.target.files, selectedNode && selectedNode.type === 'dir' ? selectedNode.path : ''); e.target.value = ''; },
            }));

      // ── 渲染：内容区 ──
      let contentBody;
      let footBar = null;
      if (isCreate) {
        contentBody = h('textarea', {
          className: 'sm-wb-editor', value: newRaw, spellCheck: false, 'aria-label': 'SKILL.md',
          onChange: function (e) { setNewRaw(e.target.value); setRawTouched(true); },
          onKeyDown: function (e) {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 's') { e.preventDefault(); void handleCreate(); }
          },
        });
        footBar = h('div', { className: 'sm-wb-foot' },
          h('button', { className: 'sm-btn sm-btn-primary', disabled: creating || !nameOk, onClick: handleCreate },
            creating ? h('span', { className: 'sm-spin' }) : h(IcPlus), creating ? '创建中…' : '创建技能'));
      } else if (fileStatus === 'loading') {
        contentBody = h('div', { className: 'sm-wb-center' }, h('span', { className: 'sm-spin' }), '读取中…');
      } else if (fileStatus === 'error') {
        contentBody = h('div', { className: 'sm-wb-center' },
          h(IcWarn), h('div', { className: 'sm-wb-center-title' }, '无法读取'), h('div', { className: 'sm-wb-center-sub' }, fileError));
      } else if (!file) {
        contentBody = null;
      } else if (file.kind === 'directory') {
        const kids = (selectedNode && selectedNode.children) || [];
        contentBody = h('div', { className: 'sm-wb-center' },
          h(IcFolder, null),
          h('div', { className: 'sm-wb-center-title' }, selected + '/'),
          h('div', { className: 'sm-wb-center-sub' }, kids.length + ' 项 · ' + countFiles(selectedNode || { type: 'dir', children: [] }) + ' 个文件'),
          canEditFiles
            ? h('div', { className: 'sm-wb-center-actions' },
                h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: function () { setDialog({ kind: 'new-file', dir: selected }); } }, h(IcNewFile), '在这里新建文件'),
                h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: function () { if (uploadRef.current) uploadRef.current.click(); } }, h(IcUpload), '上传到这里'))
            : null);
      } else if (file.kind === 'text') {
        if (isEditing) {
          contentBody = h('textarea', {
            className: 'sm-wb-editor', value: typeof draft === 'string' ? draft : currentContent,
            onChange: onDraftChange, onKeyDown: onKeyDown, spellCheck: false,
            'aria-label': selected, readOnly: saving,
          });
        } else {
          const text = currentContent;
          const lines = text.split('\n');
          const truncated = lines.length > MAX_RENDER_LINES;
          const shown = truncated ? lines.slice(0, MAX_RENDER_LINES) : lines;
          const numbers = new Array(shown.length);
          for (let i = 0; i < shown.length; i++) numbers[i] = String(i + 1);
          contentBody = h('div', null,
            h('div', { className: 'sm-wb-pre-wrap' },
              h('div', { className: 'sm-wb-gutter' }, numbers.join('\n')),
              h('div', { className: 'sm-wb-pre' }, shown.join('\n'))),
            truncated ? h('div', { className: 'sm-wb-pre-note' }, '… 仅显示前 ' + MAX_RENDER_LINES + ' 行，共 ' + lines.length + ' 行') : null);
        }
      } else if (file.kind === 'image') {
        contentBody = h('img', {
          className: 'sm-wb-img', alt: selected, draggable: false,
          src: SM_API.rawUrl(directory, name, selected, false),
        });
      } else {
        contentBody = h('div', { className: 'sm-wb-center' },
          h(IcFile, null),
          h('div', { className: 'sm-wb-center-title' }, file.tooLarge ? '文件过大' : '二进制文件'),
          h('div', { className: 'sm-wb-center-sub' }, file.tooLarge
            ? fmtBytes(file.size)
            : (file.mime || 'application/octet-stream') + ' · ' + fmtBytes(file.size)),
          h('div', { className: 'sm-wb-center-actions' },
            h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: function () { triggerDownload(SM_API.rawUrl(directory, name, selected, true)); } }, h(IcDownload), '下载')));
      }

      // ── 渲染：内容区头部 / 底栏 ──
      const headActions = [];
      if (!isCreate && file && file.kind !== 'directory') {
        if (file.kind === 'text') {
          headActions.push(h('button', {
            key: 'copy', className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: copyContent, disabled: saving,
          }, copied ? h(IcCheck) : h(IcCopy), copied ? '已复制' : '复制'));
        }
        headActions.push(h('button', {
          key: 'dl', className: 'sm-btn sm-btn-ghost sm-btn-sm',
          onClick: function () { triggerDownload(SM_API.rawUrl(directory, name, selected, true), baseName(selected)); },
        }, h(IcDownload), '下载'));
        if (writable && file.kind === 'text' && !file.tooLarge) {
          headActions.push(isEditing
            ? h('button', { key: 'edit', className: 'sm-btn sm-btn-ghost sm-btn-sm', disabled: saving || dirty, title: dirty ? '请先保存或放弃修改' : '', onClick: function () { setEditing(function (prev) { const n = Object.assign({}, prev); delete n[selected]; return n; }); } }, '完成编辑')
            : h('button', { key: 'edit', className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: function () { setEditing(function (prev) { return Object.assign({}, prev, { [selected]: true }); }); } }, h(IcEdit), '编辑'));
        }
        if (writable && file.kind !== 'image') {
          headActions.push(h('button', {
            key: 'x', className: 'sm-btn sm-btn-ghost sm-btn-sm', title: file.executable ? '点击取消可执行' : '设为可执行（chmod +x）',
            onClick: function () { void handleChmod(selected, !file.executable); },
          }, h('span', { className: 'sm-wb-act sm-wb-act-on', style: { width: 'auto', height: 'auto', padding: '0 2px', color: file.executable ? 'var(--dsw-alias-brand-primary)' : undefined } }, h(IcBolt)), file.executable ? '可执行' : '不可执行'));
        }
      }

      const mainHead = h('div', { className: 'sm-wb-main-head' },
        h('span', { className: 'sm-wb-main-path' }, isCreate ? 'SKILL.md' : (selected || '')),
        !isCreate && file
          ? h('span', { className: 'sm-wb-main-meta' },
              file.kind !== 'directory' ? h('span', null, fmtBytes(file.size)) : null,
              file.mtime ? h('span', null, fmtTime(file.mtime)) : null,
              file.external ? h('span', { className: 'sm-chip sm-chip-warn' }, h(IcLink), '外部链接') : null)
          : null,
        h('span', { className: 'sm-wb-main-act' }, headActions));

      if (!isCreate && isEditing && file && file.kind === 'text') {
        footBar = h('div', { className: 'sm-wb-foot' },
          h('span', { className: 'sm-wb-status', 'data-dirty': dirty || undefined },
            dirty ? h('span', { className: 'sm-wb-dirty' }) : null,
            conflict ? '有冲突' : dirty ? '未保存' : ''),
          h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', disabled: saving || !dirty, onClick: revert }, '放弃修改'),
          h('button', { className: 'sm-btn sm-btn-primary sm-btn-sm', disabled: saving || !dirty || !!conflict, onClick: function () { void save('check'); } },
            saving ? h('span', { className: 'sm-spin' }) : null, saving ? '保存中…' : '保存'));
      }

      const conflictBar = conflict
        ? h('div', { className: 'sm-wb-conflict', role: 'alert' },
            h('div', null, h('b', null, conflict.error === 'exists' ? '磁盘上已经存在这个文件' : conflict.error === 'gone' ? '磁盘上的文件已被删除' : '文件在编辑期间被外部修改'),
              conflict.current ? '（' + fmtBytes(conflict.current.size) + (conflict.current.mtime ? ' · ' + fmtTime(conflict.current.mtime) : '') + '）' : ''),
            h('div', { className: 'sm-wb-conflict-actions' },
              h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', disabled: saving, onClick: function () { revert(); setFileSeq(function (n) { return n + 1; }); } }, '重新加载（放弃草稿）'),
              conflict.error === 'conflict'
                ? h('button', { className: 'sm-btn sm-btn-danger-solid sm-btn-sm', disabled: saving, onClick: function () { void save('force'); } }, '仍要保存（覆盖外部修改）')
                : null,
              conflict.error === 'gone'
                ? h('button', { className: 'sm-btn sm-btn-primary sm-btn-sm', disabled: saving, onClick: function () { void save('recreate'); } }, '用当前内容重新创建')
                : null))
        : null;

      // ── 渲染：左栏 ──
      let treePane;
      if (isCreate) {
        treePane = h('div', { className: 'sm-wb-tree' },
          h('div', { className: 'sm-wb-tree-head' }, h(IcFolder), h('span', { className: 'sm-wb-tree-head-name' }, newNameTrim || '<目录名>'), h('span', { className: 'sm-count' }, '1')),
          h('div', { className: 'sm-wb-tree-scroll' },
            h('div', { className: 'sm-wb-row sm-wb-row-on sm-wb-row-skill', style: { paddingLeft: '8px' } }, h(IcSkillMd), h('span', { className: 'sm-wb-row-name' }, 'SKILL.md')),
            h('div', { className: 'sm-wb-row', style: { paddingLeft: '8px', cursor: 'default', opacity: '.55' } }, h(IcFolder), h('span', { className: 'sm-wb-row-name' }, 'scripts/')),
            h('div', { className: 'sm-wb-row', style: { paddingLeft: '8px', cursor: 'default', opacity: '.55' } }, h(IcFolder), h('span', { className: 'sm-wb-row-name' }, 'references/')),
            h('div', { className: 'sm-wb-row', style: { paddingLeft: '8px', cursor: 'default', opacity: '.55' } }, h(IcFolder), h('span', { className: 'sm-wb-row-name' }, 'assets/'))));
      } else {
        treePane = h('div', { className: 'sm-wb-tree' },
          h('div', { className: 'sm-wb-tree-head' },
            h(IcFolder),
            h('span', { className: 'sm-wb-tree-head-name', title: name }, name + '/'),
            tree && !isFlat ? h('span', { className: 'sm-count' }, String(fileEntries.length) + ' 个文件 · ' + fmtBytes(totalBytes)) : null,
            h('button', { className: 'sm-wb-act', title: '刷新', onClick: function () { setTreeSeq(function (n) { return n + 1; }); setFileSeq(function (n) { return n + 1; }); } }, h(IcRefresh))),
          isFlat
            ? h('div', { className: 'sm-wb-tree-scroll' },
                h('div', { className: 'sm-wb-row sm-wb-row-on sm-wb-row-skill', style: { paddingLeft: '8px' } }, h(IcSkillMd), h('span', { className: 'sm-wb-row-name' }, 'SKILL.md'), h('span', { className: 'sm-wb-row-size' }, fmtBytes(file && file.size))),
                h('div', { className: 'sm-wb-center', style: { height: 'auto', padding: '18px 12px' } },
                  writable
                    ? h('div', { className: 'sm-wb-center-actions' }, h('button', { className: 'sm-btn sm-btn-ghost sm-btn-sm', onClick: handleConvert }, h(IcNewFolder), '转换成目录形式'))
                    : null))
            : treeLoading && !tree
              ? h('div', { className: 'sm-wb-center', style: { height: 'auto', padding: '18px' } }, h('span', { className: 'sm-spin' }))
              : treeRoot
                ? h('div', { className: 'sm-wb-tree-scroll' }, renderTree(treeRoot, 0),
                    tree.truncated ? h('div', { className: 'sm-wb-pre-note' }, '仅显示前 2000 项') : null)
                : null,
          treeFooter);
      }

      // ── 页头 ──
      const confirmingDelete = !!props.pendingDelete;
      const headChildren = isCreate
        ? null
        : [
            h('button', { key: 'zip', className: 'sm-btn sm-btn-ghost', title: '导出整个技能为 ZIP', onClick: function () { triggerDownload(SM_API.exportUrl(directory, name), name + '.zip'); } }, h(IcZip), '导出 ZIP'),
            confirmingDelete
              ? h('span', { key: 'del', className: 'sm-confirm-inline' },
                  h('button', { className: 'sm-btn sm-btn-ghost', onClick: props.onCancelDelete }, '取消'),
                  h('button', { className: 'sm-btn sm-btn-danger-solid', onClick: props.onConfirmDelete }, h(IcTrash), '确认删除'))
              : (writable ? h('button', { key: 'del', className: 'sm-btn sm-btn-danger', onClick: props.onRequestDelete, title: '删除整个技能目录' }, h(IcTrash), '删除技能') : null),
          ];

      // 页头副标题只放路径；只读 / 单文件 / 识别问题不写在这里（没有编辑按钮本身就是只读的信号，问题在列表卡片上标）
      const skillSub = !isCreate && skill ? h('span', { className: 'sm-sub-code', title: skill.displayPath }, skill.displayPath || '') : undefined;

      return h(SmPage, { fill: true, wide: true, toast: props.toast },
        h(SmPageHead, { onBack: requestBack, title: isCreate ? '创建技能' : (skill.skillName || name), sub: skillSub }, headChildren),
        isCreate
          ? h('div', { className: 'sm-wb-name' },
              h('label', { htmlFor: 'sm-new-name' }, '目录名'),
              h('input', {
                id: 'sm-new-name', className: 'sm-input sm-input-mono', type: 'text', placeholder: 'my-skill', autoFocus: true, spellCheck: false,
                value: newName, onChange: onNewNameChange,
              }),
              h('span', { className: 'sm-chip ' + (newNameTrim && !nameOk ? 'sm-chip-error' : 'sm-chip-idle') }, newNameTrim && !nameOk ? '需为 kebab-case' : 'kebab-case'),
               newTouched && !newNameTrim ? h('div', { className: 'sm-wb-name-err' }, '目录名不能为空') : null,
              newTouched && newNameTrim && !nameOk ? h('div', { className: 'sm-wb-name-err' }, '仅限小写字母、数字与连字符') : null)
          : null,
        h('div', {
          className: 'sm-wb-body',
          onDragOver: function (e) { if (!canEditFiles) return; e.preventDefault(); setDragOver(true); },
          onDragLeave: function (e) { if (!canEditFiles) return; if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget)) setDragOver(false); },
          onDrop: function (e) { if (!canEditFiles) return; e.preventDefault(); setDragOver(false); void handleUpload(e.dataTransfer.files, selectedNode && selectedNode.type === 'dir' ? selectedNode.path : ''); },
        },
          treePane,
          h('div', { className: 'sm-wb-main' },
            mainHead,
            h('div', { className: 'sm-wb-main-body' + (dragOver ? ' drag' : '') }, contentBody),
            conflictBar,
            footBar)),
        dragOver && canEditFiles ? h('div', { className: 'sm-toast' }, h('span', { className: 'sm-dot', style: { background: 'var(--dsw-alias-brand-primary)' } }), '松开即上传到 ', selectedNode && selectedNode.type === 'dir' ? selectedNode.path : '技能根目录') : null,
        leaveAsk
          ? h(SmDialog, { title: '有未保存的修改', sub: '离开会丢弃当前技能里所有未保存的草稿。', onClose: function () { setLeaveAsk(false); } },
              h('div', { className: 'sm-modal-actions' },
                h('button', { className: 'sm-btn sm-btn-ghost', onClick: function () { setLeaveAsk(false); } }, '继续编辑'),
                h('button', { className: 'sm-btn sm-btn-danger-solid', onClick: function () { setLeaveAsk(false); props.onBack(); } }, '放弃并返回')))
          : null,
        dialog && dialog.kind === 'new-file'
          ? h(PathDialog, {
              title: '新建文件', submitLabel: '新建', allowExecutable: true, executableDefault: false,
              sub: h('span', null, '相对技能目录的路径，父目录会自动创建，例如 ', h('code', null, 'scripts/run.sh'), ' 或 ', h('code', null, 'references/notes.md')),
              placeholder: joinPath(dialog.dir ? dialog.dir + '/' : '', 'file.md'), initial: dialog.dir ? dialog.dir + '/' : '',
              onClose: function () { setDialog(null); }, onSubmit: handleNewFile,
            })
          : null,
        dialog && dialog.kind === 'new-dir'
          ? h(PathDialog, {
              title: '新建目录', submitLabel: '新建',
              sub: h('span', null, '例如 ', h('code', null, 'references'), ' 或 ', h('code', null, 'assets/templates')),
              placeholder: joinPath(dialog.dir ? dialog.dir + '/' : '', 'folder'), initial: dialog.dir ? dialog.dir + '/' : '',
              onClose: function () { setDialog(null); }, onSubmit: handleNewDir,
            })
          : null,
        dialog && dialog.kind === 'rename'
          ? h(PathDialog, {
              title: '重命名 / 移动', submitLabel: '确定',
              sub: h('span', null, '输入新的相对路径，例如把 ', h('code', null, dialog.path), ' 改成 ', h('code', null, 'scripts/' + baseName(dialog.path))),
              placeholder: dialog.path, initial: dialog.path,
              onClose: function () { setDialog(null); }, onSubmit: function (to) { return handleRename(dialog.path, to); },
            })
          : null,
        uploadAsk
          ? h(SmDialog, {
              title: '已存在同名文件',
              sub: h('span', null, '上传目标里已经有：', uploadAsk.names.map(function (n, i) { return h('code', { key: i }, ' ' + n + ' '); }), '。要覆盖它们，还是跳过只上传其余文件？'),
              onClose: function () { setUploadAsk(null); },
            },
              h('div', { className: 'sm-modal-actions' },
                h('button', { className: 'sm-btn sm-btn-ghost', onClick: function () { setUploadAsk(null); } }, '取消'),
                h('button', { className: 'sm-btn sm-btn-ghost', onClick: function () { void handleUpload(uploadAsk.files, uploadAsk.targetDir, 'skip'); } }, '跳过已存在'),
                h('button', { className: 'sm-btn sm-btn-danger-solid', onClick: function () { void handleUpload(uploadAsk.files, uploadAsk.targetDir, 'overwrite'); } }, h(IcUpload), '全部覆盖')))
          : null,
        confirmDelete
          ? h(SmDialog, {
              title: '删除 ' + confirmDelete.path + '？',
              sub: confirmDelete.recursive ? '这是一个非空目录，里面的所有文件会一并删除。' : '此操作不可撤销。',
              onClose: function () { setConfirmDelete(null); },
            },
              h('div', { className: 'sm-modal-actions' },
                h('button', { className: 'sm-btn sm-btn-ghost', onClick: function () { setConfirmDelete(null); } }, '取消'),
                h('button', { className: 'sm-btn sm-btn-danger-solid', onClick: function () { void handleDeleteEntry(confirmDelete.path, confirmDelete.recursive); } }, h(IcTrash), '确认删除')))
          : null);
    }

    // ── Import view ─────────────────────────────────────────────

    function ImportView(props) {
      const [mode, setMode] = useState('zip');
      const [gitUrl, setGitUrl] = useState('');
      const [gitSubdir, setGitSubdir] = useState('');
      const [scanning, setScanning] = useState(false);
      const [confirming, setConfirming] = useState(false);
      const [scanned, setScanned] = useState(null);
      const [fileData, setFileData] = useState(null); // { base64, filename }
      const [fileName, setFileName] = useState('');
      const fileInputRef = useRef(null);

      const handleFileSelect = function (e) {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async function () {
          const base64 = arrayBufferToBase64(reader.result);
          setFileData({ base64: base64, filename: file.name });
          setFileName(file.name);
          setScanned(null);
          setScanning(true);
          try {
            const r = await smFetch('/skill-manager/scan-zip', 'POST', { data: base64, filename: file.name });
            if (!r.ok || !r.data || !r.data.ok) throw new Error(smError(r, '扫描失败'));
            setScanned(r.data.skills || []);
          } catch (err) {
            props.onToast('扫描失败: ' + (err.message || err), 'error');
            setFileData(null);
            setFileName('');
          }
          setScanning(false);
        };
        reader.readAsArrayBuffer(file);
      };

      const handleZipConfirm = async function () {
        if (!fileData) return;
        setConfirming(true);
        try {
          const r = await smFetch('/skill-manager/confirm-zip', 'POST', { data: fileData.base64, filename: fileData.filename });
          if (r.ok && r.data && r.data.ok) {
            props.onToast('导入成功: ' + r.data.imported + ' 个技能, 跳过 ' + r.data.skipped + ' 个');
            props.onDone();
          } else {
            props.onToast('导入失败: ' + smError(r, ''), 'error');
          }
        } catch (err) {
          props.onToast('导入失败: ' + (err.message || err), 'error');
        }
        setConfirming(false);
      };

      const handleGitScan = async function (e) {
        e.preventDefault();
        if (!gitUrl.trim()) { props.onToast('请输入 Git 仓库地址', 'error'); return; }
        setScanning(true);
        setScanned(null);
        try {
          const r = await smFetch('/skill-manager/scan-git', 'POST', { url: gitUrl.trim(), subdir: gitSubdir.trim() });
          if (!r.ok || !r.data || !r.data.ok) throw new Error(smError(r, '扫描失败'));
          setScanned(r.data.skills || []);
        } catch (err) {
          props.onToast('扫描失败: ' + (err.message || err), 'error');
        }
        setScanning(false);
      };

      const handleGitConfirm = async function () {
        setConfirming(true);
        try {
          const r = await smFetch('/skill-manager/confirm-git', 'POST', { url: gitUrl.trim(), subdir: gitSubdir.trim() });
          if (r.ok && r.data && r.data.ok) {
            props.onToast('导入成功: ' + r.data.imported + ' 个技能, 跳过 ' + r.data.skipped + ' 个');
            props.onDone();
          } else {
            props.onToast('导入失败: ' + smError(r, ''), 'error');
          }
        } catch (err) {
          props.onToast('导入失败: ' + (err.message || err), 'error');
        }
        setConfirming(false);
      };

      const importable = (scanned || []).filter(function (s) { return !s.willSkip; });

      const renderScan = function () {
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
              const extra = [];
              if (s.fileCount) {
                extra.push(h('span', { key: 'files', className: 'sm-chip sm-chip-idle' }, '附属 ' + s.fileCount + ' 个文件'));
                if (s.scripts) extra.push(h('span', { key: 's', className: 'sm-chip sm-chip-idle' }, '脚本 ' + s.scripts));
                if (s.references) extra.push(h('span', { key: 'r', className: 'sm-chip sm-chip-idle' }, '引用 ' + s.references));
              } else {
                extra.push(h('span', { key: 'flat', className: 'sm-chip sm-chip-idle' }, '仅 SKILL.md'));
              }
              return h('div', { key: 'scan-' + i, className: 'sm-card', style: { cursor: 'default', transform: 'none', alignItems: 'flex-start' } },
                h('div', { className: 'sm-card-main' },
                  h('div', { className: 'sm-name' }, s.name),
                  h('div', { className: 'sm-desc' }, s.description || '（无描述）'),
                  h('div', { className: 'sm-chips-row' }, extra)),
                s.willSkip
                  ? h('span', { className: 'sm-chip sm-chip-error sm-row-chip' }, '跳过 · ' + (s.reason === 'already exists' ? '已存在' : s.reason === 'invalid name' ? '名称非法' : (s.reason || '重复')))
                  : h('span', { className: 'sm-chip sm-chip-success sm-row-chip' }, '可导入'));
            })),
          importable.length > 0
            ? h('div', { className: 'sm-foot' },
                h('div', { className: 'sm-foot-hint' }, '整个技能目录会一起导入（脚本、引用、资源）；已存在的技能与非法名称会被自动跳过；.git / node_modules 不会导入。'),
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
                  h('div', { className: 'sm-drop-sub' }, '支持包含 <name>/SKILL.md 或 <name>.md 的压缩包，可一次导入多个技能；技能目录里的脚本与引用文件会一并导入')),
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

    /** 列表卡片下的附属文件摘要 chips。 */
    function FileSummaryChips(props) {
      const f = props.files;
      if (!f || !f.count) return null;
      const chips = [];
      if (f.scripts) chips.push(h('span', { key: 's', className: 'sm-chip sm-chip-idle', title: '脚本' }, h(IcScript), '脚本 ' + f.scripts));
      if (f.references) chips.push(h('span', { key: 'r', className: 'sm-chip sm-chip-idle', title: '引用材料（.md 等）' }, h(IcFile), '引用 ' + f.references));
      if (f.assets) chips.push(h('span', { key: 'a', className: 'sm-chip sm-chip-idle', title: '图片等资源' }, h(IcImage), '资源 ' + f.assets));
      if (f.other) chips.push(h('span', { key: 'o', className: 'sm-chip sm-chip-idle', title: '其它文件' }, '其它 ' + f.other));
      return h('span', { className: 'sm-chips-row' }, chips);
    }

    function SkillManagerPanel() {
      const [skills, setSkills] = useState([]);
      const [loading, setLoading] = useState(true);
      const [toast, setToast] = useState(null);
      const [view, setView] = useState('list'); // 'list' | 'detail' | 'create' | 'import'
      const [selectedSkill, setSelectedSkill] = useState(null);
      const [pendingDelete, setPendingDelete] = useState(null); // { dir, name } | null
      const [query, setQuery] = useState('');
      const toastTimer = useRef(null);

      const showToast = useCallback(function (msg, kind) {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ msg: msg, kind: kind || 'success' });
        toastTimer.current = setTimeout(function () { setToast(null); }, 2600);
      }, []);

      /** 重新拉列表；返回最新列表供调用方直接选中。 */
      const refresh = useCallback(async function () {
        setLoading(true);
        let list = [];
        try {
          list = await SM_API.list();
          setSkills(list);
        } catch (e) {
          showToast('加载技能失败: ' + (e.message || e), 'error');
        }
        setLoading(false);
        return list;
      }, [showToast]);

      useEffect(function () { void refresh(); }, [refresh]);

      const handleDelete = useCallback(async function (dir, name) {
        try {
          const r = await SM_API.deleteSkill(dir, name);
          if (r.ok && r.data && r.data.ok) {
            showToast('已删除技能 "' + name + '"');
            setSelectedSkill(null);
            setView('list');
            refresh();
          } else {
            showToast('删除失败: ' + smError(r, ''), 'error');
          }
        } catch (e) {
          showToast('删除失败: ' + (e.message || e), 'error');
        }
      }, [showToast, refresh]);

      /** 工作台里改了 SKILL.md / 结构后同步列表项（描述、issues、文件数），保持当前选中。 */
      const handleSkillChanged = useCallback(async function () {
        try {
          const list = await SM_API.list();
          setSkills(list);
          setSelectedSkill(function (prev) {
            if (!prev) return prev;
            const next = list.find(function (x) { return x.name === prev.name && x.directory === prev.directory; });
            return next || prev;
          });
        } catch (e) { /* 列表刷新失败不影响工作台本身 */ }
      }, []);

      const handleCreated = useCallback(async function (name) {
        const list = await refresh();
        const s = list.find(function (x) { return x.name === name && x.directory === 'dsh'; });
        if (s) { setSelectedSkill(s); setView('detail'); }
        else setView('list');
      }, [refresh]);

      const q = query.trim().toLowerCase();
      const matches = function (s) {
        return !q || (s.skillName || s.name).toLowerCase().indexOf(q) !== -1 || s.name.toLowerCase().indexOf(q) !== -1
          || (s.description || '').toLowerCase().indexOf(q) !== -1;
      };
      const dshSkills = skills.filter(function (s) { return s.directory === 'dsh' && matches(s); });
      const agentSkills = skills.filter(function (s) { return s.directory === 'agent' && matches(s); });

      const renderSection = function (title, list, dir, emptyHint, where) {
        return h('div', { className: 'sm-section', key: dir },
          h('div', { className: 'sm-sec-head' },
            h('span', { className: 'sm-sec-title' }, title),
            h('span', { className: 'sm-count' }, String(list.length)),
            where ? h('span', { className: 'sm-sec-where' }, where) : null),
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
                  list.map(function (s) {
                    const hard = (s.issues || []).filter(function (i) { return i.hard; });
                    const soft = (s.issues || []).filter(function (i) { return !i.hard; });
                    return h('div', {
                      key: dir + '-' + s.name,
                      className: 'sm-card',
                      style: { alignItems: 'flex-start' },
                      onClick: function () { setSelectedSkill(s); setView('detail'); },
                    },
                      h('div', { className: 'sm-card-main' },
                        h('div', { className: 'sm-name' }, s.skillName || s.name,
                          s.skillName && s.skillName !== s.name ? h('span', { className: 'sm-name-dir' }, '目录 ' + s.name) : null),
                        h('div', { className: 'sm-desc' }, s.description || '（无描述）'),
                        h('div', { className: 'sm-chips-row' },
                          hard.length
                            ? h('span', { className: 'sm-chip sm-chip-error', title: hard.map(function (i) { return i.message; }).join('\n') }, h(IcWarn), '宿主未识别 · ' + hard[0].message.replace(/，.*$/, ''))
                            : null,
                          !hard.length && soft.length
                            ? h('span', { className: 'sm-chip sm-chip-warn', title: soft.map(function (i) { return i.message; }).join('\n') }, h(IcInfo), soft[0].message)
                            : null,
                          s.frontmatter && s.frontmatter.modelInvocable === false
                            ? h('span', { className: 'sm-chip sm-chip-idle', title: 'disable-model-invocation: true' }, '模型不可调用')
                            : null,
                          s.format === 'bundle' ? h(FileSummaryChips, { files: s.files }) : h('span', { className: 'sm-chip sm-chip-idle' }, '单文件')),
                        h('div', { style: { marginTop: '6px' } }, h('span', { className: 'sm-path' }, s.displayPath))),
                      h('button', {
                        className: 'sm-del',
                        title: '删除技能', 'aria-label': '删除技能 ' + s.name,
                        onClick: function (e) { e.stopPropagation(); setPendingDelete({ dir: dir, name: s.name }); },
                      }, h(IcTrash), h('span', { className: 'sm-del-text' }, '删除')),
                      h('span', { style: { paddingTop: '4px', display: 'flex' } }, h(IcChevron)));
                  })));
      };

      // ── 工作台（查看 = 创建，同一页面） ──
      if (view === 'detail' && selectedSkill) {
        return h(SkillWorkbench, {
          key: selectedSkill.directory + '/' + selectedSkill.name,
          mode: 'edit',
          skill: selectedSkill,
          toast: toast,
          onToast: showToast,
          onSkillChanged: handleSkillChanged,
          pendingDelete: pendingDelete,
          onBack: function () { setView('list'); setPendingDelete(null); },
          onRequestDelete: function () { setPendingDelete({ dir: selectedSkill.directory, name: selectedSkill.name }); },
          onCancelDelete: function () { setPendingDelete(null); },
          onConfirmDelete: function () {
            const pd = pendingDelete || { dir: selectedSkill.directory, name: selectedSkill.name };
            setPendingDelete(null);
            handleDelete(pd.dir, pd.name);
          },
        });
      }
      if (view === 'create') {
        return h(SkillWorkbench, {
          key: 'create',
          mode: 'create',
          skill: null,
          toast: toast,
          onToast: showToast,
          onSkillChanged: handleSkillChanged,
          onBack: function () { setView('list'); },
          onCreated: handleCreated,
        });
      }
      if (view === 'import') {
        return h(ImportView, {
          toast: toast,
          onBack: function () { setView('list'); },
          onDone: function () { setView('list'); refresh(); },
          onToast: showToast,
        });
      }

      // ── 列表页 ──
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
        renderSection('DSH 技能', dshSkills, 'dsh', '点击右上角「创建技能」或「导入」', '$DSH_HOME/skills'),
        renderSection('Agent 技能', agentSkills, 'agent', null, '~/.agents/skills'),
        pendingDelete
          ? h('div', { className: 'sm-confirm' },
              h('div', { className: 'sm-confirm-main' },
                h('div', { className: 'sm-confirm-title' }, '删除技能 "' + pendingDelete.name + '"？'),
                h('div', { className: 'sm-confirm-sub' }, '整个技能目录会被删除，此操作不可撤销')),
              h('div', { className: 'sm-danger-actions' },
                h('button', { className: 'sm-btn sm-btn-ghost', onClick: function () { setPendingDelete(null); } }, '取消'),
                h('button', {
                  className: 'sm-btn sm-btn-danger-solid',
                  onClick: function () {
                    const pd = pendingDelete;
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
              }));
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
      probe: '/skill-manager/ping',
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
    const FM_TAB_KEY = 'dsh-float-monitor:tab';
    /** 「历史记录」页的包内 chunk：client.float-history.js（DSH client-modules 约定：
     *  与 client.js 同目录，由 Host 的 chunk 路由下发），首次切到该页时经
     *  require.async 按需加载；引用须写成字面量，供 scripts/validate.js 核对。
     *  注意：chunk 的 URL 只带本文件（入口）的 revision 且为长缓存，只改 chunk 时
     *  浏览器不会重新拉取——改完 chunk 要顺手改一下本文件（如版本注释）让 revision 变化。
     *  chunk 修订：2026-12-30 新增设置页 chunk client.float-settings.js */
    let fmHistoryModule = null;
    let fmHistoryLoading = null;

    /** 加载历史页 chunk；重复调用共用同一次加载。失败抛错，由调用方展示提示。 */
    function fmLoadHistory() {
      if (fmHistoryModule) return Promise.resolve(fmHistoryModule);
      if (!fmHistoryLoading) {
        fmHistoryLoading = Promise.resolve()
          .then(() => require.async('./client.float-history.js'))
          .then((mod) => {
            fmHistoryModule = mod;
            return mod;
          })
          .catch((error) => {
            fmHistoryLoading = null; // 允许重试
            throw error;
          });
      }
      return fmHistoryLoading;
    }

    /** 「设置 → 浮窗资源监控」页的包内 chunk：client.float-settings.js，组件启用时由
     *  registerFloatMonitorUI 加载一次后注册 settings.section 与图标。 */
    const FM_SECTION_ID = 'dsh-overhaul-float-monitor';
    const FM_SETTINGS_NS = 'floatMonitorSettings';
    let fmSettingsModule = null;
    let fmSettingsLoading = null;
    function fmLoadSettings() {
      if (fmSettingsModule) return Promise.resolve(fmSettingsModule);
      if (!fmSettingsLoading) {
        fmSettingsLoading = Promise.resolve()
          .then(() => require.async('./client.float-settings.js'))
          .then((mod) => {
            fmSettingsModule = mod;
            return mod;
          })
          .catch((error) => {
            fmSettingsLoading = null; // 允许重试
            throw error;
          });
      }
      return fmSettingsLoading;
    }

    // Single floating window with two shapes (collapsed capsule ↔ expanded card).
    // Expanding morphs the capsule container in-place; dragging either shape
    // moves the same window and updates the single persisted position.
    const FM_PANEL_W = 300;
    /** 历史记录页要放图表，窗口比实时页宽一些。 */
    const FM_PANEL_W_HISTORY = 440;
    const FM_PANEL_MARGIN = 8;
    /** Morph transition durations (ms); JS fallback timers add a small buffer
     *  so the state machine settles even if transitionend does not fire. */
    const FM_EXPAND_MS = 240;
    const FM_COLLAPSE_MS = 200;
    const FM_LEAVE_MS = 260; // mobile sheet close safety timeout
    /** Collapsed capsule (free-floating): CPU + memory gauges side by side,
     *  plus a third GPU ring while the host reports GPU usage. */
    const FM_CAPSULE_W = 68;
    const FM_CAPSULE_W_GPU = 92; // 3 × 28px gauge + 2 × 4px gap
    const FM_CAPSULE_H = 36;
    /** Docked shapes. Top/bottom edges get a flat strip (gauges in a row);
     *  left/right edges get a slim strip (gauges stacked). Same GPU growth. */
    const FM_DOCK_H = 34; // strip height, top / bottom
    const FM_DOCK_V_W = 36; // strip width, left / right
    /** Whether the host currently reports GPU usage; fmCapsuleSize grows
     *  every capsule shape by one ring in that case. Single-instance UI. */
    let fmHasGpu = false;
    /** Snap zone: dropping the capsule within this distance of an edge
     *  docks it to that edge (nearest edge wins at corners). */
    const FM_DOCK_DIST = 24;
    const FM_EDGES = ['top', 'bottom', 'left', 'right'];

    const fmZh = {
      title: '资源监控',
      cpu: 'CPU',
      memory: '内存',
      swap: '交换分区',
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
      tempMore: '展开其余 {n} 项',
      tempLess: '收起',
      tabLive: '实时',
      tabHistory: '历史记录',
      historyLoadError: '历史记录页加载失败',
      historyRange: '历史时间范围',
      range1h: '1 小时',
      range6h: '6 小时',
      range24h: '24 小时',
      range7d: '7 天',
      avg: '均',
      peak: '峰',
      loadingHistory: '正在读取历史记录…',
      historyError: '历史记录暂不可用',
      noHistory: '这个时间段还没有记录',
      noHistoryHint: '记录从功能开启后开始累积，每分钟归档一次',
      recordingOff: 'Host 未开启历史记录（或缺少 storageDomain 服务）',
      retentionNote: '每分钟归档一次，保留 {days} 天',
      clearHistory: '清空历史记录',
      clearConfirm: '确定清空全部历史记录？此操作不可恢复。',
      clearYes: '清空',
      clearNo: '取消',
      battery: '电池',
      battCharging: '充电中',
      battDischarging: '使用电池',
      battFull: '已充满',
      battNotCharging: '未充电',
      tierLittle: '小核',
      tierBig: '大核',
      tierPrime: '超大核',
    };
    const fmEn = {
      title: 'Resource Monitor',
      cpu: 'CPU',
      memory: 'Memory',
      swap: 'Swap',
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
      tempMore: 'Show {n} more',
      tempLess: 'Show less',
      tabLive: 'Live',
      tabHistory: 'History',
      historyLoadError: 'Failed to load the history page',
      historyRange: 'History time range',
      range1h: '1 h',
      range6h: '6 h',
      range24h: '24 h',
      range7d: '7 d',
      avg: 'avg',
      peak: 'peak',
      loadingHistory: 'Loading history…',
      historyError: 'History unavailable',
      noHistory: 'No records in this range yet',
      noHistoryHint: 'Recording starts once the feature is on; one archive per minute',
      recordingOff: 'History recording is off on the host (or storageDomain is missing)',
      retentionNote: 'One archive per minute, kept for {days} days',
      clearHistory: 'Clear history',
      clearConfirm: 'Clear all history records? This cannot be undone.',
      clearYes: 'Clear',
      clearNo: 'Cancel',
      battery: 'Battery',
      battCharging: 'Charging',
      battDischarging: 'On battery',
      battFull: 'Full',
      battNotCharging: 'Not charging',
      tierLittle: 'Little',
      tierBig: 'Big',
      tierPrime: 'Prime',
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
     *  In RC6 sleep the freq registers read 0 — meaningless, so omit that part.
     *  A backend without a frequency reading shows the model name instead;
     *  GPU memory (adb) and a GPU temperature, when the host reports them, are appended. */
    function fmGpuText(g, tempC) {
      const parts = [Number.isFinite(g.busy) ? `${Math.round(g.busy)}%` : '—'];
      const act = Number.isFinite(g.actMhz) && g.actMhz > 0 ? g.actMhz
        : Number.isFinite(g.curMhz) && g.curMhz > 0 ? g.curMhz : null;
      if (act !== null) {
        parts.push(Number.isFinite(g.maxMhz) ? `${act}/${g.maxMhz} MHz` : `${act} MHz`);
      }
      if (g.name) parts.push(g.name);
      if (Number.isFinite(g.memBytes) && g.memBytes > 0) parts.push(fmFmtBytes(g.memBytes));
      if (Number.isFinite(tempC)) parts.push(`${tempC.toFixed(1)} °C`);
      return parts.join(' · ');
    }

    /** Bytes → "1.2 GB" (binary units). */
    function fmFmtBytes(n) {
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      let v = n;
      let u = 0;
      while (v >= 1024 && u < units.length - 1) {
        v /= 1024;
        u += 1;
      }
      return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[u]}`;
    }

    /** "68% · 9.1 W"（低于 1 W 以 mW 计）：百分比 + 电池功率；功率未知时只有百分比。 */
    function fmBatteryText(b) {
      const parts = [`${Math.round(b.percent)}%`];
      if (Number.isFinite(b.powerW)) {
        parts.push(b.powerW < 1 ? `${Math.round(b.powerW * 1000)} mW` : `${b.powerW.toFixed(1)} W`);
      }
      return parts.join(' · ');
    }

    /** "充电中 · 41.7 °C"：状态与温度作为电量行进度条下的小字。 */
    function fmBatterySub(b, t) {
      const status = {
        CHARGING: t('battCharging'),
        DISCHARGING: t('battDischarging'),
        FULL: t('battFull'),
        NOT_CHARGING: t('battNotCharging'),
      }[b.status];
      const parts = [];
      if (status) parts.push(status);
      if (Number.isFinite(b.temperature)) parts.push(`${b.temperature.toFixed(1)} °C`);
      return parts.join(' · ');
    }

    /** Battery bar: calm accent while charging / full, otherwise red ≤ 15%, amber ≤ 30%. */
    function fmBatteryColor(b) {
      if (b.status === 'CHARGING' || b.status === 'FULL') return 'var(--dsw-alias-state-business-primary)';
      if (b.percent <= 15) return 'var(--dsw-alias-state-error-primary)';
      if (b.percent <= 30) return 'var(--dsw-alias-state-warning-primary, #e6a23c)';
      return 'var(--dsw-alias-state-business-primary)';
    }

    /** big.LITTLE cluster name by frequency order (小核 / 大核 / 超大核); unknown tiers show their max clock. */
    function fmTierName(c, t) {
      const names = [t('tierLittle'), t('tierBig'), t('tierPrime')];
      return names[c.tier] ?? (c.maxMhz ? `${c.maxMhz} MHz` : `#${c.tier}`);
    }

    /** "小核 ×4 19% @1.80 GHz · 大核 ×3 4% · …" — one compact line for the frequency clusters. */
    function fmClustersText(clusters, t) {
      return clusters
        .map((c) => `${fmTierName(c, t)} ×${c.cores} ${Math.round(c.busy)}%${c.curMhz ? ` @${(c.curMhz / 1000).toFixed(2)} GHz` : ''}`)
        .join(' · ');
    }

    /** Row-head value for the temperature block: say which reading it is. */
    function fmTempHead(temp, t) {
      if (Number.isFinite(temp?.cpu)) return `${t('cpu')} ${fmFmtTemp(temp.cpu)}`;
      if (Number.isFinite(temp?.max)) return `${t('tempMax')} ${fmFmtTemp(temp.max)}`;
      return '—';
    }

    /** Collapsed temperature list: at most this many rows until the user expands. */
    const FM_TEMP_MAX = 3;

    /** Every sensor the host reports, one per line. The headline sensor is
     *  already in the row head; per-core readings collapse into a single
     *  min–max line so a 32-core box does not turn into 32 rows; sensors the
     *  host already merged into a group (min + count) print as a min–max range.
     *  More than FM_TEMP_MAX rows collapse behind a toggle; on devices that
     *  report a battery temperature it stays visible while collapsed. */
    function FmTempList({ temp, t }) {
      const [open, setOpen] = useState(false);
      const cores = [];
      const clusters = [];
      const items = [];
      const range = (s) => (s.min < s.value ? `${s.min.toFixed(1)}–${s.value.toFixed(1)} °C` : fmFmtTemp(s.value));
      for (const s of temp?.sensors ?? []) {
        if (s.headline) continue;
        if (s.kind === 'cpu_core') cores.push(s);
        else if (s.kind === 'cpu_cluster' && s.count >= 2 && Number.isFinite(s.min)) clusters.push([s.label, range(s), s.kind]);
        else if (s.count >= 2 && Number.isFinite(s.min)) items.push([s.label, range(s), s.kind]);
        else items.push([s.label, fmFmtTemp(s.value), s.kind]);
      }
      const head = [];
      if (cores.length >= 3) {
        const nums = cores.map((s) => Number(/(\d+)\s*$/.exec(s.label)?.[1]));
        const vals = cores.map((s) => s.value);
        const span = nums.every(Number.isFinite) ? `${Math.min(...nums)}–${Math.max(...nums)}` : `×${cores.length}`;
        head.push([`${t('core')} ${span}`, `${Math.round(Math.min(...vals))}–${Math.round(Math.max(...vals))} °C`, 'cpu_core']);
      } else {
        head.push(...cores.map((s) => [s.label.replace(/^core\s+/i, `${t('core')} `), fmFmtTemp(s.value), s.kind]));
      }
      const all = [...head, ...clusters, ...items];

      // Collapsed view: the battery row plus the first rows up to FM_TEMP_MAX, in list order.
      const battery = all.findIndex(([, , kind]) => kind === 'battery');
      let visible = all;
      if (all.length > FM_TEMP_MAX) {
        let kept = 0;
        const slots = FM_TEMP_MAX - (battery >= 0 ? 1 : 0);
        visible = all.filter((_, i) => {
          if (i === battery) return true;
          if (kept < slots) {
            kept += 1;
            return true;
          }
          return false;
        });
      }
      const rows = open ? all : visible;
      return h('div', { className: 'fmon-temp-list' },
        rows.map(([name, value]) =>
          h('div', { className: 'fmon-temp-item', key: name },
            h('span', { className: 'fmon-temp-name', title: name }, name),
            h('span', { className: 'fmon-temp-val' }, value))),
        all.length > visible.length
          ? h('button', {
              type: 'button',
              className: 'fmon-temp-more',
              'aria-expanded': open,
              onClick: () => setOpen((v) => !v),
            }, open ? t('tempLess') : t('tempMore').replace('{n}', String(all.length - visible.length)))
          : null);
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
      const w = fmHasGpu ? FM_CAPSULE_W_GPU : FM_CAPSULE_W;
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

    /** Expanded window width for the active tab (history is wider for charts). */
    function fmPanelWidth(tab) {
      const b = fmBounds();
      const want = tab === 'history' ? FM_PANEL_W_HISTORY : FM_PANEL_W;
      return Math.max(200, Math.min(want, b.right - b.left - FM_PANEL_MARGIN * 2));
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
    /** GPU icon: a graphics card — fan on the left, heatsink fins on the right. */
    const FmIcGpu = () => h('svg', { viewBox: '0 0 24 24', width: '11', height: '11', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true },
      h('rect', { x: '2', y: '6', width: '20', height: '12', rx: '2' }),
      h('circle', { cx: '9', cy: '12', r: '3.5' }),
      h('path', { d: 'M16 9.5v5M19.5 9.5v5' }),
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
        kind === 'cpu' ? h(FmIcCpu) : kind === 'gpu' ? h(FmIcGpu) : h(FmIcMem),
      );
    }

    /**
     * 历史记录页：chunk 按需加载。加载中 / 失败时在页内提示；成功后渲染
     * chunk 导出的 FmHistoryPanel。
     */
    function FmHistorySlot({ t, stale }) {
      const [mod, setMod] = useState(fmHistoryModule);
      const [failed, setFailed] = useState(false);
      const [attempt, setAttempt] = useState(0);
      useEffect(() => {
        let alive = true;
        setFailed(false);
        fmLoadHistory()
          .then((m) => { if (alive) setMod(m); })
          .catch((error) => {
            console.warn('[dsh-overhaul] float-monitor 历史页 chunk 加载失败:', error);
            if (alive) setFailed(true);
          });
        return () => { alive = false; };
      }, [attempt]);
      if (mod?.FmHistoryPanel) return h(mod.FmHistoryPanel, { t, stale });
      if (failed) {
        return h('div', { className: 'fmon-empty' },
          t('historyLoadError'),
          h('div', null,
            h('button', { type: 'button', className: 'fmon-collapse', 'aria-label': '↻', onClick: () => setAttempt((n) => n + 1) }, '↻')));
      }
      return h('div', { className: 'fmon-empty' }, t('loadingHistory'));
    }

    /** Expanded resource detail contents, shared by desktop morph card and mobile sheet:
     *  head with 「实时 / 历史记录」tabs, then the active tab's body. */
    function FmPanelBody({ sample, history, t, mobile, stale, onCollapse, drag, tab, onTab }) {
      const s = sample;
      // opts.color overrides the bar colour; opts.sub is a small line under
      // the bar (the CPU frequency clusters).
      const row = (label, value, pct, opts) => h('div', { className: 'fmon-row' },
        h('div', { className: 'fmon-row-head' },
          h('span', { className: 'fmon-row-label' }, label),
          h('span', { className: 'fmon-row-value' }, value),
        ),
        pct === undefined || pct === null || !Number.isFinite(pct)
          ? null
          : h('span', { className: 'fmon-row-bar' },
            h('span', {
              className: 'fmon-row-bar-fill',
              style: { width: `${Math.max(0, Math.min(100, pct))}%`, background: opts?.color ?? fmBarColor(pct) },
            })),
        opts?.sub ?? null,
      );
      return h('div', { className: 'fmon-panel-inner' },
        h('div', { className: 'fmon-panel-head', ...(mobile ? {} : drag) },
          h('span', { className: 'fmon-panel-title' }, t('title')),
          stale ? h('span', { className: 'fmon-stale' }, t('stale')) : null,
          // 「实时 / 历史记录」页签。按钮所在区域不触发拖动（见 beginDrag）。
          h('div', { className: 'fmon-tabs', role: 'tablist' },
            [['live', t('tabLive')], ['history', t('tabHistory')]].map(([id, label]) =>
              h('button', {
                key: id,
                type: 'button',
                role: 'tab',
                'aria-selected': tab === id,
                className: `fmon-tab${tab === id ? ' fmon-tab-on' : ''}`,
                onClick: () => onTab(id),
              }, label))),
          // Desktop keeps an explicit × ; the mobile sheet closes by tapping
          // the backdrop instead, so no button is rendered there.
          mobile ? null : h('button', {
            type: 'button',
            className: 'fmon-collapse',
            'aria-label': t('collapse'),
            onClick: onCollapse,
          }, '×'),
        ),
        tab === 'history'
          ? h(FmHistorySlot, { t, stale })
          : h('div', { className: 'fmon-live' },
        h('div', { className: 'fmon-spark' }, h(FmSparkline, { history })),
        s
          ? h('div', { className: 'fmon-rows' },
            row(t('cpu'),
              `${s.cpu === null || s.cpu === undefined ? '—' : `${Math.round(s.cpu)}%`} · ${s.cpuCores ?? '—'} ${t('cores')}`,
              s.cpu,
              {
                // Frequency clusters (big.LITTLE, from the cpuidle backend): one compact line.
                sub: (s.cpuClusters?.length ?? 0) >= 2
                  ? h('div', { className: 'fmon-row-sub' }, fmClustersText(s.cpuClusters, t))
                  : null,
              }),
            row(t('memory'), `${s.mem?.fmtUsed} / ${s.mem?.fmtTotal}`, s.mem?.percent),
            s.swap ? row(t('swap'), `${s.swap.fmtUsed} / ${s.swap.fmtTotal}`, s.swap.percent) : null,
            s.disk ? row(t('disk'), `${s.disk.fmtUsed} / ${s.disk.fmtTotal}`, s.disk.percent) : null,
            // Battery: only when the host has a source (Termux:API on Android phones).
            // Same rhythm as the CPU row: percentage + power on the head line,
            // status + temperature in the small line under the bar.
            s.battery
              ? row(t('battery'), fmBatteryText(s.battery), s.battery.percent, {
                  color: fmBatteryColor(s.battery),
                  sub: fmBatterySub(s.battery, t) ? h('div', { className: 'fmon-row-sub' }, fmBatterySub(s.battery, t)) : null,
                })
              : null,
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
              ? row(t('gpu'), fmGpuText(s.gpu, s.temp?.gpu), s.gpu.busy)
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
              // Android shows the model from getprop; elsewhere hostname · kernel.
              h('span', { className: 'fmon-row-value fmon-row-host' },
                s.device
                  ? `${s.device.name}${s.device.android ? ` · Android ${s.device.android}` : ''}${s.device.soc ? ` · ${s.device.soc}` : ''}`
                  : `${s.hostname} · ${s.platform}`),
            ),
          )
          : h('div', { className: 'fmon-empty' }, t('noData')),
        ),
      );
    }

    function FloatMonitor(props) {
      const t = props.t;
      const [sample, setSample] = useState(null);
      const [history, setHistory] = useState([]);
      // Derived sample values. Declared before every effect below: the
      // clamp effect's deps array reads `hasGpu` during render.
      const hasGpu = !!sample?.gpu;
      fmHasGpu = hasGpu;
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
      // Active panel tab: 'live' (实时) | 'history' (历史记录). Remembered across reloads.
      const [tab, setTab] = useState(() => {
        try {
          const v = localStorage.getItem(FM_TAB_KEY);
          return v === 'history' ? 'history' : 'live';
        } catch {
          return 'live';
        }
      });
      const drag = useRef(null);
      const shellRef = useRef(null);
      const panelInnerRef = useRef(null);
      const tabRef = useRef(tab);
      tabRef.current = tab;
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

      const onTab = useCallback((next) => {
        // Start fetching the history chunk on click so it is in flight during the morph.
        if (next === 'history') void fmLoadHistory().catch(() => {});
        setTab(next);
        try {
          localStorage.setItem(FM_TAB_KEY, next);
        } catch {}
      }, []);

      // Switching tabs while expanded changes the wanted width (history is wider):
      // re-derive the window rect from the capsule position with the new width.
      // The ResizeObserver below then settles the height once the content reflows.
      useLayoutEffect(() => {
        if (narrow || deskPhase !== 'expanded') return;
        const el = shellRef.current;
        const w = fmPanelWidth(tab);
        const h = el?.offsetHeight || panelRectRef.current?.h || 340;
        setPanelRect((prev) => {
          if (!prev || prev.w === w) return prev;
          const next = panelDraggedRef.current
            ? { ...fmClampPanel(prev.x, prev.y, w, h), w, h }
            : fmPanelRectFromCapsule(posRef.current, w, h);
          panelRectRef.current = next;
          return next;
        });
      }, [tab, narrow, deskPhase]);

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
            const w = fmPanelWidth(tabRef.current);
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
      // the GPU gauge appears/disappears and reshapes the capsule):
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
      }, [hasGpu]);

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
        if (e.target?.closest?.('button, a, input, textarea, select, .fmon-tabs')) return;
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
          const targetW = fmPanelWidth(tabRef.current);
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
          const targetW = fmPanelWidth(tabRef.current);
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
                tab,
                onTab,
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
                hasGpu
                  ? h(FmGauge, {
                      kind: 'gpu',
                      pct: sample.gpu.busy,
                      label: t('gpu'),
                      text: fmGpuText(sample.gpu),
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
                  tab,
                  onTab,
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
/* 「实时 / 历史记录」页签（分段控件） */
.fmon-tabs{display:flex;gap:2px;padding:2px;border-radius:8px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-2) 70%, transparent);flex:none}
.fmon-tab{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;font-weight:500;padding:1px 8px;border-radius:6px;cursor:pointer;white-space:nowrap;line-height:16px}
.fmon-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.fmon-tab-on{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel)}
.fmon-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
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
.fmon-temp-more{margin-top:2px;padding:0;border:none;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:10px;line-height:14px;cursor:pointer;text-align:left}
.fmon-temp-more:hover{color:var(--dsw-alias-label-primary)}
.fmon-temp-more:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;border-radius:4px}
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

    /** 注册浮窗资源监控 UI：词典 + shell.overlay 胶囊浮窗 + 「设置 → 浮窗资源监控」页。返回卸载函数。 */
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
        // 设置页：组件启用时加载 chunk，再注册 settings.section（排在「金额预估」13 与「插件」15 之间）与图标。
        const offSettings = ctx.effect(() => {
          let alive = true;
          const offs = [];
          void fmLoadSettings()
            .then((mod) => {
              if (!alive) return;
              const ts = ctx.locale.bind(FM_SETTINGS_NS);
              offs.push(ctx.locale.register(FM_SETTINGS_NS, mod.locale));
              offs.push(ctx.slots.inject('settings.section', () => ctx.slots.register({
                name: 'settings.section',
                id: FM_SECTION_ID,
                order: 14,
                locale: FM_SETTINGS_NS,
                label: () => ts('navTitle'),
                inject: () => ({ t: ts }),
              }, mod.Section)));
              offs.push(ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
                name: 'settings.section.icon',
                id: FM_SECTION_ID,
                locale: FM_SETTINGS_NS,
              }, mod.NavIcon)));
            })
            .catch((error) => console.warn('[dsh-overhaul] client.float-settings.js 加载失败:', error));
          return () => {
            alive = false;
            while (offs.length) {
              const off = offs.pop();
              try { off(); } catch (error) { console.warn('[dsh-overhaul] float-monitor 设置页卸载失败:', error); }
            }
          };
        }, 'dsh-overhaul: float-monitor settings section');
        return function () { offSettings(); offSlot(); offLocale(); };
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
    // Section 3: GlobalPrompt（设置 → 全局提示词：编辑全局 AGENTS.md）
    // ================================================================

    globalPrompt: defineFeature('globalPrompt', function () {
    const GP_API = '/api/global-prompt/agents-md';
    const NS = 'globalPrompt';
    const SECTION_ID = 'dsh-overhaul-global-prompt';

    const gpZh = {
      navTitle: '全局提示词',
      title: '全局提示词',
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
      save: '保存',
      saving: '保存中…',
      shortcutHint: 'Ctrl/⌘ + S 保存',
      editorLabel: '全局指令 AGENTS.md 内容',
      effectHint: '只在点击「保存」时写入，不会自动保存。保存后对新会话立即生效；已打开的会话会在下一次读写文件后刷新。',
    };
    const gpEn = {
      navTitle: 'Global Prompt',
      title: 'Global Prompt',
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

    const GP_CSS = `
 .ohgp-section{display:flex;flex-direction:column;gap:24px;width:100%;min-width:0;max-width:760px;padding:8px 0;color:var(--dsw-alias-label-primary)}
 .ohgp-title{margin:0;font-size:18px;line-height:28px;font-weight:500}
 .ohgp-intro{margin:0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-tertiary)}
 .ohgp-card{display:flex;flex-direction:column;gap:12px;min-width:0;padding:14px 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}
 .ohgp-meta{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
 .ohgp-meta code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-primary)}
 .ohgp-warn{color:var(--dsw-alias-state-warn-label)}
 .ohgp-editor{box-sizing:border-box;width:100%;min-height:320px;max-height:60vh;resize:vertical;padding:10px 12px;border-radius:var(--dsw-radius-md,8px);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;tab-size:2}
 .ohgp-editor:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
 .ohgp-foot{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap}
 .ohgp-status{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
 .ohgp-status[data-dirty]{color:var(--dsw-alias-state-warn-label)}
 .ohgp-status[data-saved]{color:var(--dsw-alias-state-success-primary)}
 .ohgp-status[data-error]{color:var(--dsw-alias-state-error-primary)}
 .ohgp-actions{display:flex;gap:8px;margin-left:auto}
 .ohgp-btn{padding:5px 14px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
 @media(hover:hover){.ohgp-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
 .ohgp-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
 .ohgp-btn:disabled{opacity:.5;cursor:default}
 /* 与官方 Button 的 primary 变体同一组 token：深色模式下 primary-fill 是浅色、
    前景随之变深，用 label-on-color 会出现"白字配浅底"而看不见。 */
 .ohgp-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
 @media(hover:hover){.ohgp-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground)}}
 .ohgp-conflict{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,8px);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label)}
.ohgp-conflict-current{color:var(--dsw-alias-label-secondary)}
 .ohgp-conflict-actions{display:flex;gap:8px;flex-wrap:wrap}
 .ohgp-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
 .ohgp-state{padding:24px 0;text-align:center;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
 .ohgp-state-actions{display:flex;justify-content:center;gap:8px;margin-top:10px}
 `;

    /** 注入一次样式；返回清理函数。 */
    function gpInjectStyle() {
      const el = document.createElement('style');
      el.setAttribute('data-dsh-overhaul', 'global-prompt');
      el.textContent = GP_CSS;
      document.head.appendChild(el);
      return function () { el.remove(); };
    }

    // ── 导航图标（settings.section.icon，id 与 section 一致）──────

    function GpNavIcon(props) {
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
    function gpByteLength(text) {
      return new TextEncoder().encode(text).length;
    }

    /** 把 Host 的 revision（"<mtimeMs>-<size>"）讲成人话；解析不了就只说字节数。 */
    function gpDescribeSnapshot(snapshot, t) {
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

    function GlobalPromptSection(props) {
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
          const res = await fetch(GP_API, { cache: 'no-store' });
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
      const draftBytes = draft === null ? 0 : gpByteLength(draft);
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
          const res = await fetch(GP_API, {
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
        body = h('div', { className: 'ohgp-state', role: 'status' }, t('loading'));
      } else if (status === 'error') {
        body = h('div', { className: 'ohgp-state', role: 'alert' },
          t('loadFailed', { error: loadError }),
          h('div', { className: 'ohgp-state-actions' },
            h('button', { type: 'button', className: 'ohgp-btn', onClick: reload }, t('reload'))));
      } else {
        const meta = [];
        if (server.display) {
          meta.push(h('span', { key: 'file' }, t('fileLabel'), ' ', h('code', null, server.display)));
        }
        meta.push(h('span', { key: 'bytes' }, t('bytes', { bytes: draftBytes })));
        if (overBudget) {
          meta.push(h('span', { key: 'budget', className: 'ohgp-warn', role: 'alert' }, t('overBudget', { budget: budget })));
        } else {
          meta.push(h('span', { key: 'budget' }, t('budget', { budget: budget })));
        }
        if (!server.exists) {
          meta.push(h('span', { key: 'missing', className: 'ohgp-warn' }, t('fileMissing')));
        }

        body = h('div', { className: 'ohgp-card' },
          h('div', { className: 'ohgp-meta' }, meta),
          h('textarea', {
            className: 'ohgp-editor',
            value: draft,
            onChange: onChange,
            onKeyDown: onKeyDown,
            spellCheck: false,
            'aria-label': t('editorLabel'),
            readOnly: saving,
          }),
          conflict
            ? h('div', { className: 'ohgp-conflict', role: 'alert' },
                h('div', null, t('conflict')),
                gpDescribeSnapshot(conflict, t)
                  ? h('div', { className: 'ohgp-conflict-current' }, gpDescribeSnapshot(conflict, t))
                  : null,
                h('div', { className: 'ohgp-conflict-actions' },
                  h('button', { type: 'button', className: 'ohgp-btn', disabled: saving, onClick: reload }, t('reload')),
                  h('button', { type: 'button', className: 'ohgp-btn', disabled: saving, onClick: function () { void save(true); } }, t('overwrite'))))
            : null,
          h('div', { className: 'ohgp-foot' },
            h('span', {
              className: 'ohgp-status',
              'data-dirty': statusKind === 'dirty' || undefined,
              'data-saved': statusKind === 'saved' || undefined,
              'data-error': statusKind === 'error' || undefined,
              'aria-live': 'polite',
            }, statusText, dirty && !conflict ? h('span', { className: 'ohgp-shortcut' }, ' · ', t('shortcutHint')) : null),
            h('div', { className: 'ohgp-actions' },
              dirty
                ? h('button', { type: 'button', className: 'ohgp-btn', disabled: saving, onClick: revert }, t('revert'))
                : null,
              h('button', {
                type: 'button',
                className: 'ohgp-btn ohgp-btn-primary',
                // 冲突时主按钮停用：覆盖或放弃只能在冲突提示里二选一。
                disabled: saving || !dirty || !!conflict,
                onClick: function () { void save(false); },
              }, saving ? t('saving') : t('save')))));
      }

      return h('div', { className: 'ohgp-section' },
        h('h2', { className: 'ohgp-title' }, t('title')),
        h('p', { className: 'ohgp-intro' }, t('intro')),
        body,
        status === 'ready' ? h('p', { className: 'ohgp-hint' }, t('effectHint')) : null,
      );
    }

    // ── 注册 + 探测 ─────────────────────────────────────────────

    /** 注册「全局提示词」设置页。返回卸载函数（同步）。 */
    function registerGlobalPromptUI(ctx) {
      const disposes = [];
      const keep = function (fn, label) {
        try {
          const off = ctx.effect(fn, label);
          if (typeof off === 'function') disposes.push(off);
          else if (off && typeof off.dispose === 'function') disposes.push(function () { off.dispose(); });
        } catch (error) {
          console.warn('[dsh-overhaul] global-prompt effect 注册失败:', label, error);
        }
      };

      const t = ctx.locale.bind(NS);

      keep(function () { return ctx.locale.register(NS, { zh: gpZh, en: gpEn }); },
        'dsh-overhaul: global-prompt dictionaries');
      disposes.push(gpInjectStyle());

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
          }, GlobalPromptSection);
        });
      }, 'dsh-overhaul: global-prompt settings section');

      keep(function () {
        return ctx.slots.inject('settings.section.icon', function () {
          return ctx.slots.register({
            name: 'settings.section.icon',
            id: SECTION_ID,
            locale: NS,
          }, GpNavIcon);
        });
      }, 'dsh-overhaul: global-prompt settings icon');

      return function () {
        while (disposes.length) {
          const off = disposes.pop();
          try { off(); } catch (error) { console.warn('[dsh-overhaul] global-prompt 卸载失败:', error); }
        }
      };
    }

    return {
      probe: GP_API,
      register: registerGlobalPromptUI,
    };
    }), // ← globalPrompt

    // ══════════════════════════════════════════════════════════════
    // Section 3.5: Cost Estimate（金额预估）
    // ──────────────────────────────────────────────────────────────
    // 两件事：
    //   1) 设置导航加「金额预估」页：按模型填单价（每百万 token），
    //      存到 Host 的 $DSH_HOME/dsh-overhaul/model-pricing.json；
    //   2) 监视宿主用量弹窗（data-turn-usage-details / data-session-stats-usage），
    //      解析其中的 token 数字与「提供方 / 模型」，匹配单价后在同一张
    //      dl 里追加「预估金额」四行：缓存 / 输入 / 输出 / 总量。
    // 没填单价（或没匹配到规则）时什么都不注入，与原生界面无异。
    // ================================================================

    costEstimate: defineFeature('costEstimate', function () {
    const CE_API = '/api/cost-estimate/pricing';
    const NS = 'costEstimate';
    const SECTION_ID = 'dsh-overhaul-cost-estimate';
    /** 宿主两个用量弹窗的 dl 都带稳定 data 属性（源码 TurnUsagePanel / StatsPills）。 */
    const COST_SELECTOR = '[data-turn-usage-details],[data-session-stats-usage]';
    const PRICING_POLL_MS = 60000;

    const ceZh = {
      navTitle: '金额预估',
      title: '金额预估',
      intro: '给下面列出的模型填上单价（每 100 万 token），消息的「本轮用量」和会话的「Token 用量」弹窗就会追加预估金额（缓存 / 输入 / 输出 / 总量）。没填单价的模型不显示金额。',
      priceInput: '输入',
      priceCacheRead: '缓存读取',
      priceCacheWrite: '缓存写入（选填）',
      priceOutput: '输出',
      defaultLabel: '会话窗口默认',
      defaultHint: '整个会话的「Token 用量」窗口不显示模型，用这里选中的模型估算。',
      basePrice: '基础',
      addPeriod: '添加时段',
      periodName: '时段名称',
      periodNamePlaceholder: '时段名，如 高峰',
      removePeriod: '删除时段（该时段下填的单价会一并删除）',
      rangeFrom: '开始',
      rangeTo: '结束',
      removeRange: '删除这个区间',
      crossMidnight: '跨午夜',
      crossMidnightHint: '结束早于开始，表示跨过零点（如 23:00–07:00）',
      periodOverlap: '同时段的区间互相重叠，请调整；重叠时按列表顺序取先命中的时段。',
      fallsBackToBase: '留空则沿用基础价 {value}',
      invalidPeriodId: '有时段的 id 不合法（只能用字母、数字、- 和 _）。',
      duplicatePeriod: '时段「{name}」的 id 与另一个时段重复。',
      invalidPeriodProvider: '时段「{name}」没有绑定有效的提供方。',
      invalidPeriodName: '有时段没填名称。',
      invalidRange: '时段「{name}」的时间范围不是有效的 HH:MM。',
      emptyRange: '时段「{name}」有个区间的开始与结束相同。',
      noRanges: '时段「{name}」至少要有一个时间区间。',
      pillTitle: '本会话预估金额 {value}：每条消息按各自模型的单价（按发出时刻的时段价）计算后相加，没填单价的模型按 0 计；不是账单',
      emptyCatalog: '当前没有可用的模型目录（DSH 未注册任何 provider）。已保存的单价仍会显示在下方。',
      noPrices: '还没有填写任何单价。',
      customTitle: '其它已保存单价',
      invalidPrice: '「{name}」的单价不是合法的非负数字。',
      loading: '正在读取单价配置…',
      loadFailed: '读取失败：{error}',
      unsaved: '有未保存的修改',
      inSync: '与文件一致',
      saved: '已保存',
      saveFailed: '保存失败：{error}',
      conflict: '单价文件在编辑期间被外部修改，为避免静默覆盖，本次未保存。',
      conflictCurrent: '磁盘上的文件现在是 {bytes} 字节，修改于 {time}。',
      reload: '重新加载',
      reloadConfirm: '重新加载会丢弃当前未保存的修改，是否继续？',
      overwrite: '仍要保存（覆盖外部修改）',
      revert: '撤销修改',
      save: '保存',
      saving: '保存中…',
      shortcutHint: 'Ctrl/⌘ + S 保存',
      estimateHint: '单价均为每 100 万 token 的金额；未填写的单价按 0 计算，「缓存写入」未填时按「输入」单价计算。金额是本地估算，不是账单。整行留空的模型不会保存。输入框不响应滚轮，请直接键入数字。',
      periodHint: '峰谷：同一提供方的模型共用一组时段（如 高峰 07:00–23:00、谷时 23:00–07:00，结束早于开始即跨午夜）。给模型切到时段页签填差异价，留空的项沿用基础价。弹窗按该条消息发出的时刻判定落在哪个时段。',
      effectHint: '保存后对新打开的用量弹窗立即生效；已经打开的弹窗关掉再打开即可刷新。',
      dialogSection: '预估金额',
      dlgCache: '缓存',
      dlgInput: '输入',
      dlgOutput: '输出',
      dlgTotal: '总量',
    };
    const ceEn = {
      navTitle: 'Cost Estimate',
      title: 'Cost Estimate',
      intro: 'Fill in per-1M-token prices for the models listed below, and the Turn usage and session Token usage dialogs gain estimated cost rows (cache / input / output / total). Models without prices show nothing.',
      priceInput: 'Input',
      priceCacheRead: 'Cache read',
      priceCacheWrite: 'Cache write (optional)',
      priceOutput: 'Output',
      defaultLabel: 'Session dialog default',
      defaultHint: 'The session Token usage dialog shows no model; the model selected here estimates it.',
      basePrice: 'Base',
      addPeriod: 'Add period',
      periodName: 'Period name',
      periodNamePlaceholder: 'Period name, e.g. Peak',
      removePeriod: 'Remove period (prices entered under it are removed too)',
      rangeFrom: 'Start',
      rangeTo: 'End',
      removeRange: 'Remove this range',
      crossMidnight: 'crosses midnight',
      crossMidnightHint: 'End before start means the range wraps past midnight (e.g. 23:00–07:00)',
      periodOverlap: 'Ranges of periods overlap; adjust them. When overlapping, the first matching period in list order wins.',
      fallsBackToBase: 'Leave empty to use the base price {value}',
      invalidPeriodId: 'A period id is invalid (letters, digits, - and _ only).',
      duplicatePeriod: 'Period "{name}" has the same id as another period.',
      invalidPeriodProvider: 'Period "{name}" is not bound to a valid provider.',
      invalidPeriodName: 'A period has no name.',
      invalidRange: 'Period "{name}" has a range that is not a valid HH:MM.',
      emptyRange: 'Period "{name}" has a range whose start equals its end.',
      noRanges: 'Period "{name}" needs at least one time range.',
      pillTitle: 'Estimated cost of this session: {value} — each message priced by its own model at the period in force when it was sent, unpriced models count as 0; an estimate, not a bill',
      emptyCatalog: 'No model catalog is available (DSH has no registered provider). Saved prices are still listed below.',
      noPrices: 'No prices saved yet.',
      customTitle: 'Other saved prices',
      invalidPrice: 'The price of "{name}" is not a valid non-negative number.',
      loading: 'Loading prices…',
      loadFailed: 'Failed to load: {error}',
      unsaved: 'Unsaved changes',
      inSync: 'In sync with the file',
      saved: 'Saved',
      saveFailed: 'Save failed: {error}',
      conflict: 'The price file was modified elsewhere while you were editing. Nothing was saved to avoid a silent overwrite.',
      conflictCurrent: 'The file on disk is now {bytes} bytes, modified at {time}.',
      reload: 'Reload',
      reloadConfirm: 'Reloading discards your unsaved changes. Continue?',
      overwrite: 'Save anyway (overwrite external changes)',
      revert: 'Discard changes',
      save: 'Save',
      saving: 'Saving…',
      shortcutHint: 'Ctrl/⌘ + S to save',
      estimateHint: 'All prices are per 1M tokens; empty prices count as 0, and an empty "cache write" price falls back to the input price. Amounts are local estimates, not a bill. Models left entirely empty are not saved. Inputs ignore the mouse wheel; type the number directly.',
      periodHint: 'Peak / off-peak: models of one provider share a set of periods (e.g. Peak 07:00–23:00, Off-peak 23:00–07:00; an end before the start wraps past midnight). Switch a model to a period tab to enter differing prices; empty fields use the base price. The dialog picks the period by the time the message was sent.',
      effectHint: 'Savings apply to newly opened usage dialogs immediately; close and reopen one to refresh.',
      dialogSection: 'Estimated cost',
      dlgCache: 'Cache',
      dlgInput: 'Input',
      dlgOutput: 'Output',
      dlgTotal: 'Total',
    };

    /** 跨页面切换保留的草稿；data === null 表示没有未保存修改。 */
    const draftBox = { data: null, baseRevision: null };
    /** 弹窗注入共用的单价缓存；设置页保存成功后同步更新。 */
    const pricingBox = { data: null, revision: null };

    /** 四个单价字段（引擎与设置页共用）。 */
    const CE_PRICE_KEYS = ['input', 'cacheRead', 'cacheWrite', 'output'];

    /** 读取一份价格数据里的安全副本：{ prices, defaultKey }。 */
    function normalizeData(data) {
      const source = data && typeof data === 'object' ? data : {};
      const prices = {};
      const raw = source.prices && typeof source.prices === 'object' && !Array.isArray(source.prices) ? source.prices : {};
      for (const key of Object.keys(raw)) {
        const entry = raw[key];
        if (!entry || typeof entry !== 'object') continue;
        // 槽位：base + 各时段 id；每个槽位是一组价格。
        const clean = {};
        for (const slot of Object.keys(entry)) {
          const group = entry[slot];
          if (!group || typeof group !== 'object') continue;
          const g = {};
          for (const field of CE_PRICE_KEYS) {
            if (typeof group[field] === 'number' && Number.isFinite(group[field]) && group[field] >= 0) g[field] = group[field];
          }
          if (Object.keys(g).length > 0) clean[slot] = g;
        }
        if (Object.keys(clean).length > 0) prices[key] = clean;
      }
      const periods = [];
      const rawPeriods = Array.isArray(source.periods) ? source.periods : [];
      const seen = new Set();
      for (const p of rawPeriods) {
        if (!p || typeof p.id !== 'string' || seen.has(p.id)) continue;
        if (typeof p.provider !== 'string' || !p.provider) continue;
        const ranges = [];
        for (const r of (Array.isArray(p.ranges) ? p.ranges : [])) {
          if (!r || !/^\d{2}:\d{2}$/.test(r.from) || !/^\d{2}:\d{2}$/.test(r.to) || r.from === r.to) continue;
          ranges.push({ from: r.from, to: r.to });
        }
        if (ranges.length === 0) continue;
        seen.add(p.id);
        periods.push({ id: p.id, provider: p.provider, name: typeof p.name === 'string' && p.name ? p.name : p.id, ranges: ranges });
      }
      const defaultKey = typeof source.defaultKey === 'string' && Object.prototype.hasOwnProperty.call(prices, source.defaultKey) ? source.defaultKey : null;
      return { prices: prices, periods: periods, defaultKey: defaultKey };
    }

    /** "HH:MM" → 当日分钟数。 */
    function hhmmToMinutes(text) {
      const m = /^(\d{2}):(\d{2})$/.exec(text);
      return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
    }

    /**
     * 当前时刻落在该 provider 的哪个时段；没有时段或不落任何区间返回 null。
     * 区间 [from, to)：to 可早于 from（跨午夜，如 23:00–07:00 = 两段 [23:00,24:00) ∪ [00:00,07:00)）。
     */
    function activePeriod(periods, provider, hhmm) {
      const mins = hhmmToMinutes(hhmm);
      if (!Number.isFinite(mins)) return null;
      for (const p of periods) {
        if (p.provider !== provider) continue;
        for (const r of p.ranges) {
          const a = hhmmToMinutes(r.from);
          const b = hhmmToMinutes(r.to);
          const hit = a < b ? mins >= a && mins < b : mins >= a || mins < b;
          if (hit) return p;
        }
      }
      return null;
    }

    /**
     * 某条 route 在某时刻生效的单价：时段槽覆盖 base（字段级合并）。
     * prices[key] 不存在返回 null；base 与时段槽都空也返回 null。
     */
    function resolveEntry(prices, periods, key, hhmm) {
      const entry = prices && prices[key];
      if (!entry) return null;
      const merged = Object.assign({}, entry.base || {});
      const slash = key.indexOf('/');
      const provider = slash > 0 ? key.slice(0, slash) : '';
      const period = activePeriod(periods, provider, hhmm);
      if (period && entry[period.id]) Object.assign(merged, entry[period.id]);
      return Object.keys(merged).length > 0 ? merged : null;
    }
    /** 稳定序列化（键排序），供 dirty 比较；避免目录顺序与文件顺序不同造成假阳性。 */
    function stableStringify(value) {
      if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
      if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(function (k) { return JSON.stringify(k) + ':' + stableStringify(value[k]); }).join(',') + '}';
      }
      return JSON.stringify(value);
    }

    // ── 金额引擎 ────────────────────────────────────────────────

    /** 「1,029 tok / Tok 1.029 / Jeton 1 029 / 1.029-Token / 1 029 ток」这类纯数字读数
     *  （允许千分位分隔符、连字符与各语言 locale 的 tok 前后缀词）。 */
    const BUCKET_RE = /^\s*(?:tok(?:en)?s?|jetons?|ток)?[\s\d.,'\u00A0\u202F\u066C-]+(?:tok(?:en)?s?|jetons?|ток)?\s*$/i;

    /** 从 dd 里取整段正文的首个文本节点（输出行可能带「含推理」span，只算主数字）。 */
    function ddMainText(el) {
      const node = el.firstChild && el.firstChild.nodeType === 3 ? el.firstChild : el;
      return (node.textContent || '').trim();
    }

    /**
     * 取弹窗对应消息的发生时刻（"HH:MM"），用于判定峰谷时段。
     *
     * 链路：dl 在 portal 面板里，面板 style 带 `position-anchor: --dsh-stat-xxx`；
     * 用量 pill 根元素 style 带 `anchor-name: --dsh-stat-xxx`；pill 与时间 span 同在
     * 一条 actions 行里（宿主 TurnTailNodeView 把 closing.time 与 usageAction 一起传给
     * MessageIconActions）。时间 span 的文本由 formatMessageClock 生成：当天 "HH:mm"，
     * 更早是 "日期模板 HH:mm"——时分总在末尾、24 小时制零填充，所以取末尾即可，
     * 日期前缀是什么 locale 模板都无所谓。
     *
     * 会话级「Token 用量」弹窗没有单条消息，返回 null → 用当前时刻。
     */
    function messageClockOf(dl) {
      try {
        const pill = pillForDl(dl);
        if (!pill) return null;
        const row = pill.parentElement;
        if (!row) return null;
        const spans = row.querySelectorAll('span');
        for (const span of spans) {
          const text = (span.textContent || '').trim();
          const m = /(\d{2}:\d{2})$/.exec(text);
          // 排除用量 pill 自己的「用量 2.1M tok」等：它们不以 HH:mm 结尾，正则自然不中
          if (m && text.length <= 40) return m[1];
        }
      } catch {
        // 任何 DOM 异常都不该影响金额注入本身
      }
      return null;
    }

    /** 弹窗 dl → 它锚定的 pill 根元素（portal 面板的 position-anchor ↔ pill 的 anchor-name）。 */
    function pillForDl(dl) {
      const panel = dl.closest && dl.closest('[style*="position-anchor"]');
      if (!panel) return null;
      const anchor = /position-anchor\s*:\s*(--[\w-]+)/.exec(panel.getAttribute('style') || '');
      if (!anchor) return null;
      return document.querySelector('[style*="anchor-name: ' + anchor[1] + '"]');
    }

    /**
     * 单条消息弹窗的归属：{ sessionId, turn }。
     * 用量 pill 根元素在宿主消息尾部容器（data-turn-tail = turn 号）内，可以精确
     * 对应到会话成本表里的某一轮；sessionId 取 pill 绑定，缺失时回退当前会话。
     * 两者都拿不到时 turn 为 null（仍可按 sessionId 走模型回退）。
     */
    function dialogOwnerOf(dl) {
      const pill = pillForDl(dl);
      if (!pill) return null;
      let sessionId = pillSession.get(pill);
      if (!sessionId && currentSession) sessionId = currentSession.id;
      if (!sessionId) return null;
      const tail = pill.closest ? pill.closest('[data-turn-tail]') : null;
      const turn = tail ? parseInt(tail.getAttribute('data-turn-tail') || '', 10) : NaN;
      return { sessionId: sessionId, turn: Number.isFinite(turn) ? turn : null };
    }

    /**
     * 弹窗没写「提供方 / 模型」行时的模型回退：该轮发生过 LLM 重试时，宿主
     * deriveTurnTokenUsage 会整体省略 routes（弹窗里没有模型行，DOM 解析不到），
     * 此时按会话成本表里最近一轮用过的模型估（同一会话很少中途换模型），
     * 再退到设置页的「会话窗口默认」。都拿不到 → 空数组（不显示金额）。
     */
    function fallbackRoutes(owner) {
      if (owner && owner.sessionId) {
        const record = sessionCosts.get(owner.sessionId);
        if (record) {
          let last = null;
          for (const tc of record.turns.values()) {
            if (tc.routes.length > 0) last = tc.routes;
          }
          if (last) return last;
        }
      }
      const data = pricingBox.data;
      return data && data.defaultKey ? [data.defaultKey] : [];
    }

    /** 当前本地时刻 "HH:MM"。 */
    function nowClock() {
      const d = new Date();
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }

    function ddNumber(el) {
      const digits = ddMainText(el).replace(/[^\d]/g, '');
      const value = parseInt(digits, 10);
      return Number.isFinite(value) ? value : 0;
    }

    /**
     * 解析用量弹窗的 dl：token 数字行按出现顺序是
     * [未缓存输入, 缓存读取?, 缓存写入?, 输出]（宿主两个组件的固定渲染序），
     * 百分比行（缓存命中）跳过，含「/」的非数字行是「提供方 / 模型」。
     */
    function parseUsageList(dl) {
      const buckets = [];
      let routes = [];
      for (const el of dl.children) {
        if (el.tagName !== 'DD' || el.hasAttribute('data-oh-cost')) continue;
        const text = ddMainText(el);
        if (!text || text.indexOf('%') >= 0) continue;
        if (BUCKET_RE.test(text)) {
          buckets.push(ddNumber(el));
        } else if (routes.length === 0) {
          routes = text.split(/[,，]/).map(function (s) { return s.trim(); })
            .filter(function (s) { return s.indexOf('/') >= 0; });
        }
      }
      // 输入与输出两行必在；解析不出两个以上数字说明结构没渲染完，先不动。
      if (buckets.length < 2) return null;
      const mids = buckets.slice(1, -1);
      return {
        routes: routes,
        buckets: {
          input: buckets[0],
          cacheRead: mids.length > 0 ? mids[0] : 0,
          cacheWrite: mids.length > 1 ? mids[1] : 0,
          output: buckets[buckets.length - 1],
        },
      };
    }

    /**
     * 取某条 route（"provider/model"）在 hhmm 时刻生效的单价；弹窗可能列多条 route，
     * 依次找第一条有价的（宿主 TurnTokenUsage.routes 是本轮用过的全部模型）。
     */
    function priceForRoutes(routes, hhmm) {
      const data = pricingBox.data;
      if (!data || !data.prices) return null;
      for (const route of routes) {
        const entry = resolveEntry(data.prices, data.periods, route, hhmm);
        if (entry) return entry;
      }
      return null;
    }

    /** 会话窗口不显示模型：用用户选的默认模型估算（按给定时刻的时段价）。 */

    /** 单价 → 金额；单价条目至少有一项大于 0 才算「填了」。 */
    function computeCosts(buckets, entry) {
      const filled = [entry.input, entry.cacheRead, entry.cacheWrite, entry.output]
        .some(function (v) { return typeof v === 'number' && v > 0; });
      if (!filled) return null;
      const M = 1e6;
      const cacheWritePrice = typeof entry.cacheWrite === 'number' ? entry.cacheWrite : (entry.input || 0);
      const cache = (buckets.cacheRead / M) * (entry.cacheRead || 0) + (buckets.cacheWrite / M) * cacheWritePrice;
      const input = (buckets.input / M) * (entry.input || 0);
      const output = (buckets.output / M) * (entry.output || 0);
      return { cache: cache, input: input, output: output, total: cache + input + output };
    }

    /** 单条消息弹窗用哪条单价：按 route 精确找（弹窗列了多条 route 时取第一条有价的）。 */
    function pickRule(parsed, hhmm) {
      return parsed.routes.length > 0 ? priceForRoutes(parsed.routes, hhmm) : null;
    }

    function formatMoney(value) {
      if (!(value > 0)) return '0';
      let text;
      if (value >= 1) text = value.toFixed(2);
      else if (value >= 0.01) text = value.toFixed(4);
      else text = value.toFixed(6);
      text = text.replace(/(\.\d{2}\d*?)0+$/, '$1');
      if (text.charAt(text.length - 1) === '.') text = text.slice(0, -1);
      return text;
    }

    // ── 会话金额：从会话事件按轮计算，内存缓存 ───────────────────────
    //
    // 数据源就是宿主渲染「本轮用量」弹窗用的那一条：SessionBinding.eventSource
    // （ObservableSnapshot<SessionEventWindow>）里的 SessionEvent。每轮（turn/start…turn/end）
    // 的 assistant/attempt / assistant/message 事件带 stream，stream 最后一个 usage chunk 是该次
    // 请求的精确四桶；模型在 assistant/message 的 message.source.{provider, model}。
    // 规则照宿主 dsh-token-meter 的 deriveTurnTokenUsage：一个 step 内多次采样只取最后一次；
    // 不同的是我们不做「可证明精确」的严格状态机——拿不到就当 0，不影响其它轮。
    //
    // 缓存：sessionCosts = Map<sessionId, { revision, turns: Map<turn, TurnCost> }>，纯内存，不落盘。
    // DSH 不重启就一直有效；eventSource 的 revision 变了才重算（requestIdleCallback 调度，不占主线程）。
    // 没价的模型按 0 计——汇总 = 各轮之和，换过模型也对。

    /** 一轮的成本记录。 */
    // { turn, time, routes:[key], buckets:{input,cacheRead,cacheWrite,output}, cost:{cache,input,output,total} | null, priced:boolean }

    const sessionCosts = new Map();
    let idleHandle = null;

    /** stream 最后一个 usage chunk。 */
    function lastUsageOf(stream) {
      if (!Array.isArray(stream)) return undefined;
      for (let i = stream.length - 1; i >= 0; i--) {
        const rec = stream[i];
        if (rec && rec.type === 'chunk' && rec.chunk && rec.chunk.type === 'usage' && rec.chunk.usage) return rec.chunk.usage;
      }
      return undefined;
    }

    /**
     * 把一个会话的全部事件按轮聚成 TurnCost[]。
     * 每轮：按 step 聚合，step 结束时用该 step 最后一次 usage 采样 + 该 step 里最后出现的 message.source。
     */
    function costsFromEvents(events, pricing) {
      const turns = new Map(); // turn → { time, attempts:[{key?, usage}] }
      let cur = null; // { turn, step, usage, key, time }
      const commit = function () {
        if (!cur || !cur.usage) { cur = null; return; }
        let t = turns.get(cur.turn);
        if (!t) { t = { time: cur.time, attempts: [] }; turns.set(cur.turn, t); }
        t.attempts.push({ key: cur.key || null, usage: cur.usage, step: cur.step });
        // 同一 step 内被 llm/retry 关闭、已吐出 usage 的失败 attempt 没有 message 可取模型，
        // 但重试走的是同一条 route：等本 step 的 assistant/message 到了，把模型回填给它，
        // 这部分已计费的 token 才不会按 0 算。
        if (cur.key) for (const a of t.attempts) if (a.step === cur.step && !a.key) a.key = cur.key;
        if (!t.time && cur.time) t.time = cur.time;
        cur = null;
      };
      for (const entry of events) {
        if (!entry || entry.type !== 'event') continue;
        const ev = entry.event;
        if (!ev || typeof ev.type !== 'string') continue;
        const d = ev.data || {};
        if (ev.type === 'turn/end') { commit(); continue; }
        if (ev.type === 'step/start') { commit(); cur = { turn: d.turn, step: d.step, usage: undefined, key: null, time: ev.time }; continue; }
        if (ev.type === 'assistant/attempt' || ev.type === 'assistant/message') {
          if (!cur || cur.turn !== d.turn || cur.step !== d.step) { commit(); cur = { turn: d.turn, step: d.step, usage: undefined, key: null, time: ev.time }; }
          const u = ev.type === 'assistant/message' ? (d.usage || lastUsageOf(d.stream)) : lastUsageOf(d.stream);
          if (u) cur.usage = u;
          if (ev.type === 'assistant/message' && d.message && d.message.source) {
            const src = d.message.source;
            if (src && src.provider && src.model) cur.key = src.provider + '/' + src.model;
          }
          // assistant/attempt 是「已关闭、未产出消息」的 attempt（失败 / 被取消 / 流错误）：
          // 到此即结算，否则它的 usage 会被同 step 重试后的 assistant/message 覆盖掉。
          commit();
          continue;
        }
        if (ev.type === 'llm/retry' || ev.type === 'step/end') { commit(); continue; }
      }
      commit();
      const out = new Map();
      for (const [turn, t] of turns) {
        const buckets = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
        const keys = new Set();
        let cost = null;
        for (const a of t.attempts) {
          const u = a.usage || {};
          buckets.input += num(u.inputTokens);
          buckets.cacheRead += num(u.cacheReadTokens);
          buckets.cacheWrite += num(u.cacheWriteTokens);
          buckets.output += num(u.outputTokens);
          if (a.key) keys.add(a.key);
          // 每个 attempt 按它自己的模型计价（attempt 时刻判时段）
          const rule = a.key ? priceForRoutes([a.key], clockOf(t.time)) : null;
          const c = rule ? computeCosts({ input: num(u.inputTokens), cacheRead: num(u.cacheReadTokens), cacheWrite: num(u.cacheWriteTokens), output: num(u.outputTokens) }, rule) : null;
          if (c) cost = cost ? addCost(cost, c) : c;
        }
        const routes = Array.from(keys);
        out.set(turn, { turn: turn, time: t.time, routes: routes, buckets: buckets, cost: cost, priced: cost !== null });
      }
      return out;
    }
    function num(v) { return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0; }
    function addCost(a, b) { return { cache: a.cache + b.cache, input: a.input + b.input, output: a.output + b.output, total: a.total + b.total }; }
    /** 事件毫秒时间戳 → "HH:MM"（本地）。 */
    function clockOf(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return nowClock();
      const d = new Date(ms);
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }

    /** 汇总所有轮的成本（分项 + 总量）；没有可计价的轮 → null。 */
    function totalOfTurns(turns) {
      let total = null;
      for (const tc of turns.values()) if (tc.cost) total = total === null ? tc.cost : addCost(total, tc.cost);
      return total;
    }

    /**
     * 取（或惰性算）某会话的成本表。events 变化时由调用方传 force。
     * pricingBox.data 变化（保存单价 / 时段边界）时所有缓存失效。
     */
    /**
     * 快照里还有流式 live chunk（宿主的 transient entry）→ 本轮输出尚未落定。
     * 每条消息底部的「用量」按钮要等消息完成后才出现，金额跟着同一份数据走：
     * 流式期间一个 usage 都没有，重算纯属白做。宿主 settle 时会替换掉 transient
     * 并带来新 revision，那时自然触发一次真正的计算。
     */
    function hasTransient(entries) {
      if (!Array.isArray(entries)) return false;
      for (const entry of entries) {
        if (entry && entry.type === 'transient') return true;
      }
      return false;
    }

    function sessionCostsOf(sessionId, binding, force) {
      const data = pricingBox.data;
      if (!data) return null;
      const source = binding && binding.eventSource;
      if (!source || typeof source.getSnapshot !== 'function') return null;
      const snap = source.getSnapshot();
      const revision = snap ? snap.revision : null;
      const cached = sessionCosts.get(sessionId);
      if (!force && cached && cached.revision === revision && cached.pricingStamp === pricingStamp) return cached;
      // 流式进行中：保留旧缓存直接返回（不写缓存，revision 也不记录），
      // 流结束后的 publish 自带新 revision，会再来一次并算出最终值。
      if (hasTransient(snap ? snap.entries : null)) return cached || null;
      const turns = costsFromEvents(snap ? snap.entries : [], data);
      const record = { revision: revision, pricingStamp: pricingStamp, turns: turns };
      sessionCosts.set(sessionId, record);
      return record;
    }

    /** 单价变化计数：每次 pricingBox.data 被赋值就 +1，用来让缓存失效。 */
    let pricingStamp = 0;

    /**
     * 后台重算某会话（requestIdleCallback + 最小间隔节流，合并同一会话的多次请求）。
     * 流式期间的重算由 sessionCostsOf 的 transient 检测直接拦下（那时根本没有
     * usage 可算）；这里的 3 秒节流是兜底：流式中的 publish 最多每 3 秒做一次
     * 便宜的 transient 探测，而不是每个 chunk 探测一次，非流式的密集 publish
     * （异常自动重试 / 翻页加载）也被合并。流结束后最迟 3 秒出最终值。
     */
    const COMPUTE_MIN_INTERVAL = 3000;
    let lastComputeAt = 0;
    let throttleHandle = null;
    /** 待算会话 → { binding, done }：多个会话并发请求时各自绑定，flush 互不串号。 */
    const scheduledEntries = new Map();

    function scheduleSession(sessionId, binding, onDone) {
      scheduledEntries.set(sessionId, { binding: binding, done: onDone });
      if (idleHandle !== null || throttleHandle !== null) return;
      const w = typeof window !== 'undefined' ? window : null;
      const arm = function () {
        const run = function () {
          idleHandle = null;
          lastComputeAt = Date.now();
          const entries = Array.from(scheduledEntries);
          scheduledEntries.clear();
          for (const entry of entries) {
            try { sessionCostsOf(entry[0], entry[1].binding, true); } catch (error) { console.warn('[dsh-overhaul] cost-estimate: 会话成本计算失败', error); }
          }
          for (const entry of entries) {
            if (typeof entry[1].done === 'function') entry[1].done();
          }
        };
        if (w && typeof w.requestIdleCallback === 'function') idleHandle = w.requestIdleCallback(run, { timeout: 1000 });
        else idleHandle = setTimeout(run, 0);
      };
      const wait = COMPUTE_MIN_INTERVAL - (Date.now() - lastComputeAt);
      if (wait > 0) throttleHandle = setTimeout(function () { throttleHandle = null; arm(); }, wait);
      else arm();
    }

    function cancelScheduledSessions() {
      scheduledEntries.clear();
      if (throttleHandle !== null) { clearTimeout(throttleHandle); throttleHandle = null; }
      const w = typeof window !== 'undefined' ? window : null;
      if (idleHandle !== null) {
        if (w && typeof w.cancelIdleCallback === 'function') w.cancelIdleCallback(idleHandle); else clearTimeout(idleHandle);
        idleHandle = null;
      }
    }

    // ── 会话总用量 pill（输入框下方，常驻）─────────────────────────
    //
    // 宿主 StatsPills 的「用量」pill：[data-composer-stat="usage"] > Tooltip > button.pill > [icon, span.label]，
    // label 形如「用量 41.2M tok · 缓存命中 97%」（first / second 是裸文本节点，中间一个 span.sep）。
    // 我们在 label 末尾追加一个同款「· 0.12」副读数，不改动宿主自己的节点。
    // 显示条件：当前会话的成本表里有可计价的轮（至少一轮的模型有价）。金额 = 各轮之和。

    const PILL_SELECTOR = '[data-composer-stat="usage"]';
    const PILL_ATTR = 'data-oh-cost-pill';
    /** pill → { sep, span }：注入到 pill 里的两个节点。 */
    const pillMarks = new Map();
    /** pill → 它锚定的会话 id（通过 pill 所在的会话视图解析；解析不到时不注入）。 */
    const pillSession = new Map();
    let pillTimer = null;

    function pillLabel(pill) {
      const button = pill.querySelector('button');
      if (!button) return null;
      // button 的直接子元素是 [icon, label span]；label 内部还嵌着「读数 · 副读数」，
      // 所以只能取直系子元素，不能用 querySelectorAll('span') 取最后一个（那会落到最内层）。
      const spans = button.children;
      let label = null;
      for (const el of spans) if (el.tagName === 'SPAN') label = el;
      return label;
    }

    function syncPill(pill, t) {
      const data = pricingBox.data;
      const label = pillLabel(pill);
      let sessionId = pillSession.get(pill);
      // 还没绑定（dock 锚点尚未挂载 / 会话切换后节点复用）：若已有当前会话就就近绑定
      if (!sessionId && currentSession) { sessionId = currentSession.id; bindPillSession(pill, sessionId); }
      if (!data || !label || !sessionId) { removePillMark(pill); return; }
      const record = sessionCosts.get(sessionId);
      const total = record ? totalOfTurns(record.turns) : null;
      if (!total || !(total.total > 0)) { removePillMark(pill); return; }
      const text = formatMoney(total.total);
      let mark = pillMarks.get(pill);
      if (!mark) {
        const sep = document.createElement('span');
        sep.setAttribute('aria-hidden', 'true');
        sep.setAttribute(PILL_ATTR + '-sep', '');
        sep.className = 'ohce-pill-sep';
        sep.textContent = '·';
        const span = document.createElement('span');
        span.setAttribute(PILL_ATTR, '');
        span.className = 'ohce-pill-cost';
        label.appendChild(sep);
        label.appendChild(span);
        mark = { sep: sep, span: span };
        pillMarks.set(pill, mark);
      }
      mark.span.textContent = text;
      mark.span.title = t('pillTitle', { value: text });
    }

    function removePillMark(pill) {
      const mark = pillMarks.get(pill);
      if (!mark) return;
      if (mark.sep.parentNode) mark.sep.parentNode.removeChild(mark.sep);
      if (mark.span.parentNode) mark.span.parentNode.removeChild(mark.span);
      pillMarks.delete(pill);
    }

    function syncAllPills(t) {
      for (const pill of document.querySelectorAll(PILL_SELECTOR)) syncPill(pill, t);
    }

    /** 会话视图把 pill 和 sessionId 绑起来：由 turnTail slot 组件在挂载时登记（见 bindPillSession）。 */
    function bindPillSession(pill, sessionId) {
      pillSession.set(pill, sessionId);
    }

    function startPillTimer(t) {
      // pill 读数每分钟刷一次是为了跨峰谷时段边界；页面隐藏时刷了也看不见，跳过。
      pillTimer = setInterval(function () { if (document.hidden) return; syncAllPills(t); }, 60 * 1000);
      return function () { clearInterval(pillTimer); pillTimer = null; };
    }

    function disposePills() {
      for (const pill of Array.from(pillMarks.keys())) removePillMark(pill);
      pillMarks.clear();
      pillSession.clear();
      if (pillTimer) { clearInterval(pillTimer); pillTimer = null; }
      cancelScheduledSessions();
    }

    /** 当前（最近挂载的）会话 id 与 binding：dock 锚点挂载时登记，会话切换时随之更新。 */
    let currentSession = null; // { id, binding }

    /** 请求后台重算当前会话（dl 先于成本表出现时调用）。 */
    function requestSessionCompute(t) {
      if (!currentSession) return;
      const id = currentSession.id;
      scheduleSession(id, currentSession.binding, function () { resyncAll(t); });
    }

    /**
     * 挂在 conversation.input.dock（pill 所在的 dock，scope=session）里的不可见锚点。
     * 作用只有一个：拿到 sessionId，把同 dock 的 pill 和会话绑起来、订阅事件源、安排后台计算。
     * 不渲染任何可见内容（display:none 的 span，不占布局）。
     */
    function CeDockAnchor(props) {
      const sessionId = props.sessionId;
      const t = props.t;
      const ref = useRef(null);
      useEffect(function () {
        const host = ref.current;
        if (!sessionId || !host) return undefined;
        const binding = sessionsBinding(sessionId);
        if (!binding) return undefined;
        currentSession = { id: sessionId, binding: binding };
        // 往上找第一个包含「用量」pill 的祖先（宿主 dock 根），把里面的 pill 绑到这个会话
        let scope = host.parentElement;
        while (scope && !scope.querySelector(PILL_SELECTOR) && scope !== document.body) scope = scope.parentElement;
        for (const pill of (scope || document).querySelectorAll(PILL_SELECTOR)) bindPillSession(pill, sessionId);
        // 绑定后立刻刷一次（pill 可能早就渲染了）；成本表算完再刷一次
        syncAllPills(t);
        const run = function () {
          scheduleSession(sessionId, binding, function () { resyncAll(t); });
        };
        run();
        // 事件源变化（新消息 / 异常自动重试 / 分页）→ 重算。subscribe 在 publish 时同步回调，这里只排一次空闲任务。
        let unsubscribe = null;
        try {
          if (binding.eventSource && typeof binding.eventSource.subscribe === 'function') unsubscribe = binding.eventSource.subscribe(run);
        } catch { /* 无订阅能力：只在挂载时算一次 */ }
        // 跨时段边界（峰谷切换）每分钟刷一次 pill；顺带兜底 subscribe 不可用的情况。页面隐藏时跳过。
        const poll = setInterval(function () {
          if (document.hidden) return;
          if (!unsubscribe) run(); else syncAllPills(t);
        }, 60 * 1000);
        return function () {
          if (typeof unsubscribe === 'function') unsubscribe();
          clearInterval(poll);
          if (currentSession && currentSession.id === sessionId) currentSession = null;
        };
      }, [sessionId, t]);
      return h('span', { ref: ref, 'data-oh-ce-anchor': '', style: { display: 'none' } });
    }
    /** sessions 服务：通过 ctx.get('sessions') 惰性取（注入失败时为 null，功能静默关闭）。 */
    let sessionsService = null;
    function sessionsBinding(sessionId) {
      try { return sessionsService ? sessionsService.binding(sessionId) : undefined; } catch { return undefined; }
    }

    // ── 弹窗注入 ────────────────────────────────────────────────

    // dl → { nodes, dds, dts }。用 Map 而不是 WeakMap：卸载时要能遍历并把注进行从 DOM 里摘掉，
    // 避免功能点快速 off→on 时新旧两个 Client 实例并存而双重注入。
    const injected = new Map();
    const pendingLists = new Set();
    const pendingPills = new Set();
    const pendingT = new Map(); // dl / pill → t
    let flushScheduled = false;

    function buildInjected(t) {
      const nodes = [];
      const header = document.createElement('dt');
      header.setAttribute('data-oh-cost', '1');
      header.setAttribute('data-oh-cost-header', '1');
      header.textContent = t('dialogSection');
      nodes.push(header);
      const dds = {};
      const dts = {};
      for (const part of [
        ['cache', t('dlgCache'), false],
        ['input', t('dlgInput'), false],
        ['output', t('dlgOutput'), false],
        ['total', t('dlgTotal'), true],
      ]) {
        const dt = document.createElement('dt');
        dt.setAttribute('data-oh-cost', '1');
        dt.textContent = part[1];
        const dd = document.createElement('dd');
        dd.setAttribute('data-oh-cost', '1');
        if (part[2]) {
          dd.setAttribute('data-oh-cost-total', '1');
        }
        nodes.push(dt, dd);
        dds[part[0]] = dd;
        dts[part[0]] = dt;
      }
      return { nodes: nodes, dds: dds, dts: dts };
    }

    function removeInjected(dl) {
      const state = injected.get(dl);
      if (state) {
        for (const node of state.nodes) {
          if (node.parentNode === dl) node.remove();
        }
        injected.delete(dl);
      }
    }

    /** 注入或刷新一个弹窗的金额行；无规则 / 无单价时清掉旧行。 */
    function syncList(dl, t) {
      if (!dl.isConnected || !pricingBox.data) {
        removeInjected(dl);
        return;
      }
      const parsed = parseUsageList(dl);
      let costs = null;
      if (parsed && dl.hasAttribute('data-session-stats-usage')) {
        // 会话级弹窗：金额 = 各轮之和（每轮按自己的模型计价），来自会话成本表；不用「默认模型 × 总量」。
        const pill = pillForDl(dl);
        let sessionId = pill ? pillSession.get(pill) : undefined;
        // pill 绑定丢失（anchor 属性读不到 / dock 锚点未挂载）时回退当前会话，否则永不显示
        if (!sessionId && currentSession) sessionId = currentSession.id;
        const record = sessionId ? sessionCosts.get(sessionId) : null;
        const total = record ? totalOfTurns(record.turns) : null;
        if (total !== null && total.total > 0) costs = total;
        // 成本表还没算出来 → 让 dock 锚点安排一次后台计算，算完 resyncAll 会再刷这个 dl
        if (!record) requestSessionCompute(t);
      } else if (parsed) {
        // 单条消息：优先用会话成本表里该轮的精确记录（按消息发生时刻判定峰谷，账单按请求
        // 发出时间算）。事件流数据不受 DOM 结构影响，且该轮发生过 LLM 重试时宿主弹窗
        // 整体省略「提供方 / 模型」行，DOM 解析拿不到模型；此时才回退：
        // 会话最近一轮的模型 → 设置页默认模型 → 都没有则不显示。
        const clock = messageClockOf(dl) || nowClock();
        const owner = dialogOwnerOf(dl);
        let turnResolved = false;
        if (owner) {
          const record = sessionCosts.get(owner.sessionId);
          const tc = record && owner.turn !== null ? record.turns.get(owner.turn) : undefined;
          if (!record) requestSessionCompute(t);
          if (tc) {
            // 该轮模型已知：金额用事件流算好的结果；模型没价就是没价，不换模型估算
            costs = tc.cost;
            turnResolved = true;
          }
        }
        if (!costs && !turnResolved) {
          const routes = parsed.routes.length > 0 ? parsed.routes : fallbackRoutes(owner);
          const rule = routes.length > 0 ? priceForRoutes(routes, clock) : null;
          costs = rule ? computeCosts(parsed.buckets, rule) : null;
        }
      }
      if (!costs) {
        removeInjected(dl);
        return;
      }
      let state = injected.get(dl);
      if (!state || !state.nodes[0].isConnected || state.nodes[0].parentNode !== dl) {
        removeInjected(dl);
        state = buildInjected(t);
        for (const node of state.nodes) dl.appendChild(node);
        injected.set(dl, state);
      }
      const values = [
        ['cache', costs.cache],
        ['input', costs.input],
        ['output', costs.output],
        ['total', costs.total],
      ];
      for (const item of values) {
        const dd = state.dds[item[0]];
        dd.textContent = formatMoney(item[1]);
        dd.title = item[1].toFixed(6);
      }
      // 与宿主的行显隐对齐：宿主没有缓存桶（缓存读写都为 0）时不渲染缓存行，我们也不显示「缓存 0」。
      const hasCache = parsed.buckets.cacheRead > 0 || parsed.buckets.cacheWrite > 0;
      state.dts.cache.hidden = !hasCache;
      state.dds.cache.hidden = !hasCache;
    }

    /** 待刷新的 dl → 它对应的 locale 座位（不同宿主视图的 t 可能不同，按 dl 各自记）。 */
    function queueSync(el, t) {
      pendingLists.add(el);
      pendingT.set(el, t);
      if (flushScheduled) return;
      flushScheduled = true;
      requestAnimationFrame(function () {
        flushScheduled = false;
        for (const dl of pendingLists) syncList(dl, pendingT.get(dl));
        for (const pill of pendingPills) syncPill(pill, pendingT.get(pill));
        pendingLists.clear();
        pendingPills.clear();
        pendingT.clear();
      });
    }

    function queueFromNode(node, t) {
      // 自己注入的 pill 副读数会再次触发 observer：忽略，避免自激。
      if (node.nodeType === 1 && node.hasAttribute && node.hasAttribute(PILL_ATTR)) return;
      if (node.nodeType === 1) {
        if (node.matches && node.matches(PILL_SELECTOR)) queuePill(node, t);
        if (node.matches && node.matches(COST_SELECTOR)) queueSync(node, t);
        const inner = node.querySelectorAll ? node.querySelectorAll(COST_SELECTOR + ',' + PILL_SELECTOR) : [];
        for (const el of inner) queueSync(el, t);
        for (const el of (node.querySelectorAll ? node.querySelectorAll(PILL_SELECTOR) : [])) queuePill(el, t);
      } else if (node.nodeType === 3 && node.parentElement) {
        // 宿主更新 pill 读数（用量变化）是 characterData / 子树变更：label 文本变了就重算金额
        const pill = node.parentElement.closest(PILL_SELECTOR);
        if (pill && !node.parentElement.closest('[' + PILL_ATTR + ']')) queuePill(pill, t);
        const dl = node.parentElement.closest(COST_SELECTOR);
        if (dl) queueSync(dl, t);
      }
    }

    /** pill 刷新走同一个 rAF 批处理队列（dl 与 pill 共用 pendingLists）。 */
    function queuePill(pill, t) {
      pendingPills.add(pill);
      pendingT.set(pill, t);
      if (flushScheduled) return;
      flushScheduled = true;
      requestAnimationFrame(function () {
        flushScheduled = false;
        for (const dl of pendingLists) syncList(dl, pendingT.get(dl));
        for (const pill of pendingPills) syncPill(pill, pendingT.get(pill));
        pendingLists.clear();
        pendingPills.clear();
        pendingT.clear();
      });
    }

    function startObserver(t) {
      // Observer 回调只「收集」变更节点，影响范围判定统一放到 rAF 里做：
      // 流式输出时宿主每帧都往会话视图挂节点，逐节点同步跑 closest /
      // querySelectorAll 意味着这笔全子树查询按 token 频率执行；合并成
      // 一帧一次、且只处理顶层节点（祖先已入队则其整棵子树跳过）后，
      // 这笔开销与流式速度解耦。
      const observerNodes = [];
      let observerFlushQueued = false;
      const flushObserverNodes = function () {
        observerFlushQueued = false;
        const nodes = observerNodes;
        observerNodes.length = 0;
        // 祖先已在本次 flush 中处理过的节点整棵跳过（根容器的 querySelectorAll
        // 已覆盖其子树）。判断方式是沿父链向上查 handled 集合，而不是节点两两
        // contains：宿主恢复大会话时一帧可能插入上千个互不为祖先的兄弟节点，
        // 两两比较会退化成 O(n²) 把主线程卡住数秒；父链深度有限，n×深度近似线性。
        const handled = new Set();
        for (const node of nodes) {
          let covered = false;
          for (let p = node.parentElement; p; p = p.parentElement) {
            if (handled.has(p)) { covered = true; break; }
          }
          if (covered) continue;
          handled.add(node);
          queueFromNode(node, t);
        }
      };
      const observer = new MutationObserver(function (records) {
        for (const record of records) {
          if (record.type === 'childList') {
            for (const node of record.addedNodes) observerNodes.push(node);
          } else if (record.target) {
            observerNodes.push(record.target);
          }
        }
        if (observerFlushQueued || observerNodes.length === 0) return;
        observerFlushQueued = true;
        requestAnimationFrame(flushObserverNodes);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      return function () {
        observer.disconnect();
        observerNodes.length = 0;
        observerFlushQueued = false;
        // 摘掉本实例注入的全部行与 pill 读数；待刷新队列一并清空。
        disposePills();
        for (const dl of injected.keys()) removeInjected(dl);
        injected.clear();
        pendingLists.clear();
        pendingPills.clear();
        pendingT.clear();
      };
    }

    /** 单价变化（保存 / 轮询）后刷新已打开的弹窗。 */
    function resyncAll(t) {
      for (const el of document.querySelectorAll(COST_SELECTOR)) queueSync(el, t);
      syncAllPills(t);
    }

    async function fetchPricing(t) {
      try {
        const res = await fetch(CE_API, { cache: 'no-store' });
        const json = await res.json().catch(function () { return null; });
        if (!res.ok || !json || json.ok !== true) return false;
        pricingBox.data = normalizeData(json.data);
        pricingBox.revision = json.revision || null;
        pricingStamp += 1; // 单价 / 时段表变了：会话成本缓存全部失效
        resyncAll(t);
        return true;
      } catch {
        return false;
      }
    }

    // ── 设置页 ──────────────────────────────────────────────────

    const CE_CSS = `
     /* 与宿主设置页同宽（AgentPresetSection 等为 720px），避免撑出设置窗口。 */
     .ohce-section{display:flex;flex-direction:column;gap:20px;width:100%;min-width:0;max-width:720px;padding:8px 0;color:var(--dsw-alias-label-primary)}
     .ohce-title{margin:0;font-size:18px;line-height:28px;font-weight:500}
     .ohce-intro-note{color:var(--dsw-alias-text-secondary,var(--dsw-color-text-2,#8a8f98));font-size:12px;line-height:1.6;margin:-6px 0 12px}
     .ohce-intro{margin:0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-tertiary)}
     .ohce-group{display:flex;flex-direction:column;gap:8px;min-width:0}
     .ohce-group-title{display:flex;align-items:baseline;gap:10px;font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-secondary)}
     .ohce-group-title small{font-weight:400;font-size:12px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
     .ohce-table{display:flex;flex-direction:column;gap:6px}
     /* 两行式：上行 模型名 + ★，下行 4 个单价框平均分；minmax(0,1fr) 保证窄窗口下也不撑破容器。 */
     .ohce-row{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto;gap:6px;align-items:center;padding:8px 10px;border-radius:var(--dsw-radius-md,8px);min-width:0}
     .ohce-row[data-dirty]{background:var(--dsw-alias-interactive-bg-hover)}
     .ohce-model{display:flex;flex-direction:column;gap:1px;min-width:0}
     .ohce-model-name{font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
     .ohce-model-key{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
     .ohce-prices{grid-column:1 / -1;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;min-width:0}
     .ohce-cell{display:flex;flex-direction:column;gap:3px;min-width:0}
     .ohce-cell label{font-size:11px;line-height:14px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
     .ohce-input{box-sizing:border-box;width:100%;min-width:0;padding:5px 8px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;font-variant-numeric:tabular-nums;-moz-appearance:textfield}
     .ohce-input::-webkit-outer-spin-button,.ohce-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
     .ohce-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
     .ohce-input::placeholder{color:var(--dsw-alias-label-tertiary);opacity:.7}
     /* 时段页签：基础 | 高峰 | 谷时 */
     .ohce-tabs{grid-column:1 / -1;display:flex;gap:4px;flex-wrap:wrap;margin-top:-2px}
     .ohce-tab{padding:2px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}
     @media(hover:hover){.ohce-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
     .ohce-tab[data-active]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);font-weight:500}
     .ohce-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
     /* 时段页签里留空的框：placeholder 显示回落的基础价（比普通 placeholder 更实一点，让人看出"会按这个算"） */
     .ohce-input[data-fallback]::placeholder{color:var(--dsw-alias-label-secondary);opacity:.75}
     .ohce-cell-fallback{margin-left:4px;color:var(--dsw-alias-label-tertiary);cursor:help}
     /* 提供方下的时段编辑区 */
     .ohce-periods{display:flex;flex-direction:column;gap:6px;padding:6px 0 2px}
     .ohce-period{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;padding:6px 8px;border-radius:var(--dsw-radius-md,8px);border:1px dashed var(--dsw-alias-border-l2)}
     .ohce-period[data-invalid]{border-color:var(--dsw-alias-state-warn-label)}
     .ohce-period-head{display:flex;align-items:center;gap:6px;flex:0 0 auto}
     .ohce-period-name{width:120px;padding:3px 8px;font-size:12px;line-height:18px}
     .ohce-period-del{flex:none}
     .ohce-range{display:inline-flex;align-items:center;gap:4px}
     .ohce-time{width:92px;padding:3px 8px;font-size:12px;line-height:18px}
     .ohce-range-sep{color:var(--dsw-alias-label-tertiary)}
     .ohce-range-tag{font-size:11px;line-height:14px;color:var(--dsw-alias-label-tertiary);cursor:help}
     .ohce-period-warn{flex-basis:100%;font-size:11px;line-height:16px;color:var(--dsw-alias-state-warn-label)}
     .ohce-period-add{align-self:flex-start}
     .ohce-btn-xs{padding:1px 8px;font-size:12px;line-height:18px;border-radius:var(--dsw-radius-sm,6px)}
     .ohce-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
     .ohce-state{padding:24px 0;text-align:center;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
     .ohce-state-actions{display:flex;justify-content:center;gap:8px;margin-top:10px}
     .ohce-foot{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;padding:4px 0 0}
     .ohce-status{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
     .ohce-status[data-dirty]{color:var(--dsw-alias-state-warn-label)}
     .ohce-status[data-saved]{color:var(--dsw-alias-state-success-primary)}
     .ohce-status[data-error]{color:var(--dsw-alias-state-error-primary)}
     .ohce-actions{display:flex;gap:8px;margin-left:auto}
     .ohce-btn{padding:5px 14px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
     @media(hover:hover){.ohce-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
     .ohce-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
     .ohce-btn:disabled{opacity:.5;cursor:default}
     .ohce-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
     @media(hover:hover){.ohce-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground)}}
     .ohce-conflict{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,8px);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label)}
     .ohce-conflict-current{color:var(--dsw-alias-label-secondary)}
     .ohce-conflict-actions{display:flex;gap:8px;flex-wrap:wrap}
     .ohce-file{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
     .ohce-file code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--dsw-alias-label-primary)}
     @media(max-width:420px){.ohce-prices{grid-template-columns:repeat(2,minmax(0,1fr))}}

     /* ── 用量弹窗注入行 ─────────────────────────────────────────
        宿主 dl 用 CSS Module 类 .details 做 grid（minmax(76px,auto) minmax(0,1fr)），
        我们的 dt/dd 是 dl 的直接子元素，自动参与网格；但颜色 / 右对齐 / tabular-nums /
        margin:0 都挂在 .details dt / .details dd 这类哈希类上拿不到，这里按宿主
        stat-dialog.module.css 的声明复刻一份。 */
     dl[data-turn-usage-details] > [data-oh-cost],
     dl[data-session-stats-usage] > [data-oh-cost]{margin:0;min-width:0}
     dl[data-turn-usage-details] > [data-oh-cost][hidden],
     dl[data-session-stats-usage] > [data-oh-cost][hidden]{display:none}
     dl[data-turn-usage-details] > dt[data-oh-cost],
     dl[data-session-stats-usage] > dt[data-oh-cost]{color:var(--dsw-alias-label-tertiary)}
     dl[data-turn-usage-details] > dd[data-oh-cost],
     dl[data-session-stats-usage] > dd[data-oh-cost]{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;text-align:right}
     /* 分节标题：横跨两列，上方一条与宿主 .titleRule 同款的分隔线，与原生行拉开距离。 */
     dl[data-turn-usage-details] > dt[data-oh-cost-header],
     dl[data-session-stats-usage] > dt[data-oh-cost-header]{
       grid-column:1 / -1;
       margin-top:8px;
       padding-top:8px;
       border-top-width:0.5px;
       border-top-style:solid;
       border-top-color:var(--dsw-alias-border-l2);
       color:var(--dsw-alias-label-primary);
       font-weight:500;
     }
    /* 总量行加重，与弹窗标题同色。 */
    dl[data-turn-usage-details] > dd[data-oh-cost-total],
    dl[data-session-stats-usage] > dd[data-oh-cost-total]{color:var(--dsw-alias-label-primary);font-weight:500}
    /* 会话总用量 pill 里的金额副读数：复刻宿主 StatsPills.module.css 的 .sep 与 .label 的字体上下文。 */
    .ohce-pill-sep{color:var(--dsw-alias-separator-primary);margin:0 6px}
    .ohce-pill-cost{font-variant-numeric:tabular-nums;white-space:nowrap}
    .ohce-pill-cost:hover{color:var(--dsw-alias-label-primary)}
    `;

    function ceInjectStyle() {
      const el = document.createElement('style');
      el.setAttribute('data-dsh-overhaul', 'cost-estimate');
      el.textContent = CE_CSS;
      document.head.appendChild(el);
      return function () { el.remove(); };
    }

    /** 设置导航图标：硬币 + ¥。 */
    function CeNavIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16;
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, style: { display: 'block' },
      },
        h('circle', { cx: '12', cy: '12', r: '9', stroke: 'currentColor', 'stroke-width': 1.6 }),
        h('path', {
          d: 'M8.2 7.6l3.8 4.9 3.8-4.9',
          stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }),
        h('path', { d: 'M12 12.5v5', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' }),
        h('path', { d: 'M9.4 14h5.2M9.4 16.2h5.2', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
      );
    }

    // ── 草稿 ─────────────────────────────────────────────────────
    //
    // 草稿形状：
    //   periods: [{ id, provider, name, ranges: [{ from, to }] }]        （字符串原样，保存时校验）
    //   prices:  { [key]: { [slot]: { input, cacheRead, cacheWrite, output } } }   slot = 'base' | periodId
    //   defaultKey
    // 价格字段在草稿里是字符串（输入框原样），保存时转数字；全空的槽位 / 条目不保存。

    const PRICE_FIELDS = CE_PRICE_KEYS;

    /** 空的一组价格字符串。 */
    function ceEmptyGroup() {
      return { input: '', cacheRead: '', cacheWrite: '', output: '' };
    }

    /** 服务器数据 → 草稿：数字转字符串，丢掉非法条目。 */
    function ceToDraft(data) {
      const normalized = normalizeData(data);
      const prices = {};
      for (const key of Object.keys(normalized.prices)) {
        const entry = normalized.prices[key];
        const draft = {};
        for (const slot of Object.keys(entry)) {
          const group = entry[slot];
          const g = ceEmptyGroup();
          for (const field of PRICE_FIELDS) {
            g[field] = typeof group[field] === 'number' ? String(group[field]) : '';
          }
          draft[slot] = g;
        }
        prices[key] = draft;
      }
      return {
        periods: normalized.periods.map(function (p) {
          return { id: p.id, provider: p.provider, name: p.name, ranges: p.ranges.map(function (r) { return { from: r.from, to: r.to }; }) };
        }),
        prices: prices,
        defaultKey: normalized.defaultKey,
      };
    }

    /** 一组草稿价格 → 数字；失败返回 { error }。空值跳过。 */
    function ceGroupFromDraft(group, t, name) {
      const out = {};
      for (const field of PRICE_FIELDS) {
        const raw = typeof (group && group[field]) === 'string' ? group[field].trim() : '';
        if (raw === '') continue;
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0) return { error: t('invalidPrice', { name: name }) };
        out[field] = value;
      }
      return { data: out };
    }

    /** 草稿 → 服务器数据；失败返回 { error }，成功返回 { data }。 */
    function ceFromDraft(draft, t) {
      const source = draft && typeof draft === 'object' ? draft : {};
      const rawPrices = source.prices && typeof source.prices === 'object' && !Array.isArray(source.prices) ? source.prices : {};
      // periods：id / provider 必须合法，ranges 非空且 HH:MM；跨午夜允许。
      const rawPeriods = Array.isArray(source.periods) ? source.periods : [];
      const periods = [];
      const periodIds = new Set();
      for (let i = 0; i < rawPeriods.length; i++) {
        const p = rawPeriods[i] && typeof rawPeriods[i] === 'object' ? rawPeriods[i] : {};
        const id = typeof p.id === 'string' ? p.id : '';
        const provider = typeof p.provider === 'string' ? p.provider.trim() : '';
        const name = typeof p.name === 'string' ? p.name.trim() : '';
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) return { error: t('invalidPeriodId') };
        if (periodIds.has(id)) return { error: t('duplicatePeriod', { name: name || id }) };
        if (!provider || /\s/.test(provider) || provider.indexOf('/') >= 0) return { error: t('invalidPeriodProvider', { name: name || id }) };
        if (!name) return { error: t('invalidPeriodName') };
        const rawRanges = Array.isArray(p.ranges) ? p.ranges : [];
        const ranges = [];
        for (const r of rawRanges) {
          const from = typeof (r && r.from) === 'string' ? r.from.trim() : '';
          const to = typeof (r && r.to) === 'string' ? r.to.trim() : '';
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(from) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(to)) {
            return { error: t('invalidRange', { name: name || id }) };
          }
          if (from === to) return { error: t('emptyRange', { name: name || id }) };
          ranges.push({ from: from, to: to });
        }
        if (ranges.length === 0) return { error: t('noRanges', { name: name || id }) };
        periodIds.add(id);
        periods.push({ id: id, provider: provider, name: name, ranges: ranges });
      }
      const prices = {};
      for (const key of Object.keys(rawPrices)) {
        const entry = rawPrices[key] && typeof rawPrices[key] === 'object' ? rawPrices[key] : {};
        const out = {};
        let filled = false;
        for (const slot of Object.keys(entry)) {
          if (slot !== 'base' && !periodIds.has(slot)) continue; // 指向已删时段的槽静默丢弃
          const r = ceGroupFromDraft(entry[slot], t, slot === 'base' ? key : key + ' @ ' + slot);
          if (r.error) return r;
          if (Object.keys(r.data).length > 0) {
            out[slot] = r.data;
            filled = true;
          }
        }
        if (filled) prices[key] = out;
      }
      const defaultKey = typeof source.defaultKey === 'string' && Object.prototype.hasOwnProperty.call(prices, source.defaultKey)
        ? source.defaultKey
        : null;
      return { data: { periods: periods, prices: prices, ...(defaultKey ? { defaultKey } : {}) } };
    }

    function ceDescribeSnapshot(snapshot, t) {
      if (!snapshot) return '';
      const bytes = typeof snapshot.bytes === 'number' ? snapshot.bytes : null;
      const matched = typeof snapshot.revision === 'string' ? /^(\d+)-(\d+)$/.exec(snapshot.revision) : null;
      if (matched) {
        let time;
        try { time = new Date(Number(matched[1])).toLocaleString(); } catch (error) { time = matched[1]; }
        return t('conflictCurrent', { bytes: bytes === null ? Number(matched[2]) : bytes, time: time });
      }
      return bytes === null ? '' : String(bytes);
    }

    /**
     * 单条草稿价格条目（{ [slot]: group }）的「有效价」：任一槽任一字段非空即算填了。
     * 返回 { filled: boolean, invalid: boolean }；绝不在渲染期拿 ceFromDraft 的 error 结果去取 .data。
     */
    function ceEntryState(draftEntry) {
      let filled = false;
      let invalid = false;
      for (const slot of Object.keys(draftEntry || {})) {
        const group = draftEntry[slot] || {};
        for (const field of PRICE_FIELDS) {
          const raw = typeof group[field] === 'string' ? group[field].trim() : '';
          if (raw === '') continue;
          filled = true;
          const v = Number(raw);
          if (!Number.isFinite(v) || v < 0) invalid = true;
        }
      }
      return { filled: filled, invalid: invalid };
    }

    /**
     * 把 Host 的模型目录与已存价格合并成要显示的行：
     * 目录里的模型按 provider 分组、保持 Host 顺序；目录外但已存价的键收进「其它」组。
     * 每行：{ key, provider, providerName, model, name, group }。
     */
    function ceMergeRows(models, prices) {
      const catalog = Array.isArray(models) ? models : [];
      const seen = new Set();
      const rows = [];
      for (const m of catalog) {
        if (!m || typeof m.key !== 'string' || !m.key) continue;
        if (seen.has(m.key)) continue;
        seen.add(m.key);
        rows.push({
          key: m.key,
          provider: typeof m.provider === 'string' ? m.provider : m.key.split('/')[0],
          providerName: typeof m.providerName === 'string' && m.providerName ? m.providerName : (m.provider || m.key.split('/')[0]),
          model: typeof m.model === 'string' ? m.model : m.key.slice(m.key.indexOf('/') + 1),
          name: typeof m.name === 'string' && m.name ? m.name : (m.model || m.key.slice(m.key.indexOf('/') + 1)),
          group: 'catalog',
        });
      }
      for (const key of Object.keys(prices || {})) {
        if (seen.has(key)) continue;
        seen.add(key);
        const slash = key.indexOf('/');
        rows.push({
          key: key,
          provider: slash >= 0 ? key.slice(0, slash) : key,
          providerName: slash >= 0 ? key.slice(0, slash) : key,
          model: slash >= 0 ? key.slice(slash + 1) : key,
          name: slash >= 0 ? key.slice(slash + 1) : key,
          group: 'other',
        });
      }
      return rows;
    }

    function PriceCell(props) {
      const ref = useRef(null);
      const autoId = useId();
      // 禁掉 <input type=number> 的滚轮改值：React 的 onWheel 是 passive 监听，preventDefault 无效，
      // 必须原生 addEventListener('wheel', …, { passive: false })。无论是否聚焦，滚轮都不改金额；
      // 聚焦状态下顺手 blur，让页面继续正常滚动而不是被卡在输入框里。
      useEffect(function () {
        const el = ref.current;
        if (!el) return undefined;
        const onWheel = function (e) {
          e.preventDefault();
          if (el.ownerDocument.activeElement === el) el.blur();
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return function () { el.removeEventListener('wheel', onWheel); };
      }, []);
      const id = 'ohce-' + autoId.replace(/[^a-zA-Z0-9_-]/g, '');
      const hasFallback = typeof props.placeholder === 'string' && props.placeholder !== '' && props.placeholder !== '—';
      return h('div', { className: 'ohce-cell' },
        h('label', { htmlFor: id, title: props.label }, props.text, hasFallback ? h('span', { className: 'ohce-cell-fallback', title: props.hint || '' }, '↩') : null),
        h('input', {
          ref: ref,
          id: id,
          className: 'ohce-input',
          'data-fallback': hasFallback ? 'true' : undefined,
          type: 'number',
          min: 0,
          step: 'any',
          inputMode: 'decimal',
          placeholder: props.placeholder || '—',
          'aria-label': props.label,
          value: props.value,
          onChange: function (e) { props.onChange(e.target.value); },
        }));
    }

    /**
     * 一个模型的行：上行模型名 + ★，下面是「基础 | 时段…」页签 + 当前页签的四个单价框。
     * 页签是本行自己的 state（不同行可以停在不同页签）。时段页签里未填的框以 base 值作 placeholder，
     * 表示「留空即沿用基础价」。
     */
    function ModelRow(props) {
      const [tab, setTab] = useState('base');
      const tabs = props.tabs;
      const current = tabs.some(function (x) { return x.id === tab; }) ? tab : 'base';
      return h('div', { className: 'ohce-row', 'data-dirty': props.dirty ? 'true' : undefined },
        h('div', { className: 'ohce-model', title: props.row.key },
          h('span', { className: 'ohce-model-name' }, props.row.name),
          props.row.name !== props.row.model ? h('span', { className: 'ohce-model-key' }, props.row.model) : null),
        tabs.length > 1
          ? h('div', { className: 'ohce-tabs', role: 'tablist' },
              tabs.map(function (x) {
                return h('button', {
                  key: x.id,
                  type: 'button',
                  role: 'tab',
                  className: 'ohce-tab',
                  'aria-selected': current === x.id ? 'true' : 'false',
                  'data-active': current === x.id ? 'true' : undefined,
                  onClick: function () { setTab(x.id); },
                }, x.title);
              }))
          : null,
        h('div', { className: 'ohce-prices' }, props.cells(current)));
    }

    function CostEstimateSection(props) {
      const t = props.t;
      const [server, setServer] = useState(null);        // 最近一次 GET/PUT 快照
      const [draft, setDraft] = useState(function () { return draftBox.data; }); // null = 无未保存修改
      const [status, setStatus] = useState('loading');   // loading | ready | error
      const [loadError, setLoadError] = useState('');
      const [saving, setSaving] = useState(false);
      const [conflict, setConflict] = useState(null);
      const [notice, setNotice] = useState(null);
      const mountedRef = useRef(true);
      useEffect(function () {
        mountedRef.current = true;
        return function () { mountedRef.current = false; };
      }, []);

      const load = useCallback(async function () {
        setStatus('loading');
        setLoadError('');
        try {
          const res = await fetch(CE_API, { cache: 'no-store' });
          const data = await res.json().catch(function () { return null; });
          if (!res.ok || !data || data.ok !== true) {
            throw new Error((data && data.error) || ('HTTP ' + res.status));
          }
          if (!mountedRef.current) return;
          setServer(data);
          pricingBox.data = normalizeData(data.data);
          pricingBox.revision = data.revision || null;
          resyncAll(t);
          if (draftBox.data === null) setDraft(ceToDraft(data.data));
          setStatus('ready');
        } catch (error) {
          if (!mountedRef.current) return;
          setLoadError((error && error.message) || String(error));
          setStatus('error');
        }
      }, [t]);

      useEffect(function () { void load(); }, [load]);

      const applyDraft = function (next) {
        if (draftBox.baseRevision === null && server) draftBox.baseRevision = server.revision;
        draftBox.data = next;
        setDraft(next);
        setNotice(null);
      };

      const payload = useMemo(function () { return draft ? ceFromDraft(draft, t) : null; }, [draft, t]);
      // 两侧都走 normalizeData 再按键排序比，保证字段集合与顺序一致（defaultKey 缺省 vs null、目录顺序 vs 文件顺序都不算差异）。
      // 校验失败（payload.error）也算有未保存修改：按钮保持可点，点击时由 save 把错误提示出来，
      // 而不是让按钮灰掉、用户输入非法值后毫无反馈。
      const dirty = status === 'ready' && payload !== null && (payload.error !== undefined
        || stableStringify(normalizeData(payload.data)) !== stableStringify(server ? normalizeData(server.data) : null));

      const setPrice = function (key, slot, field, value) {
        if (!draft) return;
        const prices = { ...draft.prices };
        const entry = { ...(prices[key] || {}) };
        entry[slot] = { ...(entry[slot] || {}), [field]: value };
        prices[key] = entry;
        applyDraft({ periods: draft.periods, prices: prices, defaultKey: draft.defaultKey });
      };

      // ── 时段编辑 ──
      const updatePeriods = function (next) {
        if (!draft) return;
        const ids = new Set(next.map(function (p) { return p.id; }));
        // 被删掉的时段：同步删掉各模型里引用它的价格槽（Host 会拒绝悬空引用）
        const prices = {};
        for (const key of Object.keys(draft.prices)) {
          const entry = draft.prices[key];
          const kept = {};
          for (const slot of Object.keys(entry)) if (slot === 'base' || ids.has(slot)) kept[slot] = entry[slot];
          if (Object.keys(kept).length > 0) prices[key] = kept;
        }
        applyDraft({ periods: next, prices: prices, defaultKey: draft.defaultKey });
      };
      let periodSeq = 0;
      const addPeriod = function (provider) {
        if (!draft) return;
        periodSeq += 1;
        const id = 'p' + Date.now().toString(36) + '-' + periodSeq;
        updatePeriods([...draft.periods, { id: id, provider: provider, name: '', ranges: [{ from: '00:00', to: '00:00' }] }]);
      };
      const setPeriod = function (id, patch) {
        if (!draft) return;
        updatePeriods(draft.periods.map(function (p) { return p.id === id ? { ...p, ...patch } : p; }));
      };
      const removePeriod = function (id) {
        if (!draft) return;
        updatePeriods(draft.periods.filter(function (p) { return p.id !== id; }));
      };
      const setRange = function (id, index, patch) {
        if (!draft) return;
        updatePeriods(draft.periods.map(function (p) {
          if (p.id !== id) return p;
          return { ...p, ranges: p.ranges.map(function (r, i) { return i === index ? { ...r, ...patch } : r; }) };
        }));
      };
      const addRange = function (id) {
        if (!draft) return;
        updatePeriods(draft.periods.map(function (p) {
          if (p.id !== id) return p;
          return { ...p, ranges: [...p.ranges, { from: '00:00', to: '00:00' }] };
        }));
      };
      const removeRange = function (id, index) {
        if (!draft) return;
        updatePeriods(draft.periods.map(function (p) {
          if (p.id !== id) return p;
          const ranges = p.ranges.filter(function (_r, i) { return i !== index; });
          return { ...p, ranges: ranges.length > 0 ? ranges : [{ from: '00:00', to: '00:00' }] };
        }));
      };

      const save = useCallback(async function (force) {
        if (saving || status !== 'ready' || draft === null || server === null) return;
        if (!force && conflict) return;
        if (!force && !dirty) return;
        const result = ceFromDraft(draft, t);
        if (result.error) {
          setNotice({ kind: 'error', text: result.error });
          return;
        }
        setSaving(true);
        setNotice(null);
        try {
          const body = { data: result.data };
          if (!force) body.expectedRevision = draftBox.baseRevision || server.revision;
          const res = await fetch(CE_API, {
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
          setServer(data);
          setDraft(ceToDraft(data.data));
          setConflict(null);
          draftBox.data = null;
          draftBox.baseRevision = null;
          pricingBox.data = normalizeData(data.data);
          pricingBox.revision = data.revision || null;
          resyncAll(t);
          setNotice({ kind: 'saved', text: t('saved') });
        } catch (error) {
          if (!mountedRef.current) return;
          setNotice({ kind: 'error', text: t('saveFailed', { error: (error && error.message) || String(error) }) });
        } finally {
          if (mountedRef.current) setSaving(false);
        }
      }, [saving, status, draft, server, dirty, conflict, t]);

      const reload = function () {
        if (dirty && !window.confirm(t('reloadConfirm'))) return;
        draftBox.data = null;
        draftBox.baseRevision = null;
        setDraft(null);
        setConflict(null);
        setNotice(null);
        void load();
      };

      /** Ctrl/⌘+S：显式保存（本页唯一的写入入口）。 */
      const onKeyDown = function (e) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 's') {
          e.preventDefault();
          void save(false);
        }
      };

      let statusText;
      let statusKind = '';
      if (status === 'ready') {
        if (notice) {
          statusText = notice.text;
          statusKind = notice.kind === 'saved' ? 'saved' : 'error';
        } else if (conflict || dirty) {
          statusText = t('unsaved');
          statusKind = 'dirty';
        } else {
          statusText = t('inSync');
        }
      }

      let body;
      if (status === 'loading') {
        body = h('div', { className: 'ohce-state', role: 'status' }, t('loading'));
      } else if (status === 'error') {
        body = h('div', { className: 'ohce-state', role: 'alert' },
          t('loadFailed', { error: loadError }),
          h('div', { className: 'ohce-state-actions' },
            h('button', { type: 'button', className: 'ohce-btn', onClick: reload }, t('reload'))));
      } else {
        const rows = ceMergeRows(server ? server.models : [], draft ? draft.prices : {});
        const savedData = normalizeData(server ? server.data : null);
        const saved = savedData.prices;
        const catalogRows = rows.filter(function (r) { return r.group === 'catalog'; });
        const otherRows = rows.filter(function (r) { return r.group === 'other'; });

        // 按 provider 分组，保持 Host 给定的顺序。
        const groups = [];
        const groupIndex = new Map();
        for (const row of catalogRows) {
          if (!groupIndex.has(row.provider)) {
            groupIndex.set(row.provider, groups.length);
            groups.push({ provider: row.provider, title: row.providerName, rows: [] });
          }
          groups[groupIndex.get(row.provider)].rows.push(row);
        }

        const periodsOf = function (provider) {
          return draft.periods.filter(function (p) { return p.provider === provider; });
        };
        const labelOf = function (field) {
          return t(field === 'input' ? 'priceInput' : field === 'cacheRead' ? 'priceCacheRead' : field === 'cacheWrite' ? 'priceCacheWrite' : 'priceOutput');
        };
        const rangeText = function (r) { return r.from + '–' + r.to; };
        const crossMidnight = function (r) { return r.to <= r.from; };

        /** 时段编辑区（挂在每个 provider 组头下）。 */
        const renderPeriods = function (provider) {
          const list = periodsOf(provider);
          return h('div', { className: 'ohce-periods', key: '__periods__' + provider },
            list.map(function (p, pi) {
              const pid = '__p_' + p.id;
              const overlaps = list.some(function (x, xi) { return xi < pi && rangesOverlap(p.ranges, x.ranges); });
              return h('div', { className: 'ohce-period', key: p.id, 'data-invalid': overlaps ? 'true' : undefined },
                h('div', { className: 'ohce-period-head' },
                  h('input', {
                    className: 'ohce-input ohce-period-name', type: 'text', maxLength: 24, placeholder: t('periodNamePlaceholder'), 'aria-label': t('periodName'),
                    value: p.name,
                    onChange: function (e) { setPeriod(p.id, { name: e.target.value }); },
                  }),
                  h('button', { type: 'button', className: 'ohce-btn ohce-btn-xs ohce-period-del', title: t('removePeriod'), onClick: function () { removePeriod(p.id); } }, '×')),
                p.ranges.map(function (r, ri) {
                  return h('div', { className: 'ohce-range', key: ri },
                    h('input', { className: 'ohce-input ohce-time', type: 'time', step: 60, 'aria-label': t('rangeFrom'), value: r.from,
                      onChange: function (e) { setRange(p.id, ri, { from: e.target.value || '00:00' }); } }),
                    h('span', { className: 'ohce-range-sep' }, '–'),
                    h('input', { className: 'ohce-input ohce-time', type: 'time', step: 60, 'aria-label': t('rangeTo'), value: r.to,
                      onChange: function (e) { setRange(p.id, ri, { to: e.target.value || '00:00' }); } }),
                    crossMidnight(r) ? h('span', { className: 'ohce-range-tag', title: t('crossMidnightHint') }, t('crossMidnight')) : null,
                    p.ranges.length > 1
                      ? h('button', { type: 'button', className: 'ohce-btn ohce-btn-xs', title: t('removeRange'), onClick: function () { removeRange(p.id, ri); } }, '×')
                      : null);
                }),
                overlaps ? h('div', { className: 'ohce-period-warn' }, t('periodOverlap')) : null);
            }),
            h('button', { type: 'button', className: 'ohce-btn ohce-btn-xs ohce-period-add', onClick: function () { addPeriod(provider); } },
              '+ ', t('addPeriod')));
        };

        /** 时段是否与另一时段的任一区间重叠（同一 provider 内时段不能重叠）。 */
        function rangesOverlap(a, b) {
          for (const x of a) for (const y of b) if (rangeOverlap(x, y)) return true;
          return false;
        }
        function rangeOverlap(x, y) {
          const xs = toMinutes(x.from), xe = toMinutes(x.to), ys = toMinutes(y.from), ye = toMinutes(y.to);
          const xParts = xs < xe ? [[xs, xe]] : [[xs, 1440], [0, xe]];
          const yParts = ys < ye ? [[ys, ye]] : [[ys, 1440], [0, ye]];
          for (const [a1, a2] of xParts) for (const [b1, b2] of yParts) if (a1 < b2 && b1 < a2) return true;
          return false;
        }
        function toMinutes(s) { const m = /^(\d{2}):(\d{2})$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; }

        const renderRow = function (row) {
          const entry = (draft.prices[row.key]) || {};
          const savedEntry = saved[row.key] || null;
          const state = ceEntryState(entry);
          const liveSlots = Object.keys(entry).filter(function (slot) {
            return ceGroupFromDraft(entry[slot], t, slot).data && Object.keys(ceGroupFromDraft(entry[slot], t, slot).data).length > 0;
          });
          const liveEntry = {};
          for (const slot of liveSlots) liveEntry[slot] = ceGroupFromDraft(entry[slot], t, slot).data;
          const isDirtyRow = (state.filled && state.invalid) || stableStringify(liveEntry) !== stableStringify(savedEntry || {});
          const providerPeriods = periodsOf(row.provider);
          // 槽位页签：基础 + 该 provider 的每个时段
          const tabs = [{ id: 'base', title: t('basePrice') }].concat(providerPeriods.map(function (p) {
            return { id: p.id, title: p.name || p.id };
          }));
          const cells = function (slot) {
            const group = entry[slot] || {};
            const fallback = slot === 'base' ? {} : (entry.base || {});
            return PRICE_FIELDS.map(function (field) {
              const baseVal = typeof fallback[field] === 'string' && fallback[field].trim() !== '' ? fallback[field] : '';
              return h(PriceCell, {
                key: field,
                text: labelOf(field),
                label: row.name + ' · ' + (slot === 'base' ? t('basePrice') : (tabs.find(function (x) { return x.id === slot; }) || { title: slot }).title) + ' · ' + labelOf(field),
                value: group[field] || '',
                placeholder: baseVal !== '' ? String(baseVal) : '—',
                hint: baseVal !== '' ? t('fallsBackToBase', { value: baseVal }) : null,
                onChange: function (v) { setPrice(row.key, slot, field, v); },
              });
            });
          };
          return h(ModelRow, {
            key: row.key, row: row, tabs: tabs, dirty: isDirtyRow, t: t,
            cells: cells,
          });
        };

        body = h(React.Fragment, null,
          h('div', { className: 'ohce-table', role: 'table' },
            groups.length === 0
              ? h('div', { className: 'ohce-state' }, t('emptyCatalog'))
              : groups.map(function (g) {
                  return h('div', { className: 'ohce-group', key: g.provider },
                    h('div', { className: 'ohce-group-title' }, g.title, h('small', null, g.provider)),
                    renderPeriods(g.provider),
                    g.rows.map(renderRow));
                }),
            otherRows.length > 0
              ? h('div', { className: 'ohce-group', key: '__other' },
                  h('div', { className: 'ohce-group-title' }, t('customTitle')),
                  otherRows.map(renderRow))
              : null,
            groups.length === 0 && otherRows.length === 0
              ? h('div', { className: 'ohce-state' }, t('noPrices'))
              : null),
          h('p', { className: 'ohce-hint' }, t('estimateHint')),
          h('p', { className: 'ohce-hint' }, t('periodHint')),
          conflict
            ? h('div', { className: 'ohce-conflict', role: 'alert' },
                h('div', null, t('conflict')),
                ceDescribeSnapshot(conflict, t)
                  ? h('div', { className: 'ohce-conflict-current' }, ceDescribeSnapshot(conflict, t))
                  : null,
                h('div', { className: 'ohce-conflict-actions' },
                  h('button', { type: 'button', className: 'ohce-btn', disabled: saving, onClick: reload }, t('reload')),
                  h('button', { type: 'button', className: 'ohce-btn', disabled: saving, onClick: function () { void save(true); } }, t('overwrite'))))
            : null,
          h('div', { className: 'ohce-foot' },
            h('span', {
              className: 'ohce-status',
              'data-dirty': statusKind === 'dirty' || undefined,
              'data-saved': statusKind === 'saved' || undefined,
              'data-error': statusKind === 'error' || undefined,
              'aria-live': 'polite',
            }, statusText, dirty && !conflict ? h('span', null, ' · ', t('shortcutHint')) : null),
            h('div', { className: 'ohce-actions' },
              h('button', {
                type: 'button',
                className: 'ohce-btn ohce-btn-primary',
                disabled: saving || !dirty || !!conflict,
                onClick: function () { void save(false); },
              }, saving ? t('saving') : t('save')))),
        );
      }
      return h('div', { className: 'ohce-section', onKeyDown: onKeyDown },
        h('h2', { className: 'ohce-title' }, t('title')),
        h('p', { className: 'ohce-intro' }, t('intro')),
        h('p', { className: 'ohce-intro ohce-intro-note' }, t('builtinNote')),
        body,
        status === 'ready' && server
          ? h('p', { className: 'ohce-hint ohce-file' },
              t('effectHint'),
              server.display ? h('span', null, ' ', h('code', null, server.display)) : null)
          : null,
      );
    }

    // ── 注册 + 探测 ─────────────────────────────────────────────

    /** 注册设置页与弹窗注入。返回卸载函数（同步）。 */
    function registerCostEstimateUI(ctx) {
      const disposes = [];
      const keep = function (fn, label) {
        try {
          const off = ctx.effect(fn, label);
          if (typeof off === 'function') disposes.push(off);
          else if (off && typeof off.dispose === 'function') disposes.push(function () { off.dispose(); });
        } catch (error) {
          console.warn('[dsh-overhaul] cost-estimate effect 注册失败:', label, error);
        }
      };

      const t = ctx.locale.bind(NS);

      keep(function () { return ctx.locale.register(NS, { zh: ceZh, en: ceEn }); },
        'dsh-overhaul: cost-estimate dictionaries');
      disposes.push(ceInjectStyle());

      keep(function () {
        return ctx.slots.inject('settings.section', function () {
          return ctx.slots.register({
            name: 'settings.section',
            id: SECTION_ID,
            // 官方页：账号 -10、通用 0、模型 10、插件 15、agent-presets 20；
            // 全局提示词占 12，本页紧随其后。
            order: 13,
            label: function () { return t('navTitle'); },
            locale: NS,
            inject: function () { return { t: t }; },
          }, CostEstimateSection);
        });
      }, 'dsh-overhaul: cost-estimate settings section');

      keep(function () {
        return ctx.slots.inject('settings.section.icon', function () {
          return ctx.slots.register({
            name: 'settings.section.icon',
            id: SECTION_ID,
            locale: NS,
          }, CeNavIcon);
        });
      }, 'dsh-overhaul: cost-estimate settings icon');

      // sessions 服务：dock 锚点用它把 pill 绑到会话、拿事件源。这版 cordis 没有可选注入语法，
      // 所以用 ctx.inject(['sessions'], cb) 挂一个子插件：服务就绪时注册 dock slot，消失时自动卸载；
      // 服务始终不出现（极旧宿主）→ 会话金额静默关闭，单条消息弹窗不受影响。
      keep(function () {
        return ctx.inject(['sessions'], function (sctx) {
          sessionsService = sctx.get('sessions');
          const off = sctx.slots.inject('conversation.input.dock', function () {
            return sctx.slots.register({
              name: 'conversation.input.dock',
              id: 'dsh-overhaul-cost-estimate',
              order: 1000, // 排在 dock 列表末尾；本身不渲染可见内容
              locale: NS,
              inject: function (sessionId) { return { sessionId: sessionId, t: t }; },
            }, CeDockAnchor);
          });
          return typeof off === 'function' ? off : function () { if (off && typeof off.dispose === 'function') off.dispose(); };
        });
      }, 'dsh-overhaul: cost-estimate dock anchor');

      // 弹窗金额注入：先拉单价，再监视弹窗出现 / 数值变化。
      disposes.push(startObserver(t));
      disposes.push(startPillTimer(t));
      void fetchPricing(t);
      const poll = setInterval(function () { if (document.hidden) return; void fetchPricing(t); }, PRICING_POLL_MS);
      disposes.push(function () { clearInterval(poll); });
      resyncAll(t);

      return function () {
        disposePills();
        for (const el of document.querySelectorAll(COST_SELECTOR)) removeInjected(el);
        pendingLists.clear();
        pendingPills.clear();
        pendingT.clear();
        while (disposes.length) {
          const off = disposes.pop();
          try { off(); } catch (error) { console.warn('[dsh-overhaul] cost-estimate 卸载失败:', error); }
        }
      };
    }

    return {
      probe: CE_API,
      register: registerCostEstimateUI,
    };
    }), // ← costEstimate

    }; // ← FEATURES

    // ══════════════════════════════════════════════════════════════
    // Section 4: 通用对账循环（只认 FEATURES 表，不含任何功能细节）
    // ================================================================

    // ── Plugin registration ───────────────────────────────────────

    return {
      // 不声明 sessions：这版 cordis 没有可选注入语法（'sessions?' 会被当成字面服务名而永远等待），
      // 在 registerCostEstimateUI 里用 ctx.get('sessions') 惰性取，拿不到时会话金额静默关闭。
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
          const timer = setInterval(function () { if (document.hidden) return; void check(); }, FEATURES_POLL_MS);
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
