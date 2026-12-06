'use strict';
const {publicAssetTarget,readPinnedAsset}=require('./public-provider-asset');
async function recordingEvidence(call){
 const url=call.artifact?.stereoRecordingUrl||call.stereoRecordingUrl||call.artifact?.recording?.stereoUrl||call.artifact?.recordingUrl||call.artifact?.recording?.mono?.combinedUrl||call.recordingUrl;
 if(!url)return{status:'unavailable'};
 try{const target=await publicAssetTarget(url);const r=await readPinnedAsset(target,{signal:AbortSignal.timeout(20000)});if(!r.ok)return{status:'unavailable',httpStatus:r.status};let bytes=0,parts=[];for await(const c of r.body){bytes+=c.length;if(bytes>12*1024*1024)throw Error('LIMIT');parts.push(c);}return{status:'downloaded',bytes,contentType:r.headers.get('content-type'),dataBase64:Buffer.concat(parts).toString('base64'),audioReviewed:false};}catch{return{status:'unavailable',reason:'asset_read_failed'};}
}
module.exports={recordingEvidence};
