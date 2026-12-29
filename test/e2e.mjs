#!/usr/bin/env node
// 端到端自测：本地模拟页 + 真 Chrome（headless）+ 真 gwp-allow 进程。
// 不访问 gemini.google.com。用法：npm test（需要本机有 Chrome/Chromium/Edge，可用 CHROME_PATH 指定）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { listTargets, connect, sleep } from "../src/cdp.mjs";
import { findChrome } from "../src/chrome.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, "..", "bin", "gwp-allow.mjs");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "gwp-allow-e2e-"));
const CDP = 9400 + Math.floor(Math.random() * 300);

let passed = 0;
let failed = 0;
const ok = (name, cond, detail = "") => {
  cond ? passed++ : failed++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  " + detail}`);
};
async function waitFor(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() > end) return null;
    await sleep(200);
  }
}

const chromeBin = findChrome();
if (!chromeBin) { console.error("Chrome/Chromium/Edge not found; set CHROME_PATH"); process.exit(2); }

const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(fs.readFileSync(path.join(HERE, "mock.html")));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const PORT = server.address().port;
const BASE = `http://127.0.0.1:${PORT}`;

const chrome = spawn(chromeBin, ["--headless=new", `--remote-debugging-port=${CDP}`,
  `--user-data-dir=${path.join(TMP, "profile")}`, "--no-first-run", "--disable-background-timer-throttling",
  `${BASE}/app/conv1`], { stdio: "ignore" });
const target = await waitFor(async () => {
  try { return (await listTargets(CDP)).find((t) => t.url === `${BASE}/app/conv1`); } catch { return null; }
}, 30000);
if (!target) {
  console.error("Chrome did not start or the mock tab did not open");
  chrome.kill("SIGKILL"); server.close();
  process.exit(2);
}
const s = await connect(target.webSocketDebuggerUrl);
const js = (code) => s.eval(code);
const mock = (fn, ...args) => js(`window.mock.${fn}(${args.map((a) => JSON.stringify(a)).join(",")})`);
const disabled = (tag) => js(`!!document.querySelector('button[data-tag="${tag}"]')?.disabled`);
await waitFor(() => js("typeof window.mock?.allow === 'function'"), 10000);

let appLog = "";
const app = spawn(process.execPath, [BIN, "--port", String(CDP), "--url-match", `${PORT}/app`, "--no-launch", "--poll", "150",
  "--net-stall-ms", "800", "--skeleton-reload-ms", "600", "--silent-reload-ms", "0"],
  { stdio: ["ignore", "pipe", "pipe"] });
app.stdout.on("data", (b) => { appLog += b; });
app.stderr.on("data", (b) => { appLog += b; });

