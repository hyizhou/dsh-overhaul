# dsh-oh — DeepSeek Harness 增强工具箱

本目录（`/workspace/Plugin/dsh_oh`）**就是插件项目本身**：单个 DSH 插件包 `@local/dsh-oh`（目录 `dsh_oh`，界面显示名 `dsh-oh`）。内部包含多个功能点，**每个功能点是一个独立组件行**，在插件详情页「包含的组件」里各占一行、各有自己的开关：

| 组件行 | 子路径插件 | 功能 | 来源 |
| --- | --- | --- | --- |
| `dsh-oh` | `@local/dsh-oh`（包根） | **整包根行，不是功能点**：client.js 发现锚点（DSH client-modules 只从裸包名行发现前端）+ Login Hider 协调器宿主。**不可删、也不可关**——关掉它所有组件的前端都会消失，即使各组件开关仍为开启 | — |
| `dsh-oh-skill-manager` | `@local/dsh-oh/skill-manager` | 技能管理器（技能面板 UI + HTTP 路由） | 原 `@local/skill-manager` |
| `dsh-oh-float-monitor` | `@local/dsh-oh/float-monitor` | 浮窗资源监控（采样路由 + 胶囊浮窗 UI） | 原 `@local/dsh-float-monitor` |
| `dsh-oh-login-hider` | `@local/dsh-oh/login-hider` | 隐藏「更多」菜单里的「登录」项（对称开关代理：开→禁用宿主账号插件组；关/整包禁用→自动恢复） | 新增 |
| `dsh-oh-message-retry` | `@local/dsh-oh/message-retry` | 消息编辑与重试（上一轮消息操作行加「编辑」/「重试」，经会话分支 forkSession 重新发送或无痕重生成；每次产生新会话，原会话保留） | 新增 |

功能说明与配置项见 [docs/DETAIL.md](docs/DETAIL.md)。

## 安装 / 更新

```bash
# 安装前校验
node scripts/validate.js

# 通过 plugin_manager 工具安装（target 为本目录绝对路径）：
#   action: install_bundle, target: /workspace/Plugin/dsh_oh
# 或在 DSH Web GUI：插件 → 添加插件 → 选择本目录。
```

本地目录安装以链接方式挂载本目录：**修改文件前先在 GUI 里禁用本插件，改完再启用**——插件启用期间连续改写源码会让浏览器热加载到半写状态，污染页面启动链（曾导致「消息发不出」的故障）。改完启用后对任一组件行重新启用（`set_plugin` `enabled: true`）即可重载 Host 代码；Client 代码经 Client HMR 推送到已打开的页面。

## 开关功能点（组件粒度）

三种方式，任选其一：

1. **插件详情页（推荐）**：打开 `dsh-oh` 详情 → 「包含的组件」→ 按行开关。每行一个功能点，互不影响。
2. **`plugin_manager` 工具**：`set_plugin` 传入行 entryId（带 `include:` 前缀，如 `include:dsh-oh-float-monitor`）与 `enabled`。
3. **cordis.patch.yml**：在用户补丁层覆盖对应行的 `disabled` 或 `config`。

Client 侧 UI 会自动跟随：`client.js` 每 5 秒探测各功能点的 Host 路由，路由出现/消失时自动挂载/卸载对应界面，无需刷新页面（Login Hider 为纯 Host 侧功能，无需 Client 探测，由包根挂载的 `features/login-hider/sync.js` 监听 `plugin-manager/operation` 对称翻转宿主账号插件组）。

## 各组件配置（cordis.patch.yml 对应行的 config）

`dsh-oh-float-monitor` 行：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `sampleIntervalMs` | `2000` | Host 采样间隔（毫秒，≥500） |
| `historyPoints` | `90` | 浮窗 CPU 历史曲线保留点数（8–720） |
| `showDisk` | `true` | 快照是否包含磁盘用量 |
| `showNetwork` | `true` | 快照是否包含网络吞吐 |
| `showTemperature` | `true` | 快照是否包含温度采样（Linux hwmon/thermal；无传感器时浮窗自动隐藏温度） |

