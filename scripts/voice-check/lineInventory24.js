'use strict';
// Read-only, signed lab preflight. Never return routing URLs, customer
// identities, account identifiers or full numbers from the inventory.
async function inspect({sid,twilio},p){
  const page=await twilio('IncomingPhoneNumbers',{PageSize:1000});
  if(!Array.isArray(page.incoming_phone_numbers)||page.next_page_uri)throw Error('inventory');
  const rows=page.incoming_phone_numbers.filter(x=>x.account_sid===sid&&x.capabilities?.voice===true);
  const lab=x=>/\b(?:firstry|first try|voice audit|lab|sandbox|test)\b/i.test(x.friendly_name||'');
  const unused=x=>!x.voice_application_sid&&!x.trunk_sid&&!x.voice_fallback_url&&
    (!x.voice_url||/^https?:\/\/demo.twilio.com\/welcome\/voice\/?$/.test(x.voice_url));
  if(p.action==='inspect'){
    const matches=rows.filter(x=>unused(x)&&x.phone_number.endsWith(p.suffix));
    if(matches.length!==1||!/^\d{4}$/.test(p.suffix))throw Error('select');
    const x=matches[0],fn=x.friendly_name||'';
    const usage=await Promise.all(['Calls','Messages'].flatMap(r=>['To','From'].map(async k=>{
      const list=await twilio(r,{[k]:x.phone_number,PageSize:1});
      return list[r.toLowerCase()].length>0;
    })));
    return {suffix:p.suffix,area:x.phone_number.slice(2,5),name:fn.replace(/\D/g,'').slice(-10)===x.phone_number.slice(-10)?'default':'custom',
      created:x.date_created,modified:x.date_updated,usage,region:x.iso_country,
      defaultSMS:!x.sms_application_sid&&!x.sms_fallback_url&&(!x.sms_url||/^https?:\/\/demo.twilio.com\//.test(x.sms_url)),
      defaultGreeting:!!x.voice_url,customStatus:!!x.status_callback,active:x.status==='in-use'};
  }
  return {total:rows.length,lab:rows.filter(lab).map(x=>({suffix:x.phone_number.slice(-4),unused:unused(x)})),
    defaultVoice:rows.filter(unused).map(x=>x.phone_number.slice(-4))};
}
module.exports={inspect};
