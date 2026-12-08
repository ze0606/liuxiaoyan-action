// 用 CDP 驱动 headless Chromium 做真实端到端验证：
//   - 页面是否在安全上下文（isSecureContext）
//   - Godot 引擎是否成功初始化（Engine + canvas）
//   - 关键资源（data/wasm）是否成功加载解压
//   - 控制台是否有错误
//
// 用法：node verify-cdp.cjs <cdpHostPort> <targetUrl>

// 优先用 NODE_PATH / 标准解析；只有在宿主机上跑才需要显式的绝对路径。
function loadWS() {
  const candidates = [
    'ws',
    '/vol8/@appcenter/trim.openclaw/runtime/openclaw/node_modules/ws',
  ];
  for (const c of candidates) {
    try { return require(c); } catch (e) { /* try next */ }
  }
  throw new Error('无法加载 ws 模块');
}
const WS = loadWS();

const cdpPort = process.argv[2] || '9222';
const targetUrl = process.argv[3];

function httpJson(path) {
  return new Promise((resolve, reject) => {
    require('http')
      .get({ host: '127.0.0.1', port: Number(cdpPort), path }, (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => {
          try { resolve(JSON.parse(b)); } catch (e) { reject(e); }
        });
      })
      .on('error', reject);
  });
}

(async () => {
  // 找一个 page target
  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    try {
      const list = await httpJson('/json/list');
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch {}
    if (!target) await new Promise((r) => setTimeout(r, 500));
  }
  if (!target) {
    console.error('FAIL: 没有找到 CDP page target');
    process.exit(2);
  }

  const ws = new WS(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails || {};
      pageErrors.push(d.exception?.description || d.text || 'unknown exception');
    }
    if (msg.method === 'Network.loadingFailed') {
      failedRequests.push(`${msg.params.type} ${msg.params.errorText}`);
    }
    if (msg.method === 'Network.responseReceived') {
      const r = msg.params.response;
      if (r.status >= 400) failedRequests.push(`HTTP ${r.status} ${r.url}`);
    }
  });

  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });

  await send('Runtime.enable');
  await send('Network.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: targetUrl });

  // 给引擎时间加载 ~46MB pck + 38MB wasm 并解压
  const deadline = Date.now() + 120000;
  let probe = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const res = await send('Runtime.evaluate', {
        expression: `(() => {
          const out = {
            href: location.href,
            isSecureContext: window.isSecureContext,
            crossOriginIsolated: window.crossOriginIsolated,
            hasEngine: typeof window.Engine !== 'undefined',
            hasWordGame: typeof window.WordGame !== 'undefined',
            webgl2: (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch(e){ return 'ERR:'+e.message; } })(),
            decompressStream: typeof DecompressionStream !== 'undefined',
            status: (document.querySelector('#status')||{}).textContent || '',
            error: (document.querySelector('#error')||{}).textContent || '',
            startDisabled: (document.querySelector('#start')||{}).disabled,
            startText: (document.querySelector('#start')||{}).textContent || '',
            progress: (document.querySelector('#progress')||{}).value,
            canvasSize: (()=>{const c=document.querySelector('#canvas');return c?c.width+'x'+c.height:'none';})(),
            marks: (window.WordPerf && window.WordPerf.events || []).map(e=>e.name),
            wordGameStatus: (window.WordGame && window.WordGame.status) ? window.WordGame.status() : 'n/a',
          };
          return JSON.stringify(out);
        })()`,
        returnByValue: true,
      });
      if (res.result?.value) {
        probe = JSON.parse(res.result.value);
        if (probe.marks && probe.marks.includes('resource-ready')) break;
      }
    } catch (e) {
      console.error('evaluate error:', e.message);
    }
  }

  console.log('=== PROBE ===');
  console.log(JSON.stringify(probe, null, 2));
  console.log('=== CONSOLE ERRORS (' + consoleErrors.length + ') ===');
  consoleErrors.slice(0, 20).forEach((e) => console.log('  ! ' + e));
  console.log('=== PAGE EXCEPTIONS (' + pageErrors.length + ') ===');
  pageErrors.slice(0, 20).forEach((e) => console.log('  ! ' + e.split('\n')[0]));
  console.log('=== FAILED REQUESTS (' + failedRequests.length + ') ===');
  failedRequests.slice(0, 20).forEach((e) => console.log('  ! ' + e));

  const ok = probe && probe.isSecureContext === true && probe.webgl2 === true &&
             probe.marks && probe.marks.includes('resource-ready') &&
             consoleErrors.length === 0 && pageErrors.length === 0 && failedRequests.length === 0;
  console.log('=== RESULT: ' + (ok ? 'PASS ✅' : 'FAIL ❌') + ' ===');

  ws.close();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(3); });
