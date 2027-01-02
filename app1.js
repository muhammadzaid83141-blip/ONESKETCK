"use strict";
/* ONESKETCH frontend — vanilla JS, no external resources. */
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=()=>Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4);
const COLORS=["#5b7fd9","#7a5fd0","#e05a8a","#2e9e6b","#e8912d","#2aa5b8","#d6455a","#8a6d1f"];
const STICKY=["#fff3a6","#ffd6e8","#c9f2d8","#c4e6ff","#e6defc","#ffe3c2"];
const store={
  get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
};
let clientId=store.get("os_client",""); if(!clientId){clientId=uid();store.set("os_client",clientId)}
let myName=store.get("os_name",""), myColor=store.get("os_color",COLORS[Math.floor(Math.random()*COLORS.length)]);
store.set("os_color",myColor);
let user=null, userChecked=false;
function toast(msg,kind){
  const t=document.createElement("div");t.className="toast"+(kind?" "+kind:"");
  const span=document.createElement("span");span.textContent=msg;t.appendChild(span);
  const x=document.createElement("button");x.className="toast-x";x.textContent="✕";x.setAttribute("aria-label","Dismiss message");
  x.onclick=()=>t.remove();t.appendChild(x);
  $("#toasts").appendChild(t);setTimeout(()=>t.remove(),kind==="err"?8000:4200);
}
function autoGuestName(){if(!myName){myName="Guest "+Math.floor(1000+Math.random()*9000);store.set("os_name",myName)}return myName}
function parseRoomCode(v){v=String(v||"").trim();const m=v.match(/join\/([A-Za-z0-9-]+)/)||v.match(/room\/([A-Za-z0-9-]+)/);if(m)v=m[1];return v.replace(/[^A-Za-z0-9]/g,"").toUpperCase().slice(0,12)}
async function api(action,params){
  let res;
  try{
    const ctl=new AbortController();const killer=setTimeout(()=>ctl.abort(),15000);
    try{res=await fetch("/api/app?action="+encodeURIComponent(action),{
      method:"POST",credentials:"same-origin",signal:ctl.signal,
      headers:{"Content-Type":"application/json"},body:JSON.stringify(params||{})
    })}finally{clearTimeout(killer)}
  }catch(e){const err=new Error("Network problem — check your connection and try again.");err.status=0;err.code="network";throw err}
  let data=null; try{data=await res.json()}catch(e){}
  if(!data){const err=new Error("Server is busy right now. Please try again in a moment.");err.status=res.status;err.code="server";throw err}
  if(!data.ok){const err=new Error(data.error||"Something went wrong. Please try again.");err.status=res.status;err.code=data.code||"";throw err}
  return data;
}
async function ensureUser(force){
  if(userChecked&&!force) return user;
  try{const d=await api("me",{});user=d.user||null}catch(e){user=null}
  userChecked=true;
  if(user){myName=user.name||myName;if(user.color)myColor=user.color;store.set("os_name",myName);store.set("os_color",myColor)}
  return user;
}
function rememberRoom(code){if(!code)return;let r=store.get("os_rooms",[]);r=[code,...r.filter(c=>c!==code)].slice(0,40);store.set("os_rooms",r)}
async function copyText(txt,label){
  try{await navigator.clipboard.writeText(txt);toast((label||"Copied")+(txt.length<=14?": "+txt:" copied"),"ok")}
  catch(e){toast("Copy this: "+txt)}
}
function downloadBlob(blob,name){const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000)}
function initial(name){return esc((name||"?").trim().charAt(0).toUpperCase()||"?")}
function avatarHTML(name,color,extra){return '<span class="avatar '+(extra||"")+'" style="background:'+esc(color||"#5b7fd9")+'" title="'+esc(name||"Guest")+'">'+initial(name)+"</span>"}
const GOOGLE_G='<svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>';
function googleBtnHTML(style){return '<a class="btn google" href="/api/app?action=google-start"'+(style?' style="'+style+'"':"")+'>'+GOOGLE_G+'Continue with Google</a>'}
function topbar(){
  return '<header class="topbar glass"><a class="logo" href="#/"><img src="/icon.svg" alt="">ONESKETCH</a><span class="spacer"></span>'
    +'<a class="btn small" href="/templates.html">Templates</a><a class="btn small" href="/pricing.html">Pricing</a>'
    +'<a class="btn small" href="#/dashboard">Dashboard</a><a class="btn small" href="#/teams">Teams</a>'
    +'<a class="btn small primary" href="#/create">+ Free board</a>'
    +(user?'<a class="btn small" href="#/account">'+initial(user.name)+" "+esc(user.name)+"</a>"
          :'<a class="btn small" href="#/login">Log in</a>')+"</header>";
}
function askGuestName(){
  if(myName) return Promise.resolve(myName);
  return new Promise(resolve=>{
    const app=$("#app");
    app.innerHTML=topbar()+'<main class="wrap"><div class="card glass center-box"><h2>What should we call you?</h2>'
      +'<p class="muted">Your name shows on your cursor so friends know who is sketching.</p>'
      +'<label class="lbl">Your name</label><input class="field" id="gn" maxlength="30" placeholder="e.g. Alex" autocomplete="name">'
      +'<label class="lbl">Your colour</label><div class="swatches" id="gsw">'
      +COLORS.map(c=>'<button type="button" class="swatch'+(c===myColor?" sel":"")+'" data-c="'+c+'" style="background:'+c+'" aria-label="colour"></button>').join("")
      +'</div><div class="row" style="margin-top:20px"><button class="btn primary" id="ggo" style="flex:1">Continue</button>'
      +'<a class="btn" href="#/login">Log in instead</a></div></div></main>';
    $("#gsw").onclick=e=>{const b=e.target.closest("[data-c]");if(!b)return;myColor=b.dataset.c;store.set("os_color",myColor);
      $$("#gsw .swatch").forEach(s=>s.classList.toggle("sel",s.dataset.c===myColor))};
    const go=()=>{const v=$("#gn").value.trim();if(!v){toast("Please enter a name.","err");return}
      myName=v;store.set("os_name",v);resolve(v)};
    $("#ggo").onclick=go;$("#gn").onkeydown=e=>{if(e.key==="Enter")go()};$("#gn").focus();
  });
}


