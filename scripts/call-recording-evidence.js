'use strict';
const {publicAssetTarget,readPinnedAsset}=require('./public-provider-asset');
async function recordingEvidence(call){
 const urls=[call.artifact?.stereoRecordingUrl,call.stereoRecordingUrl,call.artifact?.recording?.stereoUrl,call.artifact?.recordingUrl,call.artifact?.recording?.mono?.combinedUrl,call.recordingUrl].filter(v=>typeof v==='string');
 if(!urls.length)return{status:'unavailable'};const attempts=[];for(const url of [...new Set(urls)]){
 try{const target=await publicAssetTarget(url);const r=await readPinnedAsset(target,{signal:AbortSignal.timeout(20000)});if(!r.ok){attempts.push({httpStatus:r.status});continue;}let bytes=0,parts=[];for await(const c of r.body){bytes+=c.length;if(bytes>12*1024*1024)throw Error('LIMIT');parts.push(c);}return{status:'downloaded',bytes,contentType:r.headers.get('content-type'),dataBase64:Buffer.concat(parts).toString('base64'),audioReviewed:false};}catch{attempts.push({reason:'asset_read_failed'});}}return{status:'unavailable',attempts};
}
module.exports={recordingEvidence};
