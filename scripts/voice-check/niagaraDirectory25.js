'use strict';
// Public Niagara Region Address Points, item 574a111cfe26426a90f1266cb5803d53.
// Bulk fetch only. Never send a caller's words, address or call ID to GIS.
const {streetKey}=require('./location');
const {names}=require('./firstryNiagara22');
const {setTimeout:wait}=require('node:timers/promises');
const endpoint='https://services1.arcgis.com/WxiLK82TWf8W3O3f/arcgis/rest/services/OpenData_Address_Points/FeatureServer/43/query';
const parents=new Map([
  ['Beamsville','Lincoln'],['Jordan Station','Lincoln'],['Vineland','Lincoln'],
  ['Crystal Beach','Fort Erie'],['Ridgeway','Fort Erie'],['Stevensville','Fort Erie'],
  ['Fonthill','Pelham'],['Queenston','Niagara-on-the-Lake'],['Virgil','Niagara-on-the-Lake'],
  ['Port Dalhousie','St. Catharines'],['Smithville','West Lincoln'],['Chippawa','Niagara Falls']
]);
const municipality=name=>parents.get(name)||name;
const municipalities=new Set(names.map(municipality));
function index(){
  const roads=new Map();
  return {
    add(city,number,street){
      const road=streetKey(street),n=String(number||'').trim().toLowerCase();
      if(!road||!n)return;
      if(!roads.has(road))roads.set(road,new Map());
      const numbers=roads.get(road);
      if(!numbers.has(n))numbers.set(n,new Set());
      numbers.get(n).add(city);
    },
    lookup(address){
      // A civic number, road type and direction must all agree. No unit inference.
      const match=/^(\d{1,6}[a-z]?) ([a-z][a-z .'-]*)$/i.exec(address||'');
      return match?[...(roads.get(streetKey(match[2]))?.get(match[1].toLowerCase())||[])]:[];
    }
  };
}
async function query(params){
  const query=new URLSearchParams({f:'json',returnGeometry:'false',where:"LifeCycleStatus='Active'",...params});
  const r=await fetch(endpoint+'?'+query,{redirect:'error',signal:AbortSignal.timeout(18000)});
  if(!r.ok)throw Error('regional source unavailable');
  const data=await r.json();
  if(data.error)throw Error('regional query failed');
  return data;
}
async function load(read=query){
  const {count}=await read({returnCountOnly:'true'});
  if(!Number.isSafeInteger(count)||count<1||count>500000)throw Error('invalid count');
  const book=index(),ids=new Set(),cities=new Set(),size=16000;
  let offset=0;
  async function worker(){
    while(offset<count){
      const start=offset;offset+=size;
      const {features}=await read({orderByFields:'OBJECTID ASC',resultType:'standard',
        outFields:'OBJECTID,Full_StreetNo,StreetName,StreetType,StreetDir,Municipality',
        resultOffset:start,resultRecordCount:size});
      if(features?.length!==Math.min(size,count-start))throw Error('incomplete page');
      for(const {attributes:a} of features){
        if(!Number.isSafeInteger(a.OBJECTID)||!municipalities.has(a.Municipality))throw Error('invalid record');
        ids.add(a.OBJECTID);
        if(!a.StreetName?.trim()||!a.Full_StreetNo?.trim())continue;
        cities.add(a.Municipality);
        book.add(a.Municipality,a.Full_StreetNo,[a.StreetName,a.StreetType,a.StreetDir].filter(Boolean).join(' '));
      }
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  if(ids.size!==count||cities.size!==municipalities.size)throw Error('incomplete region');
  return {lookup:book.lookup,count};
}
// Each call captures a single snapshot. Warm-up failure leaves spoken
// confirmation available. No network request ever runs on a caller turn.
function start(){
  let current={status:'loading'};
  async function refresh(){
    for(let attempt=0;attempt<3;attempt++){
      try{
        const book=await load();
        current={...book,status:'ready'};
        return;
      }catch{
        if(attempt<2)await wait(5000*(attempt+1));
      }
    }
    current={status:'unavailable'};
  }
  refresh();
  return ()=>current;
}
module.exports={municipality,index,load,start};