/* ---------------- Growth: invite / share loop ---------------- */
function roomUrl(code){return location.origin+location.pathname+"#/join/"+encodeURIComponent(code)}
function siteUrl(){return location.origin+"/"}
function inviteStripHTML(url,text){
  const u=encodeURIComponent(url), t=encodeURIComponent(text), tu=encodeURIComponent(text+" "+url);
  const btn=(href,label)=>'<a class="btn small invite-btn" target="_blank" rel="noopener noreferrer" href="'+href+'">'+label+"</a>";
  return '<div class="invite-strip">'
    +btn("https://wa.me/?text="+tu,"💬 WhatsApp")
    +btn("https://t.me/share/url?url="+u+"&text="+t,"✈️ Telegram")
    +btn("https://twitter.com/intent/tweet?text="+t+"&url="+u,"𝕏 Post")
    +btn("https://www.linkedin.com/sharing/share-offsite/?url="+u,"in LinkedIn")
    +'<button type="button" class="btn small invite-btn" data-invite-copy="'+esc(url)+'">🔗 Copy link</button></div>';
}
function bindInviteStrip(root){
  (root||document).querySelectorAll("[data-invite-copy]").forEach(b=>b.onclick=()=>copyText(b.dataset.inviteCopy,"Link"));
}
function markFreshRoom(code){store.set("os_fresh_room",code)}
function maybeSharePrompt(code){
  if(store.get("os_fresh_room","")!==code) return;
  store.set("os_fresh_room","");
  const host=$("#roomroot")||document.body; if(!host) return;
  const d=document.createElement("div"); d.className="share-prompt glass"; d.setAttribute("role","dialog");
  d.setAttribute("aria-label","Invite people to this board");
  d.innerHTML='<button type="button" class="share-prompt-x" aria-label="Dismiss">✕</button>'
    +"<h3>🎉 Your board is ready — bring your team/class</h3>"
    +'<p class="muted small">Anyone with the link joins as a guest in seconds — no sign-up. Room code <b>'+esc(code)+"</b></p>"
    +inviteStripHTML(roomUrl(code),"Join my ONESKETCH board (code "+code+") — draw, write, map, chat and code together live, no sign-up:");
  host.appendChild(d); bindInviteStrip(d);
  d.querySelector(".share-prompt-x").onclick=()=>d.remove();
}
async function createBoardFlow(name,visibility){
  autoGuestName();
  const d=await api("createRoom",{name:name||"Untitled board",visibility:visibility||"open"});
  rememberRoom(d.room.code); markFreshRoom(d.room.code);
  location.hash="#/room/"+d.room.code;
  return d.room.code;
}
function isInviteArrival(code){
  code=String(code||"").toUpperCase();
  if(store.get("os_join_ok","")===code){store.set("os_join_ok","");return false}
  if(user) return false;
  return !store.get("os_rooms",[]).includes(code);
}
async function viewJoinWelcome(code){
  code=String(code||"").toUpperCase();
  await ensureUser();
  $("#app").innerHTML=topbar()+'<main class="wrap"><div class="card glass center-box" style="text-align:center">'
    +'<div style="font-size:44px;line-height:1">🎉</div><h2>You\'re invited to a board!</h2>'
    +'<p class="muted">Join room <span class="codechip">'+esc(code)+'</span> and draw, write, map, chat, talk and code together live.</p>'
    +'<p class="muted small">✏️ Draw &nbsp;·&nbsp; 📝 Sticky notes &nbsp;·&nbsp; 🗺️ Mind maps &nbsp;·&nbsp; 💬 Chat &nbsp;·&nbsp; 🎙️ Voice &nbsp;·&nbsp; 💻 Code canvas</p>'
    +(user?"":'<label class="lbl" style="text-align:left">Your name (shows on your cursor)</label>'
      +'<input class="field" id="jw-name" maxlength="30" placeholder="e.g. Alex" autocomplete="name" value="'+esc(myName)+'">')
    +'<button class="btn primary" id="jw-join" style="width:100%;margin-top:18px;padding:15px;font-size:17px">Join board — free, no sign-up</button>'
    +'<div class="or-divider"><span>or</span></div>'
    +'<button class="btn" id="jw-create" style="width:100%;padding:13px">+ Create your own free board</button>'
    +'<p class="muted small">Guests sketch right away. <a href="#/login">Log in</a> only if you want boards &amp; teams saved to an account.</p>'
    +"</div></main>";
  const join=()=>{
    if(!user){const v=$("#jw-name").value.trim();myName=v||autoGuestName();store.set("os_name",myName)}
    store.set("os_join_ok",code);location.hash="#/room/"+encodeURIComponent(code)};
  $("#jw-join").onclick=join;
  const inp=$("#jw-name"); if(inp){inp.onkeydown=e=>{if(e.key==="Enter")join()}; if(!myName)inp.focus()}
  $("#jw-create").onclick=async e=>{const b=e.currentTarget;b.disabled=true;b.textContent="Creating…";
    try{await createBoardFlow()}catch(err){toast(err.message,"err");b.disabled=false;b.textContent="+ Create your own free board"}};
}

