# 项目说明

当前目录（`/workspace/Plugin/dsh_oh`）**本身就是一个 DeepSeek Harness（DSH）插件项目**：插件包名为 `dsh-overhaul`（目录 `dsh_oh`，界面显示名 `小鲸鱼大修`，仓库 `hyizhou/dsh-overhaul`）。项目内不再拆分多个插件，所有功能以「功能点」形式共存于这一个插件内。

每个功能点是一个**子路径插件 + 独立 Loader 行**（见 `cordis.patch.yml`），在插件详情页「包含的组件」中各占一行，可单独开关、各有图标与配置：

| 功能点 | 组件行 id | 子路径插件 | 说明 |
| --- | --- | --- | --- |
| 技能管理器 | `dsh-overhaul-skill-manager` | `dsh-overhaul/skill-manager` | 技能列表 + 技能工作台（查看 = 创建同一页面，管理整个技能目录而不只是 SKILL.md），ZIP 导入 / 导出 |
| 浮窗资源监控 | `dsh-overhaul-float-monitor` | `dsh-overhaul/float-monitor` | 半透明胶囊浮窗，环形仪表显示 CPU / 内存 / GPU 占用，展开看温度传感器（超 3 行默认折叠、可展开；高通平台按簇折叠；有电池的设备保留电池温度）、Swap、磁盘、电量与功率（Termux:API，可选）、网络等；启动时先判定运行环境（PRoot 容器 / Android / Linux / Windows / macOS），按档案选读数来源：普通 Linux 走原先的 x86 路径（`/proc/stat`、i915、hwmon），PRoot 容器改读 cpuidle / kgsl / thermal 映射 / termux-api / adb，拿不到的指标不显示；新环境只需在 `env.js` 加一条档案，专属设置页可看探测结果并手动指定档案；Android 接上 adb（无线调试）后经一条常驻 `adb shell` 流读网速 / 真实负载 / 1 秒级功率 / GPU 频率，设置页可开关 adb、连接、配对；展开窗口可切「历史记录」页，折线图回看过去 1 小时–7 天走势（Host 按分钟归档到 storageDomain，保留天数可配） |
| 隐藏登录入口 | `dsh-overhaul-login-hider` | `dsh-overhaul/login-hider` | 对称开关：开 → 禁用宿主账号插件组 |
| 全局提示词（设置页编辑全局 `AGENTS.md`） | `dsh-overhaul-global-prompt` | `dsh-overhaul/global-prompt` | 设置导航加「全局提示词」页，手动保存、并发冲突检测 |
| 金额预估 | `dsh-overhaul-cost-estimate` | `dsh-overhaul/cost-estimate` | 设置导航加「金额预估」页：打开即列出全部可用模型、直接在模型旁填单价（DeepSeek / 智谱的内置服务商按官方价预填，用户自建服务商不碰），支持按提供方划分峰谷分时价；用量弹窗按消息发出时刻注入预估金额四行（缓存 / 输入 / 输出 / 总量），会话金额 = 各轮按各自模型算完相加（数据来自会话事件源，内存缓存），pill 带金额副读数，不填价格不显示。数据走 `storageDomain` |

第一行裸包名行 `dsh-overhaul`（包根 `index.js`）**不是功能点，不可删、不可关**：DSH 的 client-modules 只从「行名恰为裸包名」的行发现包的 `client.js`，去掉它整个包的前端 UI 都不会下发且无任何报错；它同时承载隐藏登录入口的 Host 侧开关协调器。

功能说明见 `docs/DETAIL.md`；目录结构、组件行与开发方式见 `docs/DEVELOPMENT.md`。

# 工作规则

当用户发布需要增加的插件功能需求后，先搜索一下，检查 DSH 已有插件中是否有类似功能的插件存在：

- 若有类似功能的插件，则先了解并介绍该插件的功能；
- 若有多个类似功能相似的插件，则都逐一了解；
- 之后向用户汇报这一情况，提示用户已有类似功能插件，避免重复开发。

确认要开发后，新功能一律作为 `dsh-overhaul` 内的**新功能点**实现（参照 `docs/DEVELOPMENT.md`「如何新增一个功能点」），不再新建独立插件目录。

功能点有增减或行为变化时，同步更新 `docs/DETAIL.md`、`README.md` 与本文件的组件表；安装前运行 `node scripts/validate.js` 自检。Git 提交遵循 `.git-commit-convention.md`（Conventional Commits，中文标题与正文）。

**版本号只由用户决定**：未经用户明确要求，任何提交都不要改 `package.json` 的 `version`，功能再大也不升。
