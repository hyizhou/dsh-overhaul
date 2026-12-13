// 女友模式的工具屏蔽插件：deny 继承的全局 MCP 加载器工具，
// 断掉整条 MCP 工具链（真实工具只能通过加载器按需挂进来）。
export const Config = {
  deny: {
    type: 'array',
    inner: { type: 'string' },
    default: ['mcp__webSearch__load_tools', 'mcp__webReader__load_tools'],
    description: '要屏蔽的工具名；MCP 加载器工具名可整链屏蔽其 server 的工具。',
  },
};

export const inject = ['tools'];

export function apply(ctx, config) {
  ctx.effect(() => {
    const off = ctx.tools.restrict({ deny: config.deny });
    return off;
  });
}