/* ---------------- Front page ---------------- */
async function viewHome(){
  await ensureUser();
  const tiles=[["✏️","Draw","Pen, highlighter and eraser on one live board."],
    ["📝","Write","Text, sticky notes, checklists and tables."],
    ["🗺️","Map","Mind maps, shapes, arrows and templates."],
    ["💬","Chat","Talk in text without leaving the board."],
    ["🎙️","Voice","Join voice and think out loud together."],
    ["💻","Code","A code canvas with files, run and preview."]];
  $("#app").innerHTML=topbar()+'<main class="wrap">'
    +'<section class="hero glass"><h1>ONESKETCH</h1>'
    +'<p class="tagline">Draw, write, map, chat, talk and code — together, live, on one simple board for everyone.</p>'
    +'<div class="hero-actions"><button class="btn primary hero-create" id="create">✏️ Create free board — no sign-up</button></div>'
    +'<form class="joinbox" id="joinf"><input class="field" id="joincode" maxlength="200" placeholder="ROOM CODE or invite link" aria-label="Room code">'
    +'<button class="btn primary" type="submit">Join board</button></form>'
    +'<p class="muted small">Guest-first: create or join in seconds, invite with a link or code. '
    +(user?'<a href="#/dashboard">Open my dashboard</a>'
          :'Want boards saved? <a href="#/login">Log in / sign up</a>')+"</p></section>"
    +'<div class="feature-chips"><span>✏️ Draw live</span><span>🎙️ Voice + chat</span><span>💻 Code canvas</span></div>'
    +'<section class="board-preview glass" aria-hidden="true"><svg viewBox="0 0 640 300" class="preview-svg"><path class="pv-line" d="M40 220 C160 90 260 260 380 130 S560 70 600 150" fill="none" stroke="#5b7fd9" stroke-width="7" stroke-linecap="round"/><rect x="70" y="52" width="150" height="96" rx="16" fill="#fff3a6"/><text x="92" y="94" font-size="21" fill="#3c3663">Idea!</text><circle cx="470" cy="84" r="42" fill="#c9f2d8"/><text x="470" y="92" font-size="19" text-anchor="middle" fill="#3c3663">Map</text><rect x="400" y="196" width="180" height="64" rx="14" fill="#2c2a4a"/><text x="420" y="236" font-size="18" fill="#9fd8f2" font-family="monospace">code.together()</text><g class="pv-cursor"><path d="M0 0 L20 12 L12 14 L9 24 Z" fill="#e05a8a" stroke="#fff"/><rect x="14" y="16" width="58" height="24" rx="12" fill="#e05a8a"/><text x="24" y="33" font-size="14" fill="#fff">Alex</text></g></svg></section>'
    +"</section>"
    +"<footer>ONESKETCH — one board, everyone together. Made for ideas, classes, teams and friends.<br>"
    +'<a href="/free-online-whiteboard.html">Free online whiteboard</a> · <a href="/collaborative-whiteboard.html">Collaborative whiteboard</a> · <a href="/mind-map-maker.html">Mind map maker</a> · <a href="/group-project-board.html">Group project board</a> · <a href="/classroom-whiteboard.html">Classroom whiteboard</a> · <a href="/code-collaboration.html">Code collaboration</a><br>'
    +'<a href="/templates.html">Template gallery</a> · <a href="/pricing.html">Pricing</a> · <a href="/launch.html">Launch kit</a></footer></main>';
  bindInviteStrip($("#app"));
  $("#create").onclick=async e=>{
    const b=e.currentTarget;b.disabled=true;b.textContent="Creating…";
    try{await createBoardFlow()}
    catch(err){toast(err.message,"err");b.disabled=false;b.textContent="✏️ Create free board — no sign-up"}
  };
  $("#joinf").onsubmit=async e=>{e.preventDefault();
    const code=parseRoomCode($("#joincode").value);
    if(!code){toast("Enter a room code.","err");return}
    location.hash="#/join/"+encodeURIComponent(code)};
}

