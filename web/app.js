import { MuseConnection, CHANNELS, HZ, packetGap } from './muse.js?v=2';
const $=id=>document.getElementById(id);
const colors=['#327457','#345c9c','#ad783b','#9472a8'];
const channels=CHANNELS.map((name,i)=>({name,color:colors[i],data:[],index:null,packets:0,lost:0,last:0}));
for(const [i,ch] of channels.entries()){
  const el=document.createElement('div');el.className='trace';
  el.innerHTML='<div class="trace-header"><span class="channel"><i class="dot"></i>'+ch.name+'</span><span class="amp" id="amp'+i+'">Awaiting signal</span></div><canvas id="canvas'+i+'" aria-label="'+ch.name+' EEG signal"></canvas>';
  el.querySelector('.dot').style.backgroundColor=ch.color;
  $('traces').append(el);
}
let connection=null, demoTimer=null, timeoutTimer=null, status='disconnected',mode=null,session=null,trial=null,runToken=0,phase='idle',captureStart=0,trialActive=false;
function setStatus(next,text){
  status=next;$('status').textContent=next==='streaming'?(mode==='demo'?'Synthetic demo':'Live EEG'):next.charAt(0).toUpperCase()+next.slice(1);
  $('badge').className=next==='streaming'?(mode==='demo'?'demo':'live'):next==='error'?'alert':'';
  $('message').textContent=text;$('message').className='notice'+(next==='error'?' error':'');
  const active=['selecting','connecting','streaming','stopping'].includes(next);
  $('connect').disabled=active||!navigator.bluetooth;$('scanAll').disabled=active||!navigator.bluetooth;$('demo').disabled=active;
  $('disconnect').disabled=!['connecting','streaming'].includes(next);
  $('start').disabled=next!=='streaming'||trialActive;$('stop').disabled=!trialActive;
  $('export').disabled=trialActive||!session?.trials.length;
}
function reset(){
  channels.forEach(c=>Object.assign(c,{data:[],index:null,packets:0,lost:0,last:0}));
  clearTimeout(timeoutTimer);$('count').textContent='0 packets';$('loss').textContent='0';
}
function packet(i,{index,samples}){
  const c=channels[i];const gap=packetGap(c.index,index);
  if(gap.duplicate)return;
  c.index=index;c.lost+=gap.lost;c.packets++;c.last=performance.now();c.data.push(...samples);
  if(c.data.length>HZ*5)c.data.splice(0,c.data.length-HZ*5);
  if(trialActive&&phase==='capture'&&trial) {
    trial.packets.push({channel:c.name,index,t_ms:Math.round((performance.now()-captureStart)*1000)/1000,samples_uv:samples});
  }
  if(status==='connecting'&&channels.every(x=>x.packets>0)){
    clearTimeout(timeoutTimer);
    setStatus('streaming',mode==='demo'?'Synthetic signals. Demo recordings are not real EEG.':'Streaming four EEG channels. Data stays on this device.');
  }
}
async function disconnect(message='Disconnected.'){
  if(trialActive)stopExperiment('Experiment stopped because the headset disconnected.');
  clearInterval(demoTimer);demoTimer=null;clearTimeout(timeoutTimer);
  const existing=connection;connection=null;
  if(existing){setStatus('stopping','Closing Bluetooth connection…');await existing.disconnect();}
  mode=null;$('device').textContent='Not connected';setStatus('disconnected',message);
}
async function connect(scanAll=false){
  reset();mode='muse';const current=new MuseConnection({packet,state:(s,m)=>{
    if(connection!==current)return;
    if(s==='disconnected'){connection=null;mode=null;$('device').textContent='Not connected';if(trialActive)stopExperiment('Headset disconnected.');}
    setStatus(s,m);
  }});connection=current;
  try {
    // Called from the click handler; the Bluetooth chooser requires user activation.
    await current.connect(scanAll);
    if(connection!==current)return;
    $('device').textContent=current.device?.name||'Muse 2';
    if(status!=='streaming')timeoutTimer=setTimeout(async()=>{
      if(connection!==current||status!=='connecting')return;
      await disconnect();setStatus('error','No EEG data received. Close other Muse apps, power-cycle the headset and retry.');
    },12000);
  } catch(e) {
    if(connection!==current)return;
    await current.disconnect();connection=null;mode=null;$('device').textContent='Not connected';
    if(e?.name==='NotFoundError')setStatus('disconnected','No headset selected. Try Connect Muse again.');
    else setStatus('error',(current.stage||'Connecting')+': '+(e?.message||String(e))+'. '+(!scanAll?'Try Scan all devices. ':'')+'Check Bluetooth permissions and that the Muse app is closed.');
  }
}
function startDemo(){
  reset();mode='demo';$('device').textContent='Synthetic Muse 2';setStatus('connecting','Starting synthetic EEG…');
  let index=0,sampleIndex=0;
  demoTimer=setInterval(()=>{for(let i=0;i<4;i++){
    const samples=Array.from({length:12},(_,j)=>{const t=(sampleIndex+j)/HZ;return 22*Math.sin(t*2*Math.PI*(8+i*.8)+i)+10*Math.sin(t*2*Math.PI*2.3)+5*(Math.random()*2-1)});
    packet(i,{index,samples});
  }index=(index+1)%65536;sampleIndex+=12;},1000*12/HZ);
}
function draw(ch,i){
  const c=$('canvas'+i),w=c.clientWidth,h=c.clientHeight,dpr=devicePixelRatio||1;
  if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}
  const ctx=c.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  ctx.strokeStyle='#dfe5db';ctx.lineWidth=1;
  for(let x=0;x<=5;x++){ctx.beginPath();ctx.moveTo(w*x/5,0);ctx.lineTo(w*x/5,h);ctx.stroke()}
  for(let y=1;y<4;y++){ctx.beginPath();ctx.moveTo(0,h*y/4);ctx.lineTo(w,h*y/4);ctx.stroke()}
  if(!ch.data.length){ctx.fillStyle='#a1aaa0';ctx.font='12px sans-serif';ctx.textAlign='center';ctx.fillText('No signal',w/2,h/2);return;}
  const lo=Math.min(...ch.data),hi=Math.max(...ch.data),mid=(lo+hi)/2,scale=Math.max(40,(hi-lo)/2);
  $('amp'+i).textContent=(performance.now()-ch.last>2500?'Stale · ':'')+Math.round(hi-lo)+' µV p-p';
  ctx.strokeStyle=ch.color;ctx.lineWidth=1.3;ctx.beginPath();
  const offset=HZ*5-ch.data.length;
  ch.data.forEach((v,k)=>{let x=w*(offset+k)/(HZ*5-1),y=h/2-(v-mid)/scale*(h*.43);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y)});
  ctx.stroke();
}
function tick(){
  channels.forEach(draw);$('count').textContent=channels.reduce((a,c)=>a+c.packets,0).toLocaleString()+' packets';
  $('loss').textContent=channels.reduce((a,c)=>a+c.lost,0).toLocaleString();
}
setInterval(tick,90);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function show(phaseText,cue,count){$('trialPhase').textContent=phaseText;$('cue').textContent=cue;$('trialCount').textContent=count;}
function stopExperiment(msg='Experiment stopped. Completed trials available to export.'){
  runToken++;trialActive=false;phase='idle';trial=null;
  show('STOPPED','+',session?.trials.length+' completed');$('sessionInfo').textContent=msg;
  $('start').disabled=status!=='streaming';$('stop').disabled=true;$('export').disabled=!session?.trials.length;
}
async function experiment(){
  if(trialActive||status!=='streaming')return;
  if(session?.trials.length&&!confirm('Start a new session? Export the current session first if you want to keep it.'))return;
  trialActive=true;const token=++runToken;const labels=Array.from({length:24},(_,i)=>i<12?'YES':'NO');
  for(let i=labels.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[labels[i],labels[j]]=[labels[j],labels[i]];}
  session={format:'muse-lab-v0',started_at:new Date().toISOString(),source:mode,sample_rate_hz:HZ,channels:CHANNELS,protocol:{cue_ms:1500,settle_ms:1250,capture_ms:4000,rest_ms:1500},trials:[]};
  $('start').disabled=true;$('stop').disabled=false;$('export').disabled=true;$('progress').style.width='0%';$('sessionInfo').textContent='Keep your eyes open and gaze steady. Think silently, no deliberate movement.';
  for(let i=0;i<labels.length;i++){
    const count='Trial '+(i+1)+' of '+labels.length;
    phase='cue';show('THINK',labels[i],count);await sleep(1500);if(token!==runToken)return;
    show('KEEP THINKING','+',count);phase='settle';await sleep(1250);if(token!==runToken)return;
    trial={trial:i+1,label:labels[i],packets:[]};captureStart=performance.now();phase='capture';await sleep(4000);if(token!==runToken)return;
    phase='rest';session.trials.push(trial);trial=null;$('progress').style.width=((i+1)/labels.length*100)+'%';show('REST','·',count);await sleep(1500);if(token!==runToken)return;
  }
  phase='idle';trialActive=false;show('COMPLETE','✓','24 of 24 trials');$('sessionInfo').textContent='Export your raw trials. Collect another independent session later for evaluation.';$('start').disabled=status!=='streaming';$('stop').disabled=true;$('export').disabled=false;
}
function exportTrials(){
  if(!session?.trials.length||trialActive)return;
  const blob=new Blob([JSON.stringify(session)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='muse-'+session.source+'-'+session.started_at.replaceAll(':','-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('connect').onclick=()=>connect(false);$('scanAll').onclick=()=>connect(true);$('demo').onclick=startDemo;$('disconnect').onclick=()=>disconnect();$('start').onclick=experiment;$('stop').onclick=()=>stopExperiment();$('export').onclick=exportTrials;
if(!navigator.bluetooth)setStatus('disconnected','Bluetooth is unavailable here. Open this HTTPS site in desktop Chrome, or try the synthetic demo.');
else setStatus('disconnected','Power on your Muse 2 and disconnect it from the phone app. Your browser will ask you to select a Bluetooth device.');
