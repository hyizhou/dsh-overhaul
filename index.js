/**
 * dsh-overhaul — 包根入口 dsh-overhaul。
 *
 * 本插件的所有功能点都以**子路径插件 + 独立 Loader 行**的形式挂载
 * （见 cordis.patch.yml），在插件详情页「包含的组件」里各自拥有独立开关：
 *
 *   dsh-overhaul/skill-manager   → 行 dsh-overhaul-skill-manager   技能管理器
 *   dsh-overhaul/float-monitor   → 行 dsh-overhaul-float-monitor   浮窗资源监控
 *   dsh-overhaul/login-hider     → 行 dsh-overhaul-login-hider     隐藏登录入口
 *   dsh-overhaul/global-prompt    → 行 dsh-overhaul-global-prompt   全局提示词（设置页编辑全局 AGENTS.md）
 *   dsh-overhaul/cost-estimate   → 行 dsh-overhaul-cost-estimate   金额预估（用量弹窗费用估算 + 设置页单价）
 *
 * 包根行（id: dsh-overhaul, name: 'dsh-overhaul'）本身不挂载任何行为，但**不能删**：
 * DSH 的 client-modules 只从「行名恰为裸包名」的 Loader 行发现包的
 * client.js（exactPackageSpecifier 对子路径行返回 undefined、静默跳过）。
 * 没有这一行，整个包的前端 UI 都不会下发——宿主路由照常、页面却什么都
 * 不显示，且无任何报错。
 *
 * 同时包根行在整包启用期间始终存活，用来挂载 Login Hider 的 Host 侧
 * `plugin-manager/operation` 协调器（惰性 inject pluginManager，不阻塞包根激活）。
 */

import { attachLoginHiderCoordinator } from './features/login-hider/sync.js';

export function apply(ctx) {
  attachLoginHiderCoordinator(ctx);
}
