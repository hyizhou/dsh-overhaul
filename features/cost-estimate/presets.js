// ── 内置单价预设 ─────────────────────────────────────────────────
//
// 只为 DSH 自带的服务商预设填价（provider id 与宿主预设严格一致）：
//   deepseek-official  —— @deepseek-ai/dsh-llm-deepseek-api-key / -account 的路由名
//   zai-coding-cn      —— @deepseek-ai/dsh-llm-pi-ai 内置预设（open.bigmodel.cn Coding Plan）
//   zai                —— @deepseek-ai/dsh-llm-pi-ai 内置预设（api.z.ai，美元计价）
// 用户自建的服务商（strata / xingchen / basalt-ada …）一律不碰。
//
// 单位：元 / 百万 token（zai 为美元 / 百万 token，与宿主其它模型不混用，设置页不显示货币符号，由用户自知）。
// 价格来源（2026-12）：
//   DeepSeek  https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
//   智谱      https://docs.bigmodel.cn/cn/guide/start/pricing   https://docs.z.ai/guides/overview/pricing
//
// DeepSeek 官方本身就是分时价：北京时间周一至周五（不含法定节假日）9:00–12:00、14:00–18:00 为高峰，
// 其余时段半价。用 periods 表达为「高峰」时段（两个区间）+ base 为空闲价；节假日无法用每日区间表达，
// 节假日的消息会被按工作日算（偏高），文档注明。
//
// 补全规则（见 applyBuiltinPresets）：按 provider 补——内置 provider 只要用户数据里完全没有该 provider 的
// 条目（prices 里没有它的键、periods 里没有它的时段），就把该 provider 的条目 + 时段写进去；有一个就不动，
// 视为用户已接管。这样首次安装自动有价，用户删掉某个 provider 的全部条目再刷新也会被补回——
// 想「关掉」某模型的价格，把它改成 0 即可（0 也是已接管）。

const DEEPSEEK_PEAK_PERIODS = [
  { id: 'ds-peak-am', provider: 'deepseek-official', name: '高峰', ranges: [{ from: '09:00', to: '12:00' }] },
  { id: 'ds-peak-pm', provider: 'deepseek-official', name: '高峰', ranges: [{ from: '14:00', to: '18:00' }] },
];

export const BUILTIN_PRESETS = {
  'deepseek-official': {
    periods: DEEPSEEK_PEAK_PERIODS,
    prices: {
      'deepseek-official/deepseek-flash': {
        base: { input: 1, cacheRead: 0.02, output: 4 }, // 空闲
        'ds-peak-am': { input: 2, cacheRead: 0.04, output: 8 },
        'ds-peak-pm': { input: 2, cacheRead: 0.04, output: 8 },
      },
      'deepseek-official/deepseek-v4-pro': {
        base: { input: 4.5, cacheRead: 0.15, output: 13.5 },
        'ds-peak-am': { input: 9, cacheRead: 0.3, output: 27 },
        'ds-peak-pm': { input: 9, cacheRead: 0.3, output: 27 },
      },
    },
  },
  'zai-coding-cn': {
    periods: [],
    prices: {
      'zai-coding-cn/glm-5.4': { base: { input: 8, cacheRead: 2, output: 28 } },
      'zai-coding-cn/glm-5.3-flash': { base: { input: 0.8, cacheRead: 0.23, output: 2.8 } },
      'zai-coding-cn/glm-5.3-flashx': { base: { input: 2, cacheRead: 0.57, output: 7 } },
    },
  },
  zai: {
    periods: [],
    prices: {
      'zai/glm-5.4': { base: { input: 1.4, cacheRead: 0.26, output: 4.4 } },
      'zai/glm-5.3': { base: { input: 1.4, cacheRead: 0.26, output: 4.4 } },
      'zai/glm-5.3-flash': { base: { input: 0.15, cacheRead: 0.03, output: 0.5 } },
      'zai/glm-5.3-flashx': { base: { input: 0.37, cacheRead: 0.075, output: 1.25 } },
    },
  },
};

/**
 * 把内置预设补进用户数据。
 * @param data  当前数据 { periods, prices }
 * @param liveProviderIds  宿主当前实际注册的 provider id 集合；只补这些（预设里有但宿主没配的不写）
 * @returns 补全后的新数据；无需补全时返回 null
 */
export function applyBuiltinPresets(data, liveProviderIds) {
  const live = liveProviderIds instanceof Set ? liveProviderIds : new Set(Array.isArray(liveProviderIds) ? liveProviderIds : []);
  const userProviders = new Set();
  for (const key of Object.keys(data.prices)) {
    const slash = key.indexOf('/');
    if (slash > 0) userProviders.add(key.slice(0, slash));
  }
  for (const p of data.periods) if (p && typeof p.provider === 'string') userProviders.add(p.provider);
  let changed = false;
  const periods = data.periods.slice();
  const prices = { ...data.prices };
  const periodIds = new Set(periods.map((p) => p.id));
  for (const provider of Object.keys(BUILTIN_PRESETS)) {
    if (!live.has(provider) || userProviders.has(provider)) continue;
    const preset = BUILTIN_PRESETS[provider];
    for (const p of preset.periods) {
      if (periodIds.has(p.id)) continue;
      periods.push(p);
      periodIds.add(p.id);
    }
    for (const [key, entry] of Object.entries(preset.prices)) {
      if (!Object.prototype.hasOwnProperty.call(prices, key)) prices[key] = entry;
    }
    changed = true;
  }
  return changed ? { periods, prices, ...(data.defaultKey ? { defaultKey: data.defaultKey } : {}) } : null;
}
