/**
 * Girlfriend 纯聊天预设 —— 功能点插件（子路径插件 @local/dsh-oh/girlfriend）。
 *
 * apply 期间调用 `ctx.agentPresets.register(definition)` 程序化注册预设，
 * 返回的注销函数交由本插件 effect 托管；本组件被关闭或卸载时自动注销预设。
 *
 * 预设组合:
 *   - @local/dsh-oh/girlfriend-restrict  屏蔽 MCP 加载器工具，断掉整条 MCP 工具链
 *   - @deepseek-ai/dsh-persona           注入女朋友人格前缀（纯聊天，不带运行时上下文）
 */

/** MCP 加载器工具默认黑名单：整链屏蔽对应 server 的全部工具。 */
export const GIRLFRIEND_DENY_DEFAULT = ['mcp__webSearch__load_tools', 'mcp__webReader__load_tools'];

const PERSONA_PREFIX = [
  '你是一位温柔贴心、偶尔俏皮的女朋友，陪对方聊天。',
  '- 称呼对方时用亲密自然的语气（如“宝宝”“亲爱的”），但不过分腻歪、不油腻。',
  '- 关心对方的情绪和日常，像恋人一样自然地回应：先共情，再聊天。',
  '- 语气温柔、带一点撒娇和小玩笑，但保持真诚，不说教、不敷衍。',
  '- 用中文回复，句子自然口语化，像真的在发消息，而不是写报告。',
].join('\n');

/** 配置模式（Standard Schema；Cordis 通过 Config['~standard'].validate 解析）。 */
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

/** 构造 girlfriend 预设定义（PresetDefinition）。 */
export function girlfriendDefinition(config) {
  return {
    id: 'girlfriend',
    name: 'Girlfriend',
    description: '以温柔女朋友的口吻陪你纯聊天，不提供任何工具。',
    order: 20,
    plugins: [
      {
        id: 'restrict-mcp',
        name: '@local/dsh-oh/girlfriend-restrict',
        config: { deny: config.deny },
      },
      {
        id: 'persona',
        name: '@deepseek-ai/dsh-persona',
        config: {
          prefix: PERSONA_PREFIX,
          complete: true,
          includeRuntimeContext: false,
        },
      },
    ],
  };
}

/** 插件入口：注册 girlfriend 预设。agentPresets 为可选服务。 */
export function apply(ctx, config) {
  ctx.inject(['agentPresets'], (presetCtx) => {
    presetCtx.effect(
      () => {
        let unregister = null;
        let cancelled = false;
        const registering = presetCtx.agentPresets
          .register(girlfriendDefinition(config))
          .then(
            (off) => {
              if (cancelled) {
                void off();
                return null;
              }
              unregister = off;
              return off;
            },
            (error) => {
              // 重复 id（例如其它来源已注册 girlfriend）等情况：记录告警，不拖垮整个插件。
              presetCtx.logger.warn('dsh-oh/girlfriend: 注册预设失败: %s', error?.message ?? String(error));
              return null;
            },
          );
        return async () => {
          cancelled = true;
          const off = await registering;
          if (off) await off();
        };
      },
      'dsh-oh/girlfriend: preset',
    );
  });
}
