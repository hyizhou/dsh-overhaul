/**
 * Login Hider —— Host 侧开关协调器。
 *
 * 由包根插件 index.js（id: dsh-overhaul）挂载，监听宿主 pluginManager 的
 * `plugin-manager/operation` 事件，把组件行 `include:dsh-overhaul-login-hider`
 * 的开关状态**对称**同步到宿主账号插件组：
 *
 *   - 组件开启 → 按依赖序禁用
 *       1. include:ui-account-notifications（硬 inject accountUi）
 *       2. include:ui-settings-account（提供 accountUi 与侧栏「更多 / 登录」入口）
 *   - 组件关闭 → 按反序恢复（先提供者后依赖者），登录入口立即回来
 *   - 整包禁用/卸载且组件原本开启 → 待本包行释放后自动恢复账号插件组
 *   - 冷启动（含安装后首次激活、容器重启）→ 补一次对账，把账号插件组
 *     收敛到与组件开关一致的状态
 *
 * 为什么放在 Host 监听 `plugin-manager/operation`（而非 Client 或 host.js apply）：
 *   1. host.js 的 apply/dispose 在 HMR 事务（hmr.runExclusive / AsyncLocalStorage）
 *      内运行，其中再调 setPluginEnabled 会被「HMR transactions cannot be
 *      nested」拒绝。而 `plugin-manager/operation` 的 `started` 在 withFileLock
 *      之前、`settled` 在锁外派发，都不在事务内，可安全调用。
 *   2. 旧版放 Client 的硬伤：状态（weDisabled）只在浏览器内存里，刷新页面或
 *      重启后关闭组件无法恢复宿主行（这正是「关了开关登录按钮不回来」的根因）；
 *      Client HMR 触发的 effect 清理还会被误当成「组件关闭」；依赖页面轮询，
 *      多标签竞态、无页面时不生效。
 *   3. 放 Host 后：无轮询、即时生效、不依赖浏览器页面、刷新/HMR/重启全部稳定。
 *
 * 「收敛」而非「按事件方向翻转」：每次都重新读取组件行当前状态再对齐目标组，
 * 天然幂等、自愈，多次快速来回拨动也不会错序。
 */

export const BUNDLE_NAME = 'dsh-overhaul';
export const LOGIN_HIDER_ENTRY_ID = 'include:dsh-overhaul-login-hider';

/** 禁用顺序：先依赖者，后提供者（避免 ui-account-notifications 卡 waiting for activation）。 */
export const DISABLE_ORDER = [
  'include:ui-account-notifications',
  'include:ui-settings-account',
];

/** 恢复顺序：先提供者，后依赖者。 */
export const ENABLE_ORDER = [
  'include:ui-settings-account',
  'include:ui-account-notifications',
];

function formatFailure(res) {
  return res?.error?.diagnostic ?? res?.error?.code ?? res?.application ?? 'unknown';
}

function isNestedHmrError(diag) {
  return typeof diag === 'string' && diag.includes('HMR transactions cannot be nested');
}

/**
 * 把目标账号插件组同步到 hide 指定的状态（true=禁用，false=启用）。
 * 任一行不可修改或翻转未生效时立即中止，绝不留下「依赖者开、提供者关」的残缺态。
 */
export async function applyTargetGroup(pm, hide, options = {}) {
  const { shouldContinue = () => true, warn = (...args) => console.warn(...args) } = options;
  const order = hide ? DISABLE_ORDER : ENABLE_ORDER;
  const desired = !hide;

  if (!shouldContinue()) return;
  const plugins = await pm.listPlugins();
  if (!Array.isArray(plugins)) throw new Error(`listPlugins 返回非数组: ${typeof plugins}`);
  if (!shouldContinue()) return;

  const byId = new Map(plugins.map((p) => [p.entryId, p]));
  for (const id of order) {
    if (!shouldContinue()) return;
    const row = byId.get(id);
    if (!row) continue; // 非 Web profile 下没有这些行：静默跳过
    if (row.enabled === desired) continue;
    if (row.readOnlyReason) {
      warn(`[dsh-overhaul] login-hider: ${id} 不可修改（${row.readOnlyReason}），中止本轮同步`);
      return;
    }
    const res = await pm.setPluginEnabled(id, desired);
    if (res?.application === 'failed' || res?.application === 'overridden' || res?.error) {
      const diag = formatFailure(res);
      if (isNestedHmrError(diag)) return; // 不在事务内的路径不应出现；保险起见静默放弃
      warn(`[dsh-overhaul] login-hider: 设置 ${id}=${desired} 未生效（${diag}），中止本轮同步`);
      return;
    }
  }
}

/**
 * 读取 login-hider 组件行当前状态，把账号插件组收敛到一致：
 * 组件启用 → 禁用目标组；组件禁用 → 恢复目标组；组件行不存在 → 不动。
 */
export async function convergeGroup(pm, shouldContinue = () => true, warn = (...args) => console.warn(...args)) {
  if (!shouldContinue()) return;
  const plugins = await pm.listPlugins();
  if (!shouldContinue()) return;
  const self = Array.isArray(plugins) ? plugins.find((p) => p.entryId === LOGIN_HIDER_ENTRY_ID) : null;
  if (!self) return; // 组件行不存在（未插入/被删）：不做任何事
  await applyTargetGroup(pm, self.enabled === true, { shouldContinue, warn });
}

