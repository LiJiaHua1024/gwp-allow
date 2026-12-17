中文 | [English](README.en.md)

# gwp-allow

独立运行的 Node.js 工具，通过 Chrome DevTools Protocol 监听 Gemini Work 页面（`gemini.google.com/app`），自动点击「允许 / Allow」按钮。代码从 GWP 套件中抽出，不依赖 agent 运行时，不需要配置文件、hook、仓库权限或消息处理。

## 用法

需要 Node.js 22 或更高版本，以及 Chrome、Chromium 或 Edge。没有 npm 依赖。

```bash
git clone <仓库地址> gwp-allow
cd gwp-allow
node bin/gwp-allow.mjs
```

首次运行会使用独立浏览器 profile（`~/.gwp-allow/chrome-profile`）启动浏览器并打开 Gemini Work。在该窗口中登录 Google；工具不询问也不保存账号凭据。使用 Gemini Work 期间保持进程运行，按 Ctrl-C 停止。浏览器窗口和登录状态会保留。

如果 Chrome 已经以 `--remote-debugging-port=9222` 运行，工具会附着到它，不再启动新浏览器。`--no-launch` 用于禁止自动启动。可用参数：`--port <port>`（默认 9222）、`--profile <dir>`、`--headless`、`--poll <ms>`（默认 1500）、`--url-match <text>`（默认 `gemini.google.com/app`）。环境变量：`CHROME_PATH`、`GWP_ALLOW_PROFILE`。

没有显示环境的 Linux 上，存在 `xvfb-run` 时使用 Xvfb，否则使用 headless Chrome。登录 Google 通常需要可见的浏览器或已有的已登录 profile。包发布到 npm 后，也可以直接运行 `npx gwp-allow`。

## 点击行为

工具点击文字或 `aria-label` 为 `Allow` 或 `允许`、且处于可点击状态的按钮。遇到带有 `提交` 或 `Submit` 按钮且至少有两个选项的选择题卡时，选择标注 `推荐`、`Recommended` 或 `默认` 的选项，没有标注则选第一项，然后提交。休息提示弹窗包含 `休息一下` 或 `take a break` 且只有一个 `知道了` 或 `Got it` 按钮时，工具会关闭该弹窗。其它弹窗和按钮不会被点击。工具不检查也不筛选批准的内容。

页内脚本通过 `Page.addScriptToEvaluateOnNewDocument` 注入，刷新和 SPA 路由切换后仍然有效。标签页 URL 不再包含配置的子串时，脚本不再执行点击。主进程轮询标签页并复查已附着的页面。唯一保存的状态是浏览器 profile，其中包含 Google 登录状态。

## 文件和测试

`bin/gwp-allow.mjs` 是 CLI 和标签页轮询循环；`src/cdp.mjs` 是 DevTools Protocol 客户端；`src/chrome.mjs` 负责查找和启动浏览器；`src/page-agent.js` 是注入页面的脚本。`test/e2e.mjs` 使用 `test/mock.html` 和 headless Chrome 进行测试。

运行 `npm test` 执行测试。需要 Chrome、Chromium 或 Edge，必要时设置 `CHROME_PATH`。测试不访问 Gemini 或 GitHub。

## 限制

本工具自动化操作 Gemini 网页界面，可能与 Google 的服务条款冲突，并可能触发账号检查。选择器来自 GWP 在 2026-11-28 和 2026-11-29 对 Gemini Work 的测试记录，本仓库只使用本地模拟页测试这些选择器。Gemini 界面变化可能导致工具失效，届时需要更新 `src/page-agent.js` 中的选择器。工具点击允许前不检查请求内容，不要在不能接受无人值守批准的场景使用。测试在 Linux 和 headless Chrome 上运行，macOS 和 Windows 的代码路径已实现但未在此测试。登录 cookie 保存在浏览器 profile 中，不应提交到版本控制。

## 许可

可在 Apache License 2.0（[LICENSE-APACHE](LICENSE-APACHE)）或 MIT（[LICENSE-MIT](LICENSE-MIT)）中选择其一使用。
