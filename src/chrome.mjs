// 找到本机 Chrome/Chromium/Edge，并用独立的 profile 启动带调试端口的浏览器。
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";

const which = (bin) => {
  const r = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { encoding: "utf8" });
  return r.stdout?.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
};

export function findChrome() {
  const cands = [process.env.CHROME_PATH];
  if (process.platform === "win32") {
    cands.push(
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    );
  } else if (process.platform === "darwin") {
    cands.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else {
    cands.push(...["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"].map(which));
  }
  return cands.find((c) => c && fs.existsSync(c)) || null;
}

// 后三个开关关掉后台标签页的节流，否则不在前台的对话流式渲染会变慢甚至看起来停住。
export function launchBrowser({ chrome, port, profile, headless, url }) {
  fs.mkdirSync(profile, { recursive: true });
  const flags = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1440,900",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    url,
  ];
  let bin = chrome;
  let argv = flags;
  let mode = "visible window";
  if (headless) {
    argv = ["--headless=new", ...flags];
    mode = "headless";
  } else if (process.platform === "linux" && !process.env.DISPLAY) {
    const xvfb = which("xvfb-run");
    if (xvfb) {
      bin = xvfb;
      argv = ["-a", "-s", "-screen 0 1440x900x24", chrome, ...flags];
      mode = "Xvfb virtual display";
    } else {
      argv = ["--headless=new", ...flags];
      mode = "headless (xvfb-run not found)";
    }
  }
  const child = spawn(bin, argv, { detached: true, stdio: "ignore" });
  child.unref();
  return { pid: child.pid, mode };
}
