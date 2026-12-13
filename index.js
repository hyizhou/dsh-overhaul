/**
 * dsh_oh — 包根入口 @local/dsh-oh。
 *
 * 本插件的所有功能点都以**子路径插件 + 独立 Loader 行**的形式挂载
 * （见 cordis.patch.yml），在插件详情页「包含的组件」里各自拥有独立开关：
 *
 *   @local/dsh-oh/skill-manager   → 行 dsh-oh-skill-manager   技能管理器
 *   @local/dsh-oh/float-monitor   → 行 dsh-oh-float-monitor   浮窗资源监控
 *   @local/dsh-oh/girlfriend      → 行 dsh-oh-girlfriend      Girlfriend 纯聊天预设
 *   @local/dsh-oh/girlfriend-restrict → girlfriend 预设内部的工具屏蔽子插件
 *
 * 包根本身不挂载任何行为；此入口仅作为占位与文档说明，
 * 误挂载时以空操作安全退出。
 */

export function apply() {
  // dsh_oh 的功能点见 features/ 下各子路径插件；包根无行为。
}
