// 截图 + 最终状态确认
function loadWS(){for(const c of ['ws','/vol8/@appcenter/trim.openclaw/runtime/openclaw/node_modules/ws']){try{return require(c);}catch(e){}}throw new Error('no ws');}
const WS=loadWS();const http=require('http');const fs=require('fs');
function httpJson(p){return new Promise((res,rej)=>{http.get({host:'127.0.0.1',port:9222,path:p},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>{try{res(JSON.parse(b));}catch(e){rej(e);}});}).on('error',rej);});}
(async()=>{
  const list=await httpJson('/json/list');
  const t=list.find(x=>x.type==='page');
  const ws=new WS(t.webSocketDebuggerUrl,{perMessageDeflate:false,maxPayload:256*1024*1024});
  let id=0;const pending=new Map();
  const send=(m,p={})=>new Promise((res,rej)=>{const i=++id;pending.set(i,{res,rej});ws.send(JSON.stringify({id:i,method:m,params:p}));});
  ws.on('message',raw=>{const m=JSON.parse(raw);if(m.id&&pending.has(m.id)){const{res,rej}=pending.get(m.id);pending.delete(m.id);m.error?rej(new Error(m.error.message)):res(m.result);}});
  await new Promise(r=>ws.once('open',r));
  await send('Page.enable');await send('Runtime.enable');

  const out=process.argv[2]||'/tmp/shot.png';
  // 点击「进入行动」，等游戏真正跑起来
  const click=await send('Runtime.evaluate',{expression:`(()=>{const b=document.querySelector('#start');if(b){b.click();return 'clicked';}return 'no-start';})()`,returnByValue:true});
  console.log('start:',click.result.value);
  await new Promise(r=>setTimeout(r,8000));

  const shot=await send('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(out,Buffer.from(shot.data,'base64'));
  console.log('screenshot:',out,fs.statSync(out).size,'bytes');

  const st=await send('Runtime.evaluate',{expression:`JSON.stringify({
    href:location.href,
    sec:window.isSecureContext,
    status:(document.querySelector('#status')||{}).textContent,
    error:(document.querySelector('#error')||{}).textContent,
    canvas:(()=>{const c=document.querySelector('#canvas');return c?c.width+'x'+c.height:'none';})(),
    marks:(window.WordPerf&&window.WordPerf.events||[]).map(e=>e.name),
    wordGame:(window.WordGame&&window.WordGame.status)?window.WordGame.status():'n/a',
    localStorageKeys:Object.keys(localStorage),
  })`,returnByValue:true});
  console.log('STATE:',st.result.value);
  ws.close();process.exit(0);
})().catch(e=>{console.error('FATAL',e.message);process.exit(3);});
