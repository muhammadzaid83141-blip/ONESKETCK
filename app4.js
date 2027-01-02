function renderPresence(){
  const host=$("#presence");if(!host||!R)return;
  const others=R.peers.filter(p=>p.clientId!==clientId);
  host.innerHTML=avatarHTML(myName,myColor,R.voice.speaking?"speaking":"")
    +others.slice(0,7).map(p=>avatarHTML(p.name,p.color,p.speaking?"speaking":"")).join("")
    +(others.length>7?'<span class="avatar" style="background:#8a86b8">+'+(others.length-7)+"</span>":"");
  const cur=$("#cursors");
  if(cur)cur.innerHTML=others.filter(p=>p.x>=0).map(p=>
    '<div class="cursor" style="transform:translate('+p.x+"px,"+p.y+'px)">'
    +'<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2 L20 12 L12 14 L9 22 Z" fill="'+esc(p.color||"#5b7fd9")+'" stroke="#fff" stroke-width="1.6"/></svg>'
    +'<span class="tag" style="background:'+esc(p.color||"#5b7fd9")+'">'+esc(p.name||"Guest")+(p.voice?(p.muted?" 🔇":" 🎙️"):"")+"</span></div>").join("")
    +others.filter(p=>p.laser&&Date.now()-p.laser.at<4000).map(p=>
      '<div class="laser" style="transform:translate('+p.laser.x+'px,'+p.laser.y+'px);background:'+esc(p.color||"#d6455a")+'"></div>').join("");
}
/* ---- Sync engine: ONE single-flight poll for board+chat+presence+voice.
   Changed entities only; local optimistic items are never wiped. ---- */
