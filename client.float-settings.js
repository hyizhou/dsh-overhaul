/**
 * dsh-overhaul —— 浮窗资源监控「设置页」（包内 chunk：client.float-settings.js）。
 *
 * 由 client.js 的 floatMonitor 功能在组件启用时经 require.async('./client.float-settings.js')
 * 加载，再注册到「设置 → 浮窗资源监控」（settings.section / settings.section.icon）。
 * 注册格式遵循 DSH client-modules 的包内 chunk 约定：
 *   id = 包名，chunk = 'client.<name>.js'，factory 返回模块导出。
 *
 * 页面是本行 Config 的编辑器：GET 读当前配置、环境探测结果与 adb 状态 → 本地草稿 →
 * 一次「保存」POST 只改动的字段；Host 经 configEditor 写回后组件重启，页面等路由回来再重读。
 * 分组：环境（探测结果 / 命中信号 / 强制指定 + 所选档案的来源清单预览）、adb（开关 / 地址 /
 * 连接 / 配对 / 流状态与设备）、显示开关、采样与历史、高级。样式只用主题 token。
 *
 * 导出：{ Section, NavIcon, locale: { zh, en } }
 */
window.__ModuleLoader__.load({
  id: 'dsh-overhaul',
  chunk: 'client.float-settings.js',
  deps: [],
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    const API = '/api/float-monitor/settings';
    const CONNECT_API = '/api/float-monitor/adb/connect';
    const PAIR_API = '/api/float-monitor/adb/pair';
    /** 只刷状态（环境 / adb）的轮询间隔；页面隐藏时不轮询。 */
    const STATUS_POLL_MS = 5000;
    /** 保存后组件重启，等路由回来的最长时长。 */
    const RESTART_WAIT_MS = 15000;
    const ENV_IDS = ['auto', 'proot', 'android', 'linux', 'windows', 'darwin', 'other'];
    /** 档案里的指标 → 文案键（与 Host env.js PROFILES 的字段一一对应）。 */
    const METRICS = [['cpu', 'mCpu'], ['gpu', 'mGpu'], ['net', 'mNet'], ['battery', 'mBattery'], ['load', 'mLoad'], ['uptime', 'mUptime'], ['device', 'mDevice']];
    /** 可编辑的 Config 字段；dirty / patch 都只看这些。 */
    const EDIT_KEYS = [
      'environment', 'adbEnabled', 'adbAddress',
      'showDisk', 'showSwap', 'showNetwork', 'showTemperature', 'showGpu', 'showBattery',
      'sampleIntervalMs', 'historyPoints', 'recordHistory', 'historyRetentionDays',
      'networkCommand', 'hostProcPath',
    ];

    const zh = {
      navTitle: '浮窗资源监控',
      title: '浮窗资源监控',
      loading: '正在读取配置…',
      loadFailed: '读取失败：{error}',
      retry: '重试',
      notEditable: '当前 profile 不支持从页面修改配置',
      unsaved: '有未保存的修改',
      inSync: '与当前配置一致',
      saved: '已保存',
      saving: '保存中…',
      save: '保存',
      discard: '放弃修改',
      saveFailed: '保存失败：{error}',
      // 环境
      envTitle: '运行环境',
      envRow: '环境档案',
      envRowSub: '自动探测出错时手动指定；保存后立即按所选档案重选读数来源',
      envDetected: '探测结果',
      envForced: '手动指定中',
      env_auto: '自动探测',
      env_proot: 'PRoot 容器（Termux）',
      env_android: 'Android（Termux 原生）',
      env_linux: 'Linux',
      env_windows: 'Windows',
      env_darwin: 'macOS',
      env_other: '其它',
      chainTitle: '该档案的读数来源',
      mCpu: 'CPU', mGpu: 'GPU', mNet: '网络', mBattery: '电量', mLoad: '负载', mUptime: '开机时长', mDevice: '机型',
      src_procstat: '/proc/stat', src_cpuidle: 'cpuidle', src_os: 'os 模块', src_i915: 'i915', src_kgsl: 'kgsl',
      src_adb: 'adb', 'src_host-proc': '宿主 /proc', src_proc: '/proc/net/dev', src_command: '自定义命令',
      'src_termux-api': 'termux-api', src_procfs: '/proc', src_estimated: '估算', 'src_self-stat': 'self-stat 反推',
      src_getprop: 'getprop', src_hostname: '主机名',
      none: '无',
      // adb
      adbTitle: 'adb',
      adbEnable: '经 adb 读取',
      adbEnableSub: '网速 / 真实负载 / 电量功率 / GPU 频率优先取常驻 adb shell 流的 1 秒读数',
      adbAddress: '连接地址',
      adbAddressSub: 'host:port；留空则用 adb 服务里已有的设备',
      adbAddressPh: 'localhost:37123',
      connect: '连接',
      connecting: '连接中…',
      adbConnected: '已连接：{output}',
      adbConnectFailed: '连接失败：{output}',
      adbPair: '配对',
      adbPairSub: '开发者选项 → 无线调试 → 使用配对码配对设备；配对码一分钟内有效',
      pairAddrPh: '配对地址 host:port',
      pairCodePh: '6 位配对码',
      pairBtn: '配对',
      pairing: '配对中…',
      adbPaired: '{output}',
      adbPairFailed: '配对失败：{output}',
      adbBin: 'adb',
      adbBinOk: '已安装',
      adbBinMissing: '未找到',
      adbStream: '数据流',
      state_off: '未启用', state_idle: '空闲', state_starting: '连接中', state_running: '运行中', state_backoff: '等待重连', state_unavailable: 'adb 不可用',
      lastRecord: '{sec} 秒前',
      devices: '设备',
      noDevices: '无',
      // 显示
      displayTitle: '显示',
      showNetwork: '网络', showNetworkSub: '展开卡片的网络行与网速小图',
      showTemperature: '温度', showTemperatureSub: '温度传感器列表与温度小图',
      showGpu: 'GPU', showGpuSub: '胶囊的第三个环与 GPU 行',
      showBattery: '电量', showBatterySub: '电量行（需要 Termux:API）',
      showSwap: '交换分区', showSwapSub: '展开卡片的 Swap 行',
      showDisk: '磁盘', showDiskSub: '展开卡片的磁盘行',
      // 采样与历史
      samplingTitle: '采样与历史',
      sampleInterval: '采样间隔', sampleIntervalSub: '浮窗与读数的刷新周期',
      historyPoints: '环形缓冲点数', historyPointsSub: '实时页随快照下发的历史点数',
      recordHistory: '历史记录', recordHistorySub: '按分钟聚合后落盘，供「历史记录」页画图',
      retentionDays: '保留天数', retentionDaysSub: '超期的历史记录自动删除',
      unitMs: '毫秒', unitPoints: '点', unitDays: '天',
      // 高级
      advancedTitle: '高级',
      networkCommand: '网络计数命令', networkCommandSub: '/proc/net 被封锁时提供 /proc/net/dev 格式输出的命令',
      hostProcPath: '宿主 /proc 挂载点', hostProcPathSub: '容器内宿主机 /proc 的只读挂载点；留空自动探测',
    };
    const en = {
      navTitle: 'Float Monitor',
      title: 'Float Monitor',
      loading: 'Loading configuration…',
      loadFailed: 'Failed to load: {error}',
      retry: 'Retry',
      notEditable: 'This profile does not allow editing the configuration from the page',
      unsaved: 'Unsaved changes',
      inSync: 'In sync with the current configuration',
      saved: 'Saved',
      saving: 'Saving…',
      save: 'Save',
      discard: 'Discard changes',
      saveFailed: 'Save failed: {error}',
      envTitle: 'Environment',
      envRow: 'Environment profile',
      envRowSub: 'Pick manually when detection is wrong; sources are re-selected from the profile after saving',
      envDetected: 'Detected',
      envForced: 'forced',
      env_auto: 'Auto-detect',
      env_proot: 'PRoot container (Termux)',
      env_android: 'Android (native Termux)',
      env_linux: 'Linux',
      env_windows: 'Windows',
      env_darwin: 'macOS',
      env_other: 'Other',
      chainTitle: 'Sources of this profile',
      mCpu: 'CPU', mGpu: 'GPU', mNet: 'Network', mBattery: 'Battery', mLoad: 'Load', mUptime: 'Uptime', mDevice: 'Device',
      src_procstat: '/proc/stat', src_cpuidle: 'cpuidle', src_os: 'os module', src_i915: 'i915', src_kgsl: 'kgsl',
      src_adb: 'adb', 'src_host-proc': 'host /proc', src_proc: '/proc/net/dev', src_command: 'custom command',
      'src_termux-api': 'termux-api', src_procfs: '/proc', src_estimated: 'estimated', 'src_self-stat': 'self-stat',
      src_getprop: 'getprop', src_hostname: 'hostname',
      none: 'none',
      adbTitle: 'adb',
      adbEnable: 'Read via adb',
      adbEnableSub: 'Network, real load, battery power and GPU frequency prefer the 1 s readings of the persistent adb shell stream',
      adbAddress: 'Connect address',
      adbAddressSub: 'host:port; empty uses the device already known to the adb server',
      adbAddressPh: 'localhost:37123',
      connect: 'Connect',
      connecting: 'Connecting…',
      adbConnected: 'Connected: {output}',
      adbConnectFailed: 'Connect failed: {output}',
      adbPair: 'Pair',
      adbPairSub: 'Developer options → Wireless debugging → Pair device with code; the code is valid for one minute',
      pairAddrPh: 'Pairing address host:port',
      pairCodePh: '6-digit code',
      pairBtn: 'Pair',
      pairing: 'Pairing…',
      adbPaired: '{output}',
      adbPairFailed: 'Pairing failed: {output}',
      adbBin: 'adb',
      adbBinOk: 'installed',
      adbBinMissing: 'not found',
      adbStream: 'Stream',
      state_off: 'off', state_idle: 'idle', state_starting: 'connecting', state_running: 'running', state_backoff: 'reconnecting', state_unavailable: 'unavailable',
      lastRecord: '{sec} s ago',
      devices: 'Devices',
      noDevices: 'none',
      displayTitle: 'Display',
      showNetwork: 'Network', showNetworkSub: 'Network row and throughput chart in the expanded card',
      showTemperature: 'Temperature', showTemperatureSub: 'Sensor list and temperature chart',
      showGpu: 'GPU', showGpuSub: 'Third ring of the capsule and the GPU row',
      showBattery: 'Battery', showBatterySub: 'Battery row (requires Termux:API)',
      showSwap: 'Swap', showSwapSub: 'Swap row in the expanded card',
      showDisk: 'Disk', showDiskSub: 'Disk row in the expanded card',
      samplingTitle: 'Sampling & history',
      sampleInterval: 'Sample interval', sampleIntervalSub: 'Refresh period of the float window and readings',
      historyPoints: 'Ring buffer points', historyPointsSub: 'History points delivered with each snapshot',
      recordHistory: 'History', recordHistorySub: 'Aggregate per minute and persist for the History tab',
      retentionDays: 'Retention', retentionDaysSub: 'Older records are deleted automatically',
      unitMs: 'ms', unitPoints: 'points', unitDays: 'days',
      advancedTitle: 'Advanced',
      networkCommand: 'Network counter command', networkCommandSub: 'Command printing /proc/net/dev-formatted output when /proc/net is blocked',
      hostProcPath: 'Host /proc mount', hostProcPathSub: 'Read-only mount of the host /proc inside a container; empty auto-detects',
    };

    // ── 样式 ───────────────────────────────────────────────────────

    const CSS = `
.ohfs-section{display:flex;flex-direction:column;gap:20px;width:100%;min-width:0;max-width:720px;padding:8px 0 24px;color:var(--dsw-alias-label-primary)}
.ohfs-title{margin:0;font-size:18px;line-height:28px;font-weight:500}
.ohfs-card{display:flex;flex-direction:column;padding:4px 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}
.ohfs-card-title{margin:10px 0 2px;font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.ohfs-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;align-items:center;padding:9px 0;border-top:1px solid var(--dsw-alias-border-l1)}
.ohfs-row:first-of-type{border-top:none}
.ohfs-row-label{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:14px;line-height:20px}
.ohfs-row-sub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.ohfs-row-ctl{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
.ohfs-inline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.ohfs-unit{font-size:12px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.ohfs-input{box-sizing:border-box;min-width:0;width:230px;padding:5px 8px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px}
.ohfs-input-sm{width:100px}
.ohfs-input-num{width:96px;text-align:right}
.ohfs-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.ohfs-input:disabled{opacity:.5}
.ohfs-select{width:auto;min-width:210px;padding-right:24px}
.ohfs-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);cursor:pointer;transition:background .15s,border-color .15s}
.ohfs-switch.on{background:var(--dsw-alias-brand-primary);border-color:transparent}
.ohfs-switch .ohfs-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}
.ohfs-switch.on .ohfs-knob{transform:translateX(16px)}
.ohfs-switch:disabled{opacity:.5;cursor:default}
.ohfs-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.ohfs-facts{display:flex;flex-direction:column;gap:2px;padding:8px 0 10px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);border-top:1px solid var(--dsw-alias-border-l1)}
.ohfs-fact b{font-weight:500;color:var(--dsw-alias-label-primary)}
.ohfs-fact b[data-ok="0"]{color:var(--dsw-alias-state-error-primary)}
.ohfs-tag{margin-left:6px;padding:0 6px;border-radius:4px;font-size:11px;line-height:16px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.ohfs-chain{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 14px;margin:0;padding:6px 0 10px;font-size:12px;line-height:18px;border-top:1px solid var(--dsw-alias-border-l1)}
.ohfs-chain dt{color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.ohfs-chain dd{margin:0;color:var(--dsw-alias-label-secondary)}
.ohfs-foot{position:sticky;bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;padding:10px 14px;border-radius:var(--dsw-radius-xl);border:.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill)}
.ohfs-status{flex:1 1 200px;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.ohfs-status[data-kind=dirty]{color:var(--dsw-alias-state-warn-label)}
.ohfs-status[data-kind=ok]{color:var(--dsw-alias-state-success-primary)}
.ohfs-status[data-kind=error]{color:var(--dsw-alias-state-error-primary)}
.ohfs-actions{display:flex;align-items:center;gap:8px;margin-left:auto}
.ohfs-ro{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.ohfs-btn{padding:5px 14px;border-radius:var(--dsw-radius-sm,6px);border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
@media(hover:hover){.ohfs-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
.ohfs-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.ohfs-btn:disabled{opacity:.5;cursor:default}
.ohfs-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
@media(hover:hover){.ohfs-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground)}}
.ohfs-state{padding:24px 0;text-align:center;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
.ohfs-state-actions{display:flex;justify-content:center;gap:8px;margin-top:10px}
@media(max-width:520px){.ohfs-row{grid-template-columns:minmax(0,1fr)}.ohfs-row-ctl,.ohfs-inline{justify-content:flex-start}.ohfs-input{width:100%;flex:1 1 160px}.ohfs-select{width:100%}}
`;

    /** 样式只注入一份；返回清理函数（仅移除本次创建的节点）。 */
    function injectStyle() {
      const existing = document.querySelector('style[data-dsh-overhaul="float-settings"]');
      if (existing) return function () {};
      const el = document.createElement('style');
      el.setAttribute('data-dsh-overhaul', 'float-settings');
      el.textContent = CSS;
      document.head.appendChild(el);
      return function () { el.remove(); };
    }

    // ── 控件 ───────────────────────────────────────────────────────

    function Card({ title, children }) {
      return h('section', { className: 'ohfs-card' }, h('h3', { className: 'ohfs-card-title' }, title), children);
    }

    function Row({ label, sub, children }) {
      return h('div', { className: 'ohfs-row' },
        h('div', { className: 'ohfs-row-label' }, h('div', null, label), sub ? h('div', { className: 'ohfs-row-sub' }, sub) : null),
        h('div', { className: 'ohfs-row-ctl' }, children));
    }

    function Switch({ checked, onChange, disabled, label }) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label,
        className: checked ? 'ohfs-switch on' : 'ohfs-switch', disabled,
        onClick: () => onChange(!checked),
      }, h('span', { className: 'ohfs-knob' }));
    }

    function TextInput({ value, onChange, disabled, placeholder, className, attrs }) {
      return h('input', {
        type: 'text', className: className ? `ohfs-input ${className}` : 'ohfs-input',
        value: value ?? '', placeholder, disabled, spellCheck: false, autoComplete: 'off',
        onChange: (e) => onChange(e.target.value),
        ...attrs,
      });
    }

    /** 数字输入：空串原样进草稿（保存时由 Host 校验报错），否则转 number。 */
    function NumberInput({ value, onChange, disabled, min, max, step, unit, ariaLabel }) {
      return h('div', { className: 'ohfs-inline' },
        h('input', {
          type: 'number', className: 'ohfs-input ohfs-input-num', value: value ?? '',
          min, max, step, disabled, 'aria-label': ariaLabel,
          onChange: (e) => onChange(e.target.value === '' ? '' : Number(e.target.value)),
        }),
        unit ? h('span', { className: 'ohfs-unit' }, unit) : null);
    }

    function Select({ value, onChange, disabled, options, ariaLabel }) {
      return h('select', {
        className: 'ohfs-input ohfs-select', value, disabled, 'aria-label': ariaLabel,
        onChange: (e) => onChange(e.target.value),
      }, options.map(([id, label]) => h('option', { key: id, value: id }, label)));
    }

    // ── 页面 ───────────────────────────────────────────────────────

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    /** 来源清单 → 文案：['cpuidle','os'] → "cpuidle → os 模块"；device 是单个字符串。 */
    const chainText = (list, t) => (Array.isArray(list)
      ? (list.length ? list.map((k) => t(`src_${k}`)).join(' → ') : t('none'))
      : t(`src_${list}`));
    /** 配对输出只取第一行有内容的句子，adb 的成功信息在第二行。 */
    const brief = (output) => String(output ?? '').split('\n').map((s) => s.trim()).filter(Boolean).slice(-1)[0] ?? '';
    const shortSerial = (s) => (s.length > 24 ? `${s.slice(0, 22)}…` : s);

    /** 保存后组件重启：轮询到路由回来为止（最多 RESTART_WAIT_MS）。 */
    async function waitApi() {
      const until = Date.now() + RESTART_WAIT_MS;
      while (Date.now() < until) {
        try {
          const res = await fetch(API, { cache: 'no-store' });
          if (res.ok) return true;
        } catch {
          /* 路由还没回来 */
        }
        await sleep(500);
      }
      return false;
    }

    function Section({ t }) {
      const [data, setData] = useState(null);
      const [draft, setDraft] = useState(null);
      const [loadError, setLoadError] = useState('');
      const [notice, setNotice] = useState(null); // { kind: 'ok'|'error', text }
      const [saving, setSaving] = useState(false);
      const [busy, setBusy] = useState(''); // 'connect' | 'pair'
      const [pairAddr, setPairAddr] = useState('');
      const [pairCode, setPairCode] = useState('');
      const mounted = useRef(true);
      useEffect(function () {
        mounted.current = true;
        const removeStyle = injectStyle();
        return function () { mounted.current = false; removeStyle(); };
      }, []);
      /** 轮询时据此判断能否用服务端配置覆盖草稿。 */
      const draftRef = useRef(null);
      draftRef.current = draft;

      const load = useCallback(async function () {
        setLoadError('');
        try {
          const res = await fetch(API, { cache: 'no-store' });
          const body = await res.json().catch(function () { return null; });
          if (!res.ok || !body || body.ok !== true) throw new Error((body && body.error) || ('HTTP ' + res.status));
          if (!mounted.current) return;
          setData(body);
          setDraft(body.config);
        } catch (error) {
          if (mounted.current) setLoadError((error && error.message) || String(error));
        }
      }, []);

      /** 只刷新状态（环境 / adb）；有未保存修改时不碰草稿。 */
      const refresh = useCallback(async function () {
        if (draftRef.current === null) return;
        try {
          const res = await fetch(API, { cache: 'no-store' });
          const body = await res.json().catch(function () { return null; });
          if (res.ok && body && body.ok && mounted.current) setData(body);
        } catch {
          /* 组件重启间隙 */
        }
      }, []);

      useEffect(function () {
        void load();
        const timer = setInterval(function () { if (!document.hidden) void refresh(); }, STATUS_POLL_MS);
        return function () { clearInterval(timer); };
      }, [load, refresh]);

      const dirty = !!(data && draft && EDIT_KEYS.some((k) => draft[k] !== data.config[k]));
      const ro = !data || !data.editable;
      const set = function (key, value) { setDraft(function (d) { return { ...d, [key]: value }; }); setNotice(null); };
      const post = async (url, payload) => {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        return { res, body: await res.json().catch(function () { return null; }) };
      };

      const save = async function () {
        if (!dirty || saving || ro) return;
        const patch = {};
        for (const k of EDIT_KEYS) if (draft[k] !== data.config[k]) patch[k] = draft[k];
        setSaving(true);
        setNotice(null);
        try {
          const { res, body } = await post(API, patch);
          if (!res.ok) {
            const issue = body?.issues?.[0];
            throw new Error(issue ? `${issue.path.join('.')}: ${issue.message}` : (body?.error || ('HTTP ' + res.status)));
          }
        } catch (error) {
          // 网络层错误（TypeError）：多半是组件按新配置重启的瞬间，等路由回来再重读；其它按失败展示。
          if (!(error instanceof TypeError)) {
            if (mounted.current) setNotice({ kind: 'error', text: t('saveFailed', { error: error.message }) });
            setSaving(false);
            return;
          }
        }
        await waitApi();
        await load();
        if (mounted.current) setNotice({ kind: 'ok', text: t('saved') });
        setSaving(false);
      };

      const connect = async function () {
        if (busy) return;
        setBusy('connect');
        setNotice(null);
        try {
          const { res, body } = await post(CONNECT_API, { address: (draft?.adbAddress ?? '').trim() });
          if (!mounted.current) return;
          const output = body?.output || body?.error || ('HTTP ' + res.status);
          setNotice(body?.ok ? { kind: 'ok', text: t('adbConnected', { output: brief(output) }) } : { kind: 'error', text: t('adbConnectFailed', { output: brief(output) }) });
          await refresh();
        } catch (error) {
          if (mounted.current) setNotice({ kind: 'error', text: String((error && error.message) || error) });
        } finally {
          if (mounted.current) setBusy('');
        }
      };

      const pair = async function () {
        if (busy) return;
        setBusy('pair');
        setNotice(null);
        try {
          const { res, body } = await post(PAIR_API, { address: pairAddr.trim(), code: pairCode.trim() });
          if (!mounted.current) return;
          const output = body?.output || body?.error || ('HTTP ' + res.status);
          setNotice(body?.ok ? { kind: 'ok', text: t('adbPaired', { output: brief(output) }) } : { kind: 'error', text: t('adbPairFailed', { output: brief(output) }) });
        } catch (error) {
          if (mounted.current) setNotice({ kind: 'error', text: String((error && error.message) || error) });
        } finally {
          if (mounted.current) setBusy('');
        }
      };

      if (loadError) {
        return h('div', { className: 'ohfs-section' },
          h('div', { className: 'ohfs-state' }, t('loadFailed', { error: loadError })),
          h('div', { className: 'ohfs-state-actions' }, h('button', { className: 'ohfs-btn', onClick: load }, t('retry'))));
      }
      if (!data || !draft) return h('div', { className: 'ohfs-section' }, h('div', { className: 'ohfs-state' }, t('loading')));

      // 环境档案预览：选「自动」时看探测到的档案，否则看所选的。
      const envId = draft.environment === 'auto' ? data.env.id : draft.environment;
      const profile = data.profiles[envId] || { cpu: [], gpu: [], net: [], battery: [], load: [], uptime: [], device: 'hostname' };
      const adb = data.adb;
      const statusKind = notice ? notice.kind : dirty ? 'dirty' : 'sync';
      const statusText = notice ? notice.text : dirty ? t('unsaved') : t('inSync');

      return h('div', { className: 'ohfs-section' },
        h('h2', { className: 'ohfs-title' }, t('title')),

        h(Card, { title: t('envTitle') },
          h(Row, { label: t('envRow'), sub: t('envRowSub') },
            h(Select, { value: draft.environment, disabled: ro, onChange: (v) => set('environment', v), ariaLabel: t('envRow'),
              options: ENV_IDS.map((id) => [id, t(`env_${id}`)]) })),
          h('div', { className: 'ohfs-facts' },
            h('span', { className: 'ohfs-fact' }, t('envDetected'), ' ', h('b', null, t(`env_${data.env.id}`)),
              data.env.forced ? h('span', { className: 'ohfs-tag' }, t('envForced')) : null),
            data.env.evidence.length ? h('span', { className: 'ohfs-fact' }, data.env.evidence.join(' · ')) : null),
          h('dl', { className: 'ohfs-chain' },
            METRICS.map(([key, label]) => h('div', { key, style: { display: 'contents' } },
              h('dt', null, t(label)), h('dd', null, chainText(profile[key], t)))))),

        h(Card, { title: t('adbTitle') },
          h(Row, { label: t('adbEnable'), sub: t('adbEnableSub') },
            h(Switch, { checked: !!draft.adbEnabled, disabled: ro, onChange: (v) => set('adbEnabled', v), label: t('adbEnable') })),
          h(Row, { label: t('adbAddress'), sub: t('adbAddressSub') },
            h('div', { className: 'ohfs-inline' },
              h(TextInput, { value: draft.adbAddress, disabled: ro, placeholder: t('adbAddressPh'), onChange: (v) => set('adbAddress', v), attrs: { 'aria-label': t('adbAddress') } }),
              h('button', { className: 'ohfs-btn', disabled: ro || !!busy, onClick: connect }, busy === 'connect' ? t('connecting') : t('connect')))),
          h(Row, { label: t('adbPair'), sub: t('adbPairSub') },
            h('div', { className: 'ohfs-inline' },
              h(TextInput, { value: pairAddr, disabled: ro, placeholder: t('pairAddrPh'), onChange: setPairAddr, attrs: { 'aria-label': t('adbPair') } }),
              h(TextInput, { value: pairCode, disabled: ro, placeholder: t('pairCodePh'), onChange: setPairCode, className: 'ohfs-input-sm', attrs: { inputMode: 'numeric', maxLength: 6, 'aria-label': t('pairCodePh') } }),
              h('button', { className: 'ohfs-btn', disabled: ro || !!busy || !pairAddr.trim() || !/^\d{6}$/.test(pairCode.trim()), onClick: pair }, busy === 'pair' ? t('pairing') : t('pairBtn')))),
          h('div', { className: 'ohfs-facts' },
            h('span', { className: 'ohfs-fact' }, t('adbBin'), ' ', h('b', { 'data-ok': adb.available ? '1' : '0' }, adb.available ? t('adbBinOk') : t('adbBinMissing')),
              ' · ', t('adbStream'), ' ', h('b', null, t(`state_${adb.state}`)),
              adb.state === 'running' && adb.lastRecordAgeMs !== null ? ` · ${t('lastRecord', { sec: Math.max(0, Math.round(adb.lastRecordAgeMs / 1000)) })}` : null),
            h('span', { className: 'ohfs-fact' }, t('devices'), ' ', h('b', null),
              adb.devices.length ? adb.devices.map((d) => `${shortSerial(d.serial)} (${d.state})`).join(', ') : t('noDevices')))),

        h(Card, { title: t('displayTitle') },
          [['showNetwork', 'showNetwork'], ['showTemperature', 'showTemperature'], ['showGpu', 'showGpu'],
            ['showBattery', 'showBattery'], ['showSwap', 'showSwap'], ['showDisk', 'showDisk']].map(([key, label]) =>
            h(Row, { key, label: t(label), sub: t(`${label}Sub`) },
              h(Switch, { checked: !!draft[key], disabled: ro, onChange: (v) => set(key, v), label: t(label) })))),

        h(Card, { title: t('samplingTitle') },
          h(Row, { label: t('sampleInterval'), sub: t('sampleIntervalSub') },
            h(NumberInput, { value: draft.sampleIntervalMs, disabled: ro, min: 500, max: 3600000, step: 500, unit: t('unitMs'), ariaLabel: t('sampleInterval'), onChange: (v) => set('sampleIntervalMs', v) })),
          h(Row, { label: t('historyPoints'), sub: t('historyPointsSub') },
            h(NumberInput, { value: draft.historyPoints, disabled: ro, min: 8, max: 720, step: 1, unit: t('unitPoints'), ariaLabel: t('historyPoints'), onChange: (v) => set('historyPoints', v) })),
          h(Row, { label: t('recordHistory'), sub: t('recordHistorySub') },
            h(Switch, { checked: !!draft.recordHistory, disabled: ro, onChange: (v) => set('recordHistory', v), label: t('recordHistory') })),
          h(Row, { label: t('retentionDays'), sub: t('retentionDaysSub') },
            h(NumberInput, { value: draft.historyRetentionDays, disabled: ro, min: 1, max: 90, step: 1, unit: t('unitDays'), ariaLabel: t('retentionDays'), onChange: (v) => set('historyRetentionDays', v) }))),

        h(Card, { title: t('advancedTitle') },
          h(Row, { label: t('networkCommand'), sub: t('networkCommandSub') },
            h(TextInput, { value: draft.networkCommand, disabled: ro, placeholder: 'su -c cat /proc/net/dev', onChange: (v) => set('networkCommand', v), attrs: { 'aria-label': t('networkCommand') } })),
          h(Row, { label: t('hostProcPath'), sub: t('hostProcPathSub') },
            h(TextInput, { value: draft.hostProcPath, disabled: ro, placeholder: '/host/proc', onChange: (v) => set('hostProcPath', v), attrs: { 'aria-label': t('hostProcPath') } }))),

        h('div', { className: 'ohfs-foot' },
          h('span', { className: 'ohfs-status', 'data-kind': statusKind }, statusText),
          h('div', { className: 'ohfs-actions' },
            ro ? h('span', { className: 'ohfs-ro' }, t('notEditable')) : null,
            h('button', { className: 'ohfs-btn', disabled: !dirty || saving, onClick: function () { setDraft(data.config); setNotice(null); } }, t('discard')),
            h('button', { className: 'ohfs-btn ohfs-btn-primary', disabled: !dirty || saving || ro, onClick: save }, saving ? t('saving') : t('save')))));
    }

    /** 导航图标：仪表盘（圆弧 + 指针）。 */
    function NavIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16;
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, style: { display: 'block' },
      },
        h('path', { d: 'M4.5 16.5a8 8 0 1 1 15 0', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' }),
        h('path', { d: 'M12 15.5l3.5-4.5', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' }),
        h('circle', { cx: 12, cy: 15.5, r: 1.4, fill: 'currentColor' }));
    }

    return { Section, NavIcon, locale: { zh, en } };
  },
});
