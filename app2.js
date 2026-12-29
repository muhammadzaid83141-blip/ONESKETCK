const BW=1600,BH=1000;
let R=null; // room state
function cleanupRoom(){
  if(!R)return;
  R.timers.forEach(clearInterval);R.timers=[];
  if(R.voice&&R.voice.on)leaveVoice(true);
  window.removeEventListener("resize",fitBoard);
  R=null;
}
async function viewRoom(code){
  code=String(code||"").toUpperCase();
  await ensureUser();
  if(!myName){await askGuestName()}
  $("#app").innerHTML='<div class="wrap"><div class="spinner"></div><p class="muted" style="text-align:center">Opening room '+esc(code)+"…</p></div>";
  let d;
  try{d=await api("joinRoom",{code})}
  catch(e){
    $("#app").innerHTML=topbar()+'<main class="wrap"><div class="card glass center-box" style="text-align:center"><h2>Could not open room</h2>'
      +'<p class="muted">'+esc(e.message)+'</p><a class="btn primary" href="#/dashboard">Go to dashboard</a></div></main>';return;
  }
  rememberRoom(code);
  R={code,room:d.room,board:d.board||{strokes:[],elements:[],codeDocs:[]},role:d.role||"member",
     canEdit:!!d.canEdit,version:d.version||(d.room&&d.room.version)||0,
     tool:"move",place:null,penColor:"#3c3663",penSize:5,elColor:STICKY[0],
     selected:null,drawing:null,dragging:null,editing:false,dirty:false,
     peers:[],cursor:{x:-100,y:-100},timers:[],panel:null,chatAfter:0,chat:[],unread:0,
     codeDocId:null,voice:{on:false,muted:false,stream:null,pcs:{},audios:{},after:0,speaking:false},
     scale:0.5,teams:[]};
  R.board.strokes=R.board.strokes||[];R.board.elements=R.board.elements||[];R.board.codeDocs=R.board.codeDocs||[];
  renderRoomShell();fitBoard();redrawStrokes();renderElements();renderWires();
  window.addEventListener("resize",fitBoard);
  R.timers.push(setInterval(pollRoom,1500));
  R.timers.push(setInterval(heartbeat,2000));
  R.timers.push(setInterval(pollChat,2000));
  heartbeat();pollChat(true);
  if(user)api("listTeams",{}).then(t=>{if(R)R.teams=t.teams||[]}).catch(()=>{});
}
function renderRoomShell(){
  const can=R.canEdit;
  $("#app").innerHTML='<div class="room" id="roomroot">'
    +'<header class="room-head glass"><a class="btn small" href="#/dashboard" title="Back">←</a>'
    +'<span class="rname" id="rname">'+esc(R.room.name||"Untitled board")+"</span>"
    +'<button class="btn small" id="copycode" title="Copy room code"><span class="codechip" style="border:none;background:none;padding:0">'+esc(R.code)+"</span> ⧉</button>"
    +'<span class="spacer"></span><span class="presence" id="presence"></span>'
    +'<button class="btn small" id="fsbtn" title="Full screen">⛶</button>'
    +'<button class="btn small" id="settingsbtn" title="Room settings">⚙</button></header>'
    +(can?"":'<div class="viewonly glass-soft">👀 View only — you can chat and talk</div>')
    +'<div class="board-wrap" id="boardwrap">'
    +'<div class="board" id="board"><canvas class="strokes" id="strokes" width="'+BW+'" height="'+BH+'"></canvas>'
    +'<svg class="wires" id="wires" viewBox="0 0 '+BW+" "+BH+'"></svg>'
    +'<div class="els" id="els"></div><div class="cursors" id="cursors"></div></div>'
    +(can?'<button class="fab tools-fab" id="toolsbtn">+ Tools</button>':"")
    +'<div class="side-fabs">'
    +'<button class="fab" id="fab-chat" title="Chat">💬</button>'
    +'<button class="fab" id="fab-voice" title="Voice">🎙️</button>'
    +(can?'<button class="fab" id="fab-code" title="Code canvas">&lt;/&gt;</button>':"")
    +'<button class="fab" id="fab-save" title="Save &amp; export">💾</button></div>'
    +'<div id="panelhost"></div><div id="selhost"></div><div id="editorhost"></div>'
    +"</div></div>";
  $("#copycode").onclick=()=>copyText(R.code,"Room code");
  $("#fsbtn").onclick=toggleFullscreen;
  $("#settingsbtn").onclick=()=>openPanel(R.panel==="settings"?null:"settings");
  const tb=$("#toolsbtn");if(tb)tb.onclick=()=>openPanel(R.panel==="tools"?null:"tools");
  $("#fab-chat").onclick=()=>openPanel(R.panel==="chat"?null:"chat");
  $("#fab-voice").onclick=()=>openPanel(R.panel==="voice"?null:"voice");
  const fc=$("#fab-code");if(fc)fc.onclick=()=>openPanel(R.panel==="code"?null:"code");
  $("#fab-save").onclick=()=>openPanel(R.panel==="save"?null:"save");
  bindBoardPointer();renderPresence();
}
function toggleFullscreen(){
  const root=$("#roomroot");
  if(document.fullscreenElement){document.exitFullscreen().catch(()=>{})}
  else if(root.requestFullscreen){root.requestFullscreen().then(()=>setTimeout(fitBoard,120)).catch(()=>{root.style.inset="0";fitBoard()})}
  else{root.style.inset="0";fitBoard()}
  setTimeout(fitBoard,250);
}
function fitBoard(){
  if(!R)return;const wrap=$("#boardwrap"),board=$("#board");if(!wrap||!board)return;
  const w=wrap.clientWidth,h=wrap.clientHeight;
  R.scale=Math.min(w/BW,h/BH);
  board.style.transform="translate(-50%,-50%) scale("+R.scale+")";
}
function boardPoint(e){
  const r=$("#board").getBoundingClientRect();
  return {x:Math.max(0,Math.min(BW,(e.clientX-r.left)/R.scale)),
          y:Math.max(0,Math.min(BH,(e.clientY-r.top)/R.scale))};
}
/* strokes */
function drawStroke(ctx,s){
  const pts=s.points||[];if(!pts.length)return;
  ctx.save();ctx.lineCap="round";ctx.lineJoin="round";
  if(s.tool==="eraser"){ctx.globalCompositeOperation="destination-out";ctx.strokeStyle="rgba(0,0,0,1)";ctx.globalAlpha=1}
  else if(s.tool==="highlighter"){ctx.globalCompositeOperation="source-over";ctx.strokeStyle=s.color;ctx.globalAlpha=.38}
  else{ctx.globalCompositeOperation="source-over";ctx.strokeStyle=s.color;ctx.globalAlpha=1}
  ctx.lineWidth=s.tool==="highlighter"?(s.size||5)*4:(s.size||5);
  ctx.beginPath();ctx.moveTo(pts[0][0],pts[0][1]);
  if(pts.length===1)ctx.lineTo(pts[0][0]+.1,pts[0][1]+.1);
  for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i][0],pts[i][1]);
  ctx.stroke();ctx.restore();
}
function redrawStrokes(){
  const c=$("#strokes");if(!c||!R)return;const ctx=c.getContext("2d");
  ctx.clearRect(0,0,BW,BH);R.board.strokes.forEach(s=>drawStroke(ctx,s));
  if(R.drawing)drawStroke(ctx,R.drawing);
}
/* elements */
function elById(id){return R.board.elements.find(e=>e.id===id)}
function shapeBg(el){
  const c=esc(el.color||"#c4e6ff");
  if(el.shape==="circle")return '<div class="shapebg" style="background:'+c+';border-radius:50%;border:2px solid #fff"></div>';
  if(el.shape==="diamond")return '<div class="shapebg" style="background:'+c+';clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%)"></div>';
  if(el.shape==="triangle")return '<div class="shapebg" style="background:'+c+';clip-path:polygon(50% 0,100% 100%,0 100%)"></div>';
  return '<div class="shapebg" style="background:'+c+';border-radius:16px;border:2px solid #fff"></div>';
}
function elementHTML(el){
  const sel=R.selected===el.id?" selected":"";
  const base='class="el el-'+esc(el.type)+sel+'" data-id="'+esc(el.id)+'" style="left:'+el.x+"px;top:"+el.y+"px;width:"+(el.w||220)+"px;height:"+(el.h||120)+"px;"
    +(el.fontSize?"font-size:"+el.fontSize+"px;":"");
  let inner="";
  if(el.type==="sticky")inner=esc(el.text||"");
  else if(el.type==="text")inner='<span style="white-space:pre-wrap">'+esc(el.text||"Text")+"</span>";
  else if(el.type==="node")inner="<span>"+esc(el.text||"Idea")+"</span>";
  else if(el.type==="shape")inner=shapeBg(el)+"<span style='position:relative'>"+esc(el.text||"")+"</span>";
  else if(el.type==="sticker")inner='<span style="font-size:'+Math.min(el.w||90,el.h||90)*.8+'px;line-height:1">'+esc(el.text||"⭐")+"</span>";
  else if(el.type==="checklist"){
    inner='<b>'+esc(el.text||"Checklist")+"</b>"+(el.items||[]).map((it,i)=>
      '<div class="ci'+(it.done?" done":"")+'"><input type="checkbox" data-check="'+i+'"'+(it.done?" checked":"")+(R.canEdit?"":" disabled")+'><span>'+esc(it.text)+"</span></div>").join("");
  }
  else if(el.type==="table"){
    inner="<table>"+(el.rows||[]).map((row,ri)=>"<tr>"+row.map(cell=>"<td>"+esc(cell)+"</td>").join("")+"</tr>").join("")+"</table>";
  }
  else if(el.type==="codeblock"){
    inner='<span class="clang">'+esc(el.lang||"code")+"</span>"+esc(el.text||"");
  }
  const bg=el.type==="sticky"?"background:"+esc(el.color||STICKY[0])+";":"";
  return "<div "+base+bg+'">'+inner+(R.canEdit?'<span class="resize" data-resize="1">⤡</span>':"")+"</div>";
}
function renderElements(){
  const host=$("#els");if(!host||!R)return;
  host.innerHTML=R.board.elements.filter(e=>e.type!=="connector"&&e.type!=="arrow"&&e.type!=="line").map(elementHTML).join("");
  host.querySelectorAll(".el").forEach(node=>{
    node.addEventListener("pointerdown",onElementPointerDown);
    node.querySelectorAll("[data-check]").forEach(cb=>{
      cb.addEventListener("pointerdown",e=>e.stopPropagation());
      cb.addEventListener("change",()=>{
        const el=elById(node.dataset.id);if(!el)return;
        el.items[+cb.dataset.check].done=cb.checked;saveElement(el);renderElements();
      });
    });
  });
  renderSelBar();
}
function renderWires(){
  const svg=$("#wires");if(!svg||!R)return;
  let h='<defs><marker id="ah" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L9,3 L0,6 Z" fill="#5b7fd9"/></marker></defs>';
  R.board.elements.forEach(el=>{
    if(el.type==="connector"){
      const a=elById(el.fromId),b=elById(el.toId);if(!a||!b)return;
      const x1=a.x+(a.w||220)/2,y1=a.y+(a.h||90)/2,x2=b.x+(b.w||220)/2,y2=b.y+(b.h||90)/2;
      const mx=(x1+x2)/2;
      h+='<path d="M'+x1+","+y1+" C"+mx+","+y1+" "+mx+","+y2+" "+x2+","+y2+'" fill="none" stroke="'+esc(el.color||"#7a5fd0")+'" stroke-width="4" stroke-linecap="round" opacity=".75"/>';
    }else if(el.type==="arrow"||el.type==="line"){
      const x1=el.x,y1=el.y,x2=el.x+(el.w||220),y2=el.y+(el.h||0);
      h+='<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+esc(el.color||"#5b7fd9")+'" stroke-width="5" stroke-linecap="round"'
        +(el.type==="arrow"?' marker-end="url(#ah)"':"")+"/>";
      if(el.text)h+='<text x="'+((x1+x2)/2)+'" y="'+((y1+y2)/2-10)+'" font-size="20" fill="#3c3663" text-anchor="middle">'+esc(el.text)+"</text>";
    }
  });
  svg.innerHTML=h;
}
async function saveElement(el){
  if(!R||!R.canEdit)return;R.dirty=true;
  try{const d=await api("upsertElement",{code:R.code,element:el});if(d.version)R.version=d.version}
  catch(e){toast(e.message,"err")}finally{R.dirty=false}
}
function selectElement(id){R.selected=id;renderElements();renderWires()}
function renderSelBar(){
  const host=$("#selhost");if(!host)return;
  const el=R&&R.selected?elById(R.selected):null;
  if(!el||!R.canEdit){host.innerHTML="";return}
  host.innerHTML='<div class="selbar glass">'
    +'<button class="btn small" data-s="edit">✏️ Edit</button>'
    +'<button class="btn small" data-s="color">🎨 Colour</button>'
    +'<button class="btn small" data-s="dup">⧉ Duplicate</button>'
    +(el.type==="node"?'<button class="btn small" data-s="branch">+ Branch</button>':"")
    +'<button class="btn small danger" data-s="del">🗑 Delete</button></div>';
  host.querySelectorAll("[data-s]").forEach(b=>b.onclick=async()=>{
    const act=b.dataset.s;
    if(act==="edit")openEditor(el);
    if(act==="color"){
      const pal=el.type==="sticky"?STICKY:["#c4e6ff","#e6defc","#c9f2d8","#ffd6e8","#ffe3c2","#fff3a6","#ffffff"];
      el.color=pal[(pal.indexOf(el.color)+1)%pal.length];renderElements();saveElement(el);
    }
    if(act==="dup"){
      const c=JSON.parse(JSON.stringify(el));c.id=uid();c.x=Math.min(BW-80,el.x+36);c.y=Math.min(BH-60,el.y+36);
      R.board.elements.push(c);R.selected=c.id;renderElements();renderWires();saveElement(c);
    }
    if(act==="branch"){
      const n={id:uid(),type:"node",x:Math.min(BW-240,el.x+(el.w||220)+130),y:Math.max(10,el.y+((R.board.elements.filter(e=>e.fromId===el.id).length)%4)*120-60),
        w:210,h:84,text:"New idea",color:"#e6defc"};
      const conn={id:uid(),type:"connector",x:0,y:0,w:0,h:0,fromId:el.id,toId:n.id,color:"#7a5fd0"};
      R.board.elements.push(n,conn);R.selected=n.id;renderElements();renderWires();
      try{await api("bulkElements",{code:R.code,elements:[n,conn]})}catch(e){toast(e.message,"err")}
      openEditor(n);
    }
    if(act==="del"){
      R.board.elements=R.board.elements.filter(e=>e.id!==el.id&&e.fromId!==el.id&&e.toId!==el.id);
      R.selected=null;renderElements();renderWires();
      try{await api("deleteElement",{code:R.code,id:el.id})}catch(e){toast(e.message,"err")}
    }
  });
}
/* pointer handling */
function bindBoardPointer(){
  const board=$("#board");
  let lastCursorSend=0;
  board.addEventListener("pointerdown",e=>{
    if(!R)return;const p=boardPoint(e);R.cursor=p;
    if(!R.canEdit)return;
    if(R.tool==="pen"||R.tool==="highlighter"||R.tool==="eraser"){
      R.drawing={id:uid(),clientId,color:R.penColor,size:R.tool==="eraser"?Math.max(18,R.penSize*4):R.penSize,tool:R.tool,points:[[Math.round(p.x),Math.round(p.y)]]};
      board.setPointerCapture(e.pointerId);redrawStrokes();e.preventDefault();
    }else if(R.place){
      placeElement(R.place,p);e.preventDefault();
    }else if(e.target===board||e.target.id==="strokes"||e.target.id==="wires"||e.target.id==="els"){
      selectElement(null);
    }
  });
  board.addEventListener("pointermove",e=>{
    if(!R)return;const p=boardPoint(e);R.cursor=p;
    const now=Date.now();
    if(now-lastCursorSend>350){lastCursorSend=now;heartbeat()}
    if(R.drawing){
      const pts=R.drawing.points,last=pts[pts.length-1];
      if(Math.hypot(p.x-last[0],p.y-last[1])>3){
        pts.push([Math.round(p.x),Math.round(p.y)]);
        const ctx=$("#strokes").getContext("2d");
        drawStroke(ctx,{...R.drawing,points:[last,[Math.round(p.x),Math.round(p.y)]]});
      }
    }else if(R.dragging){
      const d=R.dragging,el=elById(d.id);if(!el)return;
      if(d.resize){
        el.w=Math.max(70,d.w0+(p.x-d.x0));el.h=Math.max(44,d.h0+(p.y-d.y0));
      }else{
        el.x=Math.max(0,Math.min(BW-40,d.ex+(p.x-d.x0)));
        el.y=Math.max(0,Math.min(BH-30,d.ey+(p.y-d.y0)));
      }
      const node=$('#els .el[data-id="'+el.id+'"]');
      if(node){node.style.left=el.x+"px";node.style.top=el.y+"px";node.style.width=el.w+"px";node.style.height=el.h+"px"}
      renderWires();
    }
  });
  const finish=async()=>{
    if(!R)return;
    if(R.drawing){
      const s=R.drawing;R.drawing=null;R.board.strokes.push(s);redrawStrokes();R.dirty=true;
      try{const d=await api("addStroke",{code:R.code,stroke:s});if(d.version)R.version=d.version}
      catch(e){toast(e.message,"err")}finally{R.dirty=false}
    }
    if(R.dragging){const el=elById(R.dragging.id);R.dragging=null;if(el){renderElements();saveElement(el)}}
  };
  board.addEventListener("pointerup",finish);
  board.addEventListener("pointercancel",finish);
  board.addEventListener("dblclick",e=>{
    if(!R||!R.canEdit)return;const node=e.target.closest(".el");
    if(node){const el=elById(node.dataset.id);if(el)openEditor(el)}
  });
}
function onElementPointerDown(e){
  if(!R||!R.canEdit)return;
  if(R.tool==="pen"||R.tool==="highlighter"||R.tool==="eraser"||R.place)return; // board handler draws/places
  const node=e.currentTarget,el=elById(node.dataset.id);if(!el)return;
  e.stopPropagation();
  if(R.selected!==el.id){R.selected=el.id;renderElements()}
  const p=boardPoint(e);
  R.dragging={id:el.id,x0:p.x,y0:p.y,ex:el.x,ey:el.y,w0:el.w||220,h0:el.h||120,resize:!!e.target.closest("[data-resize]")};
  $("#board").setPointerCapture&&e.pointerId!=null&&node.setPointerCapture&&node.setPointerCapture(e.pointerId);
}
function defaultElement(type,p,extra){
  const base={id:uid(),type,x:Math.round(Math.max(10,Math.min(BW-260,p.x-110))),y:Math.round(Math.max(10,Math.min(BH-160,p.y-60))),
    w:240,h:130,text:"",color:R.elColor};
  const defs={
    text:{text:"Double-tap to edit",w:280,h:70,color:"#3c3663",fontSize:26},
    sticky:{text:"New note",w:220,h:200},
    checklist:{text:"Checklist",w:280,h:210,color:"#ffffff",items:[{text:"First task",done:false},{text:"Second task",done:false}]},
    table:{w:380,h:190,color:"#ffffff",rows:[["Item","Owner","Status"],["Task 1","","To do"],["Task 2","","Doing"]]},
    codeblock:{text:"console.log('Hello ONESKETCH');",w:400,h:190,color:"#2c2a4a",lang:"javascript"},
    node:{text:"Idea",w:220,h:88,color:"#c4e6ff"},
    shape:{text:"Shape",w:230,h:160,color:"#c4e6ff",shape:"box"},
    sticker:{text:"⭐",w:110,h:110,color:"transparent"},
    arrow:{x:Math.round(p.x),y:Math.round(p.y),w:240,h:-70,text:"",color:"#5b7fd9"},
    line:{x:Math.round(p.x),y:Math.round(p.y),w:240,h:0,text:"",color:"#5b7fd9"}
  };
  return Object.assign(base,defs[type]||{},{},extra||{});
}
async function placeElement(place,p){
  let el;
  if(place.startsWith("sticker:"))el=defaultElement("sticker",p,{text:place.slice(8)});
  else if(place.startsWith("shape:"))el=defaultElement("shape",p,{shape:place.slice(6),text:place.slice(6)==="diamond"?"Decision":""});
  else el=defaultElement(place,p);
  R.board.elements.push(el);R.selected=el.id;
  if(el.type!=="arrow"&&el.type!=="line"){R.place=null;R.tool="move"}
  renderElements();renderWires();saveElement(el);
  if(["text","sticky","node","codeblock","checklist","table","shape"].includes(el.type))openEditor(el);
  if(R.panel==="tools")openPanel(null);
}
/* editor — always clamped inside the board area */
function openEditor(el){
  if(!R||!R.canEdit)return;R.editing=true;
  const host=$("#editorhost");
  let body="";
  if(el.type==="checklist"){
    body='<label class="lbl">Title</label><input class="field" id="ed-title" value="'+esc(el.text||"")+'">'
      +'<label class="lbl">Items — one per line, start with [x] if done</label>'
      +'<textarea class="field" id="ed-items" rows="7">'+esc((el.items||[]).map(i=>(i.done?"[x] ":"")+i.text).join("\n"))+"</textarea>";
  }else if(el.type==="table"){
    body='<label class="lbl">Cells — commas separate columns, one row per line</label>'
      +'<textarea class="field" id="ed-rows" rows="7">'+esc((el.rows||[]).map(r=>r.join(", ")).join("\n"))+"</textarea>";
  }else if(el.type==="codeblock"){
    body='<label class="lbl">Language</label><input class="field" id="ed-lang" value="'+esc(el.lang||"javascript")+'">'
      +'<label class="lbl">Code</label><textarea class="field" id="ed-text" rows="9" style="font-family:ui-monospace,Menlo,Consolas,monospace">'+esc(el.text||"")+"</textarea>";
  }else{
    body='<label class="lbl">Text</label><textarea class="field" id="ed-text" rows="5">'+esc(el.text||"")+"</textarea>"
      +(el.type==="text"?'<label class="lbl">Size</label><input class="field" id="ed-size" type="range" min="16" max="54" value="'+(el.fontSize||26)+'">':"");
  }
  host.innerHTML='<div class="editor-wrap" id="edwrap"><div class="editor-card glass"><h3>Edit '+esc(el.type)+"</h3>"+body
    +'<div class="row" style="margin-top:16px"><button class="btn primary" id="ed-done" style="flex:1">Done</button>'
    +'<button class="btn" id="ed-cancel">Cancel</button></div></div></div>';
  const close=()=>{host.innerHTML="";R.editing=false};
  $("#ed-cancel").onclick=close;
  $("#edwrap").addEventListener("pointerdown",e=>{if(e.target.id==="edwrap")close()});
  $("#ed-done").onclick=()=>{
    if(el.type==="checklist"){
      el.text=$("#ed-title").value;
      el.items=$("#ed-items").value.split("\n").map(s=>s.trim()).filter(Boolean)
        .map(s=>s.startsWith("[x]")?{text:s.slice(3).trim(),done:true}:{text:s.replace(/^\[\s\]\s*/,""),done:false});
    }else if(el.type==="table"){
      el.rows=$("#ed-rows").value.split("\n").filter(s=>s.trim()).map(s=>s.split(",").map(c=>c.trim()));
    }else{
      el.text=$("#ed-text").value;
      if(el.type==="codeblock")el.lang=$("#ed-lang").value.trim()||"text";
      const sz=$("#ed-size");if(sz)el.fontSize=+sz.value;
    }
    close();renderElements();renderWires();saveElement(el);
  };
  const first=host.querySelector("textarea,input");if(first)first.focus();
}
/* templates */