function showSyncBanner(msg,dead){
  let bn=document.querySelector("#syncbanner");
  if(!bn){bn=document.createElement("div");bn.id="syncbanner";bn.className="sync-banner glass";bn.setAttribute("role","status");
    const host=document.querySelector("#roomroot")||document.body;host.appendChild(bn)}
  bn.innerHTML="";const s=document.createElement("span");s.textContent=msg;bn.appendChild(s);
  if(dead){const a=document.createElement("a");a.className="btn small primary";a.href="#/dashboard";a.textContent="Dashboard";bn.appendChild(a)}
}
function heartbeat(){R&&(R.presenceDirty=true);syncNow()}
function startSync(){syncNow()}
function syncNow(force){
  if(!R)return Promise.resolve();
  if(R.syncBusy){R.syncQueued=true;return Promise.resolve()}
  return runSync(force);
}
async function runSync(force){
  if(!R||R.syncBusy)return;R.syncBusy=true;
  const room=R;
  try{
    const needPresence=room.presenceDirty||Date.now()-room.lastPresenceAt>9000;
    const d=await api("sync",{code:room.code,clientId,name:myName,color:myColor,
      x:Math.round(room.cursor.x),y:Math.round(room.cursor.y),
      voice:!!room.voice.on,muted:!!room.voice.muted,speaking:!!room.voice.speaking,
      relay:!!room.voice.relayWant,
      codeDocId:room.codeDocId||null,laser:room.laser,presence:needPresence,
      since:room.since,voiceAfter:room.voice.after,vchunkAfter:room.voice.chunkAfter||0});
    if(R!==room)return;
    room.syncFails=0;
    if(needPresence){room.presenceDirty=false;room.lastPresenceAt=Date.now()}
    applySync(d,force);
    const bn=document.querySelector("#syncbanner");if(bn)bn.remove();
  }catch(e){if(R===room){room.syncFails++;
    if(e.status===403||e.status===404){room.syncDead=true;showSyncBanner("⚠️ This room is no longer available — access may have changed. Your board view is kept here.",true)}
    else if(room.syncFails>=2)showSyncBanner("📡 Connection lost — reconnecting… keep sketching, changes will sync.",false);
  }}
  finally{
    if(R===room){
      room.syncBusy=false;
      clearTimeout(room.syncTimer);
      const idleFor=Date.now()-(room.lastChangeAt||0);
      const delay=room.syncDead?30000:document.hidden?10000:room.syncFails?Math.min(8000,1500*room.syncFails)
        :room.voice.on?700:(idleFor>20000&&!room.presenceDirty?3000:idleFor>6000?1600:800);
      room.syncTimer=setTimeout(()=>runSync(),delay);
      if(room.syncQueued){room.syncQueued=false;setTimeout(()=>syncNow(),60)}
    }
  }
}
function mergeById(local,incoming,manifestIds,pending){
  const byId=new Map(local.map(x=>[x.id,x]));
  let changed=false;
  for(const item of incoming||[]){
    const {_ts,...clean}=item;
    const prev=byId.get(clean.id);
    if(!prev||JSON.stringify(prev)!==JSON.stringify(clean)){byId.set(clean.id,clean);changed=true}
  }
  if(manifestIds){
    const keep=new Set(manifestIds);
    for(const id of [...byId.keys()]){
      if(!keep.has(id)&&!(pending&&pending[id])){byId.delete(id);changed=true}
    }
  }
  return{items:[...byId.values()],changed};
}
function applySync(d,force){
  const room=R;if(!room)return;
  if((d.strokes&&d.strokes.length)||(d.elements&&d.elements.length)||(d.chat&&d.chat.length)
    ||(d.codeDocs&&d.codeDocs.length)||(d.signals&&d.signals.length)||(d.vchunks&&d.vchunks.length))
    room.lastChangeAt=Date.now();
  room.room=d.room||room.room;room.role=d.role||room.role;
  if(d.extras){const m=new Map((room.extras||[]).map(x=>[x.id,x]));let mx=room.since.extras||0;
    d.extras.forEach(x=>{const{_ts,...c}=x;m.set(c.id,c);if(_ts>mx)mx=_ts});
    if(d.manifest&&d.manifest.extras){const keep=new Set(d.manifest.extras);[...m.keys()].forEach(k=>{if(!keep.has(k))m.delete(k)})}
    room.extras=[...m.values()];room.since.extras=mx;
    if(window.OSExtra)OSExtra.onExtras(d.extras);
    const ss=document.querySelector("#savestate");if(ss)ss.textContent="Saved ✓";
    const cd=document.querySelector("#conndot");if(cd)cd.className="conn-dot ok";
  }
  if(d.hasMore)setTimeout(()=>syncNow(),80);
  const wasEdit=room.canEdit;room.canEdit=!!d.canEdit;
  const rn=$("#rname");if(rn&&rn.textContent!==(room.room.name||""))rn.textContent=room.room.name||"Untitled board";
  if(wasEdit!==room.canEdit){const keepPanel=room.panel,keepUnread=room.unread;room.editing=false;renderRoomShell();fitBoard();room.unread=keepUnread;if(keepPanel)openPanel(keepPanel)}
  // legacy arrays first (older rooms/imports/restores)
  let legacyStrokes=[],legacyEls=[],legacyDocs=[];
  if(d.legacy){
    legacyStrokes=d.legacy.strokes||[];legacyEls=d.legacy.elements||[];legacyDocs=d.legacy.codeDocs||[];
    room.since.legacy=d.legacyAt||room.since.legacy;
  }
  const bump=(kind,items)=>{for(const it of items||[])if(it._ts>room.since[kind])room.since[kind]=it._ts};
  bump("strokes",d.strokes);bump("elements",d.elements);bump("docs",d.codeDocs);bump("chat",d.chat);
  bump("state",d.state);bump("votes",d.votes);bump("comments",d.comments);bump("hands",d.hands);bump("submissions",d.submissions);
  if(d.state&&d.state.length){const st=d.state.map(({_ts,...x})=>x).find(x=>x.id==="main");
    if(st)room.roomState=st}
  if(d.votes&&d.votes.length){
    const vm=new Map((room.votes||[]).map(v=>[v.id,v]));
    d.votes.forEach(v=>{const{_ts,...clean}=v;vm.set(clean.id,clean)});
    if(d.manifest&&d.manifest.votes){const keep=new Set(d.manifest.votes);
      [...vm.keys()].forEach(id=>{if(!keep.has(id))vm.delete(id)})}
    room.votes=[...vm.values()];
  }
  // strokes: draw only genuinely new ones; full redraw only on deletions
  const prevStrokeIds=new Set(room.board.strokes.map(s=>s.id));
  const sm=mergeById(room.board.strokes,[...legacyStrokes,...(d.strokes||[])],
    d.manifest&&d.manifest.strokes,room.pending);
  if(sm.changed||force){
    const deleted=[...prevStrokeIds].some(id=>!sm.items.some(s=>s.id===id));
    room.board.strokes=sm.items;
    if(deleted||force)redrawStrokes();
    else{
      const ctx=$("#strokes")&&$("#strokes").getContext("2d");
      if(ctx)sm.items.filter(s=>!prevStrokeIds.has(s.id)).forEach(s=>drawStroke(ctx,s));
    }
  }
  // elements: don't clobber the one being dragged/edited
  const incomingEls=[...(d.elements||[])].filter(el=>
    !(room.dragging&&room.dragging.id===el.id)&&!(room.editing&&room.selected===el.id));
  const em=mergeById(room.board.elements,[...legacyEls,...incomingEls],
    d.manifest&&d.manifest.elements,room.pending);
  if(em.changed){
    room.board.elements=em.items;
    if(room.selected&&!elById(room.selected))room.selected=null;
    if(!room.dragging&&!room.editing){renderElements();renderWires()}
  }
  // code docs: don't overwrite text being typed
  const typing=document.activeElement&&document.activeElement.id==="code-area";
  const dm=mergeById(room.board.codeDocs,[...legacyDocs,...(d.codeDocs||[])],
    d.manifest&&d.manifest.docs,null);
  if(dm.changed){
    if(typing){
      const cur=room.board.codeDocs.find(x=>x.id===room.codeDocId);
      room.board.codeDocs=dm.items.map(x=>x.id===room.codeDocId&&cur?cur:x);
      const st=$("#code-status");if(st)st.textContent="Teammate edited — your typing is kept, saves on pause";
    }else{
      room.board.codeDocs=dm.items;
      if(room.panel==="code")renderCodePanel($("#panelhost"));
    }
  }
  // chat
  const newMsgs=(d.chat||[]).filter(m=>!room.chat.some(x=>x.id===m.id));
  if(newMsgs.length){
    room.chat.push(...newMsgs.map(({_ts,...m})=>m));
    room.chat.sort((a,z)=>(a.at||0)-(z.at||0));
    if(room.panel==="chat")renderChatMsgs();
    else{room.unread+=newMsgs.filter(m=>m.clientId!==clientId).length;updateChatBadge()}
  }
  // presence + voice
  const peerSig=JSON.stringify((d.peers||[]).map(p=>[p.clientId,p.name,p.x,p.y,p.voice,p.muted,p.speaking,p.relay,p.laser&&p.laser.at]));
  if(peerSig!==room._peerSig){
    room._peerSig=peerSig;room.peers=d.peers||[];renderPresence();
    if(room.panel==="voice")renderVoiceList();
    if(room.panel==="code")renderCodeTabs();
  }
  if(window.OSPro)OSPro.onSync(d);
  if(room.voice.on){
    syncVoicePeers();
    if(d.signals&&d.signals.length)handleVoiceSignals(d.signals);
    if(d.vchunks&&d.vchunks.length)playRelayChunks(d.vchunks);
  }
}
async function pollRoom(force){return syncNow(force)}

