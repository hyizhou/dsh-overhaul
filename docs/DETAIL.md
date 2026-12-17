# 小鲸鱼大修

「小鲸鱼大修」是一个单插件多功能点的 DeepSeek Harness（DSH）增强工具箱。原 `skill-manager`、`dsh-float-monitor` 两个独立插件已合并为本插件内的功能点，**每个功能点是一个独立组件**，在插件详情页「包含的组件」中各占一行、拥有各自的开关、图标与配置。

## 组件（功能点）

### 1. 技能管理器

管理 DSH 扫描的两个技能目录：`<DSH_HOME>/skills`（可写）与 `~/.agents/skills`（只读兼容）。

- Web 界面：侧栏面板列表中的「技能」图标 → 主栏管理面板
- **技能不只是 SKILL.md**：一个技能目录可以带 `scripts/`（脚本）、`references/`（按需阅读的材料）、`assets/`（图片等资源）。列表卡片直接显示附属文件摘要（脚本 N / 引用 N / 资源 N / 单文件）；宿主识别失败（缺 name / description、非法 name、frontmatter 没闭合等）的技能标红色「宿主未识别」chip，并说明原因
- **技能工作台（查看与创建是同一个页面，按模式开关功能）**
  - 左侧文件树：SKILL.md 置顶、目录优先；行悬停出现 下载 / 重命名 / 删除；底部 新建文件 / 上传 / 新建目录；可把文件直接拖进右侧上传（默认不覆盖同名文件，撞名时弹窗选「跳过已存在」或「全部覆盖」）
  - 右侧内容区：文本文件带行号预览，图片内嵌显示，二进制 / 超过 1 MiB 的文件给下载入口；「编辑」进入零依赖 textarea 编辑器，Ctrl/⌘+S 保存、Tab 缩进、有未保存草稿时按路径保留并在树上打点，返回 / 关闭页面都会拦截提示
  - 保存带版本校验：编辑期间文件被外部改过 → 409 冲突栏「重新加载 / 仍要保存」；被外部删掉 → 「重新加载 / 用当前内容重新创建」
  - 新建文件时可勾选「可执行」（chmod +x），文件头也能一键切换；单文件技能（`<name>.md`）在工作台里一键「转换成目录形式」后即可添加附属文件
  - 页头副标题用一行人话说清「在哪 · 能不能改 · 有什么」：路径（符号化）· 只读提示 · `SKILL.md + N 个附属文件（脚本 / 引用 / 资源）`· 模型不可调用 / 用户不可调用 / 宿主未识别；不再使用「目录束」「Agent 技能目录」这类术语标签
  - 创建模式：填目录名（kebab-case）+ 直接编辑完整 SKILL.md 原文（模板里的 name 随目录名同步），创建成功后原地切到编辑模式继续添加脚本 / 引用
  - 只读目录（Agent 技能）禁用编辑 / 上传 / 删除 / 重命名，仅可预览、复制、下载
- 导出：任意技能一键导出为 ZIP（顶层目录 `<name>/`，纯 JS 生成、无外部依赖）；导入：ZIP 包 / Git 仓库两步流程（扫描预览显示每个技能的附属文件数 → 确认），整个技能目录一起导入（脚本、引用、资源），自动跳过 `.git` / `node_modules` / `__pycache__`
- Host 路由（均登录态）：`/skill-manager/ping`（存活探测）、`/list`、`/add`、`/delete`、`/convert`、`/files`、`/file`（GET / PUT）、`/file/raw`、`/upload`、`/mkdir`、`/move`、`/delete-file`、`/chmod`、`/export`、`/scan-zip`、`/confirm-zip`、`/scan-git`、`/confirm-git`
- 安全：相对路径校验（禁 `..` / 反斜杠 / NUL）、realpath 包含性检查（指向技能目录外的符号链接不可读写，删除只删链接本身）、SKILL.md 禁删禁改名、原子写（临时文件 + rename）、上传 ≤ 32 MiB、JSON 体 ≤ 48 MiB
- 本组件刻意不注册任何面向模型的工具（损坏的工具 schema 会被注入进每一次 LLM API 请求）
- 配置：无

### 2. 浮窗资源监控

在 Web 界面上叠加一个半透明胶囊浮窗，实时展示 DSH Host 所在机器的系统资源。

