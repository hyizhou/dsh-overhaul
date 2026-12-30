# 开发指南

## 本地安装与热更新

本地目录安装以链接方式挂载本目录。**修改源码前先在 GUI 里禁用本插件，改完再启用**——启用期间连续改写源码会让浏览器热加载到半写状态，污染页面启动链（曾导致「消息发不出」的故障）。重新启用后对任一组件行再启用一次（`set_plugin` `enabled: true`）即可重载 Host 代码；Client 代码经 Client HMR 推送到已打开的页面。改 locale 后拨动任一组件行开关即可刷新插件页的标题缓存。

## 组件行

| 行 id | 子路径插件 | 说明 | 来源 |
| --- | --- | --- | --- |
| `dsh-overhaul` | `dsh-overhaul`（包根） | **不是功能点**：client.js 发现锚点（DSH client-modules 只从裸包名行发现前端）+ Login Hider 协调器宿主。**不可删、不可关** | — |
| `dsh-overhaul-skill-manager` | `dsh-overhaul/skill-manager` | 技能列表 + 技能工作台 UI（查看 = 创建同一页面：文件树、预览 / 编辑、上传 / 重命名 / 删除 / 可执行、ZIP 导入导出）+ HTTP 路由 | 原 `@local/skill-manager` |
| `dsh-overhaul-float-monitor` | `dsh-overhaul/float-monitor` | 采样路由 + 历史归档/查询路由 + 设置路由（配置写回 / adb 操作）+ 胶囊浮窗 UI（实时 / 历史记录两页；历史页 UI 在包内 chunk `client.float-history.js`）+ 设置页（包内 chunk `client.float-settings.js`） | 原 `@local/dsh-float-monitor` |
| `dsh-overhaul-login-hider` | `dsh-overhaul/login-hider` | 对称开关代理：开 → 禁用宿主账号插件组；关 / 整包禁用 → 自动恢复 | 新增 |
| `dsh-overhaul-global-prompt` | `dsh-overhaul/global-prompt` | 设置导航加「全局提示词」页：编辑全局 `$DSH_HOME/AGENTS.md`，手动保存、原子写入、并发冲突检测 | 新增 |
| `dsh-overhaul-cost-estimate` | `dsh-overhaul/cost-estimate` | 设置导航加「金额预估」页（模型单价，存 `$DSH_HOME/dsh-overhaul/model-pricing.json`）+ 用量弹窗注入预估金额四行（缓存 / 输入 / 输出 / 总量） | 新增 |

Client 侧 UI 自动跟随：`client.js` 每 5 秒探测各功能点的 Host 路由（登录态路由的 HEAD 探测随同源 cookie 一起鉴权），路由出现 / 消失时自动挂载 / 卸载界面，无需刷新页面。Login Hider 为纯 Host 侧功能，由包根挂载的 `features/login-hider/sync.js` 监听 `plugin-manager/operation` 对称翻转宿主账号插件组。

除 GUI 外还可用 `plugin_manager` 的 `set_plugin`（entryId 带 `include:` 前缀，如 `include:dsh-overhaul-float-monitor`）与 `enabled`，或在用户补丁层覆盖对应行的 `disabled` / `config`。

## 目录结构

```
dsh-overhaul/                 ← 仓库根目录即插件包 dsh-overhaul
├── package.json               ← 包清单（每个功能点一个子路径插件 + locale + icon）
├── cordis.patch.yml           ← 包根行 + 4 行组件及默认配置
├── index.js                   ← 包根：client.js 发现锚点 + Login Hider 协调器
├── client.js                  ← Client 入口：功能 UI + 组件存活探测（每个功能一个 defineFeature 闭包）
├── client.float-history.js    ← 包内 chunk：浮窗历史记录页（DSH client-modules 约定 client.<name>.js，与入口同目录）
├── client.float-settings.js   ← 包内 chunk：浮窗资源监控设置页（组件启用时由 client.js 加载并注册 settings.section）
├── features/
│   ├── skill-manager/         ← host.js（路由）+ locale/ + icon.svg
│   ├── float-monitor/         ← host.js（Config + 采样循环 + 路由）、env.js（环境档案 + 判定）、sampler.js（编排）、
│   │                            cpu.js / gpu.js / sensors.js / net.js / battery.js / procstats.js / adb.js（各指标按档案读数）、
│   │                            history-store.js（分钟桶归档到 storageDomain + 聚合查询）、settings.js（设置页的读配置 /
│   │                            校验写回 configEditor / adb 操作）+ locale/ + icon.svg
│   ├── login-hider/           ← host.js + sync.js（Host 侧开关协调器）+ locale/ + icon.svg
│   ├── global-prompt/         ← host.js（AGENTS.md 读写路由；UI 在 client.js 设置页）+ locale/ + icon.svg
│   └── cost-estimate/         ← host.js（单价 JSON 读写路由；UI 在 client.js 设置页 + 用量弹窗注入）+ locale/ + icon.svg
├── locale/                    ← 包级标题 / 描述 / 详情页指针
├── docs/
│   ├── DETAIL.md              ← 插件详情页文档
│   └── DEVELOPMENT.md         ← 本文
└── scripts/validate.js        ← 安装前校验
```

