// Private browser-local recording store, with localStorage fallback.
const DB='muse-lab-recordings', STORE='sessions', FALLBACK='muse-lab-backup:';
function openDB(){
  return new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB)return reject(new Error('IndexedDB unavailable'));
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE,{keyPath:'started_at'});};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error||new Error('Could not open local database'));
    req.onblocked=()=>reject(new Error('Local database is blocked'));
  });
}
async function withStore(mode,action){
  const db=await openDB();
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,mode),req=action(tx.objectStore(STORE));
    tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error||req.error||new Error('Local backup failed'));tx.onabort=()=>reject(tx.error||new Error('Local backup aborted'));
  });}finally{db.close();}
}
export async function saveRecording(session){
  // Freeze the snapshot before an asynchronous transaction, preserving all earlier trials.
  const snapshot=JSON.parse(JSON.stringify(session));
  try{await withStore('readwrite',store=>store.put(snapshot));return true;}
  catch{
    try{localStorage.setItem(FALLBACK+snapshot.started_at,JSON.stringify(snapshot));return true;}
    catch{return false;}
  }
}
export async function listRecordings(){
  let records=[];
  try{records=await withStore('readonly',store=>store.getAll());}catch{}
  try{
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);if(!key?.startsWith(FALLBACK))continue;
      const s=JSON.parse(localStorage.getItem(key));if(s?.trials?.length)records.push(s);
    }
  }catch{}
  const unique=new Map();
  for(const s of records||[]){
    if(!s?.started_at||!Array.isArray(s.trials)||!s.trials.length)continue;
    if(!unique.has(s.started_at)||unique.get(s.started_at).trials.length<s.trials.length)unique.set(s.started_at,s);
  }
  return [...unique.values()].sort((a,b)=>b.started_at.localeCompare(a.started_at));
}
export function filename(session){return 'muse-'+session.source+'-'+session.started_at.replaceAll(':','-')+'.json';}
