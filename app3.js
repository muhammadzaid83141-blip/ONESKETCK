function templateElements(name){
  const cx=BW/2,cy=BH/2,els=[];
  const node=(x,y,text,color)=>{const n={id:uid(),type:"node",x,y,w:220,h:86,text,color:color||"#c4e6ff"};els.push(n);return n};
  const conn=(a,b)=>els.push({id:uid(),type:"connector",x:0,y:0,w:0,h:0,fromId:a.id,toId:b.id,color:"#7a5fd0"});
  const sticky=(x,y,text,color)=>els.push({id:uid(),type:"sticky",x,y,w:220,h:190,text,color});
  const text=(x,y,t,size)=>els.push({id:uid(),type:"text",x,y,w:320,h:64,text:t,color:"#3c3663",fontSize:size||30});
  if(name==="mindmap"){
    const c=node(cx-110,cy-43,"Main idea","#e6defc");
    ["Branch 1","Branch 2","Branch 3","Branch 4"].forEach((t,i)=>{
      const a=i*Math.PI/2+Math.PI/4;
      const n=node(cx+Math.cos(a)*430-110,cy+Math.sin(a)*300-43,t);conn(c,n);
      const m=node(cx+Math.cos(a)*700-100,cy+Math.sin(a)*430-40,"Detail");conn(n,m);
    });
  }else if(name==="kanban"){
    ["To do","Doing","Done"].forEach((t,i)=>{
      text(180+i*470,90,t,34);
      sticky(180+i*470,180,"Task here",STICKY[i]);sticky(180+i*470,410,"Another task",STICKY[i]);
    });
  }else if(name==="flowchart"){
    const a={id:uid(),type:"shape",shape:"box",x:cx-130,y:70,w:260,h:110,text:"Start",color:"#c9f2d8"};els.push(a);
    const b={id:uid(),type:"shape",shape:"diamond",x:cx-140,y:290,w:280,h:190,text:"Decision?",color:"#fff3a6"};els.push(b);
    const c={id:uid(),type:"shape",shape:"box",x:cx-430,y:600,w:260,h:110,text:"Yes → do it",color:"#c4e6ff"};els.push(c);
    const d={id:uid(),type:"shape",shape:"box",x:cx+170,y:600,w:260,h:110,text:"No → rethink",color:"#ffd6e8"};els.push(d);
    els.push({id:uid(),type:"arrow",x:cx,y:185,w:0,h:100,color:"#5b7fd9"});
    els.push({id:uid(),type:"arrow",x:cx-60,y:480,w:-180,h:115,text:"Yes",color:"#5b7fd9"});
    els.push({id:uid(),type:"arrow",x:cx+60,y:480,w:180,h:115,text:"No",color:"#5b7fd9"});
  }else if(name==="swot"){
    [["Strengths",STICKY[2],140,110],["Weaknesses",STICKY[1],860,110],["Opportunities",STICKY[3],140,540],["Threats",STICKY[5],860,540]]
      .forEach(([t,c,x,y])=>{text(x,y,t,34);sticky(x,y+80,"Write here…",c);sticky(x+280,y+80,"And here…",c)});
  }else if(name==="planner"){
    ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].forEach((t,i)=>{
      text(70+i*215,80,t,30);sticky(55+i*215,165,"Plan…",STICKY[i%STICKY.length]);
    });
  }else{ /* brainstorm */
    text(cx-220,70,"Brainstorm 💡",40);
    for(let i=0;i<8;i++)sticky(120+(i%4)*370,200+Math.floor(i/4)*330,"Idea "+(i+1),STICKY[i%STICKY.length]);
  }
  return els;
}

/* lazy feature module (app5.js): Board AI, present, annotate, timer/voting, QR share, video export */
let featuresPromise=null;
function loadFeatures(){
  if(window.OSFeatures)return Promise.resolve(window.OSFeatures);
  if(!featuresPromise)featuresPromise=new Promise((resolve,reject)=>{
    const sc=document.createElement("script");sc.src="/app5.js";sc.defer=true;
    sc.onload=()=>resolve(window.OSFeatures);sc.onerror=()=>{featuresPromise=null;reject(new Error("Features could not load"))};
    document.head.appendChild(sc);
  });
  return featuresPromise;
}
let extraPromise=null;
function loadExtra(){if(window.OSExtra)return Promise.resolve(window.OSExtra);
  if(!extraPromise)extraPromise=new Promise((resolve,reject)=>{const sc=document.createElement("script");sc.src="/app7.js";sc.defer=true;
    sc.onload=()=>resolve(window.OSExtra);sc.onerror=()=>{extraPromise=null;reject(new Error("load"))};document.head.appendChild(sc)});
  return extraPromise}
