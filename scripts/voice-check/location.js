'use strict';
// Pure lookup. Never send a caller's words to a geocoder or infer coverage.
const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const key=s=>clean(s).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  .replace(/['’\.]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
const compact=s=>key(s).replaceAll(' ','');
const streetSuffixes={st:'street',rd:'road',ave:'avenue',av:'avenue',dr:'drive',blvd:'boulevard',pkwy:'parkway',pl:'place',ct:'court',cres:'crescent',ln:'lane',hwy:'highway',terr:'terrace',cir:'circle',trl:'trail'};
const directions={n:'north',s:'south',e:'east',w:'west'};
function streetKey(s){
  const parts=key(s).split(' ');
  let i=parts.length-1;
  if(i>1 && directions[parts[i]])parts[i]=directions[parts[i]];
  if(i>1 && Object.values(directions).includes(parts[i]))i--;
  if(i>0 && Object.hasOwn(streetSuffixes,parts[i]))parts[i]=streetSuffixes[parts[i]];
  return parts.join(' ');
}
function distance(a,b) {
  let prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=0;i<a.length;i++){
    const cur=[i+1];
    for(let j=0;j<b.length;j++)cur.push(Math.min(cur[j]+1,prev[j+1]+1,prev[j]+Number(a[i]!==b[j])));
    prev=cur;
  }
  return prev[b.length];
}
function cityChoices(text,cities){
  const needle=compact(text);
  if(!needle||needle.length>70)return [];
  const exact=cities.filter(c=>key(c)===key(text));
  if(exact.length)return exact;
  if(needle.length<4)return [];
  const scored=cities.map(c=>[c,distance(needle,compact(c))]);
  const best=Math.min(...scored.map(([,d])=>d));
  if(best>Math.min(3,Math.ceil(needle.length/4)))return [];
  return scored.filter(([,d])=>d===best).map(([name])=>name);
}
function parseStreet(raw){
  // Keep house numbers, directions and units distinct. No guessed digits.
  const m=clean(raw).match(/^(?:(\d+[a-z]?)-)?(\d+[a-z]?)\s+(.+?)(?:,?\s+(?:unit|apt\.?|suite|#)\s*([\w-]+))?$/i);
  if(!m||(m[1]&&m[4])||/^\d+\s/.test(m[3]))return;
  return {number:m[2].toUpperCase(),road:streetKey(m[3]),unit:m[1]||m[4]||''};
}
// Only resolve observed sound-alikes in a municipality with that road.
// Never infer the house number, direction, unit or municipality. Preserve
// explicit letter sequences and any street that exists as spoken.
function streetSpelling(city,raw,book){
  const town=book.cities.find(t=>key(t)===key(city));
  if(!town||!Object.hasOwn(book.index,town))return raw;
  const roads=Object.keys(book.index[town]).map(r=>streetKey(r).replace(/ (?:north|east|south|west)$/,''));
  const m=raw.match(/^((?:\d+[a-z]?-)?\d+(?: \d+)?[a-z]?\s+)(mudd|mudge)\s+(?:street|st\.?)(?=\s|,|$)/i);
  if(!m||!roads.includes('mud street')||roads.includes(key(m[2])+' street'))return raw;
  return m[1]+'Mud Street'+raw.slice(m[0].length);
}
function locate(city,streetAddress,book){
  const options=cityChoices(city,book.cities);
  if(options.length!==1 || key(city)!==key(options[0]))return {field:'city',suggestion:options.length===1?options[0]:null};
  const town=options[0],parts=parseStreet(streetAddress);
  if(!parts||!Object.hasOwn(book.index,town))return {field:'streetAddress'};
  const matches=Object.entries(book.index[town]).filter(([r,ns])=>streetKey(r)===parts.road &&
    ns.split('|').some(n=>n.toUpperCase()===parts.number));
  if(matches.length!==1)return {field:'streetAddress'};
  const road=matches[0][0];
  return {city:town,streetAddress:parts.number+' '+road+(parts.unit?', Unit '+parts.unit:''),unitVerified:false};
}
function hold(field,question){
  return {ready:false,actionAttempted:false,missingFields:[field],question,
    receptionistGuidance:'Ask just the supplied question. Wait for a clear answer, then recheck the corrected details. Keep all internal notes silent. Never guess. SMS permission is always separate.'};
}
// Only reconcile an exact concatenation of an overlapping partial and its
// completion in the street answer. Never use this on SMS, timing or safety.
function streetAnswer(input,rows){
  if(!Array.isArray(rows)||typeof input?.streetAddress!=='string')return input;
  const target=clean(input.streetAddress).match(/^(\d+(?: \d+)*)\s+([^\d].*)$/);
  if(!target)return input;
  const text=r=>clean(r?.message??r?.content).replace(/[,.!]$/,'');
  for(let i=rows.length-1;i>=2;i--){
    const question=rows[i-2],partial=rows[i-1],full=rows[i];
    if(!['bot','assistant'].includes(question?.role)||!/\b(?:street|address|house number)\b/i.test(text(question)))continue;
    if(partial?.role!=='user'||full?.role!=='user')return input;
    const short=text(partial).replaceAll(' ','');
    const long=text(full).match(/^(\d+(?: \d+)*)\s+([^\d].*)$/);
    if(!long||!/^\d{1,5}$/.test(short)||streetKey(long[2])!==streetKey(target[2]))return input;
    const whole=long[1].replaceAll(' ','');
    // The overlapping fragment can contain every digit ("12" followed
    // by "12 Maple Street"). Never collapse repeated digits in isolation.
    if(!whole.startsWith(short)||target[1].replaceAll(' ','')!==short+whole)return input;
    const times=[partial.time,full.time,partial.endTime,full.endTime];
    if(!times.every(Number.isFinite)||!(partial.time<=full.time&&full.time<partial.endTime&&
       partial.endTime<=full.endTime&&full.time-partial.time<=500))return {...input,streetAddress:''};
    return {...input,streetAddress:whole+' '+target[2]};
  }
  return input;
}
// These fields can affect the contents of a summary. They cannot give
// permission to send a message or select a different destination.
function reviewFields(a){
  const work=a.requestType!=='message';
  const fields=work?['name','jobDetails','preferredStartDate','bestCallbackTime','city','streetAddress']:['name'];
  return fields.filter(field=>{
    const value=clean(a[field]);
    if(!value||/^(?:yes|no|yeah|yep|yup|ok|okay|sure|correct|unknown|missing|n a|not (?:given|provided|asked|known|sure)|tbd|unspecified|unsure|none|i dont know)?$/.test(key(value)))return true;
    if(field==='name')return a.nameUncertain===true||/[?\d]/.test(value)||/^caller$/i.test(value)||value.length>120;
    if(field==='jobDetails')return /\b(?:steel and|sealing) fan\b/i.test(value);
    if(field==='city'||field==='streetAddress')return !/\p{L}/u.test(value)||value.includes('?')||value.length>(field==='city'?120:180);
    return value.length>(field==='bestCallbackTime'?160:120);
  });
}
function unsafeForm(a){
  return !a||typeof a!=='object'||Array.isArray(a)||a.safetyConcern!=='none'||
    'callbackNumber' in a||'rawPhoneNumber' in a||
    Object.values(a).some(v=>typeof v==='string'&&(v.length>500||/[\x00-\x1f]/.test(v)));
}
function inspectIntake(a,book){
  if(unsafeForm(a))return {ready:false,actionAttempted:false,stop:true};
  const missing=!clean(a.requestType)?'requestType':typeof a.pricingDiscussed!=='boolean'?'pricingDiscussed':
    a.requestType==='message'&&!clean(a.message)?'message':reviewFields(a)[0];
  if(missing){
    const questions={name:'Could you spell your name for me?',city:'Which city or town is the work in?',
      streetAddress:'What is the street address for the work?',jobDetails:'Which fixture do you mean?'};
    if(questions[missing])return hold(missing,questions[missing]);
    return {ready:false,actionAttempted:false,missingFields:[missing],receptionistGuidance:'Ask only for the missing detail.'};
  }
  const verified={name:clean(a.name)};
  if(a.requestType!=='message'){
    const city=clean(a.city),streetAddress=streetSpelling(city,clean(a.streetAddress),book);
    const place=locate(city,streetAddress,book);
    if(place.field){
      return {ready:true,actionAttempted:false,verified,
        addressReview:{status:'needs_review',streetAddress,city},
        receptionistGuidance:'Go straight to the single recap with the supplied street and city. Ask "Is that correct?" and wait. Keep the lookup result silent. Never guess a direction or promise coverage. Then ask separately for permission for both texts.'};
    }
    Object.assign(verified,{city:place.city,streetAddress:place.streetAddress});
  }
  return {ready:true,actionAttempted:false,verified,
    receptionistGuidance:'Use the returned spelling in the recap and staging. Keep the lookup result silent. Unit is caller supplied. A match never promises coverage. Recap once, then ask for changes.'};
}
// The pre-recap check can still prompt for missing information. Once
// confirmed, the final tool may stage a partial summary. It never sends.
function stagedIntake(args){
  if(unsafeForm(args)||!clean(args.requestType)||typeof args.pricingDiscussed!=='boolean'||
     (args.requestType==='message'?!clean(args.message):args.workDetailsConfirmed!==true))
    return {ready:false,actionAttempted:false};
  return {ready:true,actionAttempted:false,reviewFields:reviewFields(args)};
}
module.exports={distance,unsafeForm,reviewFields,stagedIntake,streetAnswer,streetSpelling,cityChoices,locate,inspectIntake,key,streetKey};