/* ---------------- Voice (WebRTC mesh) ---------------- */
function renderVoicePanel(host){
  const v=R.voice;
  panelShell(host,"side-panel","Voice 🎙️",
    '<p class="muted small">Talk while you sketch. Voice stays on when you close this panel.</p>'
    +(v.on
      ?'<div class="row"><button class="btn '+(v.muted?"primary":"")+'" id="v-mute">'+(v.muted?"🔇 Unmute":"🎙️ Mute")+"</button>"
       +'<button class="btn danger" id="v-leave">Leave voice</button></div>'
       +(v.needTap?'<button class="btn primary" id="v-taphear" style="width:100%;padding:13px;margin-top:10px">🔊 Tap to enable sound</button>':"")
       +'<label class="lbl">Your mic level '+(v.muted?"(muted)":"— speak to test")+'</label>'
       +'<div class="micmeter"><div id="v-level"></div></div>'
       +'<div class="muted small" id="v-status" style="margin-top:8px"></div>'
      :'<button class="btn primary" id="v-join" style="width:100%;padding:13px">Join voice</button>'
       +'<p class="muted small">Tap Join, allow microphone, then everyone in voice can hear you.</p>')
    +'<h4 style="margin:18px 0 6px">In voice</h4><div id="v-list"></div>');
  renderVoiceList();updateVoiceStatus();
  const join=$("#v-join");if(join)join.onclick=joinVoice;
  const mute=$("#v-mute");if(mute)mute.onclick=()=>{
    v.muted=!v.muted;
    if(v.stream)v.stream.getAudioTracks().forEach(tr=>tr.enabled=!v.muted);
    R.presenceDirty=true;renderVoicePanel(host);syncNow();
  };
  const leave=$("#v-leave");if(leave)leave.onclick=()=>{leaveVoice();renderVoicePanel(host)};
  const tap=$("#v-taphear");if(tap)tap.onclick=()=>enableVoiceSound(host);
}
function voiceStatusText(){
  const v=R.voice;if(!v.on)return "";
  const peers=R.peers.filter(p=>p.voice&&p.clientId!==clientId);
  if(!peers.length)return "Waiting for others — ask a friend to tap Voice → Join voice.";
  return peers.map(p=>{
    const st=v.status[p.clientId]||"connecting";
    const hearing=v.lastHearAt&&Date.now()-v.lastHearAt[p.clientId]<4000;
    const relayHearing=v.relayHearAt&&Date.now()-v.relayHearAt[p.clientId]<4000;
    const label=hearing?"🟢 connected · hearing them"
      :relayHearing?"🟢 backup relay voice · hearing them"
      :st==="connected"?"🟢 connected · waiting for their voice"
      :(v.relayOn?"🟡 connecting direct… backup relay voice on"
      :st==="failed"?"🔴 direct failed — backup relay starting":"🟡 connecting…");
    return esc(p.name||"Guest")+": "+label;
  }).join("<br>")
  +(v.needTap?'<br><b>🔊 Sound blocked by browser — tap "Tap to enable sound" above.</b>':"");
}
function updateVoiceStatus(){
  const el=$("#v-status");if(el)el.innerHTML=voiceStatusText();
}
function renderVoiceList(){
  const host=$("#v-list");if(!host||!R)return;
  const v=R.voice;
  const inVoice=R.peers.filter(p=>p.voice);
  const me=v.on?[{clientId,name:myName+" (you)",color:myColor,muted:v.muted,speaking:v.speaking}]:[];
  const all=[...me,...inVoice.filter(p=>p.clientId!==clientId)];
  host.innerHTML=all.length?all.map(p=>{
    const st=p.clientId===clientId?"":(v.status[p.clientId]||"connecting");
    return '<div class="member">'+avatarHTML(p.name,p.color,p.speaking?"speaking":"")
    +'<div style="flex:1"><b>'+esc(p.name||"Guest")+"</b>"
    +(st?'<div class="muted small">'+(st==="connected"?"🟢 connected":st==="failed"?"🔴 connection failed":"🟡 connecting…")+"</div>":"")
    +"</div><span>"+(p.muted?"🔇":"🎙️")+"</span>"
    +(st==="failed"?'<button class="btn small" data-vretry="'+esc(p.clientId)+'">Reconnect</button>':"")
    +"</div>"}).join("")
    :'<div class="empty">Nobody in voice yet.</div>';
  host.querySelectorAll("[data-vretry]").forEach(b=>b.onclick=()=>retryVoicePeer(b.dataset.vretry));
  updateVoiceStatus();
}
const DEFAULT_ICE=[
  {urls:"stun:stun.l.google.com:19302"},
  {urls:"stun:stun1.l.google.com:19302"},
  {urls:"stun:stun.cloudflare.com:3478"},
  {urls:"turn:openrelay.metered.ca:80",username:"openrelayproject",credential:"openrelayproject"},
  {urls:"turn:openrelay.metered.ca:443",username:"openrelayproject",credential:"openrelayproject"},
  {urls:"turn:openrelay.metered.ca:443?transport=tcp",username:"openrelayproject",credential:"openrelayproject"},
  {urls:"turns:openrelay.metered.ca:443?transport=tcp",username:"openrelayproject",credential:"openrelayproject"}];