try {
  ok("injects the page agent", await waitFor(() => js("!!(window.__gwpAllow && window.__gwpAllow.snapshot)"), 10000), appLog.slice(-800));

  await mock("allow", "Allow", null, "en");
  ok("clicks an English Allow button", await waitFor(() => disabled("en"), 5000), appLog.slice(-800));

  await mock("allow", "", "允许", "zh");
  ok("clicks a Chinese Allow button labelled only by aria-label", await waitFor(() => disabled("zh"), 5000), appLog.slice(-800));

  await mock("allowChoiceMenu");
  ok("new permission menu: picks Allow for this chat",
    await waitFor(() => js("window.mock.choiceMenuPicked === 'Allow for this chat' && window.mock.choiceMenuClicks === 1"), 5000) &&
    await waitFor(() => js("!!document.querySelector('button[data-tag=\"forchat\"]')?.disabled"), 5000), appLog.slice(-800));

  await mock("allow", "Don't allow", null, "dont-alone");
  await sleep(600);
  ok("never clicks a solitary Don't allow button", !(await disabled("dont-alone")), appLog.slice(-800));

  const clicksBefore = await js("window.mock.allowClicks");
  await mock("allow", "Allow", null, "disabled", true);
  await sleep(600);
  ok("never clicks disabled Allow buttons",
    (await js("window.mock.allowClicks")) === clicksBefore,
    `before=${clicksBefore} after=${await js("window.mock.allowClicks")}`);

  await js("setTimeout(() => window.mock.allow('Allow', null, 'late'), 300); 1");
  ok("clicks Allow buttons that appear later", await waitFor(() => disabled("late"), 5000), appLog.slice(-800));

  await mock("breakReminder");
  ok("dismisses the break reminder",
    await waitFor(() => js("window.mock.dialogClicks?.['知道了'] === 1 && !document.querySelector('#overlay')"), 5000),
    appLog.slice(-800));

  await mock("decisionDialog");
  await sleep(700);
  ok("leaves a real decision dialog alone",
    (await js("!!document.querySelector('#overlay mat-dialog-container')")) &&
    (await js("Object.keys(window.mock.dialogClicks || {}).filter((k) => ['取消', '删除'].includes(k)).length")) === 0,
    appLog.slice(-800));
  await mock("clearDialogs");

  await mock("choiceCard");
  ok("selects the recommended choice card option",
    await waitFor(() => js("window.mock.choiceSubmitted === '方案二 推荐'"), 5000), appLog.slice(-800));

  const created = await (await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(BASE + "/app/conv2")}`, { method: "PUT" })).json();
  const s2 = await connect(created.webSocketDebuggerUrl);
  const js2 = (code) => s2.eval(code);
  await waitFor(() => js2("typeof window.mock?.allow === 'function'"), 10000);
  ok("injects into a tab opened later", await waitFor(() => js2("!!(window.__gwpAllow && window.__gwpAllow.snapshot)"), 10000), appLog.slice(-800));
  await js2("window.mock.allow('Allow', null, 'late-tab')");
  ok("clicks Allow in a tab opened later",
    await waitFor(() => js2("!!document.querySelector('button[data-tag=\"late-tab\"]')?.disabled"), 5000),
    appLog.slice(-800));
  s2.close();

  const other = await (await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(BASE + "/other")}`, { method: "PUT" })).json();
  const s3 = await connect(other.webSocketDebuggerUrl);
  const js3 = (code) => s3.eval(code);
  await waitFor(() => js3("typeof window.mock?.allow === 'function'"), 10000);
  await js3("window.mock.allow('Allow', null, 'off-target')");
  await sleep(800);
  ok("leaves non-matching tabs alone",
    !(await js3("!!document.querySelector('button[data-tag=\"off-target\"]')?.disabled")) &&
    !(await js3("!!(window.__gwpAllow && window.__gwpAllow.snapshot)")),
    appLog.slice(-500));
  s3.close();

  // 死流检测：卡住时只刷新同一标签页，不发送任何消息
  const loadsBefore = await js("window.mock.loads()");
  await mock("removeComposer");
  ok("skeleton: reloads a tab without composer",
    await waitFor(() => js("window.mock.loads() > " + loadsBefore) && /no composer/.test(appLog), 6000), appLog.slice(-800));
  ok("skeleton: page agent re-injected after reload",
    await waitFor(() => js("!!(window.__gwpAllow && window.__gwpAllow.snapshot)"), 5000), appLog.slice(-500));

  const loadsBefore2 = await js("window.mock.loads()");
  await mock("busy");
  await mock("stream");
  ok("net-stall: reloads a busy tab with dead stream",
    await waitFor(() => js("window.mock.loads() > " + loadsBefore2) && /network stream dead/.test(appLog), 8000), appLog.slice(-800));
  ok("net-stall: page agent re-injected after reload",
    await waitFor(() => js("!!(window.__gwpAllow && window.__gwpAllow.snapshot)"), 5000), appLog.slice(-500));

  const loadsBefore3 = await js("window.mock.loads()");
  await mock("taskMode");
  await mock("busy");
  await mock("stream");
  await sleep(1600);
  ok("net-stall: does not reload a computer-use task page",
    (await js("window.mock.loads()")) === loadsBefore3 && (await js("!!document.querySelector('crust-task')")),
    appLog.slice(-800));
  await js("document.querySelector('crust-task')?.remove(); document.querySelectorAll('button[aria-label=\"停止\"]').forEach(b => b.remove()); 1");

 ok("logs approvals", /approved/.test(appLog), appLog.slice(-500));

  app.kill("SIGINT");
  await waitFor(() => app.exitCode !== null, 5000);
  ok("exits cleanly on Ctrl-C", app.exitCode === 0, `exitCode=${app.exitCode}`);

  const clicksAtStop = await js("window.mock.allowClicks");
  await mock("allow", "Allow", null, "after-stop");
  await sleep(500);
  ok("does not click after Ctrl-C",
    (await js("window.mock.allowClicks")) === clicksAtStop && !(await disabled("after-stop")));
  ok("removes the page script on Ctrl-C", !(await js("!!window.__gwpAllow")));

  await s.send("Page.reload");
  await waitFor(() => js("typeof window.mock?.allow === 'function'"), 10000);
  await sleep(500);
  ok("does not re-inject the page script after Ctrl-C", !(await js("!!window.__gwpAllow")));

  const tabA = await (await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(BASE + "/app/conv3")}`, { method: "PUT" })).json();
  const tabB = await (await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(BASE + "/app/conv4")}`, { method: "PUT" })).json();
  const sA = await connect(tabA.webSocketDebuggerUrl);
  const sB = await connect(tabB.webSocketDebuggerUrl);
  const jsA = (code) => sA.eval(code);
  const jsB = (code) => sB.eval(code);
  let app2Log = "";
  const app2 = spawn(process.execPath, [BIN, "--port", String(CDP), "--url-match", `${PORT}/app/conv3`, "--no-launch", "--poll", "150"],
    { stdio: ["ignore", "pipe", "pipe"] });
  app2.stdout.on("data", (b) => { app2Log += b; });
  app2.stderr.on("data", (b) => { app2Log += b; });
  try {
    await waitFor(() => jsA("typeof window.mock?.allow === 'function'"), 10000);
    await waitFor(() => jsB("typeof window.mock?.allow === 'function'"), 10000);
    ok("attaches to the tab matching --url-match",
      await waitFor(() => jsA("!!(window.__gwpAllow && window.__gwpAllow.poll)"), 10000), app2Log.slice(-800));
    await sleep(400);
    ok("does not attach to other conversation tabs", !(await jsB("!!window.__gwpAllow")), app2Log.slice(-500));
    await jsA("window.mock.allow('Allow', null, 'targeted')");
    await jsB("window.mock.allow('Allow', null, 'untargeted')");
    ok("clicks Allow in the selected conversation",
      await waitFor(() => jsA("!!document.querySelector('button[data-tag=\"targeted\"]')?.disabled"), 5000), app2Log.slice(-800));
    await sleep(600);
    ok("leaves the other conversation alone",
      !(await jsB("!!document.querySelector('button[data-tag=\"untargeted\"]')?.disabled")), app2Log.slice(-500));
  } finally {
    app2.kill("SIGINT");
    await waitFor(() => app2.exitCode !== null, 5000);
    sA.close(); sB.close();
  }
} finally {
  try { s.close(); } catch {}
  app.kill("SIGTERM");
  chrome.kill("SIGKILL");
  server.close();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
