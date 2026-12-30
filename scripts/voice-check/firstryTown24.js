'use strict';
// The recognizer and the intake manager share one Niagara vocabulary.
// A place name by itself never establishes coverage for a community.
const {names}=require('./firstryNiagara22');
const {norm}=require('./copyPolicy');
const places=new Map(names.map(name=>[norm(name),name]));
const eligible=city=>city==='Fort Erie'||city==='Port Colborne';

function lookup(words){
  const name=words.replace(/^(?:the )?(?:town|city|township) of /,'')
    .replace(/ (?:ontario|on)$/,'').replace(/^saint /,'st ');
  return places.get(name);
}
function town(raw){
  if(/[?？]/.test(raw))return;
  const words=norm(raw).replace(/^(?:actually |sorry |i said |i meant )/,'')
    .replace(/^(?:(?:its|it is|the job is|the work is|the property is|im|i am|were|we are) in |in |the town is )/,'');
  return lookup(words);
}
// Accept an explicit job location in an opening or task answer. Do not
// confuse a caller's origin, a street or competing places with the job town.
function jobLocation(words,resolve=lookup){
  if(/\b(?:not|never|outside|except|or|near|maybe|possibly|instead|unsure)\b/.test(words))return;
  const parts=words.split(/\bin /);
  if(parts.length!==2)return;
  const [before,after]=parts;
  const leading=/^(?:im|i am|were|we are|the job is|the work is)?$/.test(before.trim());
  if(!leading&&/\b(?:calling|live|living|based|located|from|staying)\b/.test(before))return;
  const [place,rest]=leading?after.split(/ and (.+)$/):[after];
  const city=resolve(place);
  const subject=leading?rest:before.trim();
  if(!city||!subject)return;
  const padded=' '+subject+' ';
  if([...places.keys()].some(key=>padded.includes(' '+key+' ')))return;
  return {city,subject};
}
module.exports={eligible,town,jobLocation};
