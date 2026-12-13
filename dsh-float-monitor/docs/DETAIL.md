# Float Monitor · 浮窗资源监控

A DeepSeek Harness (DSH) plugin that renders a **semi-transparent capsule floating window** over the Web GUI, showing live system resources of the machine the DSH Host runs on: **CPU, memory, disk, network, load average, uptime and host info**.

一个 DSH 插件：在 Web 界面上叠加一个**半透明胶囊浮窗**，实时展示 DSH Host 所在机器的系统资源：CPU、内存、磁盘、网络、负载均值、开机时长与主机信息。

## Interaction / 交互

| Gesture | Behavior |
| --- | --- |
| Drag the capsule | Move the floating window anywhere on screen (pointer capture; works with mouse, touch and pen). |
| Click the capsule | Expand into the detail panel; click again to collapse. |
| Drag the expanded panel's title bar | Move the expanded window as well. |

- **Collapsed** state is a small pill: CPU% and memory% with mini progress bars — glanceable, unobtrusive.
- **Expanded** state adds disk usage, network throughput (↓/↑), load average, uptime, hostname/platform and a live CPU history sparkline.
- Window position is remembered across page reloads (localStorage).

## Mobile adaptation / 移动端适配

- On viewports narrower than 768 px the widget becomes a **bottom sheet**: full-width minus 24 px, anchored to the bottom with safe-area insets, scrollable body, top grabber bar.
- The collapsed capsule shrinks and keeps a bottom-right resting place.
- All dragging is pointer-event based (`touch-action: none` on the handle), so touch drag works like mouse drag.

## Data flow / 数据通道

- The Host half samples once per `sampleIntervalMs` (default 2 s) using Node's `os` (`cpus()` time deltas, `totalmem()`/`freemem()`, `loadavg()`, `uptime()`), `fs.statfs` for disk and `os.networkInterfaces()` byte counters for network rates.
- The Client half polls `GET /api/float-monitor/snapshot` (anonymous route on the DSH web server) and pauses polling while the page is hidden.

## Config / 配置

| Option | Default | Description |
| --- | --- | --- |
| `sampleIntervalMs` | `2000` | Host sampling interval in milliseconds. |
| `historyPoints` | `90` | Number of history points kept for the sparkline. |
| `showDisk` | `true` | Include disk usage in the snapshot. |
| `showNetwork` | `true` | Include network throughput in the snapshot. |

## Layout / 结构

```
index.js     host: sampling loop + GET /api/float-monitor/snapshot
client.js    client: shell.overlay capsule, drag, expand, mobile sheet
```

## Notes / 说明

- All data stays on the Host machine; the API route is served by the DSH web server itself (no extra port, no external service).
- Styling uses the host theme tokens (`--dsw-alias-*`), so light/dark themes and translucency adapt automatically; `prefers-reduced-transparency` falls back to a solid surface.
