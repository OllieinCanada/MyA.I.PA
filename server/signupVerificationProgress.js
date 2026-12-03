const { buildSignupProgress } = require('./signupProgress');
function verificationNumberMarkup() {
  return `<section id="signup-number-wait" aria-label="Your My AI PA number">
    <span class="setup-number-eyebrow">YOUR AI PHONE NUMBER</span><p>Your AI number is on its way</p>
  </section>`;
}
function verificationProgressMarkup({ includeNumber = true } = {}) {
  const steps = buildSignupProgress().steps;
  return `${includeNumber ? verificationNumberMarkup() : ""}<section id="signup-progress-panel" aria-label="Your setup progress">
    <style>
      #signup-progress-panel{margin:24px 0;padding:20px;border:1px solid #bfdbfe;border-radius:20px;background:#eff6ff}
      #signup-progress-label{margin:0 0 12px;font-size:16px;font-weight:700;color:#1e40af}
      .setup-track{height:10px;background:#dbeafe;border-radius:20px;overflow:hidden}
      #signup-progress-fill{height:100%;width:8%;background:#2563eb;border-radius:20px;transition:width .4s ease;position:relative;overflow:hidden}
      #signup-progress-panel[data-active="true"] #signup-progress-fill:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,#ffffff90,transparent);animation:setup-working 1.6s linear infinite}
      #signup-progress-steps{list-style:none;padding:0;margin:16px 0 0;display:grid;gap:10px}
      #signup-progress-steps li{display:flex;gap:10px;align-items:center;font-size:16px;line-height:1.5;color:#475569}
      #signup-progress-steps li:before{content:"○";font-weight:900;color:#64748b}
      #signup-progress-steps li[data-status="done"]:before{content:"✓";color:#15803d}
      #signup-progress-steps li[data-status="current"]{font-weight:700;color:#1d4ed8}
      #signup-progress-steps li[data-status="current"]:before{content:"●";color:#2563eb}
      #signup-progress-note{font-size:14px;line-height:1.5;margin:14px 0 0}
      #signup-number-wait{margin:24px 0;padding:22px;border:1px solid #bfdbfe;border-radius:20px;background:#eff6ff}
      #signup-number-wait p{margin:0;color:#07142a;font-size:clamp(22px,5vw,28px);font-weight:900;line-height:1.4}
      body:has(#signup-progress-panel){box-sizing:border-box;background:radial-gradient(ellipse at 50% 0,#ffe4eb,transparent 65%),#fffafb;padding:16px;min-height:100svh}
      body:has(#signup-progress-panel) main{max-width:520px;margin:0 auto;padding:22px;border:1px solid #ffb0be;border-radius:22px;box-shadow:inset 0 1px 0 #fff,0 0 0 4px #fff8fa,0 12px 40px #ad14321a}
      body:has(#signup-progress-panel) h1{font-size:27px;line-height:1.15;margin:18px 0 8px;letter-spacing:-.035em}
      body:has(#signup-progress-panel) p{font-size:14px;line-height:1.45}
      body:has(#signup-progress-panel) .badge{font-size:10px;padding:6px 9px;letter-spacing:.1em}
      body:has(#signup-progress-panel) .actions{margin-top:12px}
      body:has(#signup-progress-panel) .actions a{font-size:12px;padding:10px 12px;background:#fff1f4;color:#9c1532;border:1px solid #e5a6b6;border-radius:10px;min-height:24px}
      #signup-number-wait{margin:16px 0 0;padding:18px;border:1px solid #ff5675;border-radius:15px;background:radial-gradient(ellipse at 88% 0,#ffb9c647,transparent 35%),radial-gradient(ellipse at 85% 115%,#df002e85,transparent 65%),linear-gradient(155deg,#820019 0,#49000f 58%,#6e0018 100%);box-shadow:inset 0 1px 0 #fff9,inset 0 0 0 1px #ff567580,0 0 0 1px #ff294d,0 0 9px #ff173d8c,0 0 23px #eb123c47}
      #signup-number-wait .setup-number-eyebrow{display:block;color:#fff5f7;font-size:10px;letter-spacing:.12em;font-weight:700;margin-bottom:8px}
      body:has(#signup-progress-panel) #signup-number-wait p{font-size:clamp(21px,5vw,28px);line-height:1.2;color:#fff;font-weight:850;text-shadow:0 0 14px #ff547568}
      #signup-progress-panel{margin:16px 0 0;padding:14px;border:1px solid #edbdc9;border-radius:14px;background:#fff7f9;box-shadow:0 0 14px #ed21430a}
      #signup-progress-label{font-size:14px;color:#9f1232;margin-bottom:10px}
      .setup-track{height:6px;background:#f7d9e1}#signup-progress-fill{background:linear-gradient(90deg,#c41d3d,#f25470)}
      .setup-step-details{margin-top:12px}.setup-step-details summary{font-size:12px;color:#8f2440;cursor:pointer;padding:5px 0;min-height:24px}
      #signup-progress-steps{margin-top:8px;gap:6px}#signup-progress-steps li{font-size:12px;line-height:1.4}
      #signup-progress-steps li[data-status="current"],#signup-progress-steps li[data-status="current"]:before{color:#a31332}
      #signup-progress-note{font-size:11px!important;color:#704553;margin:8px 0 0}
      @media(max-width:360px){
        body:has(#signup-progress-panel){padding:12px}
        body:has(#signup-progress-panel) main{padding:16px}
        body:has(#signup-progress-panel) h1{font-size:23px;margin:12px 0 7px}
        #signup-number-wait{padding:14px;margin-top:12px}
        body:has(#signup-progress-panel) #signup-number-wait p{font-size:20px}
        #signup-progress-panel{padding:12px;margin-top:12px}
        #signup-progress-panel #signup-progress-label{font-size:13px}
      }
      @keyframes setup-working{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
      @media(prefers-reduced-motion:reduce){#signup-progress-panel *{animation:none!important;transition:none!important}}
    </style>
    <p id="signup-progress-label" role="status" aria-live="polite">Checking your phone verification…</p>
    <div class="setup-track" role="progressbar" aria-label="Signup setup" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuetext="Checking phone verification" id="signup-progress-bar"><div id="signup-progress-fill"></div></div>
    <details class="setup-step-details"><summary>View setup details</summary><ol id="signup-progress-steps">${steps.map((step, index) => `<li data-status="${index === 0 ? 'current' : 'pending'}">${step.label}</li>`).join('')}</ol></details>
    <p id="signup-progress-note">Updates automatically. You can reopen this same link anytime.</p>
  </section>`;
}

