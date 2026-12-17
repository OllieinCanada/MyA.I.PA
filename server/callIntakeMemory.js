'use strict';

// Read-only snapshot of the last verifiable controller write. The last known
// value, a caller confirmation and an external action are separate facts.
const labels = {
  requestType:'Request type', jobDetails:'Work requested', safetyConcern:'Safety',
  name:'Name', streetAddress:'Street address', city:'City', callbackNumber:'Callback on this line',
  preferredStartDate:'Preferred start', bestCallbackTime:'Callback time', message:'Notes',
  permission:'Text permission'
};
const categoryFor = {installation:'NEW_INSTALLATION',repair:'REPAIR',maintenance:'MAINTENANCE',quote:'SALES_ESTIMATE'};
const reviewRules = new Set(['person_requested','complaint_reported','detail_declined','clarification_limit','handoff_unavailable']);

function projectMemory(file) {
  const tracker = file.decisionTracker;
  const steps = tracker?.steps || [];
  const last = steps.at(-1);
  if (file.valuesExpired || !last) return null;
  const db = file.captures.find(c => c.id === last.evidence)?.database;
  if (!db?.fields || db.revision !== last.revision) return null;
  const data = db.fields;
  const result = file.captures.find(c => c.id === last.evidence)?.result;
  const outstanding = new Set(Array.isArray(result?.missingFields) ? result.missingFields : []);
  const state = file.messageReview || {};
  const ending = Boolean(file.call?.endedAt || file.callEnding?.reason);
  const stopped = last.stepAfter === 'closed';
  const submitted = last.rule === 'fresh_permission';
  const completeHistory = tracker.coverageComplete && !file.truncated;
  const closingHazard = ['electrical','gas','carbon_monoxide','flood','immediate'].includes(db.controlState?.closingHazard)
    && submitted && last.observedPhase === 'closed' ? db.controlState.closingHazard : null;
  const emergency = last.rule === 'safety_stop' || Boolean(closingHazard);
  const person = steps.some(s => s.rule === 'person_requested');
  const complaint = steps.some(s => s.rule === 'complaint_reported');
  const category = emergency ? 'SAFETY_EMERGENCY' : person ? 'HUMAN_REQUEST'
    : Object.hasOwn(categoryFor, data.requestType) ? categoryFor[data.requestType] : null;
  const disposition = emergency ? 'EMERGENCY_REDIRECTED' : reviewRules.has(last.rule) ? 'FOLLOW_UP_REQUIRED'
    : !completeHistory ? 'unknown'
    : submitted ? state.owner?.submitted === 1 && state.customer?.submitted === 1 ? 'COMPLETED' : 'unknown'
    : stopped || ending ? 'INCOMPLETE' : 'unknown';
  const pending = stopped || submitted ? null : last.stepAfter;
  // Only fields in the saved, confirmed readback count. A later correction
  // or an incomplete audit breaks the link to the previous confirmation.
  const readback = completeHistory && (last.rule === 'details_confirmed' ? last :
    submitted && steps.at(-2)?.rule === 'details_confirmed' ? steps.at(-2) : null);
  const fields = Object.entries(labels).map(([key,label]) => {
    const field = {key,label,...(outstanding.has(key) ? {unresolved:true} : {})};
    const value = data[key];
    const changed = steps.findLast(s => s.saved.some(x => x.field === key));
    if (key === 'safetyConcern' && closingHazard)
      return {...field,value:'reported_hazard',state:'confirmed',revision:last.revision};
    if (key === 'callbackNumber' || key === 'permission') {
      const decision = key === 'callbackNumber' ? state.callback : state.permission;
      return {...field, state:({confirmed:'confirmed',granted:'confirmed',declined:'declined',
        not_reached:'not_provided',unconfirmed:'unconfirmed'})[decision] || 'unknown'};
    }
    if (last.rule === 'detail_declined' && last.stepBefore === key) return {...field,state:'declined'};
    if (outstanding.has(key)) return {...field,state:'unconfirmed'};
    if (typeof value === 'string' && value && value !== 'Not provided') {
      const explicit = readback && ['name','streetAddress','city','preferredStartDate','bestCallbackTime'].includes(key)
        && file.captures.find(c => c.id === readback.evidence)?.database?.fields?.[key] === value
        || key === 'safetyConcern' && ['safety_stop','safety_answer_accepted'].includes(changed?.rule)
        || key === 'name' && changed?.rule === 'name_readback_confirmed';
      return {...field,value,state:explicit ? 'confirmed' : 'unconfirmed', revision:changed?.revision ?? null};
    }
    if (data.requestType === 'message' && ['streetAddress','city','preferredStartDate','safetyConcern','jobDetails'].includes(key))
      return {...field,state:'not_applicable'};
    return {...field,state:completeHistory || value === 'Not provided' ? 'not_provided' : 'unknown'};
  });
  return {version:1,revision:last.revision,evidence:last.evidence,completeHistory,fields,pending,category,disposition,closingHazard,
    needsReview:outstanding.size>0 || reviewRules.has(last.rule) || complaint || emergency || disposition === 'INCOMPLETE' && !['caller_cancelled','recording_objection','text_permission_declined','pricing_declined'].includes(last.rule)};
}

module.exports = {projectMemory};
