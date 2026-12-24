'use strict';
// The signed WebSocket lab serves only this reviewed, assistant-only clip.
// Each run has its own URL. No caller input, filenames or outside URLs.
const {readFileSync}=require('node:fs');
const {createHash,randomUUID}=require('node:crypto');
const digest='2ddb5ae4690e5d776b846f25a57d25a5fd77f2f7c72fc035687c09e853752384';
function recording(host){
  if(!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host))throw Error('lab host');
  const audio=readFileSync(require.resolve('./firstryThanks.wav'));
  if(createHash('sha256').update(audio).digest('hex')!==digest)throw Error('closing audio mismatch');
  const path='/audio/'+randomUUID()+'/thanks-'+digest.slice(0,12)+'.wav';
  let downloads=0;
  return {
    path,digest,
    downloads:()=>downloads,
    serve(res,head){
      res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':audio.length,
        'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
      if(!head)downloads++;
      res.end(head?undefined:audio);
    },
    // Replace only the last two words, never the business farewell, a
    // follow-up question, a protected turn or the 911 instruction.
    replace(receipt){
      if(receipt.result!=='DONE')return false;
      const m=receipt.message;
      if(m?.type!=='request-complete'||m.role!=='assistant'||m.content!=='Thank you.'||
         m.endCallAfterSpokenEnabled!==true)throw Error('unexpected closing');
      m.content=host+path;
      return true;
    }
  };
}
module.exports={recording};
