# 小鲸鱼大修 — DeepSeek Harness 增强工具箱

DSH 默认配置太简陋了，用着不顺手，就自己加了点东西，攒成了这个插件。需要 DSH 0.2.3-alpha.4 以上。

## 功能

| 功能 | 说明 |
| --- | --- |
| 技能管理器 | 侧栏多一个「技能」面板：列出、新建、删除技能；查看与创建共用一个工作台，能浏览 / 编辑整个技能目录（SKILL.md、scripts、references、assets），支持上传、重命名、可执行位、ZIP 导出与 ZIP / Git 导入 |
| 浮窗资源监控 | 页面上浮一个半透明小胶囊，以迷你环形仪表显示 DSH 所在机器的 CPU、内存与 GPU 占用（Host 无 GPU 读数时只有前两环），点一下展开看 Swap、磁盘、电量与功率、网速、负载、温度传感器等详情；能拖着走、四边贴边吸附，手机上也能用。读数来源由运行环境档案决定：启动时先判定环境（PRoot 容器 / Android / Linux / Windows / macOS，可用 `environment` 强制指定），普通 Linux 走原先的 x86 路径——读 `/proc` 与 sysfs；PRoot 容器（Termux）把 `/proc/stat` 伪造掉了，改读 cpuidle 空闲统计（顺带显示小核 / 大核 / 超大核各簇占用与频率）；拿不到的指标不显示而不是显示假值。GPU 支持 Intel 核显（i915）与高通 Adreno（kgsl），温度默认最多显示 3 行、可展开全部（高通平台按簇折叠成区间，有电池的设备折叠时保留电池温度）；电量需要安装 Termux:API，未安装自动不显示。DSH 跑在 Docker 里时默认不显示网速（看不到整机流量），给容器加 `-v /proc:/host/proc:ro` 即可显示整机网口速度；Android 无 root 拿不到吞吐量时同样不显示网络行；开启无线调试并 `adb connect` 后，经一条常驻 adb shell 流每秒读到**真实网速、真实负载、1 秒级电池功率（含充电器输入）与 GPU 频率 / 显存**，不依赖 Termux:API。展开后的窗口可切到「历史记录」页，用折线图回看过去 1 小时到 7 天的占用走势——CPU / GPU 一张图、内存 / Swap 一张图，另有网速与温度独立小图（温度图在有电池的设备上叠一条电池温度线），内容超高时桌面端在窗口内滚动、手机端由面板整体单层滚动（Host 按分钟归档到 DSH 的 storageDomain，默认保留 7 天，可配） |
| 隐藏登录入口 | 把侧栏「更多」菜单里的「登录」显示禁用 |
| 全局提示词 | 设置里多一个「全局提示词」页，直接改 DSH 全局指令 `$DSH_HOME/AGENTS.md`。要点保存才写入，不会自动保存；文件被别处改过会提示而不是直接覆盖。保存后新会话立即生效 |
| 金额预估 | 在消息的「本轮用量」和整个会话的「Token 用量」弹窗里按模型单价估算金额（缓存 / 输入 / 输出 / 总量）。设置里多一个「金额预估」页，打开就直接列出当前所有可用模型，在模型旁边填每百万 token 的单价（DeepSeek 官方、智谱 Coding Plan 已按官方定价页预填，可随意改，改成 0 即不计）；支持按提供方划分峰谷时段（如高峰 07:00–23:00、谷时 23:00–07:00），弹窗按该条消息发出的时刻选用对应时段的单价；输入框下方的会话总用量 pill 也带一个金额副读数：会话金额 = 每条消息按各自模型算出的金额之和，中途换过模型也对，没填单价的模型按 0 计。不填价格的模型不显示金额，一切保持原样。单价按 DSH 规范存在 `$DSH_HOME/storages/dsh_overhaul_pricing.json`，估算仅参考、不是账单 |

## 安装

### 普通安装

在插件页面「添加插件」里输入 `github:hyizhou/dsh-overhaul`，或者命令行：

```bash
dsh plugin add github:hyizhou/dsh-overhaul
```

### 从源码安装

```bash
git clone https://github.com/hyizhou/dsh-overhaul.git
```

然后 GUI 里：插件 → 添加插件 → 选 clone 下来的目录。或者用 `plugin_manager` 工具装，target 填目录路径。装之前可以先跑一下 `node scripts/validate.js` 检查。

## 开关

每个功能都是插件详情页「包含的组件」里单独的一行组件，可在其中单独开关、改配置。

注意第一行包根本体（`dsh-overhaul`，即「小鲸鱼大修」自己）要**保持开启**：它承载所有组件共用的前端，关掉它会让全部组件界面一并消失，即使各组件开关仍是打开的。

## 文档

- [docs/DETAIL.md](docs/DETAIL.md)：各功能点的详细说明、配置项与实现原理
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)：目录结构、组件行与新增功能点的开发流程

## 许可证

[MIT](LICENSE)
