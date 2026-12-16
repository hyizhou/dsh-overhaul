# 小鲸鱼大修 — DeepSeek Harness 增强工具箱

DSH 默认配置太简陋了，用着不顺手，就自己加了点东西，攒成了这个插件。需要 DSH 0.2.3-alpha.4 以上。

## 功能

| 功能 | 说明 |
| --- | --- |
| 技能管理器 | 侧栏多一个「技能」面板，能列出、查看、新建、删除技能，支持 ZIP 和 Git 仓库导入 |
| 浮窗资源监控 | 仅支持Linux，页面上浮一个半透明小胶囊，显示 DSH 所在机器的 CPU、内存、磁盘、GPU、网络、负载、温度，能拖着走，点一下展开，手机上也能用。展开后温度会列出全部传感器（CPU、各核心、硬盘、内存、主板等）。DSH 跑在 Docker 里时默认不显示网速（看不到整机流量），给容器加 `-v /proc:/host/proc:ro` 即可显示整机网口速度 |
| 隐藏登录入口 | 把侧栏「更多」菜单里的「登录」显示禁用 |
| 消息编辑与重试 | 上一条自己发的话能改了重发，上一条回复能重新生成。走的是会话分支，原对话不动 |
| 个性化 | 设置里多一个「个性化」页，直接改 DSH 全局指令 `$DSH_HOME/AGENTS.md`。要点保存才写入，不会自动保存；文件被别处改过会提示而不是直接覆盖。保存后新会话立即生效 |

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

每个功能都是插件详情页中单独的组件，可在其中单独开关。

## 许可证

[MIT](LICENSE)
