中文 | [English](README.en.md)

# gwp-allow

独立运行的 Node.js 工具：监听你浏览器里的 Gemini 页面（`gemini.google.com/app`），当页面出现可点击的「允许 / Allow」按钮时自动点击。遇到 Gemini Work 的选择题卡和「休息一下」提示也会处理。

它从 GWP（Gemini Work Pilot）套件中抽出，只保留自动允许相关功能，不需要 agent 运行时、配置文件、hook、Git 仓库权限或消息发送。

## 环境要求

需要 Node.js 22 或更高版本，以及 Chrome、Chromium 或 Edge。没有 npm 依赖。工具通过 Chrome DevTools Protocol 控制浏览器，默认使用 9222 端口。

## 开始使用

```bash
git clone https://github.com/LiJiaHua1024/gwp-allow.git
cd gwp-allow
node bin/gwp-allow.mjs
```

第一次运行时，9222 端口上没有 Chrome，工具会启动一个使用独立 profile（`~/.gwp-allow/chrome-profile`）的浏览器窗口，打开 https://gemini.google.com/app 。在普通桌面环境会看到这个新窗口；如果机器没有图形界面（比如 SSH 登录的 Linux 服务器），它可能只能以 headless 模式运行，此时无法在窗口中登录。

在这个新窗口里登录 Google 账号（工具不会询问或保存密码），打开 Gemini 的对话页面，开始一个任务。终端保持运行。页面出现批准卡片时，按钮会被自动点击，终端会打印 `approved ...`。按 Ctrl-C 停止。停止后工具会移除页内脚本，不再点击；浏览器窗口和登录状态保留，可以下次继续用。

注意：如果电脑上本来就开着一个普通 Chrome，工具不会接管它，而是另开一个独立窗口，因为普通 Chrome 没有开启 DevTools 端口。新窗口第一次使用需要登录一次。

## 默认行为

默认参数下，工具监听当前浏览器（它启动的窗口，或 9222 端口上已有的 Chrome）里所有 URL 含 `gemini.google.com/app` 的标签页，包括 `/app` 新对话页和 `/app/<对话id>` 具体对话页，也包括启动后新开的标签页。

对每个监听到的标签页，它会点击处于可点击状态的「允许 / Allow」按钮。按钮文字或 `aria-label` 都可以，多个待批按钮时点击页面里最后一个（最新的）按钮。

如果出现选择题卡（有「提交 / Submit」按钮，内容含 选择/方案/选项/choose/option，且至少有两个选项），它会选择带「推荐 / Recommended / 默认」标记的选项，没有标注时选第一个，然后提交。

如果出现「休息一下 / take a break」提示弹窗，且弹窗里只有一个「知道了 / Got it」确认按钮，它会点掉这个提示。其它弹窗和按钮不点。工具不判断批准内容是什么，只要出现可点击的 Allow/允许 批准按钮就会点。

它不发送消息，不读取或处理回复，不执行本地命令，不访问 Git/GitHub，不安装 hook。被注入的页内脚本会在刷新和页面内跳转后继续生效；如果标签页离开了监听的 URL，则不再点击。

工具不会替你创建任务或发送消息。如果登录后页面没有能点的 Allow/允许 按钮，它什么都不会做，这是正常现象；要等 Gemini 的批准卡片出现才会点击。终端看到 `attached ...` 表示已接管标签页，看到 `approved ...` 表示点了一次允许。

## 只监听某一个对话

默认会监听所有 `/app` 标签页。如果只希望处理某一个对话，用 `--url-match` 指定该对话 URL 中的一段：

```bash
node bin/gwp-allow.mjs --url-match "gemini.google.com/app/<对话id>"
```

`<对话id>` 从浏览器地址栏里这个对话的 URL 中复制。例如地址是 `https://gemini.google.com/app/abc123`，就写 `--url-match "gemini.google.com/app/abc123"`。该参数是 URL 子串匹配，设置成具体 id 后，其它对话标签页和新对话页不会附加页内脚本，也不会被点击；之后新开的、URL 含该子串的标签页仍会被监听。

它只支持一个子串，不支持多个 id 列表。要处理多个指定对话，可以保持默认并只打开需要处理的对话标签页，关闭其它 Gemini 标签页；也可以给这几个对话找一个共同的 URL 前缀。

## 使用已经打开的 Chrome

