// 大视口渲染 + 截图，用于读取 canvas 上的小字号文本
function loadWS() {
  for (const c of ['ws', '/vol8/@appcenter/trim.openclaw/runtime/openclaw/node_modules/ws']) {
    try { return require(c); } catch (e) { /* next */ }
  }
  throw new Error('无法加载 ws 模块');
}
const WS = loadWS();
const http = require('http');
const fs = require('fs');

const cdpPort = Number(process.argv[2] || 9222);
const targetUrl = process.argv[3];
const outPng = process.argv[4] || '/tmp/big.png';
const W = Number(process.argv[5] || 1920);
const H = Number(process.argv[6] || 1080);

function httpJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: cdpPort, path }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    try {
      const list = await httpJson('/json/list');
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch (e) { /* retry */ }
    if (!target) await new Promise((r) => setTimeout(r, 500));
  }
  const ws = new WS(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id; pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    }
  });
  await new Promise((r) => ws.once('open', r));
  await send('Page.enable'); await send('Runtime.enable');
  await send('Security.setIgnoreCertificateErrors', { ignore: true });
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  await send('Page.navigate', { url: targetUrl });
  await new Promise((r) => setTimeout(r, 20000));
  await send('Runtime.evaluate', { expression: `document.querySelector('#start').click()`, returnByValue: true });
  await new Promise((r) => setTimeout(r, 12000));

  const box = await send('Runtime.evaluate', {
    expression: `(()=>{const c=document.querySelector('#canvas');if(!c)return null;const r=c.getBoundingClientRect();
      return JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height,cw:c.width,ch:c.height});})()`, returnByValue: true,
  });
  console.log('BOX:', box.result.value);
  const b = JSON.parse(box.result.value);

  const shot = await send('Page.captureScreenshot', {
    format: 'png', clip: { x: b.x, y: b.y, width: b.w, height: b.h, scale: 1 },
  });
  fs.writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
  console.log('saved:', outPng, fs.statSync(outPng).size);
  ws.close(); process.exit(0);
})().catch((e) => { console.error('FATAL', e.message); process.exit(3); });
