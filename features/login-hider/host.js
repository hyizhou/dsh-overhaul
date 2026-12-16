/**
 * Login Hider —— Host 功能点（子路径插件 dsh-overhaul/login-hider）。
 *
 * 以「对称开关代理」的方式隐藏/恢复侧栏「更多」菜单里的「登录」项：
 *   本组件开启  →  按依赖序禁用宿主账号插件组（ui-account-notifications → ui-settings-account）
 *   本组件关闭  →  按反序恢复宿主账号插件组（ui-settings-account → ui-account-notifications）
 *   整包禁用/卸载 → 若本组件原本开启，自动恢复宿主账号插件组
 *
 * 为什么是禁整个插件而不是 CSS 隐藏：
 * 该菜单由 @deepseek-ai/dsh-client-ui-settings-account 的 AccountMenu以
 * portal 渲染，不挂任何插件 slot，宿主也没有提供开关；Slots 服务只有只读
 * 的 entriesOfSlot、没有移除他人注册项的 API。禁用 ui-settings-account 后
 * 设置外壳会自动回退为干净的普通「设置」按钮，同时去掉模型设置里的账号登录
 * 卡片、欠费提醒等；连带禁用其硬依赖者 ui-account-notifications 避免插件页
 * 报「waiting for activation」。
 *
 * 实际的翻转协调器位于 `./sync.js`，由包根 `index.js`（id: dsh-overhaul）挂载并
 * 监听 `plugin-manager/operation`（在 HMR 事务与文件锁之外触发，无嵌套冲突、
 * 也不受浏览器刷新 / Client HMR / 多标签竞态影响）。本模块仅作为插件详情页
 * 「包含的组件」里可独立开关的声明行。
 */

import { DISABLE_ORDER, ENABLE_ORDER } from './sync.js';

/** 本组件管理的宿主插件行（禁用顺序：依赖者在前，提供者在后）。 */
export const TARGET_ROWS = DISABLE_ORDER;
export { DISABLE_ORDER, ENABLE_ORDER };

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

/** 组件入口：状态切换由包根协调器（./sync.js）在 HMR 事务外响应。 */
export function apply() {}
