"use strict";
/* ONESKETCH extras (rounds 3-5) — lazy-loaded only when ✨ tapped.
   Nothing here runs during drawing unless the user opens it. */
(function(){
const $=s=>document.querySelector(s);
const extras=()=> (R&&R.extras)||[];
const byKind=k=>extras().filter(x=>x.kind===k);
let soundOn=store.get("os_sound",false), ambience=null, followId=null, seenReactions=new Set();
function beep(f,d){if(!soundOn)return;try{const C=window.__osAC||(window.__osAC=new (window.AudioContext||window.webkitAudioContext)());
  const o=C.createOscillator(),g=C.createGain();o.frequency.value=f||660;g.gain.value=.05;o.connect(g);g.connect(C.destination);
  o.start();g.gain.exponentialRampToValueAtTime(.0001,C.currentTime+(d||.12));o.stop(C.currentTime+(d||.12))}catch(e){}}
function confetti(){if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  const host=$("#roomroot");if(!host)return;const c=document.createElement("canvas");c.className="confetti-c";
  c.width=host.clientWidth;c.height=host.clientHeight;host.appendChild(c);const x=c.getContext("2d");
  const ps=Array.from({length:70},()=>({x:Math.random()*c.width,y:-20-Math.random()*120,v:2+Math.random()*3,s:5+Math.random()*6,
    col:["#5b7fd9","#e05a8a","#2e9e6b","#e8912d","#7a5fd0"][Math.floor(Math.random()*5)]}));
  let t=0;(function step(){x.clearRect(0,0,c.width,c.height);ps.forEach(p=>{p.y+=p.v;x.fillStyle=p.col;x.fillRect(p.x,p.y,p.s,p.s*.6)});
    if(++t<110)requestAnimationFrame(step);else c.remove()})()}
async function upsert(item){item.id=item.id||uid();item.clientId=clientId;item.name=myName;
  const d=await api("upsertExtra",{code:R.code,item});R.extras=[...(R.extras||[]).filter(x=>x.id!==d.item.id),d.item];return d.item}
function floatReaction(emoji){const host=$("#boardwrap");if(!host)return;const d=document.createElement("div");
  d.className="float-react";d.textContent=emoji;d.style.left=(30+Math.random()*40)+"%";host.appendChild(d);
  setTimeout(()=>d.remove(),2600);beep(880,.08)}
function onExtras(list){(list||[]).forEach(x=>{if(x.kind==="reaction"&&x.clientId!==clientId&&!seenReactions.has(x.id)){
  seenReactions.add(x.id);floatReaction(x.emoji||"👏")}});
  if(R&&R.panel==="extra"){const h=$("#panelhost");if(h&&!["INPUT","TEXTAREA"].includes(document.activeElement.tagName))render(h)}}
function addEl(el){R.board.elements.push(el);R.selected=el.id;renderElements();renderWires();saveElement(el);updateEmptyHint()}
function stickyAt(text,x,y){addEl({id:uid(),type:"sticky",x:x||620,y:y||360,w:260,h:200,text:String(text).slice(0,1200),
  color:STICKY[Math.floor(Math.random()*STICKY.length)]})}
/* magic paste */
document.addEventListener("paste",async e=>{
  if(!R||!R.canEdit)return;const t=e.target;
  if(t&&(["INPUT","TEXTAREA"].includes(t.tagName)||t.isContentEditable))return;
  const items=[...(e.clipboardData?e.clipboardData.items:[])];
  const img=items.find(i=>i.type.startsWith("image/"));
  if(img){e.preventDefault();const file=img.getAsFile();const url=URL.createObjectURL(file);
    const im=new Image();im.onload=()=>{const sc=Math.min(1,900/im.width);const c=document.createElement("canvas");
      c.width=im.width*sc;c.height=im.height*sc;c.getContext("2d").drawImage(im,0,0,c.width,c.height);
      addEl({id:uid(),type:"image",x:560,y:300,w:460,h:Math.round(460*c.height/c.width),src:c.toDataURL("image/jpeg",.82),color:"#ffffff"});
      toast("Image placed on board 🖼️","ok")};im.src=url;return}
  const text=e.clipboardData&&e.clipboardData.getData("text");
  if(text&&text.trim()){e.preventDefault();stickyAt(text.trim());toast("Pasted as sticky note 📝","ok")}
});
/* double-tap empty board = sticky; long-press radial (move tool only) */
document.addEventListener("dblclick",e=>{
  if(!R||!R.canEdit)return;const b=e.target.closest&&e.target.closest("#board");
  if(b&&!e.target.closest(".el")){const p=boardPoint(e);stickyAt("New note",Math.round(p.x-110),Math.round(p.y-80));
    const el=R.board.elements[R.board.elements.length-1];openEditor(el)}
});
let lpTimer=null;
document.addEventListener("pointerdown",e=>{
  if(!R||!R.canEdit||R.tool!=="move")return;if(!e.target.closest||!e.target.closest("#board")||e.target.closest(".el,.panel,.mainbar"))return;
  const x=e.clientX,y=e.clientY,p=boardPoint(e);
  lpTimer=setTimeout(()=>{showRadial(x,y,p)},620);
  const clear=()=>{clearTimeout(lpTimer);document.removeEventListener("pointerup",clear);document.removeEventListener("pointermove",mv)};
  const mv=ev=>{if(Math.hypot(ev.clientX-x,ev.clientY-y)>12)clear()};
  document.addEventListener("pointerup",clear);document.addEventListener("pointermove",mv);
});
function showRadial(x,y,p){const old=$(".radial");if(old)old.remove();
  const d=document.createElement("div");d.className="radial glass";d.style.left=x+"px";d.style.top=y+"px";
  d.innerHTML=[["sticky","🗒 Sticky"],["text","T Text"],["shape:box","▭ Shape"],["node","◯ Node"],["arrow","➜ Arrow"]]
    .map(([k,l])=>'<button class="btn small" data-rad="'+k+'">'+l+"</button>").join("");
  document.body.appendChild(d);
  d.querySelectorAll("[data-rad]").forEach(b=>b.onclick=()=>{d.remove();placeElement(b.dataset.rad,p)});
  setTimeout(()=>document.addEventListener("pointerdown",function h(ev){if(!d.contains(ev.target)){d.remove();document.removeEventListener("pointerdown",h)}}),50);
}
/* follow member: click avatar */
document.addEventListener("click",e=>{
  const av=e.target.closest&&e.target.closest("#presence .avatar");if(!av||!R)return;
  const peers=R.peers.filter(p=>p.clientId!==clientId);const idx=[...document.querySelectorAll("#presence .avatar")].indexOf(av);
  const peer=peers[idx-1];if(!peer){toast("That's you 🙂");return}
  followId=followId===peer.clientId?null:peer.clientId;
  toast(followId?("Following "+(peer.name||"member")+" — tap again to stop"):"Follow stopped","ok");
  if(followId){const iv=setInterval(()=>{if(!R||followId!==peer.clientId){clearInterval(iv);return}
    const p=R.peers.find(x=>x.clientId===peer.clientId);if(p&&window.OSPro&&OSPro.centerOn)OSPro.centerOn(p.x,p.y)},900)}
});
function section(title,body){return '<div class="toolgroup">'+title+'</div>'+body}
function btn(id,label){return '<button class="tool" id="'+id+'">'+label+'</button>'}
function render(host){
  if(!R)return;
  const polls=byKind("poll").filter(p=>p.open), anon=byKind("anon"), games=byKind("game").filter(g=>g.open);
  const challenge=["Draw your dream house in 2 minutes 🏠","Mind-map your exam revision 🗺","Sketch a logo for a chai stall ☕",
    "Draw a robot that helps students 🤖","Plan a hackathon idea board 🚀"][new Date().getDate()%5];
  panelShell(host,"side-panel","✨ More fun & tools",
    section("React","<div class='toolgrid'>"+["👏","❤️","😂","🎉","👍","🔥"].map(e=>'<button class="tool react-btn" data-react="'+e+'">'+e+"</button>").join("")+"</div>")
    +section("Board",'<div class="toolgrid">'+btn("x-tidy","🧹 Tidy up")+btn("x-shape","⭕ Clean shape")
      +btn("x-search","🔍 Search board")+btn("x-focus","🎯 Focus mode")+btn("x-spot","🔦 Spotlight")
      +btn("x-copyimg","📋 Copy as image")+btn("x-qr","▦ QR corner")+btn("x-recap","🧾 Session recap")+"</div>"
      +'<label class="lbl">Background theme</label><div class="toolgrid">'
      +[["paper","📄 Paper"],["grid","▦ Grid"],["pastel","🌸 Pastel"],["dark","🌙 Dark"]].map(([k,l])=>'<button class="tool" data-theme="'+k+'">'+l+"</button>").join("")+"</div>")
    +section("Poll",'<input class="field" id="poll-q" placeholder="Poll question" maxlength="120">'
      +'<input class="field" id="poll-o" placeholder="Options, comma separated" maxlength="200" style="margin-top:6px">'
      +'<button class="btn primary" id="poll-go" style="width:100%;margin-top:8px">Start poll</button><div id="poll-list">'
      +polls.map(p=>{const votes=byKind("pollvote").filter(v=>v.pollId===p.id);
        return '<div class="poll-box"><b>'+esc(p.text)+"</b>"+(p.options||[]).map((o,i)=>{
          const n=votes.filter(v=>v.choice===i).length;const pct=votes.length?Math.round(n/votes.length*100):0;
          return '<button class="poll-opt" data-poll="'+p.id+'" data-choice="'+i+'">'+esc(o)+" · "+n+" ("+pct+'%)<span class="poll-bar" style="width:'+pct+'%"></span></button>'}).join("")+"</div>"}).join("")+"</div>")
    +section("Anonymous questions",'<div class="row"><input class="field" id="anon-in" placeholder="Ask anonymously…" maxlength="300" style="flex:1">'
      +'<button class="btn primary" id="anon-go">Ask</button></div><div id="anon-list">'
      +anon.slice(-12).reverse().map(a=>'<div class="anon-q">❓ '+esc(a.text)
        +(R.canEdit?' <button class="btn small danger" data-anon-del="'+a.id+'">Delete</button>':"")+"</div>").join("")+"</div>")
    +section("Draw & guess",games.length?'<p class="muted small">Game running! Guess the drawing:</p><div class="row"><input class="field" id="guess-in" placeholder="Your guess" style="flex:1"><button class="btn primary" id="guess-go">Guess</button></div>'
      :'<div class="row"><input class="field" id="game-word" placeholder="Secret word (drawer)" maxlength="40" style="flex:1"><button class="btn primary" id="game-go">Start game</button></div>')
    +section("Create together",'<div class="toolgrid">'+btn("x-breakout","🧩 Breakout boards")+btn("x-notebook","📷 Notebook photo")
      +btn("x-voicecmd","🎤 Voice command")+btn("x-calendar","📅 Schedule session")+btn("x-attend","🧾 Attendance report")
      +btn("x-timeline","🕰 Version timeline")+btn("x-embed","</> Embed code")+btn("x-achieve","🏆 Achievements")+"</div>")
    +section("Daily challenge",'<p class="muted small">'+challenge+'</p><button class="btn" id="x-challenge" style="width:100%">Start challenge board</button>')
    +section("Templates",'<input class="field" id="tpl-search" placeholder="Search templates…" style="margin-bottom:6px"><div class="toolgrid" id="tpl-list"></div>')
    +section("Settings",'<div class="toolgrid">'
      +'<button class="tool" id="x-sound">'+(soundOn?"🔊 Sound on":"🔇 Sound off")+"</button>"
      +btn("x-ambience",ambience?"🎵 Ambience on":"🎵 Ambience")
      +'<button class="tool" id="x-lang">🌐 Language: '+esc(store.get("os_lang","English"))+"</button>"
      +btn("x-hand","✍️ Handwriting to text")+"</div>"
      +'<p class="muted small">Paste (Ctrl+V) any image/text/link onto the board. Double-tap board = sticky. Long-press = quick menu. Tap a member avatar to follow them.</p>')
  );
  const on=(id,fn)=>{const el=document.getElementById(id);if(el)el.onclick=fn};
  host.querySelectorAll("[data-react]").forEach(b=>b.onclick=async()=>{floatReaction(b.dataset.react);
    try{await upsert({kind:"reaction",emoji:b.dataset.react})}catch(e){}});
  host.querySelectorAll("[data-theme]").forEach(b=>b.onclick=()=>{store.set("os_theme_"+R.code,b.dataset.theme);applyTheme();toast("Theme: "+b.textContent,"ok")});
  on("x-tidy",tidy);on("x-shape",cleanShape);on("x-search",searchBoard);on("x-recap",recap);
  on("x-focus",()=>{document.body.classList.toggle("focus-mode");toast("Focus mode — tap ✨ again / Esc to exit")});
  on("x-spot",()=>{document.body.classList.toggle("spotlight");setTool("laser");toast("Spotlight on — laser pointer active 🔦")});
  on("x-copyimg",async()=>{try{await preloadExportImages();renderBoardCanvas().toBlob(async b=>{
    try{await navigator.clipboard.write([new ClipboardItem({"image/png":b})]);toast("Board image copied 📋","ok")}
    catch(e){downloadBlob(b,"onesketch-"+R.code+".png");toast("Copy not allowed here — PNG downloaded instead","ok")}}) }catch(e){toast(e.message,"err")}});
  on("x-qr",toggleQR);
  on("poll-go",async()=>{const q=$("#poll-q").value.trim();const opts=$("#poll-o").value.split(",").map(s=>s.trim()).filter(Boolean);
    if(!q||opts.length<2){toast("Add a question + at least 2 options.","err");return}
    try{await upsert({kind:"poll",text:q,options:opts});render(host)}catch(e){toast(e.message,"err")}});
  host.querySelectorAll("[data-poll]").forEach(b=>b.onclick=async()=>{
    try{await upsert({id:"pv-"+b.dataset.poll+"-"+clientId,kind:"pollvote",pollId:b.dataset.poll,choice:+b.dataset.choice});
      beep(990,.07);render(host)}catch(e){toast(e.message,"err")}});
  on("anon-go",async()=>{const v=$("#anon-in").value.trim();if(!v)return;
    try{await upsert({kind:"anon",text:v});render(host)}catch(e){toast(e.message,"err")}});
  host.querySelectorAll("[data-anon-del]").forEach(b=>b.onclick=async()=>{
    try{await api("deleteExtra",{code:R.code,id:b.dataset.anonDel,clientId});
      R.extras=R.extras.filter(x=>x.id!==b.dataset.anonDel);render(host)}catch(e){toast(e.message,"err")}});
  on("game-go",async()=>{const w=$("#game-word").value.trim();if(!w){toast("Enter a secret word.","err");return}
    try{await upsert({kind:"game",word:w});toast("Game started — draw it! 🎨 Others guess in ✨ panel.","ok");render(host)}catch(e){toast(e.message,"err")}});
  on("guess-go",async()=>{const g=$("#guess-in").value.trim().toLowerCase();const game=games[0];
    if(game&&g===String(game.word||"").toLowerCase()){confetti();toast("🎉 Correct! You guessed it!","ok");
      try{await upsert({id:game.id,kind:"game",word:game.word,open:false})}catch(e){} render(host)}
    else toast("Not yet — keep guessing!","err")});
  on("x-breakout",async()=>{const n=prompt("How many breakout boards? (2-6)","3");const count=Math.max(2,Math.min(6,+n||3));
    const links=[];for(let i=1;i<=count;i++){const d=await api("createRoom",{name:R.room.name+" · Team "+i,visibility:"open"});
      links.push("Team "+i+": "+roomUrl(d.room.code))}
    stickyAt("🧩 Breakout boards\n"+links.join("\n"),480,300);toast("Breakout boards created — links on sticky 🧩","ok")});
  on("x-notebook",()=>{const inp=document.createElement("input");inp.type="file";inp.accept="image/*";
    inp.onchange=()=>{const f=inp.files[0];if(!f)return;const url=URL.createObjectURL(f);const im=new Image();
      im.onload=()=>{const sc=Math.min(1,900/im.width);const c=document.createElement("canvas");
        c.width=im.width*sc;c.height=im.height*sc;c.getContext("2d").drawImage(im,0,0,c.width,c.height);
        addEl({id:uid(),type:"image",x:300,y:180,w:560,h:Math.round(560*c.height/c.width),src:c.toDataURL("image/jpeg",.82),color:"#ffffff"});
        stickyAt("📷 Notebook photo placed.\nAdd mind-map nodes around it (＋ → Mind node), or use Smart layout with the topic.",980,220);
        toast("Photo placed — add nodes around it 📷","ok")};im.src=url};inp.click()});
  on("x-voicecmd",voiceCommand);
  on("x-calendar",()=>{const when=prompt("Session date/time (e.g. 2027-01-05T18:00)","");if(!when)return;
    const d=new Date(when);if(isNaN(d))return toast("Invalid date.","err");
    const end=new Date(d.getTime()+3600000);const fmt=x=>x.toISOString().replace(/[-:]/g,"").split(".")[0]+"Z";
    const url="https://calendar.google.com/calendar/render?action=TEMPLATE&text="+encodeURIComponent("ONESKETCH session "+R.code)
      +"&dates="+fmt(d)+"/"+fmt(end)+"&details="+encodeURIComponent("Join: "+roomUrl(R.code));
    window.open(url,"_blank");stickyAt("📅 Session scheduled\n"+d.toLocaleString()+"\n"+roomUrl(R.code),520,320)});
  on("x-attend",()=>{const names=[myName,...R.peers.filter(p=>p.clientId!==clientId).map(p=>p.name||"Guest")];
    const html="<h1>Attendance — "+esc(R.room.name)+"</h1><p>"+new Date().toLocaleString()+" · Room "+esc(R.code)+"</p><ol>"
      +names.map(n=>"<li>"+esc(n)+"</li>").join("")+"</ol>";
    const w=window.open("","_blank");w.document.write(html);w.document.close();w.print()});
  on("x-timeline",async()=>{try{const d=await api("listSnapshots",{code:R.code});const snaps=d.snapshots||[];
    if(!snaps.length)return toast("No saved versions yet — Save panel first.");
    const pick=prompt("Versions:\n"+snaps.map((s,i)=>(i+1)+". "+s.name+" · "+new Date(s.at).toLocaleString()).join("\n")+"\nType number to restore (current board auto-saved first):","");
    const s=snaps[+pick-1];if(!s)return;await api("restoreSnapshot",{code:R.code,id:s.id,by:myName});
    toast("Version restored 🕰","ok");setTimeout(()=>location.reload(),600)}catch(e){toast(e.message,"err")}});
  on("x-embed",()=>{const code='<iframe src="'+location.origin+'/embed.html#'+R.code+'" width="900" height="560" style="border:0;border-radius:16px" loading="lazy"></iframe>';
    copyText(code,"Embed code")});
  on("x-achieve",()=>{const rooms=store.get("os_rooms",[]).length;const streak=store.get("os_streak",1);
    toast("🏆 Boards joined: "+rooms+" · Day streak: "+streak+" · Keep hosting!","ok")});
  on("x-challenge",async()=>{try{const d=await api("createRoom",{name:"Daily challenge",visibility:"open"});
    location.hash="#/room/"+d.room.code;setTimeout(()=>stickyAt("🏆 Daily challenge\n"+challenge,560,320),1200)}catch(e){toast(e.message,"err")}});
  on("x-sound",()=>{soundOn=!soundOn;store.set("os_sound",soundOn);beep(760,.1);render(host)});
  on("x-ambience",toggleAmbience);
  on("x-lang",()=>{const langs=["English","Hindi","Kannada"];const cur=store.get("os_lang","English");
    const next=langs[(langs.indexOf(cur)+1)%langs.length];store.set("os_lang",next);applyLang();render(host);
    toast("Language: "+next+" (main tools)","ok")});
  on("x-hand",async()=>{try{const h=await fetch("/api/app?action=health").then(r=>r.json());
    toast(h.ai==="gemini"?"Select strokes, then Smart layout can label them ✨":"Handwriting-to-text needs Gemini key — not active yet. No fake OCR.","err")}catch(e){toast("Could not check AI status.","err")}});
  renderTemplates("");
  const ts=$("#tpl-search");if(ts)ts.oninput=()=>renderTemplates(ts.value.toLowerCase());
  applyTheme();applyLang();
}
function renderTemplates(q){const host=$("#tpl-list");if(!host)return;
  const favs=store.get("os_tpl_favs",[]);
  const all=[["mindmap","🗺 Mind map"],["flowchart","⬇ Flowchart"],["kanban","▦ Kanban"],["swot","🎯 SWOT"],["planner","📅 Planner"],["brainstorm","💡 Brainstorm"],["classroom","🏫 Classroom"]];
  host.innerHTML=all.filter(([k,l])=>l.toLowerCase().includes(q||""))
    .map(([k,l])=>'<button class="tool" data-tpl="'+k+'">'+(favs.includes(k)?"⭐ ":"")+l+'</button><button class="tool" data-fav="'+k+'" aria-label="Favourite">'+(favs.includes(k)?"★":"☆")+"</button>").join("");
  host.querySelectorAll("[data-tpl]").forEach(b=>b.onclick=async()=>{try{const d=await api("createTemplateRoom",{template:b.dataset.tpl});
    location.hash="#/room/"+d.room.code}catch(e){toast(e.message,"err")}});
  host.querySelectorAll("[data-fav]").forEach(b=>b.onclick=()=>{let f=store.get("os_tpl_favs",[]);
    f=f.includes(b.dataset.fav)?f.filter(x=>x!==b.dataset.fav):[...f,b.dataset.fav];store.set("os_tpl_favs",f);renderTemplates(q)});
}
function applyTheme(){const wrap=$("#boardwrap");if(!wrap||!R)return;
  wrap.classList.remove("theme-paper","theme-grid","theme-pastel","theme-dark");
  wrap.classList.add("theme-"+store.get("os_theme_"+R.code,"paper"))}
const LANG={Hindi:{Move:"हिलाएँ",Pen:"पेन",Eraser:"रबर",Text:"पाठ",Sticky:"नोट",Shape:"आकार",Arrow:"तीर",More:"और",Undo:"वापस"},
  Kannada:{Move:"ಚಲಿಸಿ",Pen:"ಪೆನ್",Eraser:"ಅಳಿಸು",Text:"ಪಠ್ಯ",Sticky:"ಟಿಪ್ಪಣಿ",Shape:"ಆಕಾರ",Arrow:"ಬಾಣ",More:"ಇನ್ನಷ್ಟು",Undo:"ಹಿಂತಿರುಗಿ"}};
function applyLang(){const lang=store.get("os_lang","English");const map=LANG[lang]||{};
  document.querySelectorAll("#mainbar .mt small").forEach(s=>{if(!s.dataset.en)s.dataset.en=s.textContent;
    s.textContent=map[s.dataset.en]||s.dataset.en})}
function tidy(){const els=R.board.elements.filter(e=>!["connector","arrow","line","frame"].includes(e.type)&&!e.locked);
  if(!els.length)return toast("Nothing to tidy.");
  const prev=els.map(e=>({id:e.id,x:e.x,y:e.y}));
  els.slice().sort((a,b)=>a.y-b.y||a.x-b.x).forEach((e,i)=>{e.x=60+(i%4)*380;e.y=60+Math.floor(i/4)*260;saveElement(e)});
  renderElements();renderWires();
  toast("Tidied 🧹 (Ctrl+Z won't undo layout — drag to adjust)","ok");beep(720,.09)}
function cleanShape(){const s=R.board.strokes[R.board.strokes.length-1];
  if(!s)return toast("Draw a rough circle or box first.","err");
  const xs=s.points.map(p=>p[0]),ys=s.points.map(p=>p[1]);
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
  const ratio=w/Math.max(1,h);const shape=ratio>0.75&&ratio<1.35?"circle":"box";
  addEl({id:uid(),type:"shape",shape,x,y,w:Math.max(90,w),h:Math.max(70,h),text:"",color:"#c4e6ff"});
  toast("Clean "+shape+" added ⭕ (original stroke kept underneath)","ok")}
function searchBoard(){const q=prompt("Search board text:","");if(!q)return;const needle=q.toLowerCase();
  const hit=R.board.elements.find(e=>String(e.text||"").toLowerCase().includes(needle))
    ||R.board.codeDocs.find(d=>String(d.content||"").toLowerCase().includes(needle));
  if(!hit)return toast("Not found on this board.","err");
  if(hit.x!=null){R.selected=hit.id;renderElements();if(window.OSPro&&OSPro.centerOn)OSPro.centerOn(hit.x+(hit.w||200)/2,hit.y+(hit.h||100)/2);
    toast("Found: "+String(hit.text||"").slice(0,60),"ok")}
  else toast("Found in code file: "+hit.name,"ok")}
function recap(){const lines=["🧾 ONESKETCH session recap — "+R.room.name,"Room "+R.code+" · "+new Date().toLocaleString(),
  "Elements: "+R.board.elements.length+" · Strokes: "+R.board.strokes.length+" · Chat: "+R.chat.length+" · Code files: "+R.board.codeDocs.length,
  "Members now: "+(R.peers.length+1),"Join: "+roomUrl(R.code)];
  copyText(lines.join("\n"),"Recap");toast("Recap copied — share anywhere 🧾","ok")}
async function toggleQR(){let d=$("#qr-corner");if(d){d.remove();return}
  d=document.createElement("div");d.id="qr-corner";d.className="qr-corner glass";
  d.innerHTML='<canvas width="132" height="132" aria-label="Join QR"></canvas><div>Scan to join · '+esc(R.code)+"</div>";
  $("#roomroot").appendChild(d);
  try{const mod=await import("/vendor-qrcode.mjs");const qr=mod.default(0,"M");qr.addData(roomUrl(R.code));qr.make();
    const n=qr.getModuleCount(),cell=132/(n+8),ctx=d.querySelector("canvas").getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,132,132);ctx.fillStyle="#2e2a4f";
    for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(qr.isDark(r,c))ctx.fillRect((c+4)*cell,(r+4)*cell,cell,cell)}catch(e){toast("QR failed to load.","err");d.remove()}}
function toggleAmbience(){if(ambience){ambience.forEach(o=>{try{o.stop()}catch(e){}});ambience=null;toast("Ambience off");return}
  try{const C=window.__osAC||(window.__osAC=new (window.AudioContext||window.webkitAudioContext)());
    ambience=[196,247,294].map(f=>{const o=C.createOscillator(),g=C.createGain();o.type="sine";o.frequency.value=f;
      g.gain.value=.015;o.connect(g);g.connect(C.destination);o.start();return o});
    toast("🎵 Soft ambience on (generated tones)","ok")}catch(e){toast("Audio not available.","err")}}
function voiceCommand(){const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SR)return toast("Voice commands not supported in this browser — type instead.","err");
  const rec=new SR();rec.lang="en-IN";toast("🎤 Listening… say: add sticky … / start timer");
  rec.onresult=e=>{const t=e.results[0][0].transcript.toLowerCase();
    if(t.includes("sticky"))stickyAt(t.replace(/.*sticky/,"").trim()||"Voice note");
    else if(t.includes("timer")){openPanel("session");toast("Timer panel open ⏱")}
    else stickyAt(t)};
  rec.onerror=()=>toast("Could not hear that — try again.","err");rec.start()}
/* streak */
try{const today=new Date().toDateString();const last=store.get("os_last_day","");
  if(last!==today){store.set("os_streak",last===new Date(Date.now()-864e5).toDateString()?store.get("os_streak",1)+1:1);
    store.set("os_last_day",today)}}catch(e){}
window.OSExtra={render,onExtras,confetti,applyTheme,applyLang};
})();