/**
 * 在包根上下文挂载协调器。惰性 inject pluginManager：不影响没有 pluginManager
 * 的 profile，也不阻塞包根行立即激活（client-modules 靠包根行发现 client.js）。
 */
export function attachLoginHiderCoordinator(ctx, options = {}) {
  const startupDelayMs = options.startupDelayMs ?? 300;
  const bundlePollMs = options.bundlePollMs ?? 50;
  const bundleWaitTimeoutMs = options.bundleWaitTimeoutMs ?? 10000;
  const warn = options.warn ?? ((...args) => {
    if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(...args);
    else console.warn(...args);
  });

  ctx.inject(['pluginManager'], (pmCtx) => {
    const pm = pmCtx.pluginManager;
    let disposed = false;
    let generation = 0;
    let queue = Promise.resolve();
    let startupTimer = null;

    const enqueue = (task) => {
      const myGen = ++generation;
      queue = queue
        .catch(() => {})
        .then(() => task(myGen))
        .catch((error) => {
          warn('[dsh-overhaul] login-hider: 同步宿主账号插件失败:', error?.message ?? error);
        });
      return queue;
    };

    const handleOperation = (op) => {
      if (!op || typeof op !== 'object') return;

      // 1. 组件行开关完成 / 2. 整包启用或安装完成 → 收敛到组件当前状态。
      //    （不再信任 op.enabled 决定方向：读实时状态天然幂等、防竞态。）
      const isRowToggle = op.phase === 'settled'
        && op.reason === 'plugin'
        && op.target === LOGIN_HIDER_ENTRY_ID
        && typeof op.enabled === 'boolean'
        && (op.application === 'applied' || op.application === 'restart-required');
      const isBundleEnable = op.phase === 'settled'
        && (op.reason === 'bundle' || op.reason === 'install')
        && op.target === BUNDLE_NAME
        && op.enabled === true
        && (op.application === 'applied' || op.application === 'restart-required');
      if (isRowToggle || isBundleEnable) {
        if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
        void enqueue((myGen) =>
          convergeGroup(pm, () => !disposed && myGen === generation, warn),
        );
        return;
      }

      // 3. 整包被禁用/卸载：`started` 触发时本插件尚未销毁，立刻捕获禁用前的
      //    组件状态；若组件原本开启，等本包行释放后再恢复宿主账号插件组。
      //    恢复动作不读组件行状态（那时它已经禁用/不存在），直接按 hide=false 执行。
      if (
        op.phase === 'started'
        && op.target === BUNDLE_NAME
        && ((op.reason === 'bundle' && op.enabled === false) || op.reason === 'remove')
      ) {
        const beforePromise = pm.listPlugins().catch(() => null);
        const hasHmr = typeof pmCtx.get === 'function' ? pmCtx.get('hmr') !== undefined : true;
        void (async () => {
          try {
            const before = await beforePromise;
            const selfBefore = Array.isArray(before)
              ? before.find((p) => p.entryId === LOGIN_HIDER_ENTRY_ID)
              : null;
            if (selfBefore?.enabled !== true) return; // 组件本来就关着：账号插件组保持原状

            const deadline = Date.now() + bundleWaitTimeoutMs;
            while (Date.now() < deadline) {
              await new Promise((resolve) => {
                const t = globalThis.setTimeout(resolve, bundlePollMs);
                t.unref?.();
              });
              if (hasHmr) {
                // HMR profile：等本包行被释放（coordinator dispose → disposed=true）
                // 再恢复，此时 HMR 事务已结束，setPluginEnabled 可以安全进入队列。
                if (!disposed) continue;
                await applyTargetGroup(pm, false, { warn });
                return;
              }
              // 无 HMR：变更只落盘、等重启生效，轮询 bundle 选择状态即可。
              const bundles = await pm.listBundles().catch(() => null);
              const selfBundle = Array.isArray(bundles)
                ? bundles.find((b) => b.name === BUNDLE_NAME)
                : null;
              if (selfBundle?.enabled === true) continue;
              await applyTargetGroup(pm, false, { warn });
              return;
            }
            warn('[dsh-overhaul] login-hider: 等待本包停用超时，跳过恢复宿主账号插件');
          } catch (error) {
            warn('[dsh-overhaul] login-hider: 随插件禁用/卸载恢复账号插件失败:', error?.message ?? error);
          }
        })();
      }
    };

    pmCtx.effect(() => {
      const offOp = pmCtx.on('plugin-manager/operation', handleOperation);

      // 冷启动补对账（容器重启、安装后首次激活、手工改配置后重启）：
      // 把账号插件组收敛到与组件开关一致；若已有事件抢先收敛，这里幂等无害。
      startupTimer = globalThis.setTimeout(() => {
        startupTimer = null;
        if (disposed) return;
        void enqueue((myGen) =>
          convergeGroup(pm, () => !disposed && myGen === generation, warn),
        );
      }, startupDelayMs);
      startupTimer.unref?.();

      return () => {
        disposed = true;
        if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
        offOp();
      };
    }, 'dsh-overhaul/login-hider: coordinator');
  });
}