async function joinVoice(){if(R&&R.voice&&(R.voice.on||R.voice.joining))return;if(R)R.voice.joining=true;try{return await joinVoiceInner()}finally{if(R)R.voice.joining=false}}
async function joinVoiceInner(){
  const v=R.voice;
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){
    toast("Voice needs a microphone — this browser does not support it.","err");return;
  }
  /* fetch TURN/STUN config (env-overridable on server); defaults if offline */
  try{const d=await api("iceConfig",{});
    if(d.iceServers&&d.iceServers.length)v.iceServers=d.iceServers;
  }catch(e){v.iceServers=DEFAULT_ICE}
  if(!v.iceServers)v.iceServers=DEFAULT_ICE;
  try{
    v.stream=await navigator.mediaDevices.getUserMedia({audio:{
      echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}});
  }catch(e){
    try{v.stream=await navigator.mediaDevices.getUserMedia({audio:true})}
    catch(e2){
      toast("Microphone blocked or missing. Allow mic access in your browser, then tap Join voice again.","err");return;
    }
  }
  v.on=true;v.muted=false;v.status={};v.seenAt={};v.firstSeenAt={};
  v.lastHearAt={};v.relayHearAt={};v.heardBytes={};v.connectedAt={};
  v.needTap=false;v.relayOn=false;v.relayWant=false;v.chunkAfter=Date.now();v.chunkSeq=0;
  const fab=$("#fab-voice");if(fab)fab.classList.add("on");
  startSpeakingMeter();startVoiceStats();
  R.presenceDirty=true;await syncNow();syncVoicePeers();
  if(R.panel==="voice")renderVoicePanel($("#panelhost"));
  toast("You're in voice 🎙️","ok");
}
function enableVoiceSound(host){
  const v=R.voice;
  if(v.audioCtx&&v.audioCtx.state==="suspended")v.audioCtx.resume().catch(()=>{});
  let allOk=true;
  Object.values(v.audios).forEach(a=>{
    a.muted=false;a.volume=1;
    a.play().catch(()=>{allOk=false});
  });
  v.needTap=false;
  if(R.panel==="voice")renderVoicePanel(host||$("#panelhost"));
  toast(allOk?"Sound on 🔊":"Tap again if you still cannot hear.","ok");
}
function leaveVoice(silent){
  const v=R&&R.voice;if(!v)return;
  Object.values(v.pcs).forEach(pc=>{try{pc.close()}catch(e){}});
  Object.values(v.audios).forEach(a=>{a.srcObject=null;a.remove()});
  v.pcs={};v.audios={};v.status={};
  stopRelayCapture();v.relayOn=false;v.relayWant=false;v.needTap=false;
  if(v.stream)v.stream.getTracks().forEach(tr=>tr.stop());
  v.stream=null;v.on=false;v.speaking=false;v.level=0;
  if(v.meterTimer)clearInterval(v.meterTimer);
  if(v.statsTimer)clearInterval(v.statsTimer);
  if(v.audioCtx){v.audioCtx.close().catch(()=>{});v.audioCtx=null}
  const fab=$("#fab-voice");if(fab)fab.classList.remove("on");
  if(R)R.presenceDirty=true;
  if(!silent){syncNow();toast("Left voice.")}
}
function startSpeakingMeter(){
  const v=R.voice;
  try{
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    const ctx=new AC();v.audioCtx=ctx;
    if(ctx.state==="suspended")ctx.resume().catch(()=>{});
    const src=ctx.createMediaStreamSource(v.stream),an=ctx.createAnalyser();
    v.micSource=src;
    an.fftSize=512;src.connect(an);
    const data=new Uint8Array(an.frequencyBinCount);
    v.meterTimer=setInterval(()=>{
      an.getByteTimeDomainData(data);
      let sum=0;for(let i=0;i<data.length;i++){const d=(data[i]-128)/128;sum+=d*d}
      v.level=Math.min(1,Math.sqrt(sum/data.length)*4);
      const bar=$("#v-level");if(bar)bar.style.width=Math.round(v.level*100)+"%";
      const speaking=!v.muted&&v.level>0.16;
      if(speaking!==v.speaking){v.speaking=speaking;R.presenceDirty=true;renderPresence();
        if(R.panel==="voice")renderVoiceList()}
    },160);
  }catch(e){/* meter optional */}
}
function setVoiceStatus(peerId,st){
  const v=R.voice;
  if(v.status[peerId]!==st){v.status[peerId]=st;
    if(R.panel==="voice")renderVoiceList();updateVoiceStatus()}
}
function voicePC(peerId){
  const v=R.voice;
  if(v.pcs[peerId])return v.pcs[peerId];
  const pc=new RTCPeerConnection({iceServers:v.iceServers||DEFAULT_ICE,iceCandidatePoolSize:4});
  pc._iceQueue=[];pc._makingOffer=false;pc._restarts=0;
  v.pcs[peerId]=pc;setVoiceStatus(peerId,"connecting");
  if(v.stream)v.stream.getTracks().forEach(tr=>pc.addTrack(tr,v.stream));
  pc.onicecandidate=e=>{if(e.candidate)sendSignal(peerId,"ice",e.candidate.toJSON?e.candidate.toJSON():e.candidate)};
  pc.ontrack=e=>{
    let a=v.audios[peerId];
    if(!a){a=document.createElement("audio");a.autoplay=true;a.playsInline=true;
      a.setAttribute("playsinline","");a.muted=false;a.volume=1;
      a.style.cssText="position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
      document.body.appendChild(a);v.audios[peerId]=a}
    a.srcObject=(e.streams&&e.streams[0])||new MediaStream([e.track]);
    a.muted=false;a.volume=1;
    const play=()=>{const p=a.play();if(p)p.catch(()=>{
      /* autoplay blocked (common on iOS): surface a tap button, never silent-fail */
      if(!v.needTap){v.needTap=true;
        toast("🔊 Tap Voice → Tap to enable sound","err");
        if(R.panel==="voice")renderVoicePanel($("#panelhost"))}
    })};
    play();setTimeout(play,400);setTimeout(play,1200);
    e.track.onunmute=play;
  };
  const markConnected=()=>{
    if(v.status[peerId]!=="connected"){
      v.connectedAt[peerId]=Date.now();setVoiceStatus(peerId,"connected");
    }
  };
  pc.onconnectionstatechange=()=>{
    const st=pc.connectionState;
    if(st==="connected")markConnected();
    else if(st==="failed"){setVoiceStatus(peerId,"failed");scheduleIceRestart(peerId)}
    else if(st==="disconnected"){setVoiceStatus(peerId,"connecting");scheduleIceRestart(peerId,5000)}
  };
  pc.oniceconnectionstatechange=()=>{
    if(pc.iceConnectionState==="connected"||pc.iceConnectionState==="completed")markConnected();
    if(pc.iceConnectionState==="failed"){setVoiceStatus(peerId,"failed");scheduleIceRestart(peerId)}
  };
  return pc;
}
function retryVoicePeer(peerId){
  const v=R.voice;
  if(v.pcs[peerId]){try{v.pcs[peerId].close()}catch(e){}delete v.pcs[peerId]}
  delete v.status[peerId];
  makeVoiceOffer(peerId,true);
  if(R.panel==="voice")renderVoiceList();
}
function scheduleIceRestart(peerId,delay){
  const v=R.voice;const pc=v.pcs[peerId];if(!pc||pc._restartTimer)return;
  if(pc._restarts>=3)return; /* relay fallback takes over */
  pc._restartTimer=setTimeout(()=>{
    pc._restartTimer=null;
    if(!v.on||v.pcs[peerId]!==pc)return;
    if(pc.connectionState==="connected")return;
    pc._restarts++;
    try{pc.restartIce()}catch(e){}
    makeVoiceOffer(peerId,true,true);
  },delay||1500);
}
async function makeVoiceOffer(peerId,force,iceRestart){
  const v=R.voice;if(!v.on)return;
  const pc=voicePC(peerId);
  if(pc._makingOffer||(!force&&pc.signalingState!=="stable"))return;
  try{
    pc._makingOffer=true;
    const offer=await pc.createOffer({offerToReceiveAudio:true,iceRestart:!!iceRestart});
    await pc.setLocalDescription(offer);
    await sendSignal(peerId,"offer",{type:pc.localDescription.type,sdp:pc.localDescription.sdp});
  }catch(e){setVoiceStatus(peerId,"failed")}
  finally{pc._makingOffer=false}
}
async function sendSignal(to,type,payload){
  try{await api("voiceSignal",{code:R.code,from:clientId,to,type,payload:JSON.stringify(payload)})}catch(e){}
}
function syncVoicePeers(){
  const v=R.voice;if(!v.on)return;
  const peers=R.peers.filter(p=>p.voice&&p.clientId!==clientId);
  const nowMs=Date.now();
  for(const p of peers){
    v.seenAt[p.clientId]=nowMs;
    if(!v.firstSeenAt[p.clientId])v.firstSeenAt[p.clientId]=nowMs;
    if(!v.pcs[p.clientId]&&clientId<p.clientId)makeVoiceOffer(p.clientId);
    else if(!v.pcs[p.clientId]&&nowMs-(v._waitSince&&v._waitSince[p.clientId]||nowMs)>6000){
      /* initiator never called (their tab asleep?) — call them ourselves */
      makeVoiceOffer(p.clientId);
    }
    if(!v.pcs[p.clientId]){(v._waitSince=v._waitSince||{})[p.clientId]=v._waitSince[p.clientId]||nowMs}
  }
  /* grace period: presence flicker must not kill a live call */
  Object.keys(v.pcs).forEach(id=>{
    if(!peers.some(p=>p.clientId===id)&&nowMs-(v.seenAt[id]||0)>20000){
      try{v.pcs[id].close()}catch(e){}delete v.pcs[id];delete v.status[id];
      delete v.firstSeenAt[id];
      if(v.audios[id]){v.audios[id].remove();delete v.audios[id]}
    }
  });
  updateRelayMode(peers);
}
/* ---- Hearing diagnostics + backup relay voice ----
   If WebRTC audio is not actually arriving (NAT/TURN failure, one-way
   audio), fall back to short PCM chunks relayed through the server so
   people can always hear each other. Stops automatically once direct
   audio is flowing. */