`dsh-oh-skill-manager` 行：无配置项。

`dsh-oh-login-hider` 行：无配置项。

`dsh-oh-message-retry` 行：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `enableEdit` | `true` | 是否在上一轮用户消息操作行显示「编辑」按钮 |
| `enableRetry` | `true` | 是否在上一轮助手回复操作行显示「重试」按钮 |

## 目录结构

```
dsh_oh/                        ← 本目录即插件包 @local/dsh-oh
├── package.json               ← 包清单（每个功能点一个子路径插件 + locale + icon）
├── cordis.patch.yml           ← 三行组件 + 各自默认配置
├── index.js                   ← 包根占位（功能全部在子路径插件中）
├── client.js                  ← Client 入口：功能 UI + 组件存活探测
├── features/
│   ├── skill-manager/         ← @local/dsh-oh/skill-manager
│   │   ├── host.js            ← 路由注册（apply）
│   │   ├── locale/            ← 组件标题/描述
│   │   └── icon.svg
│   ├── float-monitor/         ← @local/dsh-oh/float-monitor
│   │   ├── host.js            ← 采样循环 + 快照路由（apply + Config）
│   │   ├── locale/
│   │   └── icon.svg
│   ├── login-hider/           ← @local/dsh-oh/login-hider
│   │   ├── host.js            ← 组件声明行（apply + Config）
│   │   ├── sync.js            ← Host 侧开关协调器（监听 plugin-manager/operation 对称切换）
│   │   ├── locale/
│   │   └── icon.svg
│   └── message-retry/        ← @local/dsh-oh/message-retry
│       ├── host.js            ← 配置路由 GET /api/message-retry/config（apply + Config；分支 UI 在 client.js）
│       ├── locale/
│       └── icon.svg
├── locale/                    ← 包级标题/描述/详情页指针
├── docs/DETAIL.md             ← 插件详情页文档
└── scripts/validate.js        ← 安装前校验
```

## 如何新增一个功能点

1. **先查重**（见 AGENTS.md 工作规则）：确认 DSH 已有插件没有类似功能，避免重复开发。
2. 新建 `features/<name>/host.js`，导出 `Config`（`~standard` 校验）与 `apply(ctx, config)`，内部用 `ctx.effect` / `ctx.inject([...], cb)` 注册资源。
3. 配套 `locale/{en,zh}.json`（组件标题/描述）与 `icon.svg`（组件图标）。
4. `cordis.patch.yml` 增加一行组件（`id: dsh-oh-<name>`、`name: '@local/dsh-oh/<name>'`、`config` 默认值）。**不要动第一行裸包名行 `id: dsh-oh`**——它是 client-modules 发现 client.js 的唯一锚点。
5. `package.json` 的 `exports` 暴露 `./<name>`、`./<name>/locale/*.json`、`./<name>/icon`；若需要 Client UI，在 `client.js` 的 `FEATURES` 表追加一项 `defineFeature` 闭包（返回 `{ probe, register(ctx) }`），对账循环会自动纳入。
6. 更新 `docs/DETAIL.md`、`README.md`；`node scripts/validate.js` 通过后安装验证。

## 开发约定

- Host 插件可选用服务一律 `ctx.inject([...], cb)`（如 webServer、agentPresets），保证 headless profile 下其余功能可用。
- Config 一律使用 `~standard` 手写校验（普通 schemastery 描述对象没有该接口，激活即报错）。
- Client UI 使用主题 token（`--dsw-alias-*`），资源在 `ctx.effect` 中注册、返回清理函数；经 `ctx.slots.inject(ownerKey, cb)` 挂 slot。
- 不注册面向模型的工具，除非该功能点明确需要。
