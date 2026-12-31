简体中文 | [English](README.en.md)

# gwp-allow

> **已归档并迁移至 [gwk](https://github.com/LiJiaHua1024/gwk)**
>
> 本仓库已停止维护。请改用全新重写的模块化守望工具 **[LiJiaHua1024/gwk](https://github.com/LiJiaHua1024/gwk)**（已整合自动批准、死流/空壳/卡死自愈、会话发现与内存回收、哨兵自动续跑、可选有监督 AI 分类、Material Design 3 Web UI 与 TUI）。

`gwp-allow` 是一个零第三方依赖的 Node.js 命令行工具，通过 Chrome DevTools Protocol（CDP）监听浏览器中的 Gemini 页面（`gemini.google.com/app`），自动点击「允许 / Allow」按钮，并处理 Gemini Work 的方案选择卡与「休息一下」弹窗。

它从 GWP（Gemini Work Pilot）中拆出，只保留自动点击逻辑，不包含消息收发、本地命令执行或 Git 操作。

## 行为

- **自动批准**：在匹配标签页中查找处于启用状态的「允许 / Allow」按钮（匹配文本或 `aria-label`），存在多个时点击最后一个。
- **权限弹窗（2026-12-17 新样式）**：遇到三按钮「Don't allow / 不允许」「Allow once / 允许一次」「Allow for this chat / 在此对话中允许」时，永远优先点「Allow for this chat / 在此对话中允许」；旧版单按钮「允许 / Allow」次之，「Allow once / 允许一次」仅作兜底；「Don't allow / 不允许」永不点击。
- **方案选择卡**：检测到包含「提交 / Submit」按钮及至少两个选项的选择卡时，优先选中带「推荐 / Recommended / 默认」标记的选项（无标记时选第一项）并提交。
- **休息提示**：当出现「休息一下 / take a break」模态框且仅含单个「知道了 / Got it」按钮时自动关闭；包含多个按钮的确认或决策弹窗保持不动。
- **后台保活**：启动浏览器时默认关闭后台标签页节流，并在页内覆盖 `visibilityState` 与 `hidden`，避免切到后台后停止渲染。
- **退出清理**：按 `Ctrl-C` 或收到 `SIGTERM` 时移除页内注入脚本与监听并断开 CDP，保留浏览器窗口及登录态。
- **死流检测与自动刷新**：只刷新同一标签页，不发送任何消息。页面显示忙、没有打开的流请求（`processSession` / `batchexecute`）且 DOM 静止超过 3 分钟时刷新；忙且 15 分钟无任何活动时刷新；页面没有输入框（加载失败/网络抖动后的空壳）且未要求登录超过 90 秒时刷新，最多每小时 3 次、间隔 5 分钟。刷新后页内脚本自动重装，Allow 点击继续生效。计算机使用任务页面（含 `<crust-task>`）不触发死流刷新，因为其云端长步骤期间没有流请求，刷新会把页面刷成空壳。
- **自动发现新会话（`--discover`，默认关闭）**：每 20 秒读取 Gemini 侧边栏的最近会话列表；新会话出现在置顶区之后的前 15 项内时，在本浏览器打开该对话，让自动批准逻辑一并接管。不会打开侧边栏里的旧会话；为控制内存，会话标签页以 5 个为目标上限，但**新出现或重新打开的标签页 30 分钟内不关闭，页面仍在加载时也不关闭**，只有完成加载、无待批操作且空闲超过 30 分钟的自动打开标签页才会在超限时被回收。

## 使用

需要 Node.js 22+ 以及 Chrome、Chromium 或 Edge。

```bash
git clone https://github.com/LiJiaHua1024/gwp-allow.git
cd gwp-allow
node bin/gwp-allow.mjs
```

首次运行时，若 `9222` 端口上没有可用浏览器，工具会使用独立 profile（`~/.gwp-allow/chrome-profile`）启动新窗口并打开 `https://gemini.google.com/app`，在该窗口完成一次 Google 登录即可。日常使用的 Chrome 默认未开启调试端口，不会被接管。

只监听单个对话：

```bash
node bin/gwp-allow.mjs --url-match "gemini.google.com/app/<对话id>"
```

附着到已开启调试端口的浏览器（例如以 `--remote-debugging-port=9222 --user-data-dir=/path/to/profile` 手动启动的 Chrome）：

```bash
node bin/gwp-allow.mjs --no-launch
```

在无桌面环境的 Linux 服务器上，工具会优先尝试 `xvfb-run`，不可用时回退至 `--headless=new`。首次登录无法在无头模式下完成，需先在桌面端登录后将 profile 目录拷至服务器并通过 `--profile` 指定。

## 参数与环境变量

| 参数 / 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `--port <port>` | `9222` | Chrome DevTools 调试端口 |
| `--profile <dir>` | `~/.gwp-allow/chrome-profile` | 浏览器 profile 目录 |
| `--headless` | 关闭 | 以 headless 模式启动浏览器 |
| `--no-launch` | 关闭 | 仅附着已有浏览器，未检测到时直接退出 |
| `--poll <ms>` | `3000` | 标签页扫描与状态轮询间隔（最小 `100`；页内变更由 `MutationObserver` 以 100 ms 防抖触发） |
| `--url-match <text>` | `gemini.google.com/app` | 监听标签页的 URL 子串匹配条件 |
| `--discover` | 关闭 | 从侧边栏发现新会话并在本浏览器打开（需配合默认 `/app` 监听使用） |
| `--net-stall-ms <ms>` | `180000` | 忙且无打开的流请求、DOM 静止超过这么久时刷新同标签页（`0` 关闭） |
| `--silent-reload-ms <ms>` | `900000` | 忙且完全无活动超过这么久时刷新同标签页（`0` 关闭） |
| `--skeleton-reload-ms <ms>` | `90000` | 没有输入框且未要求登录超过这么久时刷新同标签页（`0` 关闭） |
| `-h`, `--help` / `-v`, `--version` | - | 显示帮助或版本号 |
| `CHROME_PATH` | 自动探测 | 指定 Chrome / Chromium / Edge 可执行文件路径 |
| `GWP_ALLOW_PROFILE` | `~/.gwp-allow/chrome-profile` | 覆盖默认 profile 目录 |

## 测试

```bash
npm test
```

使用 `test/mock.html` 与本地 headless 浏览器运行端到端测试（不访问 `gemini.google.com`），覆盖中英文按钮、`aria-label`、禁用状态过滤、延迟渲染、选择卡、休息提示、多按钮决策弹窗保护、死流自动刷新、新开标签页、`--url-match` 过滤及 `SIGINT` 清理。

## 说明与限制

- 页面选择器基于 2026 年 11 月底的 Gemini Work 界面结构，后续改版后需更新 `src/page-agent.js`。
- 工具不会审核待批操作的内容，按钮可用即点击，仅建议在信任的任务中使用。
- 端到端测试仅在 Linux headless Chrome 下运行过，Windows 与 macOS 的启动路径未经自动化测试验证。
- 自动化操作网页界面可能违反 Google 服务条款，相关账号风险由使用者自行承担。

## 许可

按 [MIT](LICENSE-MIT) 或 [Apache-2.0](LICENSE-APACHE) 双许可提供，可任选其一。
