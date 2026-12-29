'use strict';
// Read-only, signed lab preflight. Never return routing URLs, customer
// identities, account identifiers or full numbers from the inventory.
async function inspect({sid,twilio}){
  const page=await twilio('IncomingPhoneNumbers',{PageSize:1000});
  if(!Array.isArray(page.incoming_phone_numbers)||page.next_page_uri)throw Error('inventory');
  const rows=page.incoming_phone_numbers.filter(x=>x.account_sid===sid&&x.capabilities?.voice===true);
  const lab=x=>/\b(?:firstry|first try|voice audit|lab|sandbox|test)\b/i.test(x.friendly_name||'');
  const unused=x=>!x.voice_application_sid&&!x.trunk_sid&&!x.voice_fallback_url&&
    (!x.voice_url||/^https?:\/\/demo.twilio.com\/welcome\/voice\/?$/.test(x.voice_url));
  return {total:rows.length,lab:rows.filter(lab).map(x=>({suffix:x.phone_number.slice(-4),unused:unused(x)})),
    defaultVoice:rows.filter(unused).map(x=>x.phone_number.slice(-4))};
}
module.exports={inspect};