- 收起态：CPU / 内存迷你环形仪表胶囊，Host 报告 GPU 读数时追加第三个 GPU 占用环（弧长即占用率，悬停显示占用与频率；无 GPU 数据时只有前两环）；点击从胶囊原地平滑展开为详情卡片（GPU、CPU 温度与各传感器、磁盘、网络、负载、开机时长、主机信息、CPU 历史曲线），收起时折回原位
- 收起态与展开态共享同一窗口与位置记忆（localStorage），支持四边贴边吸附；窄屏自动变为底部抽屉（点击外部关闭）
- **定位模型（已定稿）**：单窗口原地变形，胶囊与卡片共用一份位置记忆。曾试过「卡片独立于胶囊、可单独拖拽并单独记位置」的方案（`7ccb880`），当天回退（`8580ad3`）；两套模型互斥，12-17 确认保留原地变形——卡片与胶囊分家后，收起时两者可能相距很远，下次展开要找；原地变形则胶囊在哪卡片就在哪，收起折回原位，位置心智只有一份。不再重开独立面板方案
- Host 按配置间隔采样；Client 轮询 `GET /api/float-monitor/snapshot`（匿名路由），页面隐藏时暂停轮询
- 网络：汇总时剔除 `lo`，有物理网卡时只累加物理网卡（`docker0` / `veth` / `br-*` / `bond` / `tun` 等虚拟设备上的流量是物理网口的「影子」，一起加会翻倍）；多网卡机器在展开卡片里逐个列出各网口速度。**DSH 跑在 Docker 等容器里时**，容器网络命名空间与宿主机隔离，看不到整机流量，此时**不显示网络行**（宁可没有，也不显示一个只是容器自身几十 KB/s 的假数字）；要显示整机网速，给容器加 `-v /proc:/host/proc:ro`（或改用 `--network host`），插件会自动改读 `/host/proc/1/net/dev`，也可用 `hostProcPath` 指定挂载点
- 温度：表头显式标明读数来源（`CPU 57.0 °C`，无 CPU 传感器时为 `最高 xx °C`），下方逐行列出 hwmon 里的**全部**传感器——CPU 封装、各核心（≥3 核合并为一行 `核心 0–3  56–58 °C` 区间）、NVMe、内存、主板 ACPI、WiFi 等；传感器很多时卡片内部滚动
- GPU：仅支持 Intel 核显（i915 驱动），显示占用率与当前/最大频率。占用率由 RC6 休眠驻留计数推算（`1 − Δ休眠/Δ墙钟`）：重负载和空闲两端基本准，轻负载因休眠切换开销偏高；频率为寄存器直接读数。数据是 sysfs 全局属性，容器内读到的就是宿主机 GPU。非 i915 或读不到时自动隐藏该行（amdgpu / NVIDIA 未实现）
- 配置：`sampleIntervalMs`（默认 2000，≥500）、`historyPoints`（默认 90，8–720）、`showDisk`（默认 true）、`showNetwork`（默认 true）、`showTemperature`（默认 true，Linux 经 `/sys/class/hwmon` 采样、退化 `/sys/class/thermal`；无传感器时详情卡片自动隐藏温度块）、`showGpu`（默认 true，仅 i915 生效；关闭后胶囊退回两环、详情卡片隐藏 GPU 行）、`hostProcPath`（默认 `''` 自动探测 `/host/proc`、`/hostproc`；填容器内宿主机 `/proc` 挂载点的绝对路径）

### 3. 隐藏登录入口

以**对称开关代理**的方式隐藏/恢复侧栏底部「更多」菜单里的「登录」项：

- **本组件开启** → 按依赖序禁用宿主账号插件组：先禁 `ui-account-notifications`，再禁 `ui-settings-account`（账号菜单、登录、意见反馈、设置里的账号页、欠费提醒）；侧栏自动回退为普通「设置」按钮
- **本组件关闭** → 按反序自动恢复宿主账号插件组：先启 `ui-settings-account`，再启 `ui-account-notifications`，侧栏「更多」菜单与「登录」入口立即回来
- **整包禁用 / 卸载** → 若关闭或卸载本插件时本组件原本处于开启状态，也会自动恢复宿主账号插件组

这里的「登录」指 DeepSeek 模型账号凭据登录，与 Web 会话登录无关。该菜单由宿主 `settings-account` 以 portal 渲染、不挂任何插件 slot，宿主也未提供单项开关，因此直接通过 `pluginManager` 翻转这些插件行。

- **由 Host 侧协调器驱动**：包根 `index.js` 挂载 `features/login-hider/sync.js`，监听 `plugin-manager/operation`（`started` 在文件锁前、`settled` 在锁外派发，均不在 HMR 事务内，可安全调用 `setPluginEnabled`）。不依赖浏览器页面或轮询，刷新页面、Client HMR、容器重启都不会误翻宿主行；每次先读组件行当前状态再收敛，幂等且防快速来回拨动的竞态
- **为什么是一组而不是一个**：`ui-account-notifications` 硬 inject 了 `settings-account` 提供的 `accountUi`。只禁后者会让前者永远卡在「waiting for activation」，插件页同步时报「未能完成同步」
- **顺序有意义**：禁用时先依赖者后提供者，恢复时先提供者后依赖者；任一前置步骤失败或只读时立即中止，避免留下半禁用中间态
- **冷启动对账**：容器重启或安装后首次激活时，把账号插件组收敛到与组件开关一致的状态
- 其它依赖已核对：聊天主界面不依赖它；朗读 / 语音输入对它的 `accountSignIn` 是可选注入，缺失即跳过、不报错

