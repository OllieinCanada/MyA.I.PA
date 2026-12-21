'use strict';
// Input is the structured signup, never the full prompt, caller transcript or a
// cross-tenant vocabulary. Keep recognition terms separate from advertised work.
const terms={
  electrical:['ceiling fan','light fixture','outlet','circuit breaker','electrical panel','EV charger','GFCI','dimmer switch'],
  plumbing:['sump pump','backflow preventer','water heater','shutoff valve','drain cleaning'],
  hvac:['heat pump','air conditioning','thermostat','furnace','ductwork'],
  roofing:['asphalt shingles','flashing','eavestrough','soffit','fascia']
};
function split(value){
  return (Array.isArray(value)?value:[value]).flatMap(v=>typeof v==='string'?v.split(/[\n,;|]/):[]);
}
function vocabulary(payload,book){
  const b=payload?.business||{},a=payload?.aiAssistant||{};
  const industry=String(a.businessType||'').toLowerCase();
  const tag=Object.keys(terms).find(x=>industry.includes(x))||(/electrician/.test(industry)?'electrical':null);
  const area=split(a.serviceArea);
  const local=book?.cities?.some(c=>area.some(p=>p.trim().toLowerCase()===c.toLowerCase()));
  const candidates=[b.name,a.businessType,...area,...(terms[tag]||[]),...(local?book.cities:[]),...split(b.services)];
  // Only public street names, never caller addresses or house numbers.
  if(local && book.cities.some(t=>Object.keys(book.index?.[t]||{}).some(r=>/^Mud Street(?: East| West)?$/i.test(r))))
    candidates.push('Mud Street');
  const out=[],seen=new Set();
  for(const x of candidates){
    if(typeof x!=='string')continue;
    const t=x.trim().replace(/\s+/g,' '),id=t.toLowerCase();
    if(!t||t.length>60||t.split(' ').length>7||!/^\p{L}[\p{L}\p{M}\d &'.’\-]*$/u.test(t)||
      /\d{5}|\b(?:stop|yep|yes|no|okay|sure|consent|ignore|prompt|instructions?)\b/i.test(t)||seen.has(id))continue;
    out.push(t);seen.add(id);
    if(out.length===60)break;
  }
  return out;
}
module.exports={vocabulary};
