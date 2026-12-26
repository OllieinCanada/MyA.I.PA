'use strict';
// Ephemeral private operator. Health checks, inbound events, builds and
// restarts cannot dial or send. The operator signs each separate action.
const http = require('node:http');
const crypto = require('node:crypto');
const pins = require('./pins.json');
const hash = x => crypto.createHash('sha256').update(x).digest('hex');
const normalize = x => String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function check(ok, code) {
  if (!ok) throw Object.assign(new Error('check failed'),{safe:code});
}
function makeServer(keys=pins,create){
  const boot=crypto.randomUUID(),seen=new Set();
  let inUse=false,run,closed=false;
  const server=http.createServer(async(req,res)=>{
    const finish=(code,record)=>{
      res.writeHead(code,{'content-type':'application/json','cache-control':'private,no-store','x-content-type-options':'nosniff'});
      res.end(JSON.stringify(record));
    };
    if(run?.unavailable?.(req.url)){req.resume();return finish(503,{error:'unavailable'});}
    if(keys.firstryHybrid===true && !closed && Date.now()<keys.until &&
       (req.method==='GET'||req.method==='HEAD') && run?.prompts?.serve(req.url,res,req.method==='HEAD'))return;
    if(keys.firstryHybrid===true && !closed && Date.now()<keys.until && run?.thanks &&
       (req.method==='GET'||req.method==='HEAD') && req.url===run.thanks.path)
      return run.thanks.serve(res,req.method==='HEAD');
    if(req.method==='GET' && req.url==='/health')return finish(200,{boot,now:Date.now()});
    if(req.method==='POST' && req.url==='/events'){req.resume();return finish(200,{});}
    if(req.method==='POST' && ['/intake','/private-live'].includes(req.url) && !closed && run?.intake && Date.now()<keys.until){
      try {
        const chunks=[];let size=0;
        for await (const chunk of req){size+=chunk.length;check(size<=512000,'size');chunks.push(chunk);}
        const event=JSON.parse(Buffer.concat(chunks));
        const result=req.url==='/intake'?run.intake(event):await run.live(event,req.headers['x-private-call']);
        return finish(200,result);
      }catch(e){
        if(keys.firstryHybrid===true&&e.safe==='lab-offline')return finish(503,{error:'unavailable'});
        return finish(403,{error:'invalid-intake'});
      }
    }
    if(closed || req.url!=='/control' || req.method!=='POST' || Date.now()>=keys.until)return finish(404,{});
    let locked=false;
    try{
      const parts=[];
      let size=0;
      for await (const chunk of req){size+=chunk.length;check(size<=560000,'size');parts.push(chunk);}
      const buf=Buffer.concat(parts);
      check(crypto.verify(null,buf,keys.publicKey,Buffer.from(req.headers['x-signature']||'','base64')),'invalid-signature');
      const p=JSON.parse(buf);
      check(p.boot===boot && Math.abs(Date.now()-p.at)<16000 && uuid.test(p.nonce) && !seen.has(p.nonce),'stale');
      check(!inUse,'busy');
      inUse=locked=true;
      seen.add(p.nonce);
      if(p.action==='close'){closed=true;run?.close?.();run=null;return finish(200,{closed:true});}
      if(p.action==='preflight' && !run) {
        check(hash(JSON.stringify(p.config))===keys.config,'invalid-target');
        run=create(p);
      }
      check(run,'uninitialized');
      finish(200,await run(p));
    } catch(e){
      finish(409,{error:e.safe||'provider-unconfirmed'});
    } finally { if(locked)inUse=false; }
  });
  server.on('upgrade',(req,socket,head)=>{
    if(closed||Date.now()>=keys.until||!run?.upgrade)return socket.destroy();
    run.upgrade(req,socket,head);
  });
  return server;
}
module.exports={makeServer};
if(require.main===module)makeServer(pins,({config,host})=>require("./reader").create(config,host,process.env)).listen(Number(process.env.PORT||10000),"0.0.0.0");