/* ---------------- Login ---------------- */
async function viewLogin(){
  await ensureUser();
  if(user){location.hash="#/dashboard";return}
  let tab="login";const keep={name:"",email:"",pass:""};
  const render=()=>{
    $("#app").innerHTML=topbar()+'<main class="wrap"><div class="card glass center-box">'
      +'<h2 style="text-align:center">Welcome to ONESKETCH</h2>'
      +'<button class="btn primary" id="f-guest" style="width:100%;padding:15px;font-size:16px">✏️ Sketch as guest — no sign-up</button>'
      +'<p class="muted small" style="text-align:center">Guests create &amp; join boards right away. An account only keeps your boards and teams.</p>'
      +'<div class="or-divider"><span>save my boards</span></div>'
      +googleBtnHTML("width:100%;padding:13px;box-sizing:border-box")
      +'<div class="or-divider"><span>or</span></div>'
      +'<div class="tabs"><button class="btn'+(tab==="login"?" primary":"")+'" id="t-login">Log in</button>'
      +'<button class="btn'+(tab==="signup"?" primary":"")+'" id="t-signup">Create account</button></div>'
      +(tab==="signup"?'<label class="lbl" for="f-name">Name</label><input class="field" id="f-name" maxlength="40" autocomplete="name" placeholder="Your name" value="'+esc(keep.name)+'">':"")
      +'<label class="lbl" for="f-email">Email</label><input class="field" id="f-email" type="email" autocomplete="email" placeholder="you@example.com" value="'+esc(keep.email)+'">'
      +'<label class="lbl" for="f-pass">Password</label><input class="field" id="f-pass" type="password" autocomplete="'+(tab==="signup"?"new-password":"current-password")+'" placeholder="••••••••" value="'+esc(keep.pass)+'"><label class="muted small" style="display:block;margin-top:8px"><input type="checkbox" id="f-show"> Show password</label>'
      +'<button class="btn primary" id="f-go" style="width:100%;margin-top:20px;padding:13px">'+(tab==="signup"?"Create account":"Log in")+"</button>"
      +"</div></main>";
    const saveKeep=()=>{const n=$("#f-name");if(n)keep.name=n.value;keep.email=$("#f-email").value;keep.pass=$("#f-pass").value};
    $("#t-login").onclick=()=>{saveKeep();tab="login";render()};
    $("#t-signup").onclick=()=>{saveKeep();tab="signup";render()};
    $("#f-show").onchange=e=>{$("#f-pass").type=e.target.checked?"text":"password"};
    $("#f-guest").onclick=async()=>{autoGuestName();location.hash="#/dashboard"};
    const go=async()=>{
      const email=$("#f-email").value.trim(),pass=$("#f-pass").value;
      if(!email||!pass){toast("Enter email and password.","err");return}
      const b=$("#f-go");b.disabled=true;b.textContent="Please wait…";
      try{
        if(tab==="signup"){const name=$("#f-name").value.trim();if(!name){toast("Enter your name.","err");b.disabled=false;b.textContent="Create account";$("#f-name").focus();return}
          await api("signup",{name,email,password:pass,color:myColor})}
        else await api("login",{email,password:pass});
        userChecked=false;await ensureUser(true);
        toast("Welcome, "+(user?user.name:"")+"!","ok");location.hash="#/dashboard";
      }catch(err){toast(err.message,"err");b.disabled=false;b.textContent=tab==="signup"?"Create account":"Log in"}
    };
    $("#f-go").onclick=go;
    ["#f-email","#f-pass","#f-name"].forEach(sel=>{const el=$(sel);if(el)el.onkeydown=e=>{if(e.key==="Enter")go()}});
  };
  render();
}

