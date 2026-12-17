// 极简 CDP 客户端（Node ≥ 22 自带 fetch/WebSocket，无第三方依赖）
const CONNECT_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 15_000;

function checkedTimeout(ms) {
  if (!Number.isInteger(ms) || ms <= 0 || ms > 2_147_483_647) {
    throw new RangeError("cdp timeoutMs must be a positive 32-bit integer");
  }
  return ms;
}

function timeoutError(operation, ms) {
  const error = new Error(`cdp ${operation} timeout after ${ms}ms`);
  error.code = "CDP_TIMEOUT";
  return error;
}

// timeoutMs covers both response headers and the complete JSON body.
export async function listTargets(port, { timeoutMs = CONNECT_TIMEOUT_MS } = {}) {
  checkedTimeout(timeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeoutError("listTargets", timeoutMs)), timeoutMs);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json`, { signal: controller.signal });
    if (!r.ok) throw new Error(`cdp listTargets HTTP ${r.status}`);
    return (await r.json()).filter((t) => t.type === "page");
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// timeoutMs bounds the handshake; requestTimeoutMs is the default for send/eval.
export function connect(wsUrl, { timeoutMs = CONNECT_TIMEOUT_MS, requestTimeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    checkedTimeout(timeoutMs);
    checkedTimeout(requestTimeoutMs);
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    let connectTimer;
    const pending = new Map();
    const handlers = new Map();
    const takePending = (id) => {
      const p = pending.get(id);
      if (p) { pending.delete(id); clearTimeout(p.timer); }
      return p;
    };
    const stop = (error, closeSocket = true) => {
      if (session.closed) return;
      session.closed = true;
      clearTimeout(connectTimer);
      reject(error); // Also rejects a handshake that closes before onopen.
      for (const id of pending.keys()) takePending(id).rej(error);
      handlers.clear();
      ws.onopen = ws.onmessage = ws.onclose = null;
      ws.onerror = () => {}; // Closing during a handshake may emit a late error.
      if (closeSocket) { try { ws.close(); } catch {} }
    };
    const session = {
      closed: false,
      on(method, fn) {
        if (session.closed) return () => {};
        if (!handlers.has(method)) handlers.set(method, new Set());
        handlers.get(method).add(fn);
        return () => handlers.get(method)?.delete(fn);
      },
      // A request timeout removes only this request; callers may close/recover the session.
      send(method, params = {}, { timeoutMs = requestTimeoutMs } = {}) {
        if (session.closed) return Promise.reject(new Error("cdp closed"));
        return new Promise((res, rej) => {
          checkedTimeout(timeoutMs);
          const id = ++seq;
          const timer = setTimeout(() => {
            takePending(id)?.rej(timeoutError(method, timeoutMs));
          }, timeoutMs);
          pending.set(id, { res, rej, timer });
          try { ws.send(JSON.stringify({ id, method, params })); }
          catch (error) { takePending(id)?.rej(error); }
        });
      },
      // 在页面里求值，返回可 JSON 化的结果；options 可覆盖本次 timeoutMs。
      async eval(expression, options) {
        const m = await session.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, options);
        if (m.exceptionDetails) throw new Error("page eval: " + (m.exceptionDetails.exception?.description || m.exceptionDetails.text));
        return m.result.value;
      },
      close() { stop(new Error("cdp closed")); },
    };
    ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
        if (!m || typeof m !== "object") throw new Error("invalid CDP message");
      } catch { stop(new Error("cdp invalid message")); return; }
      if (m.id) {
        const p = takePending(m.id);
        if (!p) return; // Includes late replies to timed-out requests.
        m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
        return;
      }
      const hs = handlers.get(m.method);
      if (hs) for (const h of hs) { try { h(m.params); } catch {} }
    };
    ws.onerror = () => stop(new Error("cdp ws error"));
    ws.onclose = () => stop(new Error("cdp closed"), false);
    ws.onopen = () => { clearTimeout(connectTimer); resolve(session); };
    connectTimer = setTimeout(() => stop(timeoutError("connect", timeoutMs)), timeoutMs);
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
