'use strict';
// Only for the isolated inbound lab. The carrier keeps the original caller
// binding in its voice URL. No phone or call ID is written to Git.
const crypto=require('node:crypto');
const {WebSocketServer}=require('./vendor/ws');
const {verify,diagnosticLine,attachMedia}=require('./inboundPhone24');
const lab=require('./firstryLab24');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const check=(ok,safe='invalid-repeat')=>{if(!ok)throw Object.assign(Error(safe),{safe});};
const callId=id=>/^CA[a-f0-9]{32}$/i.test(id);
function create(profile,host,{sid,twilio,vapi,checkInbound,region,secondCallerDigest},token){
  const grimsbyTest=profile.grimsbyTest===true;
  const {tag,lineDigest,hostDigest}=profile;
  check(/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host)&&hash(host)===hostDigest&&
    /^[a-f0-9]{32}$/.test(tag)&&/^[a-f0-9]{64}$/.test(lineDigest)&&token,'lab-host');
  const matches=number=>hash(tag+number)===lineDigest;
  const path='/incoming24/'+tag+'/';
  const mediaPath=path+'audio',wsUrl=host.replace('https:','wss:')+mediaPath;
  function route(to,from){
    check(/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(from)&&matches(to)&&to!==from);
    return path+crypto.createHmac('sha256',token)
      .update(JSON.stringify(['firstry-repeat-v1',host,tag,sid,to,from])).digest('hex');
  }
  // A single optional V2.6 pin is scoped to this lab and line. Both callers
  // must use the unchanged, signed webhook and match Twilio's live record.
  const secondEnabled=grimsbyTest&&typeof region==='function'&&
    typeof secondCallerDigest==='string'&&/^[a-f0-9]{64}$/.test(secondCallerDigest);
  if(secondEnabled)console.info('Firstry V2.6 secondary caller configured');
  function callerMatches(to,from,url){
    const primary=host+route(to,from); // validates the full caller and pinned destination
    if(url===primary)return true;
    return secondEnabled&&typeof url==='string'&&url.startsWith(host+path)&&
      /^[a-f0-9]{64}$/.test(url.slice(host.length+path.length))&&
      hash(JSON.stringify(['firstry-v26-second',hostDigest,tag,lineDigest,from]))===secondCallerDigest;
  }
  const wss=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false});
  let target,active,closed=false,last;
  const recent=new Map();
  async function select(){
    const page=await twilio('IncomingPhoneNumbers',{PageSize:1000});
    const rows=page.incoming_phone_numbers.filter(x=>diagnosticLine(x,sid,matches));
    check(!page.next_page_uri&&rows.length===1,'line-unavailable');
    return rows[0];
  }
  async function allowed(line,recipient,routeDigest){
    if(!grimsbyTest||line.capabilities?.sms!==true||
      !callerMatches(line.phone_number,recipient,line.voice_url)||
      (routeDigest!==undefined&&hash(line.voice_url)!==routeDigest))return false;
    try{
      await checkInbound({from:line.phone_number,to:recipient});
      return true;
    }catch{return false;}
  }
  const tracking=grimsbyTest&&region?require('./firstryDelivery25').tracker({host,sid,token,twilio,matches}):undefined;
  const deliver=require('./grimsbyText24').sender({sid,twilio,vapi},async s=>{
    if(closed||!s.receipt)return;
    const line=await select();
    if(line.sid!==s.receipt.line||!await allowed(line,s.receipt.recipient,s.receipt.routeDigest)||closed)return;
    return {From:line.phone_number,To:s.receipt.recipient};
  },tracking);
  async function current(){
    const x=await twilio('IncomingPhoneNumbers/'+target.id);
    check(diagnosticLine(x,sid,matches)&&x.sid===target.id,'line-changed');
    return x.voice_url;
  }
  // Before a route can be written, prove two specific prior successful
  // streams on the lab line with the same caller. Never trust the latest
  // incoming number or a failed keypad attempt for enrollment.
  async function enroll(config){
    check(config?.host===host&&config.calls?.length===2&&Array.isArray(config.calls),'profile');
    const x=await select();
    const page=await twilio('Calls',{To:x.phone_number,PageSize:100});
    const ids=new Set(),tags=new Set([tag]);
    let url,recipient;
    for(const entry of config.calls){
      check(/^[a-f0-9]{32}$/.test(entry.tag)&&!tags.has(entry.tag)&&Number.isSafeInteger(entry.at)&&
        entry.at<=Date.now()&&Date.now()-entry.at<86400000,'profile');
      const rows=page.calls.filter(row=>Date.parse(row.date_created)===entry.at);
      const row=rows[0];
      check(rows.length===1&&row.account_sid===sid&&row.to===x.phone_number&&callId(row.sid)&&
        !ids.has(row.sid)&&row.direction==='inbound'&&row.status==='completed','history');
      const expected=host+'/incoming24/'+entry.tag;
      const data=await twilio('Calls/'+row.sid+'/Events',{PageSize:12});
      const leg=data.events?.[0];
      check(data.events?.length===1&&!data.next_page_uri&&leg.request?.url===expected&&
        Number(leg.response?.response_code)===200&&leg.response.response_body?.includes(
          '<Connect><Stream url="'+expected.replace('https:','wss:')+'/audio"'),'stream');
      const bound=host+route(row.to,row.from);
      check(!url||url===bound,'caller-changed');
      recipient=row.from;url=bound;ids.add(row.sid);tags.add(entry.tag);
    }
    check(!x.voice_url||x.voice_url===url,'route-in-use');
    check(!target||target.id===x.sid&&target.url===url,'binding-changed');
    target={id:x.sid,url};
    return {backend24:true,callerBound:true,inboundOnly:true,sms:await allowed(x,recipient),
      ...(grimsbyTest?{grimsbyTest:true,smsCapable:x.capabilities?.sms===true}:{}),repeat:true,routed:x.voice_url===url};
  }
  async function run(p){
    if(p.action==='preflight')return enroll(p.config);
    check(target,'preflight-required');
    if(p.action==='status')return {routed:await current()===target.url,repeat:true,active:!!active,last};
    check(!active&&!closed,'busy');
    const before=await current();
    check(!before||before===target.url,'route-changed');
    check(p.action==='arm'||p.action==='release','unsupported');
    const value=p.action==='arm'?target.url:'';
    if(before!==value)await twilio('IncomingPhoneNumbers/'+target.id,{VoiceUrl:value},true);
    check((await current()||'')===value,'route-check');
    return {routed:!!value,repeat:true,callerBound:true};
  }
  function end(s){
    if(active!==s)return;
    clearTimeout(s.timer);
    active=undefined;
    const state=s.call?.manager.snapshot();
    last={step:state?.step,done:s.call?.done||'closed'};
    // Keep only field labels in signed status, never the caller's values.
    const confirmations=s.call?.events?.filter(e=>e.kind==='evidence'&&['RECAP','OFFER'].includes(e.step));
    if(confirmations?.length)last.confirmations=confirmations.map(({step,path,played,fresh,conflict,timeout})=>
      ({step,path,played,fresh,conflict,timeout}));
    if(state?.note?.unverified)last.unverified=state.note.unverified;
    if(!closed&&s.receipt&&last.step==='SMS_PENDING'){
      const result=last;
      result.sms='checking';
      deliver(s).catch(()=>'unconfirmed').then(status=>{
        result.sms=status;
        tracking?.completed(s,status);
      });
    }else tracking?.completed(s,'no-submission');
    s.lab?.close();
    s.ws?.terminate();
  }
  async function inbound(req,res){
    const reply=(status,xml)=>{
      res.writeHead(status,{'Content-Type':'text/xml; charset=utf-8','Cache-Control':'no-store'});
      res.end('<Response>'+xml+'</Response>');
    };
    let s;
    try{
      check(!closed&&!active&&req.method==='POST'&&req.url.startsWith(path)&&req.url.length===path.length+64);
      let size=0;const parts=[];
      for await(const part of req){size+=part.length;check(size<16384);parts.push(part);}
      const form=new URLSearchParams(Buffer.concat(parts).toString());
      const body=Object.fromEntries(form),id=body.CallSid;
      check(form.size===Object.keys(body).length&&verify(host+req.url,body,token,req.headers['x-twilio-signature']));
      check(body.AccountSid===sid&&body.Direction==='inbound'&&callId(id)&&!body.ForwardedFrom&&
        !/fail/i.test(body.StirVerstat||'')&&callerMatches(body.To,body.From,host+req.url));
      const now=Date.now();
      for(const [key,until] of recent)if(until<=now)recent.delete(key);
      check(!closed&&!active&&!recent.has(id));
      s=active={id,key:crypto.randomBytes(16).toString('hex'),until:now+30000};
      s.timer=setTimeout(()=>end(s),30000).unref();
      // Reject old signed requests even after process restarts. Recheck
      // carrier ownership so a removed/replaced route cannot be reused.
      const [line,row]=await Promise.all([select(),twilio('Calls/'+id)]);
      const age=Date.now()-Date.parse(row.date_created);
      check(active===s&&!closed&&line.voice_url===host+req.url&&row.account_sid===sid&&row.sid===id&&
        row.from===body.From&&row.to===body.To&&row.direction==='inbound'&&age>=-5000&&age<90000&&
        ['ringing','in-progress'].includes(row.status));
      if(await allowed(line,row.from))s.receipt={line:line.sid,recipient:row.from,routeDigest:hash(line.voice_url)};
      check(active===s&&!closed&&s.until>Date.now());
      recent.set(id,Date.now()+120000);s.ready=true;
      return reply(200,'<Connect><Stream url="'+wsUrl+'"><Parameter name="session" value="'+s.key+'"/></Stream></Connect><Hangup/>');
    }catch{
      if(s)end(s);
      return reply(403,'<Hangup/>');
    }
  }
  function upgrade(req,socket,head){
    const s=active,sig=req.headers['x-twilio-signature'];
    if(!s?.ready||closed||s.ws||s.until<=Date.now()||req.url!==mediaPath||
      ![host+mediaPath,wsUrl].some(u=>[u,u+'/'].some(x=>verify(x,{},token,sig))))return socket.destroy();
    wss.handleUpgrade(req,socket,head,ws=>{
      s.ws=ws;
      ws.once('close',()=>end(s));
      attachMedia(ws,s,sid,async bridge=>{
        clearTimeout(s.timer);
        s.timer=setTimeout(()=>end(s),200000).unref();
        // New lab, media buffers, callback memory and private hooks per call.
        let begin;
        s.lab=lab.create({host,number:'+19055550101',backend24:true,firstryHybrid:true},host,vapi,start=>{
          begin=start;
          return {shutdown(){}};
        },{grimsbyTest,testText:!!s.receipt,niagara:region?.(),v26:grimsbyTest,
          matchesCaller:number=>!!s.receipt&&number===s.receipt.recipient});
        await begin(bridge);
      },()=>active===s&&!closed,()=>{},call=>{s.call=call;});
    });
  }
  return Object.assign(run,{inbound,upgrade,delivery25:tracking?.callback,
    regionStatus(){
      const book=region?.();
      return book?{version:grimsbyTest?'2.6':'2.5',directory:book.status,records:book.count}:{};
    },
    prompts:{serve:(...args)=>active?.lab?.prompts.serve(...args)},
    silent:key=>active?.lab?.silent(key),
    live(event,key){check(active?.lab);return active.lab.live(event,key);},
    intake(){check(false);},
    close(){closed=true;if(active)end(active);}
  });
}
module.exports={create};
