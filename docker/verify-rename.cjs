// CDP 端到端验证：加载站点、点击「进入行动」、截图并核对改名结果。
// 用法：node verify-rename.cjs <cdpHostPort> <targetUrl> <outPng>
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
const outPng = process.argv[4] || '/tmp/verify-rename.png';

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
  if (!target) throw new Error('没有找到 CDP page target');

  const ws = new WS(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  const exceptions = [];
  const failed = [];

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });

  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      exceptions.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || 'exception');
    }
    if (m.method === 'Network.loadingFailed') {
      failed.push(`${m.params.type} ${m.params.errorText}`);
    }
  });

  await new Promise((r) => ws.once('open', r));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Security.setIgnoreCertificateErrors', { ignore: true });

  await send('Page.navigate', { url: targetUrl });
  await new Promise((r) => setTimeout(r, 20000));

  const probe = async () => {
    const r = await send('Runtime.evaluate', {
      expression: `JSON.stringify({
        href: location.href,
        sec: window.isSecureContext,
        status: (document.querySelector('#status')||{}).textContent,
        error: (document.querySelector('#error')||{}).textContent,
        title: document.title,
        h1: (document.querySelector('h1')||{}).textContent,
        startText: (document.querySelector('#start')||{}).textContent,
        canvas: (()=>{const c=document.querySelector('#canvas');return c?c.width+'x'+c.height:'none';})(),
        marks: (window.WordPerf&&window.WordPerf.events||[]).map(e=>e.name),
        wordGame: (window.WordGame&&window.WordGame.status)?window.WordGame.status():'n/a',
        ls: Object.keys(localStorage),
        bodyHasStale: document.body.innerText.includes('郑雅馨'),
        bodyHasNew: document.body.innerText.includes('刘晓艳'),
      })`, returnByValue: true,
    });
    return JSON.parse(r.result.value);
  };

  const before = await probe();
  console.log('=== BEFORE CLICK ===');
  console.log(JSON.stringify(before, null, 2));

  // 点击「进入行动」
  await send('Runtime.evaluate', {
    expression: `(()=>{const b=document.querySelector('#start');if(b&&!b.disabled){b.click();return 'clicked';}return b?'disabled':'no-start';})()`,
    returnByValue: true,
  }).then((r) => console.log('start click:', r.result.value));
  await new Promise((r) => setTimeout(r, 12000));

  const after = await probe();
  console.log('=== AFTER CLICK ===');
  console.log(JSON.stringify(after, null, 2));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
  console.log('screenshot:', outPng, fs.statSync(outPng).size, 'bytes');

  console.log('=== CONSOLE ERRORS (' + consoleErrors.length + ') ===');
  consoleErrors.slice(0, 10).forEach((e) => console.log('  !', e));
  console.log('=== PAGE EXCEPTIONS (' + exceptions.length + ') ===');
  exceptions.slice(0, 10).forEach((e) => console.log('  !', e));
  console.log('=== FAILED REQUESTS (' + failed.length + ') ===');
  failed.slice(0, 10).forEach((e) => console.log('  !', e));

  const checks = {
    '页面加载成功(非错误页)': !before.href.startsWith('chrome-error'),
    'isSecureContext=true': before.sec === true,
    '引擎已就绪(hasEngine)': before.status && before.status.includes('整备') || before.status === '整备完成',
    'title 已是新名': before.title === '刘晓艳行动',
    'h1 已是新名': before.h1 === '刘晓艳行动',
    'body 无旧名': before.bodyHasStale === false,
    'body 含新名': before.bodyHasNew === true,
    'canvas 已创建': after.canvas !== 'none',
    '游戏帧在跑': (after.marks || []).some((m) => String(m).startsWith('frame:')),
    'WordGame 就绪': (() => { try { return JSON.parse(after.wordGame).ready === true; } catch (e) { return false; } })(),
    '无控制台错误': consoleErrors.length === 0,
    '无页面异常': exceptions.length === 0,
    '无失败请求': failed.length === 0,
  };
  console.log('=== CHECKS ===');
  let pass = true;
  for (const [k, v] of Object.entries(checks)) {
    console.log(`  ${v ? 'PASS' : 'FAIL'}  ${k}`);
    if (!v) pass = false;
  }
  console.log('=== RESULT: ' + (pass ? 'PASS ✅' : 'FAIL ❌') + ' ===');
  ws.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e.message); process.exit(3); });
