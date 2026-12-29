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
    +'<span class="tag" style="background:'+esc(p.color||"#5b7fd9")+'">'+esc(p.name||"Guest")+(p.voice?(p.muted?" 🔇":" 🎙️"):"")+"</span></div>").join("");
}
async function heartbeat(){
  if(!R)return;
  try{
    const d=await api("heartbeat",{code:R.code,clientId,name:myName,color:myColor,
      x:Math.round(R.cursor.x),y:Math.round(R.cursor.y),
      voice:!!R.voice.on,muted:!!R.voice.muted,speaking:!!R.voice.speaking,codeDocId:R.codeDocId||null});
    if(d.peers){R.peers=d.peers;renderPresence();if(R.panel==="voice")renderVoiceList();if(R.panel==="code")renderCodeTabs()}
    if(R.voice.on)syncVoicePeers();
  }catch(e){/* silent */}
}
async function pollRoom(force){
  if(!R)return;
  if(!force&&(R.drawing||R.dragging||R.editing))return;
  try{
    const d=await api("getRoom",{code:R.code});
    if(!R)return;
    const v=d.version||(d.room&&d.room.version)||0;
    if(force||(v!==R.version&&!R.dirty)){
      R.version=v;R.room=d.room||R.room;R.role=d.role||R.role;
      const wasEdit=R.canEdit;R.canEdit=!!d.canEdit;
      R.board=d.board||R.board;
      R.board.strokes=R.board.strokes||[];R.board.elements=R.board.elements||[];R.board.codeDocs=R.board.codeDocs||[];
      if(R.selected&&!elById(R.selected))R.selected=null;
      const rn=$("#rname");if(rn)rn.textContent=R.room.name||"Untitled board";
      if(wasEdit!==R.canEdit){renderRoomShell();fitBoard()}
      redrawStrokes();renderElements();renderWires();
      if(R.panel==="code"&&document.activeElement&&document.activeElement.id!=="code-area")renderCodePanel($("#panelhost"));
    }
  }catch(e){/* silent poll; join errors already surfaced */}
}