/* ---------------- Dashboard ---------------- */
async function viewDashboard(){
  await ensureUser();
  const greet=user?("Hello, "+esc(user.name)):(myName?("Hello, "+esc(myName)):"Hello!");
  $("#app").innerHTML=topbar()+'<main class="wrap"><h1 style="margin-top:22px">'+greet+"</h1>"
    +'<p class="muted">Start a new board, join with a code, or open a recent room.</p>'
    +'<div class="card glass"><h3>New board</h3><div class="row"><input class="field" id="nb-name" style="flex:2;min-width:180px" maxlength="60" placeholder="Board name (optional)">'
    +'<select class="field" id="nb-vis" style="flex:1;min-width:150px"><option value="open">Open — anyone with code can edit</option>'
    +'<option value="view">View — anyone with code can view</option><option value="private">Private — only me / my team</option></select>'
    +'<button class="btn primary" id="nb-go">+ Create</button></div>'
    +'<h3 style="margin-top:22px">Join with code</h3><form class="row" id="joinf"><input class="field" id="joincode" style="flex:1;min-width:160px;text-transform:uppercase;letter-spacing:.2em;font-weight:800" maxlength="12" placeholder="ROOM CODE">'
    +'<button class="btn primary" type="submit">Join room</button></form>'
    +'<h3 style="margin-top:22px">Import backup</h3><p class="muted small">Restore a board from an ONESKETCH backup (.json) file.</p>'
    +'<input type="file" id="imp" accept=".json,application/json" class="field"></div>'
    +'<p class="muted small">Share ONESKETCH with your class, team or friends — they join your board as guests in seconds, no sign-up. Or open a room below and tap <b>Invite</b>.</p>'
    +"</div>"
    +'<h2 style="margin-top:28px">My &amp; recent rooms</h2><div id="rooms"><div class="spinner"></div></div></main>';
  bindInviteStrip($("#app"));
  $("#nb-go").onclick=async e=>{
    const b=e.currentTarget;b.disabled=true;
    try{await createBoardFlow($("#nb-name").value.trim()||"Untitled board",$("#nb-vis").value)}
    catch(err){toast(err.message,"err");b.disabled=false}
  };
  $("#joinf").onsubmit=async e=>{e.preventDefault();const code=$("#joincode").value.trim().toUpperCase();
    if(!code){toast("Enter a room code.","err");return}location.hash="#/join/"+encodeURIComponent(code)};
  $("#imp").onchange=async e=>{
    const f=e.target.files[0];if(!f)return;
    try{const backup=JSON.parse(await f.text());
      const d=await api("importRoom",{backup,name:(backup&&backup.room&&backup.room.name)||f.name.replace(/\.json$/i,"")});
      rememberRoom(d.room.code);toast("Backup imported.","ok");location.hash="#/room/"+d.room.code}
    catch(err){toast("Import failed: "+err.message,"err")}
  };
  try{
    const d=await api("listRooms",{codes:store.get("os_rooms",[])});
    const rooms=d.rooms||[];
    $("#rooms").innerHTML=rooms.length?'<div class="grid">'+rooms.map(r=>
      '<div class="roomcard glass-soft"><h3>'+esc(r.name||"Untitled board")+"</h3>"
      +'<div class="row"><span class="codechip">'+esc(r.code)+'</span><span class="badge">'+esc(r.visibility||"open")+"</span></div>"
      +'<span class="muted small">'+(r.updatedAt?"Updated "+new Date(r.updatedAt).toLocaleString():"")+"</span>"
      +'<div class="row" style="margin-top:auto"><a class="btn primary small" href="#/room/'+esc(r.code)+'">Open</a>'
      +'<button class="btn small" data-copy="'+esc(r.code)+'">Copy code</button>'
      +'<button class="btn small" data-invite-room="'+esc(r.code)+'">👥 Invite</button></div></div>').join("")+"</div>"
      :'<div class="empty glass-soft">No rooms yet — create your first board above.</div>';
    $$("#rooms [data-copy]").forEach(b=>b.onclick=()=>copyText(b.dataset.copy,"Room code"));
    $$("#rooms [data-invite-room]").forEach(b=>b.onclick=()=>copyText(roomUrl(b.dataset.inviteRoom),"Invite link"));
  }catch(err){$("#rooms").innerHTML='<div class="empty glass-soft">Could not load rooms: '+esc(err.message)+"</div>"}
}

