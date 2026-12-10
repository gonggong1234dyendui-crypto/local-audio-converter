import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

async function chromeExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ].filter(Boolean);
  for (const candidate of candidates) {
    try { await access(candidate); return candidate; } catch {}
  }
  throw new Error('Set CHROME_BIN to a local Chrome, Chromium or Edge executable.');
}

export async function launchBrowser() {
  const executable = await chromeExecutable();
  const dir = await mkdtemp(join(tmpdir(), 'audio-converter-test-'));
  const child = spawn(executable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1', '--user-data-dir=' + dir, 'about:blank'
  ], { windowsHide: true, stdio: 'ignore' });
  const stopped = once(child, 'exit');
  let socket;
  async function close() {
    if (socket?.readyState === 1) {
      const disconnected = once(socket, 'close');
      socket.send(JSON.stringify({ id: 99999999, method: 'Browser.close' }));
      await Promise.race([disconnected, sleep(4000, undefined, { ref: false })]);
    }
    else child.kill();
    const timer = setTimeout(() => child.kill(), 4000);
    try { await stopped; } finally {
      clearTimeout(timer);
      socket?.close();
      await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    }
  }
  try {
    let port;
    for (let i = 0; i < 200 && !port; i++) {
      if (child.exitCode) throw new Error('Chromium stopped with exit code ' + child.exitCode);
      try { port = parseInt(await readFile(join(dir, 'DevToolsActivePort'), 'utf8'), 10); } catch {}
      if (!port) await sleep(100);
    }
    if (!port) throw new Error('Chromium did not start within 20 seconds.');
    const endpoint = 'http://127.0.0.1:' + port;
    const tabs = await (await fetch(endpoint + '/json/list')).json();
    socket = new WebSocket(tabs.find(x => x.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    const pending = new Map();
    let sequence = 0;
    const events = [];
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (!message.id) {
        if (['Network.requestWillBeSent', 'Runtime.exceptionThrown', 'Browser.downloadProgress'].includes(message.method)) events.push(message);
        return;
      }
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Timed out: ' + method)); }, 180000);
      pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: err => { clearTimeout(timer); reject(err); } });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (fn, ...params) => {
      const expression = '(' + fn.toString() + ')(...' + JSON.stringify(params) + ')';
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    async function navigate(url) {
      const result = await send('Page.navigate', { url });
      if (result.errorText) throw new Error(result.errorText);
      await waitFor(async () => evaluate(target => location.href === target && document.readyState === 'complete', url), 'page ready at ' + url);
    }
    await Promise.all([send('Runtime.enable'), send('Network.enable'), send('Page.enable')]);
    return { close, evaluate, events, send, navigate, version: (await send('Browser.getVersion')).product };
  } catch (err) { await close(); throw err; }
}

export async function waitFor(check, label, timeout = 45000) {
  const until = Date.now() + timeout;
  let lastError;
  while (Date.now() < until) {
    try { const value = await check(); if (value) return value; } catch (err) { lastError = err; }
    await sleep(120);
  }
  throw new Error('Timed out waiting for ' + label + (lastError ? ' (' + lastError.message + ')' : ''));
}