// Read-only progress refreshes. Never resend verification or replay provisioning.
function verificationProgressScript(url, { awaitConfirmation = false } = {}) {
  return `<script>(()=>{
    const endpoint=${JSON.stringify(url).replace(/</g,'\\u003c')};
    const initial=${JSON.stringify(buildSignupProgress().steps).replace(/</g,'\\u003c')};
    let busy=false,finished=false,started=${!awaitConfirmation},seenStatus=false,confirmed=${!awaitConfirmation};
    let lastProgress=null,nextAllowedAt=0;
    const panel=document.getElementById("signup-progress-panel"),bar=document.getElementById("signup-progress-bar"),fill=document.getElementById("signup-progress-fill"),label=document.getElementById("signup-progress-label");
    function show(s){
      if(!panel)return;
      const hasProgress=Array.isArray(s.progress?.steps)&&s.progress.steps.length===initial.length;
      if(hasProgress)lastProgress=s.progress;
      const ready=s.state==="ready"&&/^\\+1\\d{10}$/.test(s.assignedPhone||"");
      const paused=["needs_attention","closed","connection_lost","expired","final_checks"].includes(s.state);
      const verifying=s.state==="verification_required"||s.state==="confirming";
      const progress=hasProgress?s.progress:lastProgress;
      const steps=progress?.steps||initial.map((item,i)=>({...item,status:ready?"done":confirmed&&!verifying&&i===0?"done":i===(confirmed&&!verifying?1:0)?"current":"pending"}));
      const done=steps.filter(step=>step.status==="done").length;
      const current=steps.find(step=>step.status==="current");
      const text=ready?"Your number is ready":s.state==="connection_lost"?"Reconnecting—your signup is saved":s.state==="expired"?"Progress link expired—contact support":s.state==="closed"?"This signup is closed":s.state==="needs_attention"||s.state==="final_checks"?"Setup needs attention":verifying?"Checking your phone verification…":current?.working||"Preparing your assistant";
      panel.dataset.active=String(!paused&&!ready);fill.style.width=(ready&&done===steps.length?100:Math.min(99,Math.max(4,100*done/steps.length)))+"%";
      label.textContent=text;bar.setAttribute("aria-valuetext",text);
      bar.setAttribute("aria-valuemax",String(steps.length));
      if(hasProgress||ready)bar.setAttribute("aria-valuenow",String(done));else bar.removeAttribute("aria-valuenow");
      const list=document.getElementById("signup-progress-steps");
      list.replaceChildren(...steps.map(step=>{const li=document.createElement("li");li.textContent=String(step.label);li.dataset.status=["done","current","pending"].includes(step.status)?step.status:"pending";if(li.dataset.status==="current")li.setAttribute("aria-current","step");return li;}));
    }
    show({state:started?"processing":"confirming"});
    async function refresh(){
      if(!started||busy||finished||Date.now()<nextAllowedAt||document.visibilityState!=="visible")return;
      busy=true;
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
      try{
        const r=await fetch(endpoint,{credentials:"same-origin",cache:"no-store",redirect:"error",signal:controller.signal});
        if(!r.ok){const form=document.querySelector("form");if(r.status===410&&!seenStatus&&form&&!form.hidden)return;if(r.status===429){const wait=Number(r.headers?.get("retry-after"));nextAllowedAt=Date.now()+Math.max(15000,Math.min(900000,(Number.isFinite(wait)&&wait>0?wait:60)*1000));show({state:"connection_lost"});document.getElementById("verification-description").textContent="Your signup is saved. Progress checks will resume automatically shortly—do not sign up again.";return;}if(r.status===401||r.status===410){finished=true;show({state:"expired"});document.getElementById("verification-description").textContent="This link expired. Contact support—do not sign up again.";}else show({state:"connection_lost"});return;}
        const data=await r.json(),s=data.signup;
        if(!s)return;
        seenStatus=true;confirmed=s.state!=="verification_required";show(s);
        document.getElementById("verification-title").textContent=s.title;
        document.getElementById("verification-description").textContent=s.state==="processing"?"Building your assistant. Keep this page open for live updates.":s.message;
        if(s.state==="ready"&&/^\\+1\\d{10}$/.test(s.assignedPhone||"")){
          // Reload the same capability link to get the server-rendered number/actions.
          finished=true;window.location.reload();
        }
        if(s.state==="closed")finished=true;
      }catch(_){show({state:"connection_lost"});document.getElementById("verification-description").textContent="Connection lost. Your signup is saved. Reopen this link to check progress—do not sign up again.";}
      finally{busy=false;clearTimeout(timeout);}
    }
    document.addEventListener("visibilitychange",refresh);
    document.addEventListener("signup-verification-started",()=>{started=true;setTimeout(refresh,1000);});
    document.addEventListener("signup-verification-problem",()=>show({state:"connection_lost"}));
    // At most 90 regular checks per 15-minute window, below the 120 limit.
    const timer=setInterval(refresh,10000);
    window.addEventListener("pagehide",()=>clearInterval(timer),{once:true});refresh();
  })();</script>`;
}
module.exports={verificationProgressScript,verificationProgressMarkup,verificationNumberMarkup};
