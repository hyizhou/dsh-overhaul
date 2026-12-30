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
  - 页头只显示技能名与路径，不写说明文字：只读通过「没有编辑 / 删除按钮」表达，识别问题只在列表卡片的「宿主未识别」chip 上标；界面不出现「目录束」这类术语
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
- Swap：展开卡片在内存行下方显示 `已用 / 总量` 与占用条（`showSwap` 开关，默认 true）。读数来自 `/proc/meminfo` 的 `SwapTotal` / `SwapFree`——procfs 不按容器隔离，Docker 里读到的也是宿主机全局值，无需 `hostProcPath`；没启用 swap 或非 Linux 时 Host 不下发该字段，卡片与历史图自动隐藏
- **运行环境档案（先定环境，再选来源）**：Host 启动时先判定运行环境，档案给出每个指标的候选来源清单（有序），各项只在清单内按「读得到才算」逐个探测，全不可用就不显示。这样为 PRoot 写的那套来源不会出现在普通 Linux 上，反之亦然。判定信号——**PRoot 容器**（命中任一）：proot-distro 伪造的 uname（release 形如 `6.17.0-PRoot-Distro`）、`/proc/self/maps` 里有 proot 的 loader、tracer 或父进程链上是 `proot` 进程；**Android 原生（Termux，无 PRoot）**：`ANDROID_ROOT` 环境变量或 `/system/bin/getprop` 存在；**Linux**：以上都没有；**Windows / macOS**：`os.platform()`。档案：`proot`（cpuidle → kgsl → adb / termux-api → 估算负载 → getprop 机型）、`android`（`/proc` 是真的，先 `/proc/stat`，其余同 PRoot）、`linux`（原先的 x86 路径：`/proc/stat`、i915、hwmon、`/proc/net/dev`、无电池、无 adb、`主机名 · 内核`）、`windows` / `darwin` / `other`（只有 Node 的 `os` 模块）。配置 `environment` 可强制指定档案（默认 `auto` 探测）；快照 `sources.env` 带当前档案 id。新环境 = `env.js` 的 `PROFILES` 加一条 + `detectEnvironment` 加一条判定，来源模块不用改
- 网络：汇总时剔除 `lo`，有物理网卡时只累加物理网卡（`docker0` / `veth` / `br-*` / `bond` / `tun` 等虚拟设备上的流量是物理网口的「影子」，一起加会翻倍）；分网口的计数随快照的 `net.interfaces` 下发，卡片只显示整机一行。**DSH 跑在 Docker 等容器里时**，容器网络命名空间与宿主机隔离，看不到整机流量，此时**不显示网络行**（宁可没有，也不显示一个只是容器自身几十 KB/s 的假数字）；要显示整机网速，给容器加 `-v /proc:/host/proc:ro`（或改用 `--network host`），插件会自动改读 `/host/proc/1/net/dev`，也可用 `hostProcPath` 指定挂载点。**Android（Termux）把 `/proc/net` 与网卡统计对应用整体封锁**，无 root 拿不到吞吐量，此时同样**不显示网络行**；接上 adb 后恢复显示（见「adb 数据源」）；有 root 时也可配置 `networkCommand`（如 `su -c cat /proc/net/dev`），插件用它的输出算速度
- 温度：表头显式标明读数来源（`CPU 57.0 °C`，无 CPU 传感器时为 `最高 xx °C`），下方逐行列出**全部**传感器：有 hwmon 的机器（x86 服务器、PC）读 `/sys/class/hwmon`——CPU 封装、各核心（≥3 核合并为一行 `核心 0–3  56–58 °C` 区间）、NVMe、内存、主板 ACPI、WiFi 等；没有 hwmon 的机器（Android / ARM 开发板）退回 `/sys/class/thermal`，按内核区名归类：高通 `cpu-N-M` 是每个 CPU 簇的多个测温点，同簇合成一行 `CPU0  31.7–33.3 °C`，`cpuss-*`（CPU 子系统）、`gpuss-*`（GPU）、`mdmss-*`（基带）等同前缀的组也合成一行区间；`vbat`（毫伏）、`ibat-lvl`（电流档位）这类明显不是温度的区直接丢弃。GPU 温度存在时附加在 GPU 行。列表默认最多显示 3 行，超出的折叠成「展开其余 N 项」（展开状态在采样刷新之间保持）；有电池传感器的设备（Android 的 `battery` 区、笔记本的 `BAT0`）折叠时也保留电池温度。已展开且传感器很多时卡片内部滚动
- GPU：候选后端由环境档案给出，按序探测。**Intel 核显（i915）**（`linux` 档案唯一候选；`proot` / `android` 排在 kgsl 之后）：`/sys/class/drm/cardN/gt/gtN/` 的 RC6 休眠驻留计数推算占用率（`1 − Δ休眠/Δ墙钟`：重负载和空闲两端基本准，轻负载因休眠切换开销偏高），频率为寄存器直接读数（当前 / 最大）。**高通 Adreno（kgsl）**：`/sys/class/kgsl/kgsl-3d0/gpubusy` 返回自上次读取以来的忙碌 / 总毫秒（读即清零，按采样间隔轮询即该窗口的占用率；GPU 休眠时为 `0 0`，按 0% 计），型号取 `gpu_model`（显示为 `Adreno 730`）；频率、显存节点在 Android 上被权限封锁，不提供。数据是 sysfs 全局属性，容器内读到的就是宿主机 GPU。两者都读不到时自动隐藏该行（amdgpu / NVIDIA 未实现）
- **CPU / 负载 / 开机时长的来源与降级**：`linux` 档案读 `/proc/stat`，口径与 `os.cpus()` 一致（`busy = 1 − Δidle / Δ(user+nice+sys+irq+idle)`）。插件用 `statfs` 的文件系统类型判定 `/proc/*` 是否在真 procfs 上——**PRoot-Distro（Android Termux）会把 `/proc/stat`、`/proc/loadavg`、`/proc/uptime`、`/proc/vmstat` 绑定成写死的静态文件**（于是 `os.cpus()` 的差分永远为 0，`load` / `uptime` 是常量假值），而真文件又被系统权限封锁，所以 `proot` 档案的候选清单里没有 `/proc/stat`，直接读 `/sys/devices/system/cpu/cpuN/cpuidle/stateN/time`（每核每个空闲状态的累计微秒数，内核给 `/proc/stat` 记 idle 列用的就是这套账）：`busy = 1 − ΣΔidle / (在线核数 × Δt)`，同时给出每簇（按 `cpuinfo_max_freq` 分簇，即 big.LITTLE）的占用与当前频率，随快照的 `cpuClusters` 下发（卡片只显示整机一个数，簇读数留给 API / 设置页）；空闲时长在核退出空闲态时才入账，跨采样点深睡的核会被短暂高估，2 秒窗口下实测误差 < 2%。`/proc/loadavg` 不可信时负载改为按「忙碌核数」做 1 / 5 / 15 分钟指数平均；`/proc/uptime` 不可信时由 `/proc/self/stat` 的 `starttime` 反推开机时刻。Windows / macOS 退回 `os.cpus()`。快照带 `sources`（各项来源）与 `unavailable`（原因码）供排查；一个计数器都没有时 CPU 显示 `—`
- 电量：Host 检测到 Termux 的 `termux-battery-status`（需在 Termux 里 `pkg install termux-api` 并安装 **Termux:API** 应用，两者须与 Termux 同源安装）时，展开卡片显示电量行「33% · −13.4 W · 29.1 °C」：百分比、带符号的电池功率、电池温度一行说完。功率 = |瞬时电流| × 电压（`current` µA × `voltage` mV），**放电为正、充电为负**（各厂商 `current` 的正负号不统一，方向以 `status` 为准；满电时电流为 0，显示 `0 W`）；没有电流计的设备（字段缺失或 `Integer.MIN_VALUE`）用状态文字（充电中 / 使用电池）代替功率。进度条颜色：充电中为主题色，放电时 ≤30% 橙、≤15% 红。命令是一次 binder 调用，延迟 0.3–8 秒波动（偶尔更长），采样循环只发起不等待（超时 20 秒），读的是 15 秒缓存；连续失败 3 次暂停 5 分钟再试。命令不存在或一直失败时整行不显示；`showBattery` 可关闭。接上 adb 后改用 adb 的 1 秒级读数（见下），不再依赖 Termux:API
- **adb 数据源（Android，可选）**：无 root 的 Android 对普通应用封锁了 `/proc/net/dev`、`/proc/loadavg`、`power_supply` 的电流电压、kgsl 的频率 / 显存，而 adb shell（uid 2000）通常被放行。档案含 adb 来源（`proot` / `android`）、`adbEnabled`（默认 true）且 adb 可执行文件存在时，Host 维持一条常驻 `adb shell` 流：手机端一个 sh 循环每秒 `cat` 这些文件，以「`#` 行 + `key=value` 行 + `/proc/net/dev` 原文」为一个记录写到 stdout，Node 侧逐行解析——一个进程、零 Binder 调用，也不在 PRoot 下反复起进程；流断开或 5 秒没有新记录按 3–60 秒退避重连。有新鲜记录时优先取用：**网速**（整机 / 分网卡，与 x86 同一套展示；adb 来源看不到本容器的 sysfs，网卡是否物理按名字判定——`wlan* / eth* / rmnet_data*` 计入，`p2p* / wifi-aware* / rmnet_ipa* / r_rmnet_* / ip_vti* / ifb*` 等虚拟口与隧道排除，避免镜像流量翻倍）、**真实负载**、**电池 1 秒级读数**（电量、温度、带符号的电池功率 `powerW`——放电为正、充电为负；充电器输入功率单独为 `chargerW`；电池健康度 = `charge_full / charge_full_design`）、**GPU 1 秒窗口占用 + 频率 + 显存**（adb 在读 `gpubusy` 时本地不再读，避免两个读者互相切短窗口）。adb 不存在或未连接时各项退回原有路径，界面无任何差别；非 Android 平台没有 adb，本模块等于不存在。前置：开发者选项 → 无线调试，`adb pair localhost:<配对端口> <配对码>` 一次，之后 `adb connect localhost:<端口>`；重启后无线调试会关闭、端口会变，需重新开启（配对不用重做）。`adbAddress` 非空时每次连接前先 `adb connect <adbAddress>`。adb 做不到的：任何 `/sys` 写入（调频、关核）、读取其它应用的进程
- 机型：Android 上「主机」行显示 getprop 读到的机型（`Redmi 22081212C · Android 16 · SM8475`，getprop 对普通应用放行，不需要 adb）；其它平台仍是 `主机名 · 内核`
- **设置页（设置 → 浮窗资源监控）**：本行 Config 的图形编辑器，分五组卡片。**运行环境**：显示探测结果与命中的信号；「环境档案」可改为手动指定，切换时实时预览所选档案各指标的来源清单（如 CPU `cpuidle → os 模块`）。**adb**：「经 adb 读取」开关、连接地址、「连接」立即 `adb connect` 并重连数据流、「配对」填配对地址 + 6 位配对码执行 `adb pair`；状态行显示 adb 是否已安装、数据流状态、最近记录时间与 `adb devices` 列表。**显示**：网络 / 温度 / GPU / 电量 / Swap / 磁盘开关。**采样与历史**：采样间隔、环形缓冲点数、历史记录开关、保留天数。**高级**：`networkCommand`、`hostProcPath`。页面读 `GET /api/float-monitor/settings`，本地草稿只把改动的字段经 `POST` 同一路由交给 DSH 的 `configEditor.edit()` 写回本行 Config——写入后组件重启、采样器按新配置重建，页面等路由回来再重读；「连接」「配对」是即时操作（`POST /api/float-monitor/adb/connect`、`/adb/pair`），不进草稿。三条路由都需登录态；profile 没有 configEditor 或取不到本行 entry 时控件只读并标明。页面代码在包内 chunk `client.float-settings.js`，组件启用时加载
- **历史记录页**：展开后的窗口头部有「实时 / 历史记录」两个页签（记住上次所在页签；历史页窗口更宽以容纳图表）。历史页按 1 小时 / 6 小时 / 24 小时 / 7 天切换范围，以折线图回看走势：占用类拆成两张图——「CPU / GPU」一张、「内存 / Swap」一张（各自共用 0–100% 坐标；主机没有 Swap / GPU 时对应曲线不画），网络（↓/↑）与温度各有独立小图，温度图是 CPU 最高温一条线，有电池的设备（手机、笔记本）再叠一条电池温度线（Termux:API 读数，缺失时取 thermal 的 `battery` 区；均值 + 峰值落进分钟桶的 `batt` / `battMax`）；桌面端图表区超出窗口高度时在窗口内滚动，窗口大小不随内容变化；**触屏端（手机）图表区不单独滚动**——底部面板本身已是单层滚动容器，再嵌一层会出现两个滚动区、手指划主区域只滚内部、滚不到后面的图表，所以 `pointer:coarse` 下取消图表区的 `max-height`/`overflow`，内容自然撑高由面板整体滚动；图例旁给出期间均值与峰值，悬停显示竖线，读数框跟随所在图并只列该图的指标，没数据的时间段画成断点。页脚可清空全部历史（需登录态，二次确认）
- **历史数据怎么存**：Host 采样循环把每个样本交给 `history-store.js`，按**分钟桶**聚合（均值 + 峰值 + 样本数），每分钟结束追加到「当天」记录并落盘一次（约 150 KB/天），卸载时把未满一分钟的桶也落盘。存储按 DSH 规范走 `storageDomain`：domain `dsh_overhaul_monitor_history`（version 1，**per-record** 布局，表 `days`，键 `d<YYYYMMDD>` UTC 日期），落盘位置 `$DSH_HOME/storages/dsh_overhaul_monitor_history/days/`——per-record 让每次只重写当天那一个文件，旧日期文件落盘后不再碰；换成 SQLite 后端时 layout 被忽略、每次 put 就是一行 upsert，同样合适。查询由 Host 把范围内各天的分钟桶按 `step` 窗口（按样本数加权平均、峰值取最大）聚合成有界的点数返回；保留期外的日期记录在打开与跨天时自动删除
- 配置：以下各项除 `cordis.patch.yml` 外均可在「设置 → 浮窗资源监控」页修改（见上）。`sampleIntervalMs`（默认 2000，≥500）、`historyPoints`（默认 90，8–720）、`showSwap`（默认 true，读 `/proc/meminfo`）、`showDisk`（默认 true）、`showNetwork`（默认 true）、`showTemperature`（默认 true，Linux 经 `/sys/class/hwmon` 采样、退化 `/sys/class/thermal`；无传感器时详情卡片自动隐藏温度块）、`showGpu`（默认 true，i915 / kgsl 生效；关闭后胶囊退回两环、详情卡片隐藏 GPU 行）、`showBattery`（默认 true，仅检测到 `termux-battery-status` 时生效）、`hostProcPath`（默认 `''` 自动探测 `/host/proc`、`/hostproc`；填容器内宿主机 `/proc` 挂载点的绝对路径）、`networkCommand`（默认 `''`；`/proc/net` 被封锁时提供网口计数的 shell 命令，输出须为 `/proc/net/dev` 格式，≤512 字符，经 `/bin/sh -c` 执行、3 秒超时、失败后一分钟内不重试）、`adbEnabled`（默认 true；有 adb 且已连接时经 adb shell 读网速 / 负载 / 电量功率 / GPU 频率）、`adbAddress`（默认 `''`；非空时每次连接前 `adb connect` 该地址）、`environment`（默认 `auto`；强制指定运行环境档案 `proot` / `android` / `linux` / `windows` / `darwin`）、`recordHistory`（默认 true；关闭后不再归档，历史页提示「未开启」）、`historyRetentionDays`（默认 7，1–90）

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