### 4. 个性化

在设置面板左侧导航新增「个性化」页，直接编辑 DSH 的**全局指令文件** `$DSH_HOME/AGENTS.md`（未设置 `$DSH_HOME` 时为 `~/.dsh/AGENTS.md`）。这份文件由宿主 `dsh-agent-instructions` 在每个会话的首次请求时注入（界面里看到的 "Instructions from: $DSH_HOME/AGENTS.md"），对所有工作区生效。

- **不自动保存**：编辑框里的内容只是草稿，只有点击「保存」（或 Ctrl/⌘ + S）才会写入磁盘；「撤销修改」放弃草稿回到已加载的文件内容
- **切页不丢草稿**：在设置里切到别的页再切回来，未保存的草稿仍在；有未保存修改时刷新 / 关闭页面会弹出浏览器确认
- **并发保护**：加载时记下文件版本（mtime + 字节数），保存时带上；若文件在此期间被外部改动（别的编辑器、agent 的 write/edit 工具），返回 409 并提示「重新加载」或「仍要保存（覆盖外部修改）」，**绝不静默覆盖**
- **原子写入**：先写同目录临时文件再 rename 覆盖，不会留下半写的 AGENTS.md；文件不存在时首次保存自动创建
- **生效时机**（宿主行为，本组件不额外注入）：保存后**新会话**立即使用新内容；**已打开的会话**没有文件监视器，要等该会话下一次 `read` / `write` / `edit` 工具调用后才会刷新
- 界面显示文件路径（符号化 `$DSH_HOME/AGENTS.md`，不暴露绝对路径）、当前字节数与指令预算；超过预算（默认 65536 字节，与 dsh-base 给 `agent-instructions` 的 `maxBytes` 一致）时标黄提示——超出部分在会话中会被宿主截断
- Host 路由（登录态，默认 `auth: required`）：`GET/HEAD /api/personalization/agents-md` 读取快照、`PUT /api/personalization/agents-md` 写入（body `{ content, expectedRevision? }`）；单次内容上限 1 MiB
- 本组件刻意不注册任何面向模型的工具
- 配置：`budgetBytes`（整数，默认 65536，≥1024；仅用于界面的预算提示）
- Client slot：`settings.section`（id `dsh-overhaul-personalization`，order 12，排在「模型」与「插件」之间）与 `settings.section.icon`（同 id）；locale 命名空间 `personalization`，UI 词典内联于 client.js

## 开关方式

- **插件详情页**：「包含的组件」按行开关（推荐）。
- **`plugin_manager`**：`set_plugin` 行 entryId（带 `include:` 前缀：`include:dsh-overhaul-skill-manager` / `include:dsh-overhaul-float-monitor` / `include:dsh-overhaul-login-hider` / `include:dsh-overhaul-personalization`）+ `enabled`。
- **用户补丁层**：覆盖对应行的 `disabled` 或 `config`。

Client 侧 UI 自动跟随：`client.js` 每 5 秒探测各功能点的 Host 路由（`/skill-manager/list`、`/api/float-monitor/snapshot`、`/api/personalization/agents-md`），路由出现/消失时自动挂载/卸载对应界面，无需刷新页面（Login Hider 为纯 Host 侧功能，无需 Client 探测）。

## 数据通道

- `/skill-manager/*` → 技能管理路由（登录态）
- `GET /api/float-monitor/snapshot` → 最新快照 + 历史环形缓冲（匿名路由，供浮窗轮询）
- `GET/HEAD/PUT /api/personalization/agents-md` → 全局 `AGENTS.md` 快照 / 写入（登录态；HEAD 探测用）

## 目录结构

```
dsh-overhaul/                 ← 仓库根目录即插件包 dsh-overhaul
├── package.json             ← 包清单（每个功能点一个子路径插件 + locale + icon）
├── cordis.patch.yml         ← 四行组件 + 各自默认配置
├── index.js                 ← 包根占位（功能全部在子路径插件中）
├── client.js                ← Client 入口：功能 UI + 组件存活探测
├── features/
│   ├── skill-manager/       ← host.js + locale/ + icon.svg
│   ├── float-monitor/       ← host.js + locale/ + icon.svg
│   ├── login-hider/         ← host.js + sync.js + locale/ + icon.svg
│   └── personalization/     ← host.js（AGENTS.md 读写路由，UI 在 client.js）+ locale/ + icon.svg
├── locale/                  ← 包级标题 / 描述 / 详情页指针
├── docs/DETAIL.md           ← 插件详情页文档
└── scripts/validate.js      ← 安装前校验脚本
```