/* ---------------- Teams ---------------- */
async function viewTeams(){
  await ensureUser();
  if(!user){
    $("#app").innerHTML=topbar()+'<main class="wrap"><div class="card glass center-box" style="text-align:center">'
      +"<h2>Teams need an account</h2><p class='muted'>Log in to create a team, invite people, and keep private boards for your group.</p>"
      +'<a class="btn primary" href="#/login">Log in / Create account</a></div></main>';return;
  }
  $("#app").innerHTML=topbar()+'<main class="wrap"><h1 style="margin-top:22px">Teams</h1>'
    +'<div class="card glass"><div class="row"><input class="field" id="tm-name" style="flex:2;min-width:170px" maxlength="60" placeholder="New team name">'
    +'<button class="btn primary" id="tm-create">+ Create team</button></div>'
    +'<div class="row" style="margin-top:12px"><input class="field" id="tm-invite" style="flex:2;min-width:170px;text-transform:uppercase;letter-spacing:.15em" maxlength="16" placeholder="INVITE CODE">'
    +'<button class="btn" id="tm-join">Join team</button></div></div>'
    +'<div id="teams"><div class="spinner"></div></div></main>';
  const load=async()=>{
    try{
      const d=await api("listTeams",{});const teams=d.teams||[];
      $("#teams").innerHTML=teams.length?teams.map(t=>{
        const me=(t.members||[]).find(m=>m.email===user.email);
        const admin=me&&(me.role==="admin"||t.owner===user.email);
        return '<div class="card glass" data-team="'+esc(t.id)+'"><div class="row"><h3 style="margin:0">'+esc(t.name)+"</h3>"
          +'<span class="badge lav">'+esc(me?me.role:"member")+'</span><span class="spacer"></span>'
          +'<span class="codechip">'+esc(t.invite||"")+'</span>'
          +'<button class="btn small" data-act="copy">Copy invite</button>'
          +(admin?'<button class="btn small" data-act="regen">New invite</button><button class="btn small" data-act="rename">Rename</button>':"")
          +"</div><div style='margin-top:8px'>"
          +(t.members||[]).map(m=>'<div class="member">'+avatarHTML(m.name||m.email,COLORS[Math.abs([...(m.email||"")].reduce((a,c)=>a+c.charCodeAt(0),0))%COLORS.length])
            +'<div style="flex:1;min-width:0"><b>'+esc(m.name||m.email)+'</b><div class="muted small">'+esc(m.email)+"</div></div>"
            +(admin&&m.email!==user.email
              ?'<select class="field" style="width:118px;padding:7px" data-role="'+esc(m.email)+'">'
                +["admin","member","viewer"].map(r=>'<option value="'+r+'"'+(m.role===r?" selected":"")+">"+r+"</option>").join("")+"</select>"
                +'<button class="btn small danger" data-remove="'+esc(m.email)+'">Remove</button>'
              :'<span class="badge">'+esc(m.role)+"</span>")
            +"</div>").join("")
          +'</div><div class="row" style="margin-top:14px">'
          +(t.owner===user.email?'<button class="btn small danger" data-act="delete">Delete team</button>'
                                 :'<button class="btn small danger" data-act="leave">Leave team</button>')
          +"</div></div>";
      }).join(""):'<div class="empty glass-soft" style="margin-top:20px">No teams yet — create one or join with an invite code.</div>';
      $$("#teams [data-team]").forEach(card=>{
        const id=card.dataset.team;
        card.querySelectorAll("[data-act]").forEach(b=>b.onclick=async()=>{
          const act=b.dataset.act;
          try{
            if(act==="copy"){const t=teams.find(x=>x.id===id);copyText(t.invite,"Invite code");return}
            if(act==="regen"){await api("regenInvite",{teamId:id});toast("New invite code ready.","ok")}
            if(act==="rename"){const t=teams.find(x=>x.id===id);const n=prompt("Team name",t.name);if(!n)return;
              await api("renameTeam",{teamId:id,name:n})}
            if(act==="leave"){if(!confirm("Leave this team?"))return;await api("leaveTeam",{teamId:id});toast("Left team.","ok")}
            if(act==="delete"){if(!confirm("Delete this team for everyone?"))return;await api("deleteTeam",{teamId:id});toast("Team deleted.","ok")}
            load();
          }catch(err){toast(err.message,"err")}
        });
        card.querySelectorAll("[data-role]").forEach(sel=>sel.onchange=async()=>{
          try{await api("setMemberRole",{teamId:id,email:sel.dataset.role,role:sel.value});toast("Role updated.","ok");load()}
          catch(err){toast(err.message,"err");load()}});
        card.querySelectorAll("[data-remove]").forEach(b=>b.onclick=async()=>{
          if(!confirm("Remove "+b.dataset.remove+" from the team?"))return;
          try{await api("removeMember",{teamId:id,email:b.dataset.remove});load()}catch(err){toast(err.message,"err")}});
      });
    }catch(err){$("#teams").innerHTML='<div class="empty glass-soft" style="margin-top:20px">Could not load teams: '+esc(err.message)+"</div>"}
  };
  $("#tm-create").onclick=async()=>{const name=$("#tm-name").value.trim();if(!name){toast("Enter a team name.","err");return}
    try{await api("createTeam",{name});$("#tm-name").value="";toast("Team created.","ok");load()}catch(e){toast(e.message,"err")}};
  $("#tm-join").onclick=async()=>{const invite=$("#tm-invite").value.trim().toUpperCase();if(!invite){toast("Enter an invite code.","err");return}
    try{await api("joinTeam",{invite});$("#tm-invite").value="";toast("Joined team.","ok");load()}catch(e){toast(e.message,"err")}};
  load();
}