### 4. 全局提示词

在设置面板左侧导航新增「全局提示词」页，直接编辑 DSH 的**全局指令文件** `$DSH_HOME/AGENTS.md`（未设置 `$DSH_HOME` 时为 `~/.dsh/AGENTS.md`）。这份文件由宿主 `dsh-agent-instructions` 在每个会话的首次请求时注入（界面里看到的 "Instructions from: $DSH_HOME/AGENTS.md"），对所有工作区生效。

- **不自动保存**：编辑框里的内容只是草稿，只有点击「保存」（或 Ctrl/⌘ + S）才会写入磁盘；「撤销修改」放弃草稿回到已加载的文件内容
- **切页不丢草稿**：在设置里切到别的页再切回来，未保存的草稿仍在；有未保存修改时刷新 / 关闭页面会弹出浏览器确认
- **并发保护**：加载时记下文件版本（mtime + 字节数），保存时带上；若文件在此期间被外部改动（别的编辑器、agent 的 write/edit 工具），返回 409 并提示「重新加载」或「仍要保存（覆盖外部修改）」，**绝不静默覆盖**
- **原子写入**：先写同目录临时文件再 rename 覆盖，不会留下半写的 AGENTS.md；文件不存在时首次保存自动创建
- **生效时机**（宿主行为，本组件不额外注入）：保存后**新会话**立即使用新内容；**已打开的会话**没有文件监视器，要等该会话下一次 `read` / `write` / `edit` 工具调用后才会刷新
- 界面显示文件路径（符号化 `$DSH_HOME/AGENTS.md`，不暴露绝对路径）、当前字节数与指令预算；超过预算（默认 65536 字节，与 dsh-base 给 `agent-instructions` 的 `maxBytes` 一致）时标黄提示——超出部分在会话中会被宿主截断
- Host 路由（登录态，默认 `auth: required`）：`GET/HEAD /api/global-prompt/agents-md` 读取快照、`PUT /api/global-prompt/agents-md` 写入（body `{ content, expectedRevision? }`）；单次内容上限 1 MiB
- 本组件刻意不注册任何面向模型的工具
- 配置：`budgetBytes`（整数，默认 65536，≥1024；仅用于界面的预算提示）
- Client slot：`settings.section`（id `dsh-overhaul-global-prompt`，order 12，排在「模型」与「插件」之间）与 `settings.section.icon`（同 id）；locale 命名空间 `globalPrompt`，UI 词典内联于 client.js

