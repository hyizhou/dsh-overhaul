# 项目说明

当前目录（`/workspace/Plugin/dsh_oh`）**本身就是一个 DeepSeek Harness（DSH）插件项目**：插件包名为 `@local/dsh-oh`（插件名 `dsh_oh`）。项目内不再拆分多个插件，所有功能以「功能点」形式共存于这一个插件内，可通过插件行 `dsh-oh` 的 `config` 独立开关。

现有功能点：技能管理器（`skillManager`）、浮窗资源监控（`floatMonitor`）、Girlfriend 纯聊天预设（`girlfriendPreset`）。结构与开发方式见 `README.md` 与 `docs/DETAIL.md`。

# 工作规则

当用户发布需要增加的插件功能需求后，先搜索一下，检查 DSH 已有插件中是否有类似功能的插件存在：

- 若有类似功能的插件，则先了解并介绍该插件的功能；
- 若有多个类似功能相似的插件，则都逐一了解；
- 之后向用户汇报这一情况，提示用户已有类似功能插件，避免重复开发。

确认要开发后，新功能一律作为 `dsh_oh` 内的**新功能点**实现（参照 README「如何新增一个功能点」），不再新建独立插件目录。