如果 9222 端口上已经有开启 DevTools 的 Chrome，工具会直接附着上去，不再启动浏览器。可以这样手动启动 Chrome：

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir=/path/to/profile
```

如果端口上没有 Chrome 且不想让工具自动启动浏览器，用 `--no-launch`，此时工具会报错退出。

## 参数

- `--port <port>`：Chrome DevTools 端口，默认 `9222`。
- `--profile <dir>`：独立 Chrome profile 目录，默认 `~/.gwp-allow/chrome-profile`。
- `--headless`：以 headless 模式启动 Chrome。首次登录需要已经有登录过的 profile，否则无法交互登录。
- `--no-launch`：只附着已有的 Chrome，不自动启动。
- `--poll <ms>`：扫描标签页和状态的间隔，默认 `3000` 毫秒。批准按钮主要靠页面内监听即时点击，这个轮询用于发现新标签页和更新状态。
- `--url-match <text>`：监听的标签页 URL 子串，默认 `gemini.google.com/app`。
- `--help` / `-h`：显示帮助。`--version` / `-v`：显示版本。

环境变量 `CHROME_PATH` 指定浏览器可执行文件，`GWP_ALLOW_PROFILE` 指定默认 profile 目录。浏览器不在常见位置时用它们。

## 常见问题

**运行后终端只显示 `attached ...`，没有看到点击。** 工具已经接管页面。如果页面要求登录，终端通常会显示 `login required`，需要在工具打开的浏览器窗口中登录 Google；如果已经登录，可能当前页面还没有出现可点击的「允许 / Allow」按钮。工具不会代替你发消息或启动 Gemini 任务。打开 Gemini Work 对话并触发需要批准的操作后再看。

**我平时用着自己的 Chrome，里面已经登录了，为什么还要在另一个窗口重新登录？** 普通 Chrome 没有开 DevTools 端口，工具连不上，所以会启动独立 profile 的新窗口。可以在自己的 Chrome 里用 `--remote-debugging-port=9222 --user-data-dir=...` 启动，然后用 `--no-launch` 让工具附着。新 profile 第一次同样需要登录。

**在服务器上运行看不到浏览器窗口，也无法登录。** 没有图形界面的机器上，工具会优先尝试 `xvfb-run`，没有时退回 headless Chrome。这两种方式都没有可见窗口，不能完成首次 Google 登录。可以先在桌面浏览器登录，把浏览器 profile 目录复制到服务器后用 `--profile` 指定；或者在带桌面环境的机器上运行。不要在没登录的服务器上直接运行后以为工具坏了。

**页面改版后不点了。** 选择器是按 Gemini 当前页面结构写的。如果按钮文字或对话框结构变了，工具可能找不到按钮；这时需要更新 `src/page-agent.js` 里的选择逻辑并重新运行测试。不要把它当成永远可用。

**Ctrl-C 之后还会点吗？** 不会。工具停止时会从已接管的标签页移除页内脚本并断开连接；浏览器窗口和登录态保留。下次运行会重新注入。

**指定了对话，为什么新对话没反应？** `--url-match` 设置成某个对话 id 后，只有 URL 含该子串的标签页会被监听。新对话 URL 不包含该 id，本来就不会处理。要处理所有对话就用默认值。

## 性能

默认会接管所有匹配 `/app` 的标签页。只开一两个 Gemini 对话时开销很小；如果同时开着几十个长对话，每个标签页都会有监听的连接和页面内检查，后台标签页还会被模拟成可见状态，让 Gemini 继续渲染，CPU 占用会随标签页数量增加。建议用工具自己的专用 profile（默认如此），把不处理的 Gemini 标签页关掉，或者用 `--url-match` 只盯需要的对话。

页面变化后工具最多每 100 毫秒做一次页面内检查；空闲页面由默认每 3 秒一次的轮询检查。`--poll` 调大可以进一步减少空闲轮询开销，点击本身仍由页面内监听触发。

## 实现

`bin/gwp-allow.mjs` 是命令行入口、标签页发现和轮询循环。`src/cdp.mjs` 是仅使用 Node 内置能力的 Chrome DevTools Protocol 客户端。`src/chrome.mjs` 查找并启动浏览器。`src/page-agent.js` 是注入 Gemini 页面的脚本，负责点击、页面内监听和清理。

页内脚本通过 `Page.addScriptToEvaluateOnNewDocument` 注入，所以刷新或页面内路由切换后仍生效；同一页面只保留一个脚本实例。收到 Ctrl-C 或 SIGTERM 时会调用页内脚本的清理函数并移除注入登记。脚本只在页面 URL 仍包含 `--url-match` 子串时执行点击。

## 测试

```bash
npm test
```

测试使用本地模拟页 `test/mock.html` 和真实 headless Chrome，不访问 Gemini 或 GitHub。需要本机有 Chrome、Chromium 或 Edge；找不到时设置 `CHROME_PATH`。测试覆盖中英文 Allow 按钮、只有 aria-label 的按钮、disabled 按钮、后出现的按钮、选择题卡、休息提示、真实决策弹窗、新标签页接管、非匹配标签页、Ctrl-C 清理、`--url-match` 指定对话等。

## 限制和风险

- 工具自动化操作 Gemini 网页界面。这种自动化可能与 Google 的服务条款冲突，并可能触发额外的账号检查或验证，风险自行承担。
- 页面选择逻辑基于 GWP 在 2026-11-28 和 2026-11-29 对 Gemini Work 页面的记录，本仓库只用本地模拟页做过自动测试，没有持续对接真实 Gemini 页面验证。Gemini 页面结构变化后工具可能失效。
- 工具点击 Allow/允许 前不会检查请求内容；只应在你信任的账号和任务上使用。不能接受无人值守批准的场景不要用。
- 端到端测试在 Linux + headless Chrome 上运行。macOS / Windows 的代码路径已经实现，但没有在这个环境下测试。
- 浏览器的 profile 目录保存 Google 登录状态，属于敏感数据，不要提交到仓库或发给别人。
- 工具不会绕过 Google 登录、验证码、账号风控或权限限制。

## 许可

可在 Apache License 2.0（[LICENSE-APACHE](LICENSE-APACHE)）或 MIT（[LICENSE-MIT](LICENSE-MIT)）中选择其一使用。