/* ---------------- Account ---------------- */
async function viewAccount(){
  await ensureUser();
  if(!user){
    $("#app").innerHTML=topbar()+'<main class="wrap"><div class="card glass center-box" style="text-align:center">'
      +"<h2>You're a guest</h2><p class='muted'>Guest name: <b>"+esc(myName||"—")+"</b></p>"
      +'<a class="btn primary" href="#/login">Log in / Create account</a></div></main>';return;
  }
  $("#app").innerHTML=topbar()+'<main class="wrap"><div class="card glass center-box"><h2>Account</h2>'
    +'<div class="row">'+(user.picture?'<img class="avatar-img" src="'+esc(user.picture)+'" alt="" referrerpolicy="no-referrer">':avatarHTML(user.name,user.color||myColor))+'<div><b>'+esc(user.name)+'</b><div class="muted small">'+esc(user.email)+(user.google?' · Google account':"")+"</div></div></div>"
    +'<label class="lbl">Name</label><input class="field" id="ac-name" maxlength="40" value="'+esc(user.name)+'">'
    +'<label class="lbl">Colour</label><div class="swatches" id="ac-sw">'
    +COLORS.map(c=>'<button type="button" class="swatch'+(c===(user.color||myColor)?" sel":"")+'" data-c="'+c+'" style="background:'+c+'" aria-label="colour"></button>').join("")+"</div>"
    +'<button class="btn primary" id="ac-save" style="width:100%;margin-top:18px">Save profile</button>'
    +'<h3 style="margin-top:28px">'+(user.hasPassword?"Change password":"Set a password (optional)")+'</h3>'
    +(user.hasPassword?'<label class="lbl">Current password</label><input class="field" id="ac-cur" type="password" autocomplete="current-password">':"")
    +'<label class="lbl">New password</label><input class="field" id="ac-next" type="password" autocomplete="new-password">'
    +'<button class="btn" id="ac-pass" style="width:100%;margin-top:14px">'+(user.hasPassword?"Change password":"Set password")+'</button>'
    +'<button class="btn" id="ac-out" style="width:100%;margin-top:26px">Log out</button>'
    +'<h3 style="margin-top:28px;color:var(--danger)">Danger zone</h3>'
    +'<label class="lbl">'+(user.hasPassword?"Password to delete account":"Type DELETE to delete account")+'</label><input class="field" id="ac-delpass" type="'+(user.hasPassword?"password":"text")+'" autocomplete="current-password" placeholder="'+(user.hasPassword?"":"DELETE")+'">'
    +'<button class="btn danger" id="ac-del" style="width:100%;margin-top:14px">Delete my account</button>'
    +"</div></main>";
  let color=user.color||myColor;
  $("#ac-sw").onclick=e=>{const b=e.target.closest("[data-c]");if(!b)return;color=b.dataset.c;
    $$("#ac-sw .swatch").forEach(s=>s.classList.toggle("sel",s.dataset.c===color))};
  $("#ac-save").onclick=async()=>{try{const d=await api("updateProfile",{name:$("#ac-name").value.trim(),color});
    user=d.user||user;myName=user.name;myColor=color;store.set("os_name",myName);store.set("os_color",myColor);
    toast("Profile saved.","ok");viewAccount()}catch(e){toast(e.message,"err")}};
  $("#ac-pass").onclick=async()=>{try{await api("changePassword",{current:$("#ac-cur")?$("#ac-cur").value:"",next:$("#ac-next").value});
    toast("Password saved.","ok");if($("#ac-cur"))$("#ac-cur").value="";$("#ac-next").value="";userChecked=false;await ensureUser(true)}catch(e){toast(e.message,"err")}};
  $("#ac-out").onclick=async()=>{try{await api("logout",{})}catch(e){}user=null;userChecked=true;toast("Logged out.","ok");location.hash="#/"};
  $("#ac-del").onclick=async()=>{
    if(!confirm("Delete your account permanently?"))return;
    if(!confirm("Are you really sure? This cannot be undone."))return;
    try{await api("deleteAccount",{password:$("#ac-delpass").value});user=null;userChecked=true;
      toast("Account deleted.","ok");location.hash="#/"}catch(e){toast(e.message,"err")}};
}

/* ---------------- Room ---------------- */
