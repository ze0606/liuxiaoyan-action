// 诊断：直接从 headless 容器内部用 fetch 探测站点，判断是网络不通还是 TLS 问题
const WS = require('/vol8/@appcenter/trim.openclaw/runtime/openclaw/node_modules/ws');
const http = require('http');

function httpJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: 9222, path }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const list = await httpJson('/json/list');
  const target = list.find((t) => t.type === 'page');
  const ws = new WS(target.webSocketDebuggerUrl, { perMessageDeflate: false });
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((res, rej) => {
    const mid = ++id; pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
    }
  });
  await new Promise((r) => ws.once('open', r));
  await send('Runtime.enable');

  const expr = process.argv[2];
  const out = await send('Runtime.evaluate', {
    expression: `(async () => {
      const targets = ${JSON.stringify([
        'https://172.17.0.1:8443/index.html',
        'http://172.17.0.1:8080/index.html',
        'http://172.17.0.1:8443/index.html',
      ])};
      const out = [];
      for (const u of targets) {
        try {
          const r = await fetch(u, { redirect: 'manual' });
          out.push({ url: u, ok: r.ok, status: r.status, type: r.type, len: r.headers.get('content-length') });
        } catch (e) {
          out.push({ url: u, error: String(e && e.message || e) });
        }
      }
      return JSON.stringify(out);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log(JSON.stringify(JSON.parse(out.result.value), null, 2));
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FATAL', e.message); process.exit(3); });