/* ---------------- Voice (WebRTC mesh) ---------------- */
function renderVoicePanel(host){
  const v=R.voice;
  panelShell(host,"side-panel","Voice 🎙️",
    '<p class="muted small">Talk while you sketch. Voice stays on when you close this panel.</p>'
    +(v.on
      ?'<div class="row"><button class="btn '+(v.muted?"primary":"")+'" id="v-mute">'+(v.muted?"🔇 Unmute":"🎙️ Mute")+"</button>"
       +'<button class="btn danger" id="v-leave">Leave voice</button></div>'
      :'<button class="btn primary" id="v-join" style="width:100%;padding:13px">Join voice</button>')
    +'<h4 style="margin:18px 0 6px">In voice</h4><div id="v-list"></div>');
  renderVoiceList();
  const join=$("#v-join");if(join)join.onclick=joinVoice;
  const mute=$("#v-mute");if(mute)mute.onclick=()=>{
    v.muted=!v.muted;
    if(v.stream)v.stream.getAudioTracks().forEach(t=>t.enabled=!v.muted);
    renderVoicePanel(host);heartbeat();
  };
  const leave=$("#v-leave");if(leave)leave.onclick=()=>{leaveVoice();renderVoicePanel(host)};
}
function renderVoiceList(){
  const host=$("#v-list");if(!host||!R)return;
  const inVoice=R.peers.filter(p=>p.voice);
  const me=R.voice.on?[{name:myName+" (you)",color:myColor,muted:R.voice.muted,speaking:R.voice.speaking}]:[];
  const all=[...me,...inVoice.filter(p=>p.clientId!==clientId)];
  host.innerHTML=all.length?all.map(p=>'<div class="member">'+avatarHTML(p.name,p.color,p.speaking?"speaking":"")
    +'<div style="flex:1"><b>'+esc(p.name||"Guest")+"</b></div><span>"+(p.muted?"🔇":"🎙️")+"</span></div>").join("")
    :'<div class="empty">Nobody in voice yet.</div>';
}
async function joinVoice(){
  const v=R.voice;
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){
    toast("Voice needs a microphone — this browser does not support it.","err");return;
  }
  try{
    v.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
  }catch(e){
    toast("Microphone blocked or missing. Allow mic access in your browser, then tap Join voice again.","err");return;
  }
  v.on=true;v.muted=false;
  const fab=$("#fab-voice");if(fab)fab.classList.add("on");
  startSpeakingMeter();
  v.pollTimer=setInterval(pollVoiceSignals,1000);R.timers.push(v.pollTimer);
  heartbeat();pollVoiceSignals();
  if(R.panel==="voice")renderVoicePanel($("#panelhost"));
  toast("You're in voice 🎙️","ok");
}
function leaveVoice(silent){
  const v=R&&R.voice;if(!v)return;
  Object.values(v.pcs).forEach(pc=>{try{pc.close()}catch(e){}});
  Object.values(v.audios).forEach(a=>{a.srcObject=null;a.remove()});
  v.pcs={};v.audios={};
  if(v.stream)v.stream.getTracks().forEach(t=>t.stop());
  v.stream=null;v.on=false;v.speaking=false;
  if(v.pollTimer)clearInterval(v.pollTimer);
  if(v.meterTimer)clearInterval(v.meterTimer);
  const fab=$("#fab-voice");if(fab)fab.classList.remove("on");
  if(!silent){heartbeat();toast("Left voice.")}
}
function startSpeakingMeter(){
  const v=R.voice;
  try{
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    const ctx=new AC(),src=ctx.createMediaStreamSource(v.stream),an=ctx.createAnalyser();
    an.fftSize=512;src.connect(an);
    const data=new Uint8Array(an.frequencyBinCount);
    v.meterTimer=setInterval(()=>{
      an.getByteTimeDomainData(data);
      let sum=0;for(let i=0;i<data.length;i++){const d=(data[i]-128)/128;sum+=d*d}
      const level=Math.sqrt(sum/data.length);
      const speaking=!v.muted&&level>0.045;
      if(speaking!==v.speaking){v.speaking=speaking;renderPresence();if(R.panel==="voice")renderVoiceList();heartbeat()}
    },220);
  }catch(e){/* meter optional */}
}
function voicePC(peerId){
  const v=R.voice;
  if(v.pcs[peerId])return v.pcs[peerId];
  const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
  v.pcs[peerId]=pc;
  v.stream.getTracks().forEach(t=>pc.addTrack(t,v.stream));
  pc.onicecandidate=e=>{if(e.candidate)sendSignal(peerId,"ice",e.candidate)};
  pc.ontrack=e=>{
    let a=v.audios[peerId];
    if(!a){a=document.createElement("audio");a.autoplay=true;a.playsInline=true;document.body.appendChild(a);v.audios[peerId]=a}
    a.srcObject=e.streams[0];
  };
  pc.onconnectionstatechange=()=>{
    if(["failed","disconnected","closed"].includes(pc.connectionState)){
      try{pc.close()}catch(e){}delete v.pcs[peerId];
      if(v.audios[peerId]){v.audios[peerId].remove();delete v.audios[peerId]}
    }
  };
  return pc;
}
async function sendSignal(to,type,payload){
  try{await api("voiceSignal",{code:R.code,from:clientId,to,type,payload:JSON.stringify(payload)})}catch(e){}
}
async function syncVoicePeers(){
  const v=R.voice;if(!v.on)return;
  const peers=R.peers.filter(p=>p.voice&&p.clientId!==clientId);
  for(const p of peers){
    if(!v.pcs[p.clientId]&&clientId<p.clientId){ /* deterministic initiator */
      try{
        const pc=voicePC(p.clientId);
        const offer=await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal(p.clientId,"offer",pc.localDescription);
      }catch(e){}
    }
  }
  Object.keys(v.pcs).forEach(id=>{
    if(!peers.some(p=>p.clientId===id)){try{v.pcs[id].close()}catch(e){}delete v.pcs[id]}
  });
}
async function pollVoiceSignals(){
  if(!R||!R.voice.on)return;
  const v=R.voice;
  try{
    const d=await api("voicePoll",{code:R.code,clientId,after:v.after});
    for(const s of (d.signals||[])){
      if(s.at&&s.at>v.after)v.after=s.at;
      if(s.id&&typeof s.id==="number"&&s.id>v.after)v.after=s.id;
      let payload;try{payload=typeof s.payload==="string"?JSON.parse(s.payload):s.payload}catch(e){continue}
      const pc=voicePC(s.from);
      try{
        if(s.type==="offer"){
          await pc.setRemoteDescription(payload);
          const ans=await pc.createAnswer();
          await pc.setLocalDescription(ans);
          sendSignal(s.from,"answer",pc.localDescription);
        }else if(s.type==="answer"){
          if(pc.signalingState!=="stable")await pc.setRemoteDescription(payload);
        }else if(s.type==="ice"){
          await pc.addIceCandidate(payload);
        }
      }catch(e){/* renegotiation races are harmless */}
    }
  }catch(e){/* silent */}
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
    saveTimer=setTimeout(async()=>{
      try{
        const d=await api("codeSave",{code:R.code,id:doc.id,content:area.value,
          name:$("#code-name").value.trim()||doc.name,lang:$("#code-lang").value,baseUpdatedAt:doc.updatedAt});
        if(d.doc)Object.assign(doc,d.doc);
        status.textContent=d.conflict?"Saved (a teammate edited too — latest kept)":"Saved ✓";
        renderCodeTabs();
      }catch(e){status.textContent="Save failed: "+e.message}
    },800);
  };
  area.oninput=()=>{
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
    const logs=[];const fake={log:(...a)=>logs.push(a.map(x=>typeof x==="object"?JSON.stringify(x):String(x)).join(" ")),
      error:(...a)=>logs.push("Error: "+a.join(" ")),warn:(...a)=>logs.push("Warn: "+a.join(" "))};
    try{new Function("console",area.value)(fake)}
    catch(e){logs.push("❌ "+e.message)}
    $("#code-out").innerHTML='<div class="output">'+esc(logs.join("\n")||"(no output — use console.log)")+"</div>";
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
    else if(parts[0]==="room"&&parts[1])await viewRoom(decodeURIComponent(parts[1]));
    else await viewHome();
  }catch(e){
    $("#app").innerHTML='<main class="wrap"><div class="card glass center-box" style="text-align:center"><h2>Something went wrong</h2><p class="muted">'
      +esc(e.message)+'</p><a class="btn primary" href="#/">Back home</a></div></main>';
  }
}
window.addEventListener("hashchange",route);
route();
