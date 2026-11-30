'use strict';
// Verified against the isolated Make canaries on 2026-11-30. Make puts the
// missing parameter name in error.detail, NOT in the generic error.message.
// A text frame avoids treating an error collection/buffer as a JSON string.
const MARKER='MYAIPA_MAKE_ERROR_V1';
const CODES=Object.freeze({BundleValidationError:'MAKE_MODULE_INPUT_INVALID',DataError:'MAKE_MODULE_DATA_INVALID'});
function mapping(moduleId){
 if(![9,25,28].includes(moduleId))throw Error('FIXED_MAKE_MODULE_REQUIRED');
 // Detail comes first so a long generic message cannot crowd out the cause.
 return [MARKER,`{{${moduleId}.error.type}}`,`{{${moduleId}.error.detail}}`,`{{${moduleId}.error.message}}`].join('\n');
}
function parse(value){
 const text=typeof value==='string'?value:'';
 const lines=text.split(/\r?\n/);
 if(lines[0]!==MARKER)return{message:text}; // Older message-only reporters.
 const type=lines[1];return{code:Object.hasOwn(CODES,type)?CODES[type]:undefined,message:lines.slice(2).join('\n')};
}
module.exports={MARKER,CODES,mapping,parse};
