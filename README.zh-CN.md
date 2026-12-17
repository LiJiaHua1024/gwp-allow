[English](README.md) | 中文

# gwp-allow

从 GWP（Gemini Work Pilot）套件中抽出的独立 **自动允许** 工具，专门用于 Gemini Work 页面（`gemini.google.com/app`）。
只想要有人一直替你点「允许 / Allow」的话，这个仓库就够了：不需要 agent、不需要配置、没有 hook、不碰仓库、不发消息。

## 功能

- 启动一个专用 Chrome/Chromium profile（或附着到你自己开了调试端口的 Chrome），打开 Gemini Work。
- 通过 Chrome DevTools Protocol 监听所有 `gemini.google.com/app` 标签页，包括之后新开的。
- 看到批准按钮就点「允许 / Allow」（按钮文字或 `aria-label` 都认，只点可点击的）。
- 遇到选择题卡（「请选择推进方案 1/2/3 + 提交」）时，选带有 推荐 / Recommended / 默认 标记的选项，没有就选第一个，然后提交。
- 遇到 Gemini 的「休息一下 / take a break」纯提示弹窗且只有一个确认按钮时，点掉它。
- 从不发消息、不处理回复、不执行本地命令、不碰 git/GitHub、不装 hook。唯一持久化的东西是 Chrome profile（登录态）。

## 环境要求

- Node.js **22 或更高**（使用内置 `fetch` 和 `WebSocket`，零 npm 依赖）。
- Chrome / Chromium / Edge。没自动找到时用环境变量 `CHROME_PATH` 指定。

## 快速开始

```bash
git clone <仓库地址> gwp-allow
cd gwp-allow
node bin/gwp-allow.mjs
```

发布到 npm 之后也可以：

```bash
npx gwp-allow
```

第一次运行会启动专用浏览器（profile 在 `~/.gwp-allow/chrome-profile`）并打开 [gemini.google.com/app](https://gemini.google.com/app)。在那个窗口里手动登录 Google（本工具不问也不保存你的密码），然后开始 Gemini Work 任务。终端保持开着；按 Ctrl-C 停止监听，浏览器窗口和登录态会保留。

### 用你自己的 Chrome

如果 9222 端口上已经有开了 DevTools 的 Chrome（例如 `google-chrome --remote-debugging-port=9222 --user-data-dir=/path/to/profile`），`gwp-allow` 会直接附着，不会再启动一个浏览器。加 `--no-launch` 则只附着、不会自动启动。

没有 `DISPLAY` 的 Linux 服务器上，有 `xvfb-run` 就用 Xvfb，否则退化为 headless Chrome。交互式 Google 登录通常需要可见浏览器，或者把登录好的 profile 拷过去。

## 参数

| 参数 | 说明 |
| --- | --- |
| `--port <port>` | Chrome DevTools 端口（默认 `9222`）。 |
| `--profile <dir>` | Chrome profile 目录（默认 `~/.gwp-allow/chrome-profile`）。 |
| `--headless` | 以 headless 模式启动 Chrome。 |
| `--no-launch` | 只附着到 `--port` 上已经在监听的 Chrome。 |
| `--poll <ms>` | 轮询间隔，毫秒（默认 `1500`）。 |
| `--url-match <text>` | 监听的标签页 URL 子串（默认 `gemini.google.com/app`）。 |
| `-h, --help` | 显示帮助。 |
| `-v, --version` | 显示版本。 |

环境变量：`CHROME_PATH`、`GWP_ALLOW_PROFILE`。

## 会点什么、不会点什么

- **批准按钮**：`允许` / `Allow`，enabled 状态下按文字或 `aria-label` 匹配；点最下面最新的那张。
- **选择题卡**：包含 `提交` / `Submit` 按钮，容器文字带 选择 / 方案 / 选项 / choose / option，且至少有两个 `role=radio` / `role=option` / `mat-radio-button` 项。
- **休息提示**：内容含 休息一下 / take a break、且恰好只有一个按钮文字为 `知道了` / `Got it` 的弹窗。
- 其它一律不点（删除确认、报错、权限弹窗、模型选择……）。它**不会**检查或筛选批准内容：Gemini 只要弹批准，它就点允许。只在你信任的任务和账号上用。

## 实现

| 文件 | 作用 |
| --- | --- |
| `bin/gwp-allow.mjs` | CLI、标签页发现、轮询循环、日志。 |
| `src/cdp.mjs` | 极简 Chrome DevTools Protocol 客户端（只用 Node 内置能力）。 |
| `src/chrome.mjs` | 查找 Chrome，并用独立 profile 和调试端口启动。 |
| `src/page-agent.js` | 注入页面的脚本：批准按钮、选择题卡、休息提示。 |
| `test/e2e.mjs`、`test/mock.html` | 用本地模拟页 + 真 headless Chrome 的端到端测试。 |

页内脚本通过 `Page.addScriptToEvaluateOnNewDocument` 注入，刷新和 SPA 路由切换后仍在。它会检查当前 URL 是否包含监听的子串：标签页跳去别的网站后就不会再点。主进程轮询标签页并复查每个页面；页面里的 `MutationObserver` 在批准卡出现时立即点击。

## 测试

```bash
npm test
```

需要本机有 Chrome/Chromium（必要时设 `CHROME_PATH`）。测试不访问 Gemini 或 GitHub。

## 已知限制和风险

- 这是对 Gemini 网页界面的自动化，可能和 Google 的服务条款冲突或触发账号检查；风险自担，建议用在愿意自动化的账号上。
- 页面选择器沿用 GWP 的真实页面记录（2026-11-28/29 在 Gemini Work 上验证过），这个独立版本靠模拟页测试覆盖，没有持续对真实页面复验。Gemini 改版可能失效；届时改 `src/page-agent.js` 里的选择器。
- 它点「允许」时并不知道在批准什么；不要在不能接受无人批准的场景或账号上使用。
- 端到端测试在 Linux + headless Chrome 上跑过；macOS/Windows 的代码路径已写但这里没有实测。
- 登录 cookie 只在你的 Chrome profile 里，不要把该目录提交进仓库。

## 许可

可在 Apache License 2.0（[LICENSE-APACHE](LICENSE-APACHE)）或 MIT（[LICENSE-MIT](LICENSE-MIT)）两者中任选其一。