### 5. 金额预估

在宿主的两个用量弹窗里追加**预估金额**：单条消息的「本轮用量」弹窗与整个会话的「Token 用量」弹窗（均带稳定 data 属性 `data-turn-usage-details` / `data-session-stats-usage`），在原有 token 行下方追加四行：**缓存 / 输入 / 输出 / 总量**，复用弹窗自带的 `dt/dd` 网格皮肤，前面加一条「预估金额」分隔标题。

输入框下方常驻的**会话总用量 pill**（`[data-composer-stat="usage"]`）也追加一个副读数「· 28.2」，样式复刻宿主的 `·` 分隔（与「缓存命中 97%」同一级）。**会话金额 = 每条消息按各自模型算出的金额之和**，中途换过模型也对，没填单价的模型按 0 计（见下文「会话金额的数据来源」）。

输入框下方常驻的**会话总用量 pill**（`[data-composer-stat="usage"]`）也追加一个副读数「· ≈ 0.12」，样式复刻宿主的 `·` 分隔（与「缓存命中 97%」同一级）。token 来源两级：用户点开过会话弹窗 → 用弹窗 dl 的精确四桶算（按 pill 绑定缓存，切换会话不串用）；没点开过 → 从 pill 文本的压缩总量（`2.1M tok`）与缓存命中百分比粗估，剩余部分按输入 / 输出里较高的单价算、前缀「≈」并在 title 里说明。时段按**当前时刻**判定（pill 是实时总量，没有「消息时刻」），每分钟刷新一次跨过时段边界自动切换。