function openFeaturePanel(name,host){
  host.innerHTML='<section class="panel glass side-panel"><div class="spinner" style="margin:24px auto"></div></section>';
  loadFeatures().then(f=>{if(R&&R.panel===name)f.renderPanel(name,host)})
    .catch(e=>{host.innerHTML='<section class="panel glass side-panel"><button class="close-x" id="pf-close" aria-label="Close">✕</button><h3>Could not load</h3><p class="muted">This feature failed to load — check your connection.</p><button class="btn primary" id="pf-retry" style="width:100%">Retry</button></section>';
      $("#pf-close").onclick=()=>openPanel(null);$("#pf-retry").onclick=()=>openFeaturePanel(name,host)});
}
/* panels */
function openPanel(name){
  if(!R)return;R.panel=name;
  const host=$("#panelhost");if(!host)return;
  if(!name){host.innerHTML="";return}
  if(name==="tools")renderToolsPanel(host);
  else if(name==="settings")renderSettingsPanel(host);
  else if(name==="chat")renderChatPanel(host);
  else if(name==="voice")renderVoicePanel(host);
  else if(name==="code")renderCodePanel(host);
  else if(name==="save")renderSavePanel(host);
  else if(name==="extra"){loadExtra().then(m=>{if(R&&R.panel==="extra")m.render(host)}).catch(()=>toast("Could not load extras — check connection.","err"))}
  else if(["share","boardai","present","session"].includes(name))openFeaturePanel(name,host);
  else if(["ai","classroom","pro","app"].includes(name)){if(window.OSPro)OSPro.renderPanel(name,host);else host.innerHTML=""}
}
function panelShell(host,cls,title,body){
  host.innerHTML='<section class="panel glass '+cls+'"><button class="close-x" id="panel-close" aria-label="Close">✕</button><h3>'+title+"</h3>"+body+"</section>";
  $("#panel-close").onclick=()=>openPanel(null);
}
function renderToolsPanel(host){
  const toolBtn=(id,ic,label)=>'<button class="tool'+((R.tool===id||R.place===id)?" active":"")+'" data-tool="'+id+'"><span class="ic">'+ic+"</span>"+label+"</button>";
  panelShell(host,"tools-panel","+ More tools",
    '<p class="muted small" style="margin-top:0">Main tools are on the front bar. Everything else lives here.</p>'
    +'<div class="toolgroup">Draw more</div><div class="toolgrid">'
    +toolBtn("pencil","✎","Pencil")+toolBtn("marker","🖍️","Marker")+toolBtn("brush","🖌️","Brush")+toolBtn("highlighter","🖍️","Highlighter")+toolBtn("spray","💨","Spray")+toolBtn("laser","🔴","Laser pointer")+"</div>"
    +'<div class="swatches" id="pencolors">'+["#3c3663","#5b7fd9","#7a5fd0","#e05a8a","#2e9e6b","#e8912d","#d6455a","#2aa5b8","#111111","#ffffff"].map(c=>
      '<button class="swatch'+(R.penColor===c?" sel":"")+'" data-pc="'+c+'" style="background:'+c+'" aria-label="pen colour"></button>').join("")+"</div>"
    +'<label class="lbl">Size <span id="pensizeval">'+R.penSize+'</span></label><input class="field" id="pensize" type="range" min="2" max="20" value="'+R.penSize+'">'
    +'<div class="toolgroup">Write — tap board to place</div><div class="toolgrid">'
    +toolBtn("checklist","☑️","Checklist")+toolBtn("table","▦","Table")+toolBtn("codeblock","</>","Code block")+"</div>"
    +'<div class="swatches" id="elcolors">'+STICKY.map(c=>'<button class="swatch'+(R.elColor===c?" sel":"")+'" data-ec="'+c+'" style="background:'+c+'" aria-label="note colour"></button>').join("")+"</div>"
    +'<div class="toolgroup">Map &amp; shapes</div><div class="toolgrid">'
    +toolBtn("node","◯","Mind node")+toolBtn("shape:circle","●","Circle")
    +toolBtn("shape:diamond","◆","Diamond")+toolBtn("shape:triangle","▲","Triangle")
    +toolBtn("line","—","Line")+"</div>"
    +'<div class="toolgroup">Image</div><div class="toolgrid">'
    +'<button class="tool" id="t-image">🖼️ Image / PDF annotate</button>'
    +'<input type="file" id="t-imagefile" accept="image/png,image/jpeg,image/webp,application/pdf" hidden></div>'
    +'<div class="toolgroup">Stickers</div><div class="toolgrid sticker-row">'
    +["⭐","❤️","🔥","💡","🎉","👍","🚀","😀","📌","✅"].map(s=>'<button data-tool="sticker:'+s+'">'+s+"</button>").join("")+"</div>"
    +'<div class="toolgroup">Templates</div><div class="toolgrid">'
    +[["mindmap","Mind map"],["kanban","Kanban"],["flowchart","Flowchart"],["swot","SWOT"],["planner","Weekly planner"],["brainstorm","Brainstorm"]]
      .map(x=>'<button class="tool" data-template="'+x[0]+'">'+x[1]+"</button>").join("")+"</div>"
    +'<div class="toolgroup">Create &amp; present</div><div class="toolgrid">'
    +'<button class="tool" id="t-boardai">✨ Board AI / Smart layout</button>'
    +toolBtn("frame","▦","Add frame")
    +'<button class="tool" id="t-present">▶ Present frames</button>'
    +'<button class="tool" id="t-session">⏱ Timer &amp; voting</button>'
    +'<button class="tool" id="t-share">🔗 Share link &amp; QR</button>'
    +'<button class="tool" id="t-video">🎬 Export video</button></div>'
    +'<div class="toolgroup">Smart &amp; classroom</div><div class="toolgrid">'
    +'<button class="tool" id="t-ai">🧠 Summary, clean-up &amp; voice notes</button>'
    +'<button class="tool" id="t-classroom">🎓 Classroom mode</button></div>'
    +'<div class="toolgroup">Pro board &amp; app</div><div class="toolgrid">'
    +'<button class="tool" id="t-pro">🛠️ Layers, comments &amp; components</button>'
    +'<button class="tool" id="t-app">📱 Install app &amp; offline</button></div>'
    +'<div class="toolgroup">Board</div><div class="toolgrid">'
    +'<button class="tool" id="t-clear">🧹 Clear board</button>'
    +'<button class="tool" id="t-png">⬇ Download PNG</button></div>'
    +'<p class="muted small">Tip: double-tap any element to edit it. Drag the ⤡ corner to resize.</p>');
  host.querySelectorAll("[data-tool]").forEach(b=>b.onclick=()=>{setTool(b.dataset.tool);openPanel(null)});
  host.querySelectorAll("[data-pc]").forEach(b=>b.onclick=()=>{R.penColor=b.dataset.pc;
    if(!DRAW_TOOLS.includes(R.tool))R.tool="pen";R.place=null;refreshMainbar();renderToolsPanel(host)});
  host.querySelectorAll("[data-ec]").forEach(b=>b.onclick=()=>{R.elColor=b.dataset.ec;renderToolsPanel(host)});
  $("#pensize").oninput=e=>{R.penSize=+e.target.value;$("#pensizeval").textContent=R.penSize;refreshMainbar()};
  host.querySelectorAll("[data-template]").forEach(b=>b.onclick=async()=>{
    const els=templateElements(b.dataset.template);
    els.forEach(el=>R.pending[el.id]=Date.now());
    R.board.elements.push(...els);renderElements();renderWires();openPanel(null);
    try{await api("bulkElements",{code:R.code,elements:els});toast("Template added.","ok")}
    catch(e){toast(e.message,"err")}finally{els.forEach(el=>delete R.pending[el.id])}
  });
  $("#t-boardai").onclick=()=>openPanel("boardai");
  $("#t-present").onclick=()=>openPanel("present");
  $("#t-session").onclick=()=>openPanel("session");
  $("#t-share").onclick=()=>openPanel("share");
  $("#t-video").onclick=()=>loadFeatures().then(f=>f.exportVideo()).catch(e=>toast(e.message,"err"));
  $("#t-ai").onclick=()=>openPanel("ai");
  $("#t-classroom").onclick=()=>openPanel("classroom");
  $("#t-pro").onclick=()=>openPanel("pro");
  $("#t-app").onclick=()=>openPanel("app");
  $("#t-image").onclick=()=>$("#t-imagefile").click();
  $("#t-imagefile").onchange=async e=>{
    const f=e.target.files[0];if(!f)return;
    if(f.type==="application/pdf"||/\.pdf$/i.test(f.name)){
      try{const feat=await loadFeatures();await feat.annotatePDF(f);openPanel(null)}
      catch(err){toast("PDF failed: "+err.message,"err")}return;
    }
    try{
      const src=await compressImage(f);
      const el=defaultElement("image",{x:BW/2,y:BH/2},{src});
      R.pending[el.id]=Date.now();R.board.elements.push(el);R.selected=el.id;
      renderElements();renderWires();openPanel(null);
      await api("upsertElement",{code:R.code,element:el});delete R.pending[el.id];
      toast("Image added 🖼️","ok");
    }catch(err){toast("Image failed: "+err.message,"err")}
  };
  $("#t-clear").onclick=async()=>{
    if(!confirm("Clear all drawings and elements for everyone?"))return;
    try{await api("clearBoard",{code:R.code});R.board.strokes=[];R.board.elements=[];R.selected=null;
      redrawStrokes();renderElements();renderWires();toast("Board cleared.","ok")}catch(e){toast(e.message,"err")}};
  $("#t-png").onclick=()=>exportPNG();
}
function compressImage(file){
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file),img=new Image();
    img.onload=()=>{
      URL.revokeObjectURL(url);
      const scale=Math.min(1,900/Math.max(img.width,img.height));
      const c=document.createElement("canvas");
      c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));
      c.getContext("2d").drawImage(img,0,0,c.width,c.height);
      let out=c.toDataURL("image/jpeg",.82);
      if(out.length>420000)out=c.toDataURL("image/jpeg",.6);
      if(out.length>440000)reject(new Error("image too large"));else resolve(out);
    };
    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("could not read image"))};
    img.src=url;
  });
}
function renderSettingsPanel(host){
  const isOwner=user&&R.room.ownerEmail===user.email;
  const guestOwned=!R.room.ownerEmail;
  panelShell(host,"side-panel","Room settings",
    '<label class="lbl">Room name</label><input class="field" id="rs-name" maxlength="60" value="'+esc(R.room.name||"")+'"'+(R.canEdit?"":" disabled")+">"
    +'<button class="btn primary" id="rs-rename" style="width:100%;margin-top:10px"'+(R.canEdit?"":" disabled")+">Rename</button>"
    +'<label class="lbl">Who can join with the code?</label><select class="field" id="rs-vis">'
    +[["open","Open — anyone with code can edit"],["view","View — anyone with code can view"],["private","Private — only me / my team"]]
      .map(([v,l])=>'<option value="'+v+'"'+(R.room.visibility===v?" selected":"")+">"+l+"</option>").join("")+"</select>"
    +'<label class="lbl">Team (for private access)</label><select class="field" id="rs-team"><option value="">No team</option>'
    +R.teams.map(t=>'<option value="'+esc(t.id)+'"'+(R.room.teamId===t.id?" selected":"")+">"+esc(t.name)+"</option>").join("")+"</select>"
    +'<button class="btn" id="rs-access" style="width:100%;margin-top:10px">Save access</button>'
    +'<p class="muted small">Room code: <b>'+esc(R.code)+"</b> · Your role: "+esc(R.role)+"</p>"
    +(guestOwned&&user?'<button class="btn primary" id="rs-claim" style="width:100%">Claim this room as mine</button>':"")
    +(guestOwned&&!user?'<p class="muted small"><a href="#/login">Log in</a> to claim this room and keep it in your dashboard.</p>':"")
    +(isOwner?'<button class="btn danger" id="rs-delete" style="width:100%;margin-top:18px">Delete room</button>':""));
  $("#rs-rename").onclick=async()=>{try{const d=await api("renameRoom",{code:R.code,name:$("#rs-name").value.trim()});
    R.room=d.room||R.room;$("#rname").textContent=R.room.name;toast("Renamed.","ok")}catch(e){toast(e.message,"err")}};
  $("#rs-access").onclick=async()=>{try{const d=await api("setRoomAccess",{code:R.code,visibility:$("#rs-vis").value,teamId:$("#rs-team").value||null});
    R.room=d.room||R.room;toast("Access saved.","ok")}catch(e){toast(e.message,"err")}};
  const claim=$("#rs-claim");if(claim)claim.onclick=async()=>{try{const d=await api("claimRoom",{code:R.code});
    R.room=d.room||R.room;toast("Room claimed — it's yours now.","ok");renderSettingsPanel(host)}catch(e){toast(e.message,"err")}};
  const del=$("#rs-delete");if(del)del.onclick=async()=>{if(!confirm("Delete this room for everyone?"))return;
    try{await api("deleteRoom",{code:R.code});toast("Room deleted.","ok");location.hash="#/dashboard"}catch(e){toast(e.message,"err")}};
}
/* chat */
function renderChatPanel(host){
  R.unread=0;updateChatBadge();
  panelShell(host,"side-panel","Chat 💬",
    '<div class="chat-msgs" id="chatmsgs"></div>'
    +'<form class="chat-send" id="chatform"><input class="field" id="chatinput" maxlength="500" placeholder="Message…" autocomplete="off">'
    +'<button class="btn primary" type="submit">Send</button></form>');
  renderChatMsgs();
  $("#chatform").onsubmit=async e=>{e.preventDefault();
    const input=$("#chatinput"),text=input.value.trim();if(!text)return;input.value="";
    const msg={id:uid(),name:myName,color:myColor,text,at:Date.now(),clientId};
    R.chat.push(msg);renderChatMsgs();
    try{await api("sendMessage",{code:R.code,id:msg.id,clientId,name:myName,color:myColor,text});syncNow()}
    catch(err){if(!err.queued&&!(err.status===0)){R.chat=R.chat.filter(m=>m.id!==msg.id);renderChatMsgs()}toast(err.message,"err");input.value=text}};
  $("#chatinput").focus();
}
function renderChatMsgs(){
  const host=$("#chatmsgs");if(!host||!R)return;
  const nearBottom=host.scrollHeight-host.scrollTop-host.clientHeight<120;
  host.innerHTML=R.chat.length?R.chat.map(m=>
    '<div class="msg'+(m.clientId===clientId?" mine":"")+'"><div class="who" style="color:'+esc(m.color||"#5b7fd9")+'">'+esc(m.name||"Guest")+'</div>'
    +esc(m.text)+'<div class="when">'+new Date(m.at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})+"</div></div>").join("")
    :'<div class="empty">No messages yet — say hello 👋</div>';
  if(nearBottom)host.scrollTop=host.scrollHeight;
}
function updateChatBadge(){
  const b=$("#fab-chat");if(!b||!R)return;
  b.innerHTML="💬"+(R.unread?'<span class="bdg">'+(R.unread>9?"9+":R.unread)+"</span>":"");
}
async function pollChat(){/* chat arrives via sync loop */}
/* save / export */
function renderSavePanel(host){
  panelShell(host,"side-panel","Save & export 💾",
    (R.canEdit?'<label class="lbl">Save a named version</label><div class="row"><input class="field" id="sv-name" style="flex:1" maxlength="60" placeholder="Version name">'
      +'<button class="btn primary" id="sv-go">Save</button></div>':"")
    +'<h4 style="margin:18px 0 4px">Version history</h4><div id="sv-list"><div class="spinner" style="margin:18px auto"></div></div>'
    +'<h4 style="margin:18px 0 8px">Export</h4><div class="toolgrid">'
    +'<button class="tool" id="ex-png">🖼 PNG image</button><button class="tool" id="ex-pdf">📄 PDF</button>'
    +'<button class="tool" id="ex-json">⬇ JSON backup</button><button class="tool" id="ex-dup">⧉ Duplicate room</button>'
    +'<button class="tool" id="ex-video">🎬 Export video (timelapse)</button></div>'
    +(R.canEdit?'<label class="lbl">Import backup into a new room</label><input type="file" id="ex-imp" accept=".json,application/json" class="field">':""));
  const loadSnaps=async()=>{
    const list=$("#sv-list");if(!list)return;
    try{
      const d=await api("listSnapshots",{code:R.code});const snaps=d.snapshots||[];
      list.innerHTML=snaps.length?snaps.map(s=>'<div class="snap"><div style="flex:1;min-width:0"><b>'+esc(s.name)+'</b>'
        +'<div class="muted small">'+new Date(s.at).toLocaleString()+" · "+esc(s.by||"")
        +(s.counts?" · "+(s.counts.strokes||0)+" strokes, "+(s.counts.elements||0)+" elements":"")+"</div></div>"
        +(R.canEdit?'<button class="btn small" data-restore="'+esc(s.id)+'">Restore</button><button class="btn small danger" data-delsnap="'+esc(s.id)+'">✕</button>':"")
        +"</div>").join(""):'<div class="empty">No saved versions yet.</div>';
      list.querySelectorAll("[data-restore]").forEach(b=>b.onclick=async()=>{
        if(!confirm("Restore this version? Current board will be replaced."))return;
        try{await api("restoreSnapshot",{code:R.code,id:b.dataset.restore});R.since={strokes:0,elements:0,docs:0,chat:R.since.chat,legacy:0};await syncNow(true);toast("Version restored.","ok")}
        catch(e){toast(e.message,"err")}});
      list.querySelectorAll("[data-delsnap]").forEach(b=>b.onclick=async()=>{
        try{await api("deleteSnapshot",{code:R.code,id:b.dataset.delsnap});loadSnaps()}catch(e){toast(e.message,"err")}});
    }catch(e){list.innerHTML='<div class="empty">'+esc(e.message)+"</div>"}
  };
  loadSnaps();
  const go=$("#sv-go");if(go)go.onclick=async()=>{
    try{await api("saveSnapshot",{code:R.code,name:$("#sv-name").value.trim()||"Version "+new Date().toLocaleString(),by:myName});
      $("#sv-name").value="";toast("Version saved.","ok");loadSnaps()}catch(e){toast(e.message,"err")}};
  $("#ex-png").onclick=()=>exportPNG();
  $("#ex-video").onclick=()=>loadFeatures().then(f=>f.exportVideo()).catch(e=>toast(e.message,"err"));
  $("#ex-pdf").onclick=()=>exportPDF();
  $("#ex-json").onclick=async()=>{try{const d=await api("exportRoom",{code:R.code});
    downloadBlob(new Blob([JSON.stringify(d.backup,null,2)],{type:"application/json"}),"onesketch-"+R.code+".json")}
    catch(e){toast(e.message,"err")}};
  $("#ex-dup").onclick=async()=>{try{const d=await api("duplicateRoom",{code:R.code});
    rememberRoom(d.room.code);toast("Duplicated as "+d.room.code,"ok");location.hash="#/room/"+d.room.code}
    catch(e){toast(e.message,"err")}};
  const imp=$("#ex-imp");if(imp)imp.onchange=async e=>{const f=e.target.files[0];if(!f)return;
    try{const backup=JSON.parse(await f.text());const d=await api("importRoom",{backup});
      rememberRoom(d.room.code);location.hash="#/room/"+d.room.code}catch(err){toast("Import failed: "+err.message,"err")}};
}
function wrapText(ctx,text,x,y,maxW,lineH,maxLines){
  const words=String(text||"").split(/\s+/);let line="",lines=0;
  for(const w of words){
    const test=line?line+" "+w:w;
    if(ctx.measureText(test).width>maxW&&line){ctx.fillText(line,x,y);y+=lineH;line=w;if(++lines>=maxLines)return y}
    else line=test;
  }
  if(line&&lines<maxLines)ctx.fillText(line,x,y);
  return y+lineH;
}
const exportImages={};
async function preloadExportImages(){
  const jobs=R.board.elements.filter(e=>e.type==="image"&&e.src).map(e=>{
    if(!exportImages[e.id]){const im=new Image();im.src=e.src;exportImages[e.id]=im}
    const im=exportImages[e.id];return im.decode?im.decode().catch(()=>{}):Promise.resolve()});
  await Promise.all(jobs);
}
function renderBoardCanvas(){
  R.board.elements.filter(e=>e.type==="image"&&e.src&&!exportImages[e.id]).forEach(e=>{
    const im=new Image();im.src=e.src;exportImages[e.id]=im});
  const c=document.createElement("canvas");c.width=BW;c.height=BH;const ctx=c.getContext("2d");
  const g=ctx.createLinearGradient(0,0,BW,BH);g.addColorStop(0,"#eef7fd");g.addColorStop(1,"#f1ebff");
  ctx.fillStyle=g;ctx.fillRect(0,0,BW,BH);
  ctx.fillStyle="rgba(122,110,190,.25)";
  for(let x=20;x<BW;x+=40)for(let y=20;y<BH;y+=40){ctx.beginPath();ctx.arc(x,y,2,0,7);ctx.fill()}
  const byId=id=>R.board.elements.find(e=>e.id===id);
  R.board.elements.forEach(el=>{
    if(el.hidden)return;
    ctx.save();
    if(el.type==="connector"){
      const a=byId(el.fromId),b=byId(el.toId);
      if(a&&b){ctx.strokeStyle=el.color||"#7a5fd0";ctx.lineWidth=4;ctx.globalAlpha=.75;ctx.beginPath();
        const x1=a.x+(a.w||220)/2,y1=a.y+(a.h||90)/2,x2=b.x+(b.w||220)/2,y2=b.y+(b.h||90)/2,mx=(x1+x2)/2;
        ctx.moveTo(x1,y1);ctx.bezierCurveTo(mx,y1,mx,y2,x2,y2);ctx.stroke()}
    }else if(el.type==="arrow"||el.type==="line"){
      ctx.strokeStyle=el.color||"#5b7fd9";ctx.fillStyle=el.color||"#5b7fd9";ctx.lineWidth=5;ctx.lineCap="round";
      const x2=el.x+(el.w||220),y2=el.y+(el.h||0);
      ctx.beginPath();ctx.moveTo(el.x,el.y);ctx.lineTo(x2,y2);ctx.stroke();
      if(el.type==="arrow"){const a=Math.atan2(y2-el.y,x2-el.x);ctx.beginPath();
        ctx.moveTo(x2,y2);ctx.lineTo(x2-22*Math.cos(a-.45),y2-22*Math.sin(a-.45));
        ctx.lineTo(x2-22*Math.cos(a+.45),y2-22*Math.sin(a+.45));ctx.closePath();ctx.fill()}
    }
    ctx.restore();
  });
  R.board.strokes.forEach(s=>drawStroke(ctx,s));
  R.board.elements.forEach(el=>{
    if(el.hidden||["connector","arrow","line"].includes(el.type))return;
    ctx.save();const w=el.w||220,h=el.h||120;
    ctx.font="20px system-ui,sans-serif";ctx.textBaseline="top";
    const rr=(x,y,ww,hh,r)=>{ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+ww,y,x+ww,y+hh,r);
      ctx.arcTo(x+ww,y+hh,x,y+hh,r);ctx.arcTo(x,y+hh,x,y,r);ctx.arcTo(x,y,x+ww,y,r);ctx.closePath()};
    if(el.type==="sticky"){ctx.fillStyle=el.color||"#fff3a6";rr(el.x,el.y,w,h,10);ctx.fill();
      ctx.fillStyle="#3d3a20";wrapText(ctx,el.text,el.x+14,el.y+14,w-28,26,Math.floor((h-24)/26))}
    else if(el.type==="text"){ctx.fillStyle=el.color||"#3c3663";ctx.font="700 "+(el.fontSize||26)+"px system-ui,sans-serif";
      wrapText(ctx,el.text,el.x+6,el.y+6,w-12,(el.fontSize||26)*1.3,6)}
    else if(el.type==="node"){ctx.fillStyle=el.color||"#c4e6ff";rr(el.x,el.y,w,h,h/2);ctx.fill();
      ctx.strokeStyle="#fff";ctx.lineWidth=3;ctx.stroke();ctx.fillStyle="#2e2a4f";ctx.font="700 20px system-ui,sans-serif";
      ctx.textAlign="center";wrapText(ctx,el.text,el.x+w/2,el.y+h/2-26,w-36,26,2);ctx.textAlign="left"}
    else if(el.type==="shape"){ctx.fillStyle=el.color||"#c4e6ff";ctx.beginPath();
      if(el.shape==="circle")ctx.ellipse(el.x+w/2,el.y+h/2,w/2,h/2,0,0,7);
      else if(el.shape==="diamond"){ctx.moveTo(el.x+w/2,el.y);ctx.lineTo(el.x+w,el.y+h/2);ctx.lineTo(el.x+w/2,el.y+h);ctx.lineTo(el.x,el.y+h/2);ctx.closePath()}
      else if(el.shape==="triangle"){ctx.moveTo(el.x+w/2,el.y);ctx.lineTo(el.x+w,el.y+h);ctx.lineTo(el.x,el.y+h);ctx.closePath()}
      else rr(el.x,el.y,w,h,16);
      ctx.fill();ctx.fillStyle="#33305c";ctx.font="700 20px system-ui,sans-serif";ctx.textAlign="center";
      wrapText(ctx,el.text,el.x+w/2,el.y+h/2-13,w-50,26,3);ctx.textAlign="left"}
    else if(el.type==="image"){const im=exportImages[el.id];if(im&&im.complete)ctx.drawImage(im,el.x,el.y,w,h);
      else{ctx.fillStyle="#e6defc";rr(el.x,el.y,w,h,12);ctx.fill();ctx.fillStyle="#4c4775";ctx.fillText("🖼️ Image",el.x+16,el.y+16)}}
    else if(el.type==="frame"){ctx.strokeStyle=el.color||"#7a5fd0";ctx.lineWidth=4;ctx.setLineDash([16,10]);
      rr(el.x,el.y,w,h,18);ctx.stroke();ctx.setLineDash([]);
      ctx.fillStyle=el.color||"#7a5fd0";ctx.font="700 22px system-ui,sans-serif";ctx.fillText("▦ "+(el.text||"Frame"),el.x+16,el.y+12)}
    else if(el.type==="file"){ctx.fillStyle="rgba(255,255,255,.94)";rr(el.x,el.y,w,h,14);ctx.fill();
      ctx.fillStyle="#2e2a4f";ctx.font="700 20px system-ui,sans-serif";
      wrapText(ctx,"📄 "+(el.fileName||"PDF file"),el.x+16,el.y+16,w-32,26,3)}
    else if(el.type==="sticker"){ctx.font=Math.min(w,h)*.8+"px system-ui";ctx.textAlign="center";
      ctx.fillText(el.text||"⭐",el.x+w/2,el.y+8);ctx.textAlign="left"}
    else if(el.type==="checklist"){ctx.fillStyle="rgba(255,255,255,.92)";rr(el.x,el.y,w,h,14);ctx.fill();
      ctx.fillStyle="#2e2a4f";ctx.font="700 20px system-ui,sans-serif";ctx.fillText(el.text||"Checklist",el.x+14,el.y+12);
      ctx.font="19px system-ui,sans-serif";let y=el.y+48;
      (el.items||[]).forEach(it=>{if(y>el.y+h-26)return;
        ctx.strokeStyle="#7a5fd0";ctx.strokeRect(el.x+14,y+2,17,17);
        if(it.done){ctx.fillStyle="#2e9e6b";ctx.fillText("✓",el.x+16,y)}
        ctx.fillStyle="#2e2a4f";ctx.fillText(it.text,el.x+42,y);y+=30})}
    else if(el.type==="table"){ctx.fillStyle="rgba(255,255,255,.95)";rr(el.x,el.y,w,h,12);ctx.fill();
      const rows=el.rows||[],cols=Math.max(1,...rows.map(r=>r.length)),cw=w/cols,ch=h/Math.max(1,rows.length);
      ctx.strokeStyle="rgba(150,140,210,.6)";ctx.fillStyle="#2e2a4f";ctx.font="17px system-ui,sans-serif";
      rows.forEach((row,ri)=>row.forEach((cell,ci)=>{ctx.strokeRect(el.x+ci*cw,el.y+ri*ch,cw,ch);
        ctx.fillText(String(cell).slice(0,26),el.x+ci*cw+8,el.y+ri*ch+8)}))}
    else if(el.type==="codeblock"){ctx.fillStyle="#2c2a4a";rr(el.x,el.y,w,h,14);ctx.fill();
      ctx.fillStyle="#9fd8f2";ctx.font="13px monospace";ctx.fillText((el.lang||"code").toUpperCase(),el.x+14,el.y+10);
      ctx.fillStyle="#e8e6ff";ctx.font="16px monospace";
      String(el.text||"").split("\n").slice(0,Math.floor((h-44)/21)).forEach((ln,i)=>ctx.fillText(ln.slice(0,52),el.x+14,el.y+38+i*21))}
    ctx.restore();
  });
  ctx.fillStyle="rgba(76,71,117,.75)";ctx.font="700 17px system-ui,sans-serif";
  ctx.fillText("ONESKETCH · "+(R.room.name||"")+" · "+R.code,22,BH-32);
  return c;
}
async function exportPNG(){
  await preloadExportImages();renderBoardCanvas().toBlob(b=>{downloadBlob(b,"onesketch-"+R.code+".png");toast("PNG downloaded.","ok")},"image/png");
}
async function exportPDF(){
  await preloadExportImages();const c=renderBoardCanvas();
  c.toBlob(async b=>{
    const jpg=new Uint8Array(await b.arrayBuffer());
    const enc=s=>new TextEncoder().encode(s);
    const parts=[];let len=0;const offsets=[];
    const push=u=>{parts.push(u);len+=u.length};
    const obj=(n,body)=>{offsets[n]=len;push(enc(n+" 0 obj\n"));push(typeof body==="string"?enc(body):body);push(enc("\nendobj\n"))};
    push(enc("%PDF-1.4\n"));
    obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
    obj(2,"<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
    obj(3,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 500] /Resources << /XObject << /Im 4 0 R >> >> /Contents 5 0 R >>");
    offsets[4]=len;
    push(enc("4 0 obj\n<< /Type /XObject /Subtype /Image /Width "+BW+" /Height "+BH
      +" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+jpg.length+" >>\nstream\n"));
    push(jpg);push(enc("\nendstream\nendobj\n"));
    const content="q 800 0 0 500 0 0 cm /Im Do Q";
    obj(5,"<< /Length "+content.length+" >>\nstream\n"+content+"\nendstream");
    const xref=len;
    let tail="xref\n0 6\n0000000000 65535 f \n";
    for(let i=1;i<=5;i++)tail+=String(offsets[i]).padStart(10,"0")+" 00000 n \n";
    tail+="trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF";
    push(enc(tail));
    downloadBlob(new Blob(parts,{type:"application/pdf"}),"onesketch-"+R.code+".pdf");
    toast("PDF downloaded.","ok");
  },"image/jpeg",0.92);
}
/* presence + sync */
