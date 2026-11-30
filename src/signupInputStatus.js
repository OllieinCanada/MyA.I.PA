export function inputStatus(row){
 if(row.conflictingSources)return 'Conflicting inputs';
 if(row.format==='unresolved')return 'Unresolved mapping';
 if(['rejected','unconfigured'].includes(row.comparison))return row.comparison==='rejected'?'Authentication rejected':'Authentication not configured';
 if(row.format==='missing')return 'Missing';if(row.format==='empty')return 'Empty';if(row.format==='invalid')return 'Wrong type or format';
 return ({match:'Matches',mismatch:'Does not match',accepted:'Authentication accepted',not_checked:'Not checked'})[row.comparison]||'Not checked';
}
