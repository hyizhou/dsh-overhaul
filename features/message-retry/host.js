/**
 * Message Retry —— Host 功能点：消息编辑与重试。
 *
 * 本功能点的 UI 与会话分支逻辑在 Client 半体（client.js）中实现；
 * Host 侧只负责暴露匿名配置路由，供 Client 的 5 秒对账循环探测
 * 组件是否启用，并下发两个开关：
 *
 *   GET /api/message-retry/config   → { enableEdit, enableRetry }
 *
 * 对同一路由的 HEAD 请求返回 200 空体（探测只看状态码）。
 */

const API_PATH = '/api/message-retry/config';

const DEFAULTS = {
  enableEdit: true,
  enableRetry: true,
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

      for (const key of Object.keys(src)) {
        if (!(key in DEFAULTS)) {
          issues.push({ path: [key], message: 'unknown config key' });
        }
      }
      if (src.enableEdit !== undefined && typeof src.enableEdit !== 'boolean') {
        issues.push({ path: ['enableEdit'], message: 'must be a boolean' });
      } else if (src.enableEdit !== undefined) {
        config.enableEdit = src.enableEdit;
      }
      if (src.enableRetry !== undefined && typeof src.enableRetry !== 'boolean') {
        issues.push({ path: ['enableRetry'], message: 'must be a boolean' });
      } else if (src.enableRetry !== undefined) {
        config.enableRetry = src.enableRetry;
      }
      return issues.length ? { issues } : { value: config };
    },
  },
};

/**
 * 插件入口（子路径插件 dsh-overhaul/message-retry）。
 * config 由本行 Config 校验解析：{ enableEdit, enableRetry }
 */
export function apply(ctx, config) {
  // 通过 DSH web 服务器暴露配置路由。无 webServer（headless profile）时保持惰性。
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          auth: 'anonymous',
          handler(request, response) {
            if (request.method !== 'GET' && request.method !== 'HEAD') {
              // 与宿主 webserver 的 405 约定一致（readResource 返回
              // `allow: GET, HEAD`），显式声明本路由只支持的方法。
              response.writeHead(405, {
                'Content-Type': 'text/plain; charset=utf-8',
                Allow: 'GET, HEAD',
              });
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
                enableEdit: config.enableEdit,
                enableRetry: config.enableRetry,
              }),
            );
          },
        }),
      'dsh-overhaul/message-retry: config route',
    );
  });
}
