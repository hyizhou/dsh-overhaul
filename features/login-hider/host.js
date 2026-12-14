/**
 * Login Hider —— Host 功能点（子路径插件 @local/dsh-oh/login-hider）。
 *
 * 隐藏侧栏「更多」菜单（Account menu）里未登录状态下的「登录」项。
 *
 * 背景：该菜单由宿主 @deepseek-ai/dsh-client-ui-settings-account 的
 * AccountMenu 渲染，是 portal 弹层、不挂任何插件 slot，宿主也没有提供
 * 开关；Slots 服务只提供只读的 entriesOfSlot，没有移除他人注册项的 API。
 * 因此只能由 Client 半体注入一条 CSS，按菜单的语义类名 signedOutMenu
 * 精确命中。
 *
 * Host 侧本身没有逻辑，只暴露一个匿名探针路由，供 Client 对账循环
 * 判断本组件是否启用（对账循环以「路由是否存在」为开关信号）：
 *
 *   GET /api/login-hider/ping  →  { ok: true }
 */

const PING_PATH = '/api/login-hider/ping';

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
            response.end(JSON.stringify({ ok: true }));
          },
        }),
      'dsh-oh/login-hider: ping route',
    );
  });
}
