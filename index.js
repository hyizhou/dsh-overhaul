/**
 * dsh_oh — 包根入口 @local/dsh-oh。
 *
 * 本插件的所有功能点都以**子路径插件 + 独立 Loader 行**的形式挂载
 * （见 cordis.patch.yml），在插件详情页「包含的组件」里各自拥有独立开关：
 *
 *   @local/dsh-oh/skill-manager   → 行 dsh-oh-skill-manager   技能管理器
 *   @local/dsh-oh/float-monitor   → 行 dsh-oh-float-monitor   浮窗资源监控
 *   @local/dsh-oh/girlfriend      → 行 dsh-oh-girlfriend      Girlfriend 纯聊天预设
 *   @local/dsh-oh/login-hider     → 行 dsh-oh-login-hider     隐藏登录入口
 *   @local/dsh-oh/girlfriend-restrict → girlfriend 预设内部的工具屏蔽子插件
 *
 * 包根行（id: dsh-oh, name: '@local/dsh-oh'）本身不挂载任何行为，但**不能删**：
 * DSH 的 client-modules 只从「行名恰为裸包名」的 Loader 行发现包的
 * client.js（exactPackageSpecifier 对子路径行返回 undefined、静默跳过）。
 * 没有这一行，整个包的前端 UI 都不会下发——宿主路由照常、页面却什么都
 * 不显示，且无任何报错。
 */

export function apply() {
  // dsh_oh 的功能点见 features/ 下各子路径插件；包根无行为，仅作 client 发现锚点。
}