## 如何新增一个功能点

1. **先查重**（见 AGENTS.md 工作规则）：确认 DSH 已有插件没有类似功能，避免重复开发。
2. 新建 `features/<name>/host.js`，导出 `Config`（`~standard` 校验）与 `apply(ctx, config)`，内部用 `ctx.effect` / `ctx.inject([...], cb)` 注册资源。
3. 配套 `locale/{en,zh}.json`（组件标题 / 描述）与 `icon.svg`。
4. `cordis.patch.yml` 增加一行组件（`id: dsh-overhaul-<name>`、`name: 'dsh-overhaul/<name>'`、`config` 默认值）。**不要动第一行裸包名行 `id: dsh-overhaul`**——它是 client-modules 发现 client.js 的唯一锚点。
5. `package.json` 的 `exports` 暴露 `./<name>`、`./<name>/locale/*.json`、`./<name>/icon`；若需要 Client UI，在 `client.js` 的 `FEATURES` 表追加一项 `defineFeature` 闭包（返回 `{ probe, register(ctx) }`），对账循环会自动纳入。
6. 更新 `docs/DETAIL.md`、`README.md`；`node scripts/validate.js` 通过后安装验证。

### 需要写 `$DSH_HOME` 下文件的注意事项

- 链接安装下从插件目录解析不到 `@deepseek-ai/dsh-home-paths`，就按它的优先级自己解析：非空白 `$DSH_HOME` > `~/.dsh`；给用户看的路径用符号化形式（`$DSH_HOME/...` / `~/.dsh/...`），不暴露绝对路径。
- 写文件一律「同目录临时文件 + rename」原子覆盖，并带 `expectedRevision`（mtime+字节数）做并发检查，冲突返回 409 让界面决定，绝不静默覆盖。
- 这类路由不写 `auth`（默认 `required` 登录态），不要像浮窗那样开匿名路由。
- 宿主 `dsh-agent-instructions` 不监视文件：保存只对新会话立即生效，已打开的会话要等下一次 read/write/edit 工具调用才刷新，界面上要把这一点说清楚。

## 开发约定

- Host 插件可选用服务一律 `ctx.inject([...], cb)`（如 webServer、agentPresets），保证 headless profile 下其余功能可用。
- Config 一律使用 `~standard` 手写校验（普通 schemastery 描述对象没有该接口，激活即报错）。
- Client UI 使用主题 token（`--dsw-alias-*`），资源在 `ctx.effect` 中注册、返回清理函数；经 `ctx.slots.inject(ownerKey, cb)` 挂 slot。
- 不注册面向模型的工具，除非该功能点明确需要。
- 持久化数据一律走 `storageDomain`（`ctx.get('storageDomain').open(spec)`，spec 形状见 cost-estimate / float-monitor 的 history-store），不在插件目录或 $DSH_HOME 下自建数据文件；时序类数据先按分钟桶聚合再落盘，避免高频写盘。

### Client 代码拆分：包内 chunk

一个包只能有一个 `client.js` 入口，但入口可以按需加载**包内 chunk**（DSH client-modules 的既定机制，内置包的 `lib/client.<name>.js` 就是它）：

- chunk 文件名必须是 `client.<name>.js`，与 `client.js` 同目录（Host 的 chunk 路由只从入口所在目录读这种文件名）；
- chunk 文件用 `window.__ModuleLoader__.load({ id: <包名>, chunk: 'client.<name>.js', deps: [], factory(require) { … return exports } })` 注册；
- 入口里用 `require.async('./client.<name>.js')` 触发下载（必须写成**字面量**，`scripts/validate.js` 据此核对 chunk 存在且注册的 id / chunk 名一致），加载完成后即可同步 `require('./client.<name>.js')`；
- 只改 chunk 文件时行 revision 不变，已打开的页面要刷新才会拿到新 chunk；
- 新功能点的 UI 若代码量大，优先放进自己的 chunk，入口只留页签/入口与按需加载。
