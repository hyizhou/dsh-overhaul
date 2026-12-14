/**
 * Login Hider —— Host 功能点（子路径插件 @local/dsh-oh/login-hider）。
 *
 * 以「开关代理」的方式隐藏侧栏「更多」菜单里的「登录」项：
 *   本组件开启  →  禁用宿主的 ui-settings-account（账号菜单/登录/反馈/账号页）
 *   本组件关闭  →  重新启用 ui-settings-account
 *
 * 为什么是禁整个插件而不是 CSS 隐藏：
 * 该菜单由 @deepseek-ai/dsh-client-ui-settings-account 的 AccountMenu 以
 * portal 渲染，不挂任何插件 slot，宿主也没有提供开关；Slots 服务只有只读
 * 的 entriesOfSlot、没有移除他人注册项的 API。用户确认账号相关功能
 * （登录 / 账号页 / 欠费提醒 / 桌面引导）全部用不到，所以直接通过
 * pluginManager 翻转该插件行的 enabled，干净且可逆。
 *
 * 为什么翻转动作放在 Client 而不是这里：
 * 本组件是在 DSH 的 HMR 事务中被加载的（AsyncLocalStorage 标记），而
 * setPluginEnabled 内部走 hmr.runExclusive，会以「HMR transactions cannot
 * be nested」拒绝——且 ALS 上下文会被所有异步分支继承，setTimeout /
 * setImmediate / fs.watch / child_process 回调都逃不出去，重试无效。
 * Client 的 remote 调用从 gateway 根上下文进入 Host，不在事务内，所以
 * 由 Client 半体在对账时执行翻转。
 *
 * Host 侧因此只暴露一个匿名探针路由，供 Client 判断本组件是否启用：
 *
 *   GET /api/login-hider/ping  →  { ok: true }
 *
 * 依赖关系已核对：ui-chat 不依赖它；ui-read-aloud / voice-input 对它的
 * accountSignIn 是可选注入（服务缺失即跳过，不报错）。
 */

const PING_PATH = '/api/login-hider/ping';

/** 宿主里负责账号菜单 / 登录 / 账号页的插件行 id（dsh-web-app bundle 内）。 */
export const TARGET_ROW_ID = 'include:ui-settings-account';

/** 配置模式（Standard Schema；本组件暂无可配项，接受空对象）。 */
export const Config = {
  '~standard': {
    validate(raw) {
      if (raw !== undefined && (typeof raw !== 'object' || Array.isArray(raw))) {
        return { issues: [{ path: [], message: 'config must be an object' }] };
      }
      return { value: {} };
    },
  },
};

/** 插件入口：注册探针路由。无 webServer（headless profile）时保持惰性。 */
export function apply(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: PING_PATH,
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
            response.end(JSON.stringify({ ok: true, target: TARGET_ROW_ID }));
          },
        }),
      'dsh-oh/login-hider: ping route',
    );
  });
}
