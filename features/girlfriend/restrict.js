/**
 * @local/dsh-oh/girlfriend-restrict —— Girlfriend 预设内的子路径插件。
 *
 * deny 继承的全局 MCP 加载器工具，断掉整条 MCP 工具链
 * （真实工具只能通过加载器按需挂进来）。仅作用于 girlfriend 预设的
 * 隔离作用域，不影响其它 Agent。
 */

import { GIRLFRIEND_DENY_DEFAULT } from './preset.js';

export const Config = {
  '~standard': {
    validate(raw) {
      if (raw !== undefined && (typeof raw !== 'object' || Array.isArray(raw))) {
        return { issues: [{ path: [], message: 'config must be an object' }] };
      }
      const deny = raw?.deny;
      if (deny === undefined) return { value: { deny: [...GIRLFRIEND_DENY_DEFAULT] } };
      if (!Array.isArray(deny) || deny.some((item) => typeof item !== 'string')) {
        return { issues: [{ path: ['deny'], message: 'must be an array of strings' }] };
      }
      return { value: { deny: [...deny] } };
    },
  },
};

export const inject = ['tools'];

export function apply(ctx, config) {
  ctx.effect(
    () => ctx.tools.restrict({ deny: config.deny }),
    'dsh-oh: girlfriend restrict tools',
  );
}
