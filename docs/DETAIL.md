# dsh_oh 工具箱

`@local/dsh-oh` 是一个单插件多功能点的 DeepSeek Harness（DSH）增强工具箱。原 `skill-manager`、`dsh-float-monitor`、`girlfriend-preset` 三个独立插件已合并为本插件内的三个功能点，**每个功能点是一个独立组件**，在插件详情页「包含的组件」中各占一行、拥有各自的开关、图标与配置。

## 组件（功能点）

### 1. 技能管理器（组件行 `dsh-oh-skill-manager`）

管理 DSH 扫描的两个技能目录：`<DSH_HOME>/skills`（可写）与 `~/.agents/skills`（只读兼容）。

- Web 界面：侧栏面板列表中的「技能」图标 → 主栏管理面板
- 列出 / 查看详情 / 手写创建 / ZIP 导入 / Git 仓库导入（扫描 → 确认两步流程）/ 删除
- Host 路由：`/skill-manager/list`、`/skill-manager/add`、`/skill-manager/delete`、`/skill-manager/scan-zip`、`/skill-manager/confirm-zip`、`/skill-manager/scan-git`、`/skill-manager/confirm-git`
- 本组件刻意不注册任何面向模型的工具（损坏的工具 schema 会被注入进每一次 LLM API 请求）
- 配置：无

### 2. 浮窗资源监控（组件行 `dsh-oh-float-monitor`）

在 Web 界面上叠加一个半透明胶囊浮窗，实时展示 DSH Host 所在机器的系统资源。

- 收起态：CPU / 内存迷你进度条胶囊；点击展开详情（磁盘、网络、负载、开机时长、主机信息、CPU 历史曲线）
- 拖拽移动、位置记忆（localStorage）、窄屏自动变为底部面板
- Host 按配置间隔采样；Client 轮询 `GET /api/float-monitor/snapshot`（匿名路由），页面隐藏时暂停轮询
- 配置：`sampleIntervalMs`（默认 2000，≥500）、`historyPoints`（默认 90，8–720）、`showDisk`（默认 true）、`showNetwork`（默认 true）

### 3. Girlfriend 纯聊天预设（组件行 `dsh-oh-girlfriend`）

通过 `agentPresets` 服务程序化注册的 Agent 预设：以温柔女朋友的口吻陪对方纯聊天。

- `@local/dsh-oh/girlfriend-restrict`：屏蔽 MCP 加载器工具（`deny` 配置，默认 `mcp__webSearch__load_tools` / `mcp__webReader__load_tools`），断掉整条 MCP 工具链
- `@deepseek-ai/dsh-persona`：注入女朋友人格前缀（`complete: true`，不带运行时上下文）
- 组件关闭或卸载时自动注销预设

### 4. 隐藏登录入口（组件行 `dsh-oh-login-hider`）

隐藏侧栏底部「更多」菜单（账户菜单）里**未登录状态下的「登录」项**。这里的「登录」指 DeepSeek 模型账号凭据登录，与 Web 会话登录无关。

- 实现方式：Client 注入一条 CSS，按菜单的语义类名 `signedOutMenu`（只在未登录时挂上）命中容器并隐藏末项
- 登录后该类名消失、菜单末项变为「退出登录」，不受影响
- 选择器不依赖 CSS-modules 的 hash 前缀，只匹配语义名，宿主升级换 hash 也不受影响
- 组件关闭时自动移除注入的样式

## 开关方式

- **插件详情页**：「包含的组件」按行开关（推荐）。
- **`plugin_manager`**：`set_plugin` 行 id（`dsh-oh-skill-manager` / `dsh-oh-float-monitor` / `dsh-oh-girlfriend` / `dsh-oh-login-hider`）+ `enabled`。
- **用户补丁层**：覆盖对应行的 `disabled` 或 `config`。

Client 侧 UI 自动跟随：`client.js` 每 5 秒探测各功能点的 Host 路由（`/skill-manager/list`、`/api/float-monitor/snapshot`、`/api/login-hider/ping`），路由出现/消失时自动挂载/卸载对应界面，无需刷新页面。

## 数据通道

- `/skill-manager/*` → 技能管理路由（登录态）
- `GET /api/float-monitor/snapshot` → 最新快照 + 历史环形缓冲（匿名路由，供浮窗轮询）
- `GET /api/login-hider/ping` → 探针（匿名路由，仅作组件存活信号）

## 目录结构

```
dsh_oh/                      ← 本目录即插件包 @local/dsh-oh
├── package.json             ← 包清单（每个功能点一个子路径插件 + locale + icon）
├── cordis.patch.yml         ← 四行组件 + 各自默认配置
├── index.js                 ← 包根占位（功能全部在子路径插件中）
├── client.js                ← Client 入口：功能 UI + 组件存活探测
├── features/
│   ├── skill-manager/       ← host.js + locale/ + icon.svg
│   ├── float-monitor/       ← host.js + locale/ + icon.svg
│   └── girlfriend/          ← preset.js + restrict.js + locale/ + icon.svg
├── locale/                  ← 包级标题 / 描述 / 详情页指针
├── docs/DETAIL.md           ← 插件详情页文档
└── scripts/validate.js      ← 安装前校验脚本
```