function startVoiceStats(){
  const v=R.voice;
  if(v.statsTimer)clearInterval(v.statsTimer);
  v.statsTimer=setInterval(async()=>{
    if(!R||!v.on)return;
    for(const [peerId,pc] of Object.entries(v.pcs)){
      try{
        const rep=await pc.getStats();let inbound=null;
        rep.forEach(r=>{if(r.type==="inbound-rtp"&&r.kind==="audio")inbound=r});
        if(inbound){
          const prev=v.heardBytes[peerId]||0;
          if(inbound.bytesReceived>prev+200){
            v.lastHearAt[peerId]=Date.now();
            if(R.panel==="voice")updateVoiceStatus();
          }
          v.heardBytes[peerId]=inbound.bytesReceived;
        }
      }catch(e){}
    }
    updateRelayMode(R.peers.filter(p=>p.voice&&p.clientId!==clientId));
  },2000);
}
function peerNeedsRelay(p){
  const v=R.voice,nowMs=Date.now();
  const st=v.status[p.clientId];
  const first=v.firstSeenAt[p.clientId]||nowMs;
  if(st!=="connected")return nowMs-first>7000;
  /* connected but never actually heard them (one-way audio) */
  if(!p.muted&&!v.lastHearAt[p.clientId]&&v.connectedAt[p.clientId]
     &&nowMs-v.connectedAt[p.clientId]>9000)return true;
  return false;
}
function updateRelayMode(peers){
  const v=R.voice;if(!v.on)return;
  peers=peers||[];
  const want=peers.some(peerNeedsRelay);
  if(want!==!!v.relayWant){v.relayWant=want;R.presenceDirty=true;syncNow()}
  const shouldSend=want||peers.some(p=>p.relay);
  if(shouldSend&&!v.relayOn)startRelayCapture();
  else if(!shouldSend&&v.relayOn)stopRelayCapture();
  if(R.panel==="voice")updateVoiceStatus();
}
function startRelayCapture(){
  const v=R.voice;
  if(v.relayOn||!v.stream)return;
  try{
    if(!v.audioCtx||!v.micSource)startSpeakingMeter();
    const ctx=v.audioCtx;if(!ctx||!v.micSource)return;
    if(ctx.state==="suspended")ctx.resume().catch(()=>{});
    const proc=ctx.createScriptProcessor(4096,1,1);
    v.relayProc=proc;v.relayBuf=[];v.relayBufLen=0;v.relaySending=0;
    const ratio=Math.max(1,Math.round(ctx.sampleRate/12000));
    proc.onaudioprocess=e=>{
      if(!v.on||v.muted)return;
      const input=e.inputBuffer.getChannelData(0);
      const outLen=Math.floor(input.length/ratio);
      const out=new Float32Array(outLen);
      for(let i=0;i<outLen;i++){
        let sum=0;for(let j=0;j<ratio;j++)sum+=input[i*ratio+j]||0;
        out[i]=sum/ratio;
      }
      v.relayBuf.push(out);v.relayBufLen+=outLen;
      if(v.relayBufLen>=15000)flushRelayChunk();
    };
    v.micSource.connect(proc);
    const muteGain=ctx.createGain();muteGain.gain.value=0;
    proc.connect(muteGain);muteGain.connect(ctx.destination);
    v.relayOn=true;
    toast("Backup relay voice on — direct connection is struggling.","ok");
  }catch(e){/* relay optional */}
}
function stopRelayCapture(){
  const v=R&&R.voice;if(!v)return;
  if(v.relayProc){try{v.relayProc.disconnect()}catch(e){}v.relayProc=null}
  v.relayBuf=[];v.relayBufLen=0;v.relayOn=false;
}
function flushRelayChunk(){
  const v=R.voice;
  const total=v.relayBufLen;if(!total)return;
  const pcm=new Int16Array(total);let off=0;
  for(const part of v.relayBuf){
    for(let i=0;i<part.length;i++){
      const s=Math.max(-1,Math.min(1,part[i]));
      pcm[off++]=s<0?s*32768:s*32767;
    }
  }
  v.relayBuf=[];v.relayBufLen=0;
  if(v.relaySending>=2)return; /* drop rather than build up delay */
  const bytes=new Uint8Array(pcm.buffer);let bin="";
  for(let i=0;i<bytes.length;i+=8192)
    bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+8192));
  v.relaySending++;
  api("voiceChunk",{code:R.code,from:clientId,seq:++v.chunkSeq,data:btoa(bin)})
    .catch(()=>{}).finally(()=>{v.relaySending--});
}
function playRelayChunks(chunks){
  const v=R.voice;if(!v.on)return;
  for(const ch of chunks){
    if(ch.at&&ch.at>v.chunkAfter)v.chunkAfter=ch.at;
    if(!ch.data||ch.from===clientId)continue;
    /* skip relay copy when direct audio from them is already flowing */
    if(v.lastHearAt[ch.from]&&Date.now()-v.lastHearAt[ch.from]<3000)continue;
    try{
      if(!v.audioCtx)startSpeakingMeter();
      const ctx=v.audioCtx;if(!ctx)continue;
      if(ctx.state==="suspended"){
        ctx.resume().catch(()=>{
          if(!v.needTap){v.needTap=true;
            if(R.panel==="voice")renderVoicePanel($("#panelhost"))}
        });
      }
      const bin=atob(ch.data);
      const bytes=new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
      const pcm=new Int16Array(bytes.buffer,0,Math.floor(bytes.length/2));
      const buf=ctx.createBuffer(1,pcm.length,12000);
      const chData=buf.getChannelData(0);
      for(let i=0;i<pcm.length;i++)chData[i]=pcm[i]/32768;
      const src=ctx.createBufferSource();src.buffer=buf;
      const gain=ctx.createGain();gain.gain.value=1.4;
      src.connect(gain);gain.connect(ctx.destination);
      v.relayPlayAt=v.relayPlayAt||{};
      const nowT=ctx.currentTime;
      let startAt=Math.max(nowT+0.06,v.relayPlayAt[ch.from]||0);
      if(startAt>nowT+1.6)startAt=nowT+0.06; /* fell behind: resync */
      src.start(startAt);
      v.relayPlayAt[ch.from]=startAt+buf.duration;
      v.relayHearAt[ch.from]=Date.now();
      if(R.panel==="voice")updateVoiceStatus();
    }catch(e){}
  }
}
async function handleVoiceSignals(signals){
  const v=R.voice;if(!v.on)return;
  for(const s of signals||[]){
    if(s.at&&s.at>v.after)v.after=s.at;
    let payload;try{payload=typeof s.payload==="string"?JSON.parse(s.payload):s.payload}catch(e){continue}
    if(!payload)continue;
    v.seenAt[s.from]=Date.now();
    const pc=voicePC(s.from);
    try{
      if(s.type==="offer"){
        const collision=pc._makingOffer||pc.signalingState!=="stable";
        if(collision){
          if(clientId<s.from)continue; /* polite peer: our offer wins, ignore theirs */
          await pc.setLocalDescription({type:"rollback"}).catch(()=>{});
        }
        await pc.setRemoteDescription(payload);
        for(const c of pc._iceQueue.splice(0))await pc.addIceCandidate(c).catch(()=>{});
        const ans=await pc.createAnswer();
        await pc.setLocalDescription(ans);
        await sendSignal(s.from,"answer",{type:pc.localDescription.type,sdp:pc.localDescription.sdp});
      }else if(s.type==="answer"){
        if(pc.signalingState==="have-local-offer"){
          await pc.setRemoteDescription(payload);
          for(const c of pc._iceQueue.splice(0))await pc.addIceCandidate(c).catch(()=>{});
        }
      }else if(s.type==="ice"){
        if(pc.remoteDescription)await pc.addIceCandidate(payload).catch(()=>{});
        else pc._iceQueue.push(payload);
      }
    }catch(e){setVoiceStatus(s.from,"connecting")}
  }
}
async function pollVoiceSignals(){
  if(!R||!R.voice.on)return;
  try{
    const d=await api("voicePoll",{code:R.code,clientId,after:R.voice.after});
    if(d.signals&&d.signals.length)handleVoiceSignals(d.signals);
  }catch(e){/* sync loop also delivers signals */}
}
/* ---------------- Code canvas ---------------- */
const CODE_TEMPLATES={
  javascript:{label:"JavaScript",ext:"js",content:"// Hello ONESKETCH\nconsole.log('Hello, world!');\n"},
  python:{label:"Python",ext:"py",content:"# Hello ONESKETCH\nprint('Hello, world!')\n"},
  html:{label:"HTML",ext:"html",content:"<!doctype html>\n<html>\n<body>\n  <h1>Hello ONESKETCH</h1>\n  <p>Edit me, then tap Preview.</p>\n</body>\n</html>\n"},
  markdown:{label:"Markdown",ext:"md",content:"# Hello ONESKETCH\n\nWrite **bold**, *italic* and lists:\n\n- One\n- Two\n"},
  css:{label:"CSS",ext:"css",content:"body {\n  font-family: system-ui, sans-serif;\n}\n"},
  text:{label:"Text",ext:"txt",content:"Hello ONESKETCH\n"}
};
function codeDoc(){return R.board.codeDocs.find(d=>d.id===R.codeDocId)||R.board.codeDocs[0]||null}
function renderCodePanel(host){
  if(!host)return;
  if(!R.codeDocId&&R.board.codeDocs.length)R.codeDocId=R.board.codeDocs[0].id;
  panelShell(host,"side-panel","Code canvas &lt;/&gt;",
    '<div class="code-tabs" id="code-tabs"></div>'
    +'<div class="row"><input class="field" id="code-newname" style="flex:2;min-width:130px" maxlength="50" placeholder="New file name">'
    +'<select class="field" id="code-newlang" style="flex:1;min-width:110px">'
    +Object.entries(CODE_TEMPLATES).map(([k,t])=>'<option value="'+k+'">'+t.label+"</option>").join("")+"</select>"
    +'<button class="btn primary small" id="code-create">+ File</button></div>'
    +'<div id="code-body" style="display:flex;flex-direction:column;flex:1;min-height:0;margin-top:10px"></div>');
  renderCodeTabs();renderCodeBody();
  $("#code-create").onclick=async()=>{
    const lang=$("#code-newlang").value,t=CODE_TEMPLATES[lang];
    const name=$("#code-newname").value.trim()||("file."+t.ext);
    try{const d=await api("codeCreate",{code:R.code,name,lang,content:t.content});
      if(d.doc){R.board.codeDocs.push(d.doc);R.codeDocId=d.doc.id}
      renderCodePanel(host)}catch(e){toast(e.message,"err")}};
}
function renderCodeTabs(){
  const host=$("#code-tabs");if(!host||!R)return;
  host.innerHTML=R.board.codeDocs.length?R.board.codeDocs.map(d=>{
    const editors=R.peers.filter(p=>p.codeDocId===d.id&&p.clientId!==clientId);
    return '<button class="code-tab'+(d.id===R.codeDocId?" active":"")+'" data-doc="'+esc(d.id)+'">'+esc(d.name)
      +(editors.length?'<span class="dot" style="background:'+esc(editors[0].color||"#e8912d")+'" title="'+esc(editors.map(e=>e.name).join(", "))+' editing"></span>':"")
      +"</button>"}).join("")
    :'<span class="muted small">No files yet — create one below.</span>';
  host.querySelectorAll("[data-doc]").forEach(b=>b.onclick=()=>{
    R.codeDocId=b.dataset.doc;heartbeat();renderCodeTabs();renderCodeBody()});
}
function renderCodeBody(){
  const host=$("#code-body");if(!host||!R)return;
  const doc=codeDoc();
  if(!doc){host.innerHTML='<div class="empty">Create a file to start coding together.</div>';return}
  R.codeDocId=doc.id;
  const lines=(doc.content||"").split("\n").length;
  host.innerHTML='<div class="row"><input class="field" id="code-name" style="flex:2;min-width:120px" maxlength="50" value="'+esc(doc.name)+'">'
    +'<select class="field" id="code-lang" style="flex:1;min-width:105px">'
    +Object.entries(CODE_TEMPLATES).map(([k,t])=>'<option value="'+k+'"'+(doc.lang===k?" selected":"")+">"+t.label+"</option>").join("")+"</select></div>"
    +'<div class="code-edit" style="margin-top:8px"><div class="code-lines" id="code-lines">'
    +Array.from({length:lines},(_,i)=>i+1).join("<br>")+"</div>"
    +'<textarea class="code-area" id="code-area" spellcheck="false" aria-label="Code editor">'+esc(doc.content||"")+"</textarea></div>"
    +'<div class="muted small" id="code-status" style="margin-top:5px">Saved · by '+esc(doc.updatedBy||"")+"</div>"
    +'<div class="toolgrid">'
    +(doc.lang==="javascript"?'<button class="tool" id="code-run">▶ Run</button>':"")
    +((doc.lang!=="javascript"&&doc.lang!=="html"&&doc.lang!=="markdown")?'<span class="muted small" style="align-self:center">Run/Preview: JavaScript, HTML, Markdown</span>':"")
    +((doc.lang==="html"||doc.lang==="markdown")?'<button class="tool" id="code-preview">👁 Preview</button>':"")
    +'<button class="tool" id="code-copy">⧉ Copy</button><button class="tool" id="code-dl">⬇ Download</button>'
    +'<button class="tool" id="code-pin">📌 Pin to board</button>'
    +'<button class="tool" id="code-del">🗑 Delete</button></div>'
    +'<div id="code-out"></div>';
  const area=$("#code-area"),status=$("#code-status");
  let saveTimer=null;
  const scheduleSave=()=>{
    status.textContent="Typing…";
    clearTimeout(saveTimer);
    const snap={content:area.value,name:($("#code-name")?$("#code-name").value.trim():"")||doc.name,lang:$("#code-lang")?$("#code-lang").value:doc.lang};
    saveTimer=setTimeout(async()=>{
      try{
        const d=await api("codeSave",{code:R.code,id:doc.id,content:snap.content,
          name:snap.name,lang:snap.lang,baseUpdatedAt:doc.updatedAt});
        if(d.doc)Object.assign(doc,d.doc);
        R.codeDirty=false;status.textContent=d.conflict?"Saved (a teammate edited too — latest kept)":"Saved ✓";
        renderCodeTabs();
      }catch(e){status.textContent="Save failed: "+e.message}
    },800);
  };
  area.oninput=()=>{R.codeDirty=true;
    const n=area.value.split("\n").length;
    $("#code-lines").innerHTML=Array.from({length:n},(_,i)=>i+1).join("<br>");
    scheduleSave();
  };
  area.onscroll=()=>{$("#code-lines").scrollTop=area.scrollTop};
  area.onkeydown=e=>{
    if(e.key==="Tab"){e.preventDefault();
      const s=area.selectionStart;area.setRangeText("  ",s,area.selectionEnd,"end");area.oninput()}
  };
  $("#code-name").onchange=scheduleSave;
  $("#code-lang").onchange=()=>{scheduleSave();setTimeout(()=>renderCodeBody(),900)};
  const run=$("#code-run");if(run)run.onclick=()=>{
    const out=$("#code-out");out.innerHTML='<div class="output">Running…</div>';
    const frame=document.createElement("iframe");frame.setAttribute("sandbox","allow-scripts");
    frame.style.display="none";document.body.appendChild(frame);
    const logs=[];let done=false;
    const finish=()=>{if(done)return;done=true;window.removeEventListener("message",onMsg);frame.remove();
      out.innerHTML='<div class="output">'+esc(logs.join("\n")||"(no output — use console.log)")+"</div>"};
    const onMsg=e=>{if(e.source!==frame.contentWindow)return;const d=e.data||{};
      if(d.t==="log")logs.push(d.v);if(d.t==="done")finish()};
    window.addEventListener("message",onMsg);
    setTimeout(()=>{if(!done){logs.push("⏱ Stopped after 2 seconds (possible infinite loop).");finish()}},2000);
    frame.srcdoc="<script>const send=(t,v)=>parent.postMessage({t,v},'*');"
      +"console.log=(...a)=>send('log',a.map(x=>typeof x==='object'?JSON.stringify(x):String(x)).join(' '));"
      +"console.error=(...a)=>send('log','Error: '+a.join(' '));console.warn=(...a)=>send('log','Warn: '+a.join(' '));"
      +"try{"+area.value.replace(/<\/script/gi,"<\\/script")+"}catch(e){send('log','❌ '+e.message)}send('done');<\/script>";
  };
  const prev=$("#code-preview");if(prev)prev.onclick=()=>{
    const out=$("#code-out");
    if(doc.lang==="html")out.innerHTML='<iframe class="preview-frame" sandbox="allow-scripts" title="HTML preview"></iframe>';
    if(doc.lang==="html")out.querySelector("iframe").srcdoc=area.value;
    else out.innerHTML='<div class="md-preview">'+renderMarkdown(area.value)+"</div>";
  };
  $("#code-copy").onclick=()=>copyText(area.value,"Code copied");
  $("#code-dl").onclick=()=>downloadBlob(new Blob([area.value],{type:"text/plain"}),doc.name);
  $("#code-pin").onclick=async()=>{
    const el={id:uid(),type:"codeblock",x:560,y:330,w:460,h:260,text:area.value.slice(0,4000),color:"#2c2a4a",lang:doc.lang};
    R.board.elements.push(el);R.selected=el.id;renderElements();saveElement(el);
    openPanel(null);toast("Pinned to board 📌","ok");
  };
  $("#code-del").onclick=async()=>{
    if(!confirm("Delete file "+doc.name+"?"))return;
    try{await api("codeDelete",{code:R.code,id:doc.id});
      R.board.codeDocs=R.board.codeDocs.filter(d=>d.id!==doc.id);R.codeDocId=null;
      renderCodePanel($("#panelhost"))}catch(e){toast(e.message,"err")}};
}
function renderMarkdown(src){
  const lines=String(src||"").split("\n");let html="",inList=false,inCode=false,codeBuf=[];
  const inline=s=>esc(s)
    .replace(/`([^`]+)`/g,"<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g,"<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g,"<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  for(const line of lines){
    if(line.trim().startsWith("```")){
      if(inCode){html+="<pre>"+esc(codeBuf.join("\n"))+"</pre>";codeBuf=[];inCode=false}else inCode=true;
      continue;
    }
    if(inCode){codeBuf.push(line);continue}
    const h=line.match(/^(#{1,4})\s+(.*)/);
    const li=line.match(/^\s*[-*]\s+(.*)/);
    if(li){if(!inList){html+="<ul>";inList=true}html+="<li>"+inline(li[1])+"</li>";continue}
    if(inList){html+="</ul>";inList=false}
    if(h)html+="<h"+h[1].length+">"+inline(h[2])+"</h"+h[1].length+">";
    else if(line.trim())html+="<p>"+inline(line)+"</p>";
  }
  if(inList)html+="</ul>";
  if(inCode)html+="<pre>"+esc(codeBuf.join("\n"))+"</pre>";
  return html||"<p class='muted'>Nothing to preview.</p>";
}
/* ---------------- Router ---------------- */
let authParamHandled=false;
function handleAuthParam(){
  if(authParamHandled)return;authParamHandled=true;
  const q=new URLSearchParams(location.search);const a=q.get("auth");if(!a)return;
  history.replaceState(null,"",location.pathname+location.hash);
  if(a==="google-ok"){userChecked=false;ensureUser(true).then(()=>toast("Welcome"+(user?", "+user.name:"")+"! Logged in with Google.","ok"))}
  else if(a==="google-pending")toast("Google login setup is finishing — email login and guest work now.","err");
  else if(a==="error")toast("Google login did not complete. Please try again.","err");
}
async function route(){
  handleAuthParam();
  cleanupRoom();
  const hash=location.hash||"#/";
  const parts=hash.replace(/^#\//,"").split("/");
  try{
    if(parts[0]==="login")await viewLogin();
    else if(parts[0]==="dashboard")await viewDashboard();
    else if(parts[0]==="teams")await viewTeams();
    else if(parts[0]==="account")await viewAccount();
    else if(parts[0]==="create"){await ensureUser();
      try{await createBoardFlow()}catch(e){toast(e.message,"err");await viewHome()}}
    else if(parts[0]==="join"&&parts[1])await viewJoinWelcome(decodeURIComponent(parts[1]));
    else if(parts[0]==="room"&&parts[1]){const rc=decodeURIComponent(parts[1]);await ensureUser();
      if(isInviteArrival(rc))await viewJoinWelcome(rc);else await viewRoom(rc)}
    else if(parts[0]==="template"&&parts[1]){await ensureUser();await askGuestName();
      if(window.OSPro)await OSPro.handleTemplateRoute(decodeURIComponent(parts[1]));else await viewHome()}
    else if(parts[0]==="pricing"){await ensureUser();
      $("#app").innerHTML=topbar()+'<main class="wrap"><div id="pricinghost"></div></main>';
      if(window.OSPro)OSPro.renderPricing($("#pricinghost"))}
    else await viewHome();
  }catch(e){
    $("#app").innerHTML='<main class="wrap"><div class="card glass center-box" style="text-align:center"><h2>Something went wrong</h2><p class="muted">'
      +esc(e.message)+'</p><a class="btn primary" href="#/">Back home</a></div></main>';
  }
}
window.addEventListener("hashchange",route);
route();