- **不填价格就不显示**：只有模型填了至少一个大于 0 的单价时才注入金额行；其余情况与原生界面完全一致
- **设置页**：设置导航新增「金额预估」页（order 13，紧跟「全局提示词」），**打开即列出 DSH 当前全部可用模型**（由 Host 通过 `llm.listProviders()` × `llm.listModels()` 枚举，按提供方分组，保持宿主顺序），每行就是模型名 + 四个单价输入框（每 100 万 token）：输入 / 缓存读取 / 缓存写入（选填，未填按「输入」单价计）/ 输出。不需要手动添加模型、不需要写匹配关键词，也没有货币符号之类的附加概念。整行留空的模型不会保存。页面与宿主设置页同宽（720px），每个模型占两行：上行模型名 + ★，下行四个单价框平均分（`minmax(0,1fr)`，窄窗口下自动压缩不撑破设置面板）。**单价输入框不响应鼠标滚轮**（原生 `type=number` 聚焦后滚轮会改值，这里用非 passive 的 `wheel` 监听拦截并 blur，避免滑过就误改金额）；键盘输入与 ↑↓ 微调保留
- **不填价格就不显示**：单条消息如此；会话金额里没价的模型按 0 计入，只有所有轮都没价时 pill / 会话弹窗才不显示。设置页不再有「会话窗口默认」★（`defaultKey` 字段仅为兼容旧数据保留，不参与计算）
- **匹配语义**：价格以 `提供方/模型` 为键（与弹窗「提供方 / 模型」行同格式）精确匹配，不再做子串匹配。**单条消息弹窗优先读会话成本表里该轮的记录**：通过 portal 面板的 `position-anchor` 反查到用量 pill，再从 pill 所在的 `[data-turn-tail]` 容器拿到 turn 号，直接取该轮按事件流算好的金额——不受弹窗 DOM 有没有模型行影响，且与会话弹窗 / pill 口径一致（各轮相加 = 会话金额）。该轮记录不在（成本表未算出）时才按 DOM 解析：弹窗显示模型 → 按键取价（列了多条 route 时取第一条有价的）；弹窗**没有**模型行（宿主 `deriveTurnTokenUsage` 在该轮发生过 LLM 重试时整体省略 `routes`，这是此前「用了模型却不显示金额」的主因）→ 回退到会话最近一轮用过的模型，再退到设置页默认模型；都没有就不显示。该轮模型已知但没填价 → 不换模型估算、不显示。会话弹窗与底部 pill 不带模型信息 → **不按某个「默认模型」估**，而是逐轮按各自模型算完相加
- **不填价格就不显示**：pill 同理——没有可用的默认单价、或还没打开过会话弹窗时，不注入任何节点
- **峰谷分时**：同一提供方的模型共用一组**时段**（挂在提供方分组头下：名称 + 一个或多个 `HH:MM–HH:MM` 区间；结束早于开始表示跨午夜，如 `23:00–07:00`；同时段区间重叠会提示，重叠时按列表顺序取先命中的）。某提供方有时段后，它下面每个模型行的单价区出现「基础 | 高峰 | 谷时…」页签：基础页签填常态价，时段页签只填**差异**——留空的项沿用基础价（输入框以基础价作 placeholder 并带 ↩ 标记）。时段内所有项都留空等于没有差异
- **按消息时刻判时段**：单条消息弹窗按**该条消息发出的时刻**判定落在哪个时段（账单按请求发出时间算，与用户何时查看无关）：时刻取自宿主 actions 行里的时间标签（`formatMessageClock` 生成的 `HH:mm` 总在文本末尾，日期前缀是什么 locale 模板都无所谓），通过 portal 面板的 `position-anchor` 反查到对应的用量 pill 再找到同一行的时间。会话级窗口没有单条消息，用当前时刻。没有时段的提供方任何时刻都用基础价
- **会话金额的数据来源**：和宿主渲染「本轮用量」弹窗用的是同一条管道——`ctx.sessions.binding(sessionId).eventSource`（`ObservableSnapshot<SessionEventWindow>`）里的会话事件。每个 `conversation.input.dock`（pill 所在的 dock，scope=session）里挂一个不可见锚点组件（slot `conversation.input.dock`），拿到 sessionId 后：把同 dock 的 pill 绑到该会话、订阅事件源、用 `requestIdleCallback` 在空闲时遍历事件按轮聚合——每个 attempt（`assistant/attempt` / `assistant/message` 到达即结算，一个 step 内多次采样只取最后一次）取其 usage（stream 里最后一个 `usage` chunk 或 `assistant/message` 的 `usage`），模型取 `assistant/message` 的 `message.source.{provider, model}`，时刻取事件 `time`（按它判峰谷）。规则照宿主 `dsh-token-meter` 的 `deriveTurnTokenUsage`，但它的严格状态机是「可证明精确」，我们拿不到就当 0，不拖累其它轮
- **内存缓存**：`Map<sessionId, { revision, pricingStamp, turns }>`，纯内存不落盘，DSH 不重启就一直有效。事件源 `revision` 变了（新消息 / 异常自动重试 / 分页）或单价表重新拉取（`pricingStamp`）才重算；多次请求合并成一次空闲任务（每个会话各带自己的 binding 与回调，并发请求不串号）。**流式输出期间完全不算**：快照里还有宿主的 transient live chunk（消息没落定）时直接沿用旧缓存返回，与「本轮用量」弹窗一致（消息完成后才有数）；settle 带来的新 revision 会在流结束后一次性算清。自动重试（`llm/retry`，仅在 API 报错等异常时发生）：`assistant/attempt` 到达即结算该失败 attempt——它若已吐出 usage chunk（提供方是计费的）就暂记为「模型未知」，等同一 step 的 `assistant/message` 到了把模型回填给它按同价计费；没吐 usage 的直接丢弃。此外两次全量重算之间强制至少隔 3 秒，把流式中的 transient 探测与密集 publish 合并。会话进行中每分钟刷一次 pill（跨峰谷边界时金额跟着变，页面隐藏时跳过）
- **计算口径**：缓存 = (缓存读取 × 缓存读取单价 + 缓存写入 × 缓存写入单价)/1M；输入 = 未缓存输入 × 输入单价/1M；输出 = 输出 × 输出单价/1M；总量 = 三者之和（单价均为该时刻生效的那一组）。未填写的单价按 0 计。金额悬停可看 6 位小数精确值。**本地估算，不是账单**；会话金额逐轮按各自模型计价（含子 agent 用的别的模型），没价的模型按 0
- **保存**：手动保存（Ctrl/⌘+S 或按钮），切页不丢草稿，保存带版本校验——文件被外部改过返回 409，提示「重新加载 / 仍要保存」，绝不静默覆盖。输入了负数等非法单价时按钮保持可点，点击后提示是哪个模型有问题
- **生效时机**：保存后立即对新打开的弹窗生效（Client 内存里同步更新）；已打开的弹窗关掉再打开即可刷新。单价数据 60 秒轮询兜底（多标签页场景）。功能点关闭时 Client 会把自己注入的全部金额行从 DOM 摘掉，快速 off→on 不会双重注入
- **内置单价预设**（`features/cost-estimate/presets.js`）：只为 DSH **自带的服务商预设**填官方价，provider id 与宿主严格一致——`deepseek-official`（`dsh-llm-deepseek-api-key` / `-account` 的路由名）、`zai-coding-cn`（`dsh-llm-pi-ai` 内置预设，open.bigmodel.cn Coding Plan）、`zai`（`dsh-llm-pi-ai` 内置预设，api.z.ai，美元计价）。用户自建服务商（strata / xingchen / basalt-ada …）一律不碰。价格来源（2026-12）：[DeepSeek 定价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)、[智谱定价](https://docs.bigmodel.cn/cn/guide/start/pricing)、[Z.AI 定价](https://docs.z.ai/guides/overview/pricing)。DeepSeek 官方本身就是分时价——北京时间周一至周五 9:00–12:00、14:00–18:00 高峰，其余半价——用 periods `ds-peak-am` / `ds-peak-pm` 表达、base 为空闲价；法定节假日没法用每日区间表达，节假日的消息会按工作日算（偏高）。智谱 Coding Plan 按用户要求同样填 API 价
- **补全规则**：Host 在每次 GET 时（`handle` 的 GET 分支）按 **provider** 补——内置 provider 只要宿主当前实际注册了（`llm.listProviders()` 有它）、且用户数据里完全没有它的条目（prices 没有它的键、periods 没有它的时段），就把它的条目 + 时段写进 domain。有一个条目就视为用户已接管、不再碰——**想关掉某模型的金额，改成 0 即可**（0 也是已接管）。每个插件实例只尝试补一次（`store.presetsApplied`），用户删光某 provider 的条目后刷新页面（新实例）会重新预填
- 数据存储：按 DSH 规范走 `storageDomain`（不自己挑目录写文件），domain `dsh_overhaul_pricing`（version 1，single 布局），落盘为 `$DSH_HOME/storages/dsh_overhaul_pricing.json`，与 DSH 自己的 `schedule.json` / `workspace.json` 同目录、随 profile 备份迁移。三部分：table `prices`（key = `provider/model`，value = `{ base?: Prices, [periodId]?: Prices }`）、table `periods`（key = periodId，value = `{ provider, name, ranges: [{from,to}] }`）、global `{ defaultKey? }`。Host 不依赖 `zod` / `dsh-storage-domain`（链接安装下解析不到），用只实现 `parse/safeParse` 的极小校验器拼 spec，运行时只调这两个方法。首次打开若 domain 为空且旧版 `$DSH_HOME/dsh-overhaul/model-pricing.json` 存在，自动迁入并把旧文件改名 `.migrated` 留底。功能点快速 off→on 时新实例撞上 `already-open` 会复用 facility 里仍打开的同名 domain；卸载同步等待 close
- Host 路由（登录态，默认 `auth: required`）：`GET/HEAD/PUT /api/cost-estimate/pricing`；GET/PUT 返回 `{ ok, revision, data, models }`，`models` 为 `[{ key: "provider/model", provider, providerName, model, name }]`（无 `llm` 服务时为 `[]`），`revision` 为「内存序号-数据摘要」用于并发保护；PUT body `{ data: { periods: [{ id, provider, name, ranges }], prices: { "provider/model": { base?: {...}, [periodId]?: {...} } }, defaultKey? }, expectedRevision? }`。校验：时段 ≤ 24、id 只能字母数字 `-` `_`、provider 非空且不含 `/`、名称非空、区间 `HH:MM` 零填充且 from ≠ to、同时段 id 不重复；价格槽必须指向 `base` 或已存在的时段 id（删时段须同步删槽，否则 400）；条目 ≤ 2000、单价非负数、键 `provider/model` 形态、`defaultKey` 必须指向已填价的键；未知字段拒绝（400）；`storageDomain` 缺失回 503
- 解析健壮性：token 数字行按「[未缓存输入, 缓存读取?, 缓存写入?, 输出]」的宿主固定渲染序识别，兼容千分位分隔符与 `tok` 前后缀（各语言 locale），百分比行（缓存命中）跳过，「含推理」子 span 不影响主数字
- 本组件刻意不注册任何面向模型的工具
- 配置：无
- Client slot：`settings.section`（id `dsh-overhaul-cost-estimate`，order 13）与 `settings.section.icon`（同 id）；locale 命名空间 `costEstimate`，UI 词典内联于 client.js

## 开关方式

- **插件详情页**：「包含的组件」按行开关（推荐）。
- **`plugin_manager`**：`set_plugin` 行 entryId（带 `include:` 前缀：`include:dsh-overhaul-skill-manager` / `include:dsh-overhaul-float-monitor` / `include:dsh-overhaul-login-hider` / `include:dsh-overhaul-global-prompt` / `include:dsh-overhaul-cost-estimate`）+ `enabled`。
- **用户补丁层**：覆盖对应行的 `disabled` 或 `config`。

Client 侧 UI 自动跟随：`client.js` 每 15 秒探测各功能点的 Host 路由（`/skill-manager/list`、`/api/float-monitor/snapshot`、`/api/global-prompt/agents-md`、`/api/cost-estimate/pricing`），路由出现/消失时自动挂载/卸载对应界面，无需刷新页面（Login Hider 为纯 Host 侧功能，无需 Client 探测；金额预估的弹窗金额注入随同一路由存活）。页面隐藏（`document.hidden`）时对账与全部兜底轮询暂停，恢复可见立即补一次——避免手机长开页面被周期请求持续唤醒无线电。

## 数据通道

- `/skill-manager/*` → 技能管理路由（登录态）
- `GET /api/float-monitor/snapshot` → 最新快照 + 实时环形缓冲（匿名路由，供浮窗轮询）
- `GET /api/float-monitor/history?from&to&step` → 历史序列（匿名；from/to 为 epoch ms，step 为聚合窗口秒数 ≥60，Host 自动放大窗口保证点数 ≤2000）
- `POST /api/float-monitor/history/clear` → 清空全部历史记录（登录态）
- `GET/HEAD/PUT /api/global-prompt/agents-md` → 全局 `AGENTS.md` 快照 / 写入（登录态；HEAD 探测用）
- `GET/HEAD/PUT /api/cost-estimate/pricing` → 模型单价快照 / 写入 `$DSH_HOME/dsh-overhaul/model-pricing.json`（登录态；HEAD 探测用）

## 目录结构

```
dsh-overhaul/                 ← 仓库根目录即插件包 dsh-overhaul
├── package.json             ← 包清单（每个功能点一个子路径插件 + locale + icon）
├── cordis.patch.yml         ← 四行组件 + 各自默认配置
├── index.js                 ← 包根占位（功能全部在子路径插件中）
├── client.js                ← Client 入口：功能 UI + 组件存活探测
├── client.float-history.js  ← 包内 chunk：浮窗「历史记录」页（图表），首次切到该页时按需加载
├── features/
│   ├── skill-manager/       ← host.js + locale/ + icon.svg
│   ├── float-monitor/       ← host.js（Config + 采样循环 + 路由）、env.js（环境档案 + 判定）、sampler.js（编排）、
│   │                          cpu.js / gpu.js / sensors.js / net.js / battery.js / procstats.js / adb.js（各指标按档案读数）、
│   │                          history-store.js（分钟桶归档到 storageDomain + 聚合查询）+ locale/ + icon.svg
│   ├── login-hider/         ← host.js + sync.js + locale/ + icon.svg
 │   ├── global-prompt/       ← host.js（AGENTS.md 读写路由，UI 在 client.js）+ locale/ + icon.svg
 │   └── cost-estimate/       ← host.js（单价 JSON 读写路由，UI 在 client.js 设置页 + 用量弹窗注入）+ locale/ + icon.svg
├── locale/                  ← 包级标题 / 描述 / 详情页指针
├── docs/DETAIL.md           ← 插件详情页文档
└── scripts/validate.js      ← 安装前校验脚本
```
