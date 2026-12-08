'use strict';
// Provider log projection only; never export complete records, headers or URLs.
const blocked = /authorization|cookie|password|secret|token|api.?key|headers|environment|server|system|url|signature/i;
function streamLogEvidence(entries) {
  const schema = {}, titles = {}, matches = [], events = [];
  let visited = 0, limited = false;
  for (const [line, entry] of entries.entries()) {
    const stamp = entry?.timestamp ?? entry?.time ?? entry?.ts;
    const timestamp = typeof stamp === 'number' && Number.isFinite(stamp) ? stamp
      : typeof stamp === 'string' && Number.isFinite(Date.parse(stamp)) ? stamp : null;
    const title = entry?.msg ?? entry?.message;
    const a=entry?.attributes;
    if(a&&typeof a==='object'&&events.length<1500){
      const event={line,timestamp};
      for(const k of ['service','category','event','provider','model','voiceId','channel','turn','turnId','eventStatus','wasInterruption','isBotMuted','isUserMuted','confidence','numWords','duration','latencyMs','isFinal','speechFinal']){
        const v=a[k];if(typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,100}$/.test(v))event[k]=v;
      }
      for(const k of ['transcript','completionText'])if(typeof a[k]==='string'&&a[k].length<=3000&&!/authorization|api.?key|password|secret|Bearer|https?:\/\//i.test(a[k]))event[k]=a[k];
      if(typeof entry.body==='string'&&entry.body.length<=200&&/^[A-Za-z .,:;()_-]+$/.test(entry.body)&&!blocked.test(entry.body))event.body=entry.body;
      events.push(event);
    }
    if (typeof title === 'string' && title.length <= 160 && /^[a-zA-Z .,:;()_-]+$/.test(title) && !blocked.test(title)) {
      titles[title] = (titles[title] || 0) + 1;
    }
    function visit(value, path, depth) {
      if (++visited > 150000 || depth > 12) { limited = true; return; }
      if (typeof value === 'string') {
        if (value.length < 1000000 && /^[\s]*[\[{]/.test(value)) {
          try { visit(JSON.parse(value), path + '.json', depth + 1); } catch { /* no raw log fallback */ }
          return;
        }
        const found = value.match(/May I text the business[^"\n\\]{0,160}/i);
        if (found && !blocked.test(found[0]) && !/https?:|Bearer|\d{7}/i.test(found[0]) && matches.length < 100) {
          matches.push({line,timestamp,path,text:found[0],eventTitle:typeof title==='string'&&Object.hasOwn(titles,title)?title:null});
        }
        return;
      }
      if (!value || typeof value !== 'object' || value.role === 'system') return;
      for (const [key, child] of Object.entries(value).slice(0, 200)) {
        if (blocked.test(key) || !/^[a-zA-Z0-9_-]{1,80}$/.test(key)) continue;
        const next = path + '.' + (Array.isArray(value) ? '[]' : key);
        if (Object.keys(schema).length < 800) schema[next] = (schema[next] || 0) + 1;
        visit(child, next, depth + 1);
        if (visited > 150000) break;
      }
    }
    visit(entry, '$', 0);
  }
  return {entryCount:entries.length,traversalLimited:limited,schema,titles,permissionMatches:matches,events};
}
module.exports={streamLogEvidence};
