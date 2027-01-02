"use strict";
/* ONESKETCH features module — lazy-loaded inside rooms only.
   Board AI / Smart layout, presentation frames, PDF annotate,
   timer + dot voting, QR share, timelapse video export.
   Reuses the existing sync entities; no extra polling. */
(function () {
  const F = {
    roomCode: null, follow: true, presenting: false, aiMode: null,
    lastStateSig: "", lastVoteSig: "", timerBeepedFor: 0, videoBusy: false,
  };

  const state = () => (R && R.roomState) || { timer: null, presentation: null, voting: null };
  const frames = () => (R ? R.board.elements.filter(e => e.type === "frame")
    .slice().sort((a, b) => (a.y - b.y) || (a.x - b.x)) : []);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  async function setState(patch) {
    const d = await api("setRoomState", { code: R.code, state: patch });
    R.roomState = d.state; syncNow();
    return d.state;
  }
  async function bulkAdd(els) {
    els.forEach(el => R.pending[el.id] = Date.now());
    R.board.elements.push(...els); renderElements(); renderWires();
    try { await api("bulkElements", { code: R.code, elements: els }); }
    finally { els.forEach(el => delete R.pending[el.id]); }
  }

  /* ---------------- Share link + QR ---------------- */
  function roomLink() { return (typeof roomUrl === "function") ? roomUrl(R.code) : location.origin + location.pathname + "#/join/" + R.code; }
  async function renderShare(host) {
    const link = roomLink();
    panelShell(host, "side-panel", "Bring your team/class 👥",
      '<p class="muted small">Anyone with this link or code joins this board as a guest — no sign-up'
      + (R.room.visibility === "private" ? " (private room: only you / your team can open it)" : "") + ".</p>"
      + '<div class="qr-wrap"><canvas id="qr-canvas" width="264" height="264" aria-label="Room QR code"></canvas></div>'
      + '<p style="text-align:center;margin:6px 0"><span class="codechip" style="font-size:20px">' + esc(R.code) + "</span></p>"
      + '<label class="lbl">Room link</label><input class="field" id="share-link" readonly value="' + esc(link) + '">'
      + '<div class="row" style="margin-top:12px"><button class="btn primary" id="share-copy" style="flex:1">Copy link</button>'
      + (navigator.share ? '<button class="btn" id="share-native" style="flex:1">Share…</button>' : "")
      + '<button class="btn" id="share-code">Copy code</button></div>'
      + '<h4 style="margin:18px 0 8px">Invite via</h4>'
      + ((typeof inviteStripHTML === "function")
          ? inviteStripHTML(link, "Join my ONESKETCH board (code " + R.code + ") — draw, write, map, chat and code together live, no sign-up:")
          : "")
      + '<p class="muted small">Friends can scan the QR with their phone camera — the room opens directly.</p>');
    if (typeof bindInviteStrip === "function") bindInviteStrip(host);
    $("#share-copy").onclick = () => copyText(link, "Room link");
    $("#share-code").onclick = () => copyText(R.code, "Room code");
    const nat = $("#share-native");
    if (nat) nat.onclick = () => navigator.share({ title: "ONESKETCH room " + R.code, text: "Join my ONESKETCH board", url: link }).catch(() => {});
    try {
      const mod = await import("/vendor-qrcode.mjs");
      const qrcode = mod.default;
      const qr = qrcode(0, "M"); qr.addData(link); qr.make();
      const n = qr.getModuleCount(), quiet = 4, size = 264, cell = size / (n + quiet * 2);
      const ctx = $("#qr-canvas").getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = "#2e2a4f";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
        if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
    } catch (e) {
      const w = host.querySelector(".qr-wrap");
      if (w) w.innerHTML = '<p class="muted small">QR could not load — copy the link below instead.</p>';
    }
  }

  /* ---------------- Board AI / Smart layout ---------------- */
  function localPlan(prompt, kind) {
    const clean = prompt.replace(/\s+/g, " ").trim();
    const title = clean.replace(/^(make|create|draw|build|plan|a|an|the)\s+/i, "").slice(0, 60) || "My board";
    const parts = clean.split(/[,;•\n]|\band\b|\bthen\b/i).map(x => x.trim()).filter(x => x.length > 2);
    let branches;
    if (parts.length >= 3) {
      branches = parts.slice(0, 6).map(p => ({ label: p.slice(0, 48), children: ["Details", "Next step"] }));
    } else {
      const p = clean.toLowerCase();
      const sets = [
        [/exam|study|learn|chapter|subject|syllabus|revision/, ["Key concepts", "Important formulas", "Examples", "Practice questions", "Revision plan"]],
        [/app|website|software|project|build|startup|business/, ["Problem", "Users", "Features", "Design", "Launch plan"]],
        [/trip|travel|holiday|tour/, ["Places", "Stay", "Food", "Budget", "Packing"]],
        [/event|party|fest|hackathon|competition/, ["Theme", "Team & roles", "Schedule", "Budget", "Promotion"]],
        [/fitness|health|workout|diet/, ["Goal", "Weekly routine", "Food", "Tracking", "Rest"]],
      ];
      const found = sets.find(([re]) => re.test(p));
      const labels = found ? found[1] : ["Goal", "Ideas", "Steps", "Resources", "Risks & fixes"];
      branches = labels.map(l => ({ label: l, children: ["Write here", "Add detail"] }));
    }
    if (kind === "flowchart" && parts.length < 3)
      branches = ["Start", "Prepare", "Do the main step", "Check result", "Finish"].map(l => ({ label: l, children: ["Note"] }));
    return { title, branches };
  }
  function planElements(plan, kind) {
    const els = [], cx = BW / 2, cy = BH / 2;
    const node = (x, y, text, color, w) => { const n = { id: uid(), type: "node", x: clamp(x, 10, BW - (w || 230) - 10), y: clamp(y, 10, BH - 100), w: w || 230, h: 88, text, color: color || "#c4e6ff" }; els.push(n); return n; };
    const conn = (a, b) => els.push({ id: uid(), type: "connector", x: 0, y: 0, w: 0, h: 0, fromId: a.id, toId: b.id, color: "#7a5fd0" });
    const sticky = (x, y, text, i) => els.push({ id: uid(), type: "sticky", x: clamp(x, 10, BW - 240), y: clamp(y, 10, BH - 210), w: 230, h: 200, text, color: STICKY[i % STICKY.length] });
    const branches = plan.branches.slice(0, 6);
    if (kind === "flowchart") {
      els.push({ id: uid(), type: "text", x: cx - 260, y: 36, w: 520, h: 64, text: plan.title, color: "#3c3663", fontSize: 34 });
      let prev = null;
      branches.forEach((b, i) => {
        const y = 120 + i * Math.min(150, 760 / Math.max(1, branches.length));
        const shape = { id: uid(), type: "shape", shape: i === branches.length - 1 ? "circle" : "box",
          x: cx - 300, y, w: 300, h: 104, text: b.label, color: ["#c9f2d8", "#c4e6ff", "#e6defc", "#ffe3c2", "#ffd6e8", "#fff3a6"][i % 6] };
        els.push(shape);
        if (prev) els.push({ id: uid(), type: "arrow", x: cx - 150, y: prev.y + 106, w: 0, h: Math.max(24, y - prev.y - 108), text: "", color: "#5b7fd9" });
        if (b.children && b.children.length)
          sticky(cx + 60, y - 30, b.children.join("\n• ").replace(/^/, "• "), i);
        prev = shape;
      });
    } else if (kind === "brainstorm") {
      els.push({ id: uid(), type: "text", x: cx - 300, y: 44, w: 600, h: 70, text: "💡 " + plan.title, color: "#3c3663", fontSize: 38 });
      branches.forEach((b, i) => {
        const x = 90 + (i % 3) * 500, y = 160 + Math.floor(i / 3) * 400;
        sticky(x, y, b.label + ((b.children || []).length ? "\n\n• " + b.children.join("\n• ") : ""), i);
      });
    } else {
      const center = node(cx - 140, cy - 50, plan.title, "#e6defc", 280);
      branches.forEach((b, i) => {
        const a = (i / branches.length) * Math.PI * 2 - Math.PI / 2;
        const bx = Math.max(10,Math.min(1370,cx + Math.cos(a) * 460 - 115)), by = Math.max(10,Math.min(900,cy + Math.sin(a) * 300 - 44));
        const bn = node(bx, by, b.label, ["#c4e6ff", "#c9f2d8", "#ffd6e8", "#ffe3c2", "#fff3a6", "#e6defc"][i % 6]);
        conn(center, bn);
        (b.children || []).slice(0, 3).forEach((c, j) => {
          const cn = node(Math.max(10,Math.min(1400,cx + Math.cos(a) * 720 - 95 + (j - 1) * 30)), Math.max(10,Math.min(910,cy + Math.sin(a) * 430 - 40 + (j - 1) * 96)), c, "#ffffff", 190);
          conn(bn, cn);
        });
      });
    }
    return els;
  }
  async function renderBoardAI(host) {
    if (!F.aiMode) {
      try { const h = await fetch("/api/app?action=health").then(r => r.json()); F.aiMode = h.boardAI || "smart-layout"; }
      catch (e) { F.aiMode = "smart-layout"; }
    }
    const isAI = F.aiMode === "gemini";
    panelShell(host, "side-panel", isAI ? "Board AI ✨" : "Smart layout ✨",
      '<p class="muted small">' + (isAI
        ? "Describe a topic — AI builds the board. Every node stays editable and syncs live."
        : "Describe a topic — a smart layout builds the board from your words. Every node stays editable and syncs live.") + "</p>"
      + '<label class="lbl">Topic / prompt</label><textarea class="field" id="ai-prompt" rows="3" maxlength="500" placeholder="e.g. Photosynthesis exam revision, or: Plan a hackathon app with login, dashboard, payments"></textarea>'
      + '<label class="lbl">Board type</label><div class="row" id="ai-kinds">'
      + [["mindmap", "🗺 Mind map"], ["flowchart", "⬇ Flowchart"], ["brainstorm", "💡 Brainstorm"]]
        .map(([k, l], i) => '<button class="btn small' + (i === 0 ? " primary" : "") + '" data-kind="' + k + '">' + l + "</button>").join("")
      + '</div><button class="btn primary" id="ai-go" style="width:100%;margin-top:16px;padding:13px">'
      + (isAI ? "✨ Generate board" : "✨ Build layout") + "</button>"
      + '<p class="muted small">Tip: separate ideas with commas and they become branches.</p>');
    let kind = "mindmap";
    host.querySelectorAll("[data-kind]").forEach(b => b.onclick = () => {
      kind = b.dataset.kind;
      host.querySelectorAll("[data-kind]").forEach(x => x.classList.toggle("primary", x === b));
    });
    $("#ai-go").onclick = async () => {
      const prompt = $("#ai-prompt").value.trim();
      if (!prompt) { toast("Describe your board first.", "err"); return; }
      const btn = $("#ai-go"); btn.disabled = true; btn.textContent = "Building…";
      try {
        const d = await api("boardAI", { code: R.code, prompt, kind });
        const plan = d.mode === "gemini" ? d.plan : localPlan(prompt, kind);
        await bulkAdd(planElements(plan, kind));
        openPanel(null);
        toast(d.mode === "gemini" ? "AI board ready ✨" : "Smart layout ready ✨", "ok");
      } catch (e) {
        try { await bulkAdd(planElements(localPlan(prompt, kind), kind)); openPanel(null); toast("Smart layout ready ✨ (offline mode)", "ok"); }
        catch (e2) { toast(e.message, "err"); btn.disabled = false; btn.textContent = "Try again"; }
      }
    };
    $("#ai-prompt").focus();
  }

  /* ---------------- Presentation frames ---------------- */
  function applyFrameView(frame) {
    const wrap = $("#boardwrap"), board = $("#board");
    if (!wrap || !board || !frame) return;
    const s = Math.min(wrap.clientWidth / ((frame.w || 560) + 90), wrap.clientHeight / ((frame.h || 380) + 90));
    const fx = frame.x + (frame.w || 560) / 2, fy = frame.y + (frame.h || 380) / 2;
    R.scale = s;
    board.style.transform = "translate(calc(-50% + " + Math.round((BW / 2 - fx) * s) + "px),calc(-50% + "
      + Math.round((BH / 2 - fy) * s) + "px)) scale(" + s + ")";
  }
  function exitFrameView() { fitBoard(); }
  async function presentStep(index) {
    const list = frames(); if (!list.length) return;
    const i = clamp(index, 0, list.length - 1);
    applyFrameView(list[i]);
    await setState({ presentation: { active: true, frameId: list[i].id, index: i, presenterId: clientId, presenterName: myName } });
  }
  async function startPresenting() {
    const list = frames();
    if (!list.length) { toast("Add a frame first, then present.", "err"); return; }
    F.presenting = true; F.follow = true;
    const root = $("#roomroot");
    if (root && root.requestFullscreen && !document.fullscreenElement)
      root.requestFullscreen().catch(() => {});
    openPanel(null);
    await presentStep(0);
    toast("Presenting — others follow live. Use ← → keys.", "ok");
  }
  async function stopPresenting() {
    F.presenting = false;
    try { await setState({ presentation: null }); } catch (e) {}
    exitFrameView();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  function autoFrames() {
    const items = R.board.elements.filter(e => !["frame", "connector", "arrow", "line"].includes(e.type));
    if (!items.length) { toast("Draw or add something first.", "err"); return Promise.resolve(); }
    const cols = items.length > 6 ? 2 : 1, rows = items.length > 12 ? 3 : items.length > 4 ? 2 : 1;
    const els = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const cell = items.filter(e => {
        const cxp = e.x + (e.w || 200) / 2, cyp = e.y + (e.h || 120) / 2;
        return Math.floor(cxp / (BW / cols)) === c && Math.floor(cyp / (BH / rows)) === r;
      });
      if (!cell.length) continue;
      const x0 = Math.max(8, Math.min(...cell.map(e => e.x)) - 36), y0 = Math.max(8, Math.min(...cell.map(e => e.y)) - 52);
      const x1 = Math.min(BW - 8, Math.max(...cell.map(e => e.x + (e.w || 200))) + 36);
      const y1 = Math.min(BH - 8, Math.max(...cell.map(e => e.y + (e.h || 120))) + 36);
      els.push({ id: uid(), type: "frame", x: x0, y: y0, w: Math.max(320, x1 - x0), h: Math.max(240, y1 - y0),
        text: "Slide " + (els.length + 1), color: "#7a5fd0" });
    }
    return bulkAdd(els).then(() => toast(els.length + " frame(s) added ▦", "ok"));
  }
  function renderPresent(host) {
    const list = frames(), pres = state().presentation;
    panelShell(host, "side-panel", "Present ▶",
      '<p class="muted small">Frames become slides. When you present, everyone in the room follows your slide live.</p>'
      + (R.canEdit ? '<div class="toolgrid"><button class="tool" id="pr-add">▦ Add frame</button>'
        + '<button class="tool" id="pr-auto">✨ Auto frames</button></div>' : "")
      + '<h4 style="margin:16px 0 6px">Frames (' + list.length + ")</h4>"
      + (list.length ? list.map((f, i) => '<div class="snap"><div style="flex:1"><b>' + (i + 1) + ". " + esc(f.text || "Frame") + "</b></div>"
          + '<button class="btn small" data-goto="' + i + '">View</button></div>').join("")
        : '<div class="empty">No frames yet.</div>')
      + (pres && pres.active
        ? '<p class="muted small">▶ ' + esc(pres.presenterName || "Someone") + " is presenting slide " + ((pres.index || 0) + 1) + ".</p>"
          + '<label class="lbl"><input type="checkbox" id="pr-follow"' + (F.follow ? " checked" : "") + '> Follow presenter</label>'
        : "")
      + (R.canEdit && list.length
        ? '<button class="btn primary" id="pr-start" style="width:100%;margin-top:14px;padding:13px">▶ Start presenting</button>' : "")
      + (pres && pres.active && (F.presenting || R.canEdit)
        ? '<button class="btn danger" id="pr-stop" style="width:100%;margin-top:10px">Stop presentation</button>' : ""));
    const add = $("#pr-add");
    if (add) add.onclick = async () => {
      const el = { id: uid(), type: "frame", x: BW / 2 - 320, y: BH / 2 - 220, w: 640, h: 440,
        text: "Slide " + (frames().length + 1), color: "#7a5fd0" };
      await bulkAdd([el]); R.selected = el.id; renderElements(); renderPresent(host);
      toast("Frame added — drag/resize it, double-tap to rename.", "ok");
    };
    const auto = $("#pr-auto");
    if (auto) auto.onclick = () => autoFrames().then(() => renderPresent(host)).catch(e => toast(e.message, "err"));
    host.querySelectorAll("[data-goto]").forEach(b => b.onclick = () => { applyFrameView(list[+b.dataset.goto]); openPanel(null); });
    const start = $("#pr-start"); if (start) start.onclick = () => startPresenting().catch(e => toast(e.message, "err"));
    const stop = $("#pr-stop"); if (stop) stop.onclick = () => stopPresenting();
    const fol = $("#pr-follow"); if (fol) fol.onchange = () => { F.follow = fol.checked; if (!F.follow) exitFrameView(); };
  }

  /* ---------------- Timer + voting ---------------- */
  function timerRemaining(t) {
    if (!t) return 0;
    if (t.running && t.endsAt) return Math.max(0, Math.round((t.endsAt - Date.now()) / 1000));
    return Math.max(0, t.remainingSec || 0);
  }
  const fmtTime = sec => Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  function voteTallies() {
    const v = state().voting, tally = {};
    if (!v) return tally;
    (R.votes || []).filter(x => x.sessionId === v.sessionId).forEach(rec =>
      Object.entries(rec.votes || {}).forEach(([id, n]) => tally[id] = (tally[id] || 0) + (Number(n) || 0)));
    return tally;
  }
  function myVoteRecord() {
    const v = state().voting; if (!v) return null;
    return (R.votes || []).find(x => x.sessionId === v.sessionId && x.clientId === clientId) || null;
  }
  function renderSession(host) {
    const st = state(), t = st.timer, v = st.voting;
    const tally = voteTallies(), mine = myVoteRecord();
    const myTotal = mine ? Object.values(mine.votes || {}).reduce((a, n) => a + (Number(n) || 0), 0) : 0;
    const votable = R.board.elements
      .filter(e => ["sticky", "node", "shape", "text", "checklist"].includes(e.type))
      .slice().sort((a, b) => (tally[b.id] || 0) - (tally[a.id] || 0));
    panelShell(host, "side-panel", "Timer & voting ⏱",
      '<h4 style="margin:2px 0 6px">Room timer</h4>'
      + '<div class="timer-big" id="tm-display">' + (t ? fmtTime(timerRemaining(t)) : "0:00") + "</div>"
      + (R.canEdit
        ? '<div class="row"><input class="field" id="tm-min" type="number" min="1" max="120" value="5" style="width:84px" aria-label="Minutes"><span class="muted">min</span>'
          + [1, 5, 10].map(m => '<button class="btn small" data-min="' + m + '">' + m + "m</button>").join("") + "</div>"
          + '<div class="row" style="margin-top:10px"><button class="btn primary" id="tm-start" style="flex:1">'
          + (t && t.running ? "Restart" : "▶ Start") + '</button>'
          + (t && t.running ? '<button class="btn" id="tm-pause">Pause</button>' : "")
          + (t && !t.running && timerRemaining(t) > 0 ? '<button class="btn" id="tm-resume">Resume</button>' : "")
          + '<button class="btn" id="tm-reset">Reset</button></div>'
        : '<p class="muted small">Editors control the timer; everyone sees it.</p>')
      + '<h4 style="margin:20px 0 6px">Dot voting ●</h4>'
      + (v && v.open
        ? '<p class="muted small">Voting open — you have <b>' + Math.max(0, v.limit - myTotal) + " of " + v.limit + "</b> votes left.</p>"
        : '<p class="muted small">Voting is closed.</p>')
      + (R.canEdit
        ? '<div class="row"><select class="field" id="vt-limit" style="width:120px">'
          + [3, 5, 10].map(n => '<option value="' + n + '"' + (v && v.limit === n ? " selected" : "") + ">" + n + " votes each</option>").join("")
          + '</select><button class="btn primary" id="vt-toggle" style="flex:1">'
          + (v && v.open ? "Close voting" : "Open voting") + "</button>"
          + '<button class="btn" id="vt-new">New round</button></div>' : "")
      + '<div style="margin-top:12px">'
      + (votable.length ? votable.map(e => {
          const my = mine && mine.votes ? (mine.votes[e.id] || 0) : 0;
          return '<div class="snap"><div style="flex:1;min-width:0"><b>' + esc((e.text || e.type).slice(0, 60)) + "</b>"
            + '<div class="muted small">' + (tally[e.id] || 0) + " vote(s)" + (my ? " · yours: " + my : "") + "</div></div>"
            + (v && v.open ? '<button class="btn small" data-vote="-1" data-el="' + esc(e.id) + '"' + (my ? "" : " disabled") + '>−</button>'
              + '<button class="btn small primary" data-vote="1" data-el="' + esc(e.id) + '">● Vote</button>' : "")
            + "</div>";
        }).join("") : '<div class="empty">Add sticky notes or ideas first, then vote on them.</div>')
      + "</div>");
    if (R.canEdit) {
      host.querySelectorAll("[data-min]").forEach(b => b.onclick = () => { $("#tm-min").value = b.dataset.min; });
      $("#tm-start").onclick = async () => {
        const mins = clamp(Number($("#tm-min").value) || 5, 1, 120);
        try { await setState({ timer: { durationSec: mins * 60, remainingSec: mins * 60, running: true, endsAt: Date.now() + mins * 60000, by: myName } }); renderSession(host); }
        catch (e) { toast(e.message, "err"); }
      };
      const pause = $("#tm-pause");
      if (pause) pause.onclick = async () => {
        try { await setState({ timer: { ...t, running: false, remainingSec: timerRemaining(t), endsAt: null } }); renderSession(host); }
        catch (e) { toast(e.message, "err"); }
      };
      const resume = $("#tm-resume");
      if (resume) resume.onclick = async () => {
        const rem = timerRemaining(t);
        try { await setState({ timer: { ...t, running: true, remainingSec: rem, endsAt: Date.now() + rem * 1000 } }); renderSession(host); }
        catch (e) { toast(e.message, "err"); }
      };
      $("#tm-reset").onclick = async () => {
        try { await setState({ timer: null }); renderSession(host); } catch (e) { toast(e.message, "err"); }
      };
      $("#vt-toggle").onclick = async () => {
        try {
          await setState({ voting: { open: !(v && v.open), limit: Number($("#vt-limit").value) || 3, sessionId: v && v.sessionId } });
          renderSession(host);
        } catch (e) { toast(e.message, "err"); }
      };
      $("#vt-new").onclick = async () => {
        try {
          await setState({ voting: { open: true, limit: Number($("#vt-limit").value) || 3, sessionId: uid() } });
          renderSession(host); toast("New voting round ●", "ok");
        } catch (e) { toast(e.message, "err"); }
      };
    }
    host.querySelectorAll("[data-vote]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try {
        const d = await api("castVote", { code: R.code, clientId, elementId: b.dataset.el, delta: Number(b.dataset.vote) });
        const i = (R.votes || []).findIndex(x => x.id === d.vote.id);
        if (i >= 0) R.votes[i] = d.vote; else R.votes.push(d.vote);
        renderElements(); renderSession(host); syncNow();
      } catch (e) { toast(e.message, "err"); b.disabled = false; }
    });
  }

  /* ---------------- PDF / image annotate ---------------- */
  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result); r.onerror = () => reject(new Error("could not read file"));
      r.readAsDataURL(file);
    });
  }
  async function annotatePDF(file) {
    if (!R.canEdit) { toast("View-only room — you cannot add files.", "err"); return; }
    toast("Opening PDF…");
    const buf = await file.arrayBuffer();
    const els = [];
    let pagesRendered = 0, totalPages = 0;
    try {
      const pdfjs = await import("/vendor-pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = "/vendor-pdf.worker.mjs";
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
      totalPages = pdf.numPages;
      const maxPages = Math.min(4, totalPages);
      for (let p = 1; p <= maxPages; p++) {
        const page = await pdf.getPage(p);
        const vp0 = page.getViewport({ scale: 1 });
        const scale = 900 / vp0.width;
        const vp = page.getViewport({ scale });
        const c = document.createElement("canvas");
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        let src = c.toDataURL("image/jpeg", 0.82);
        if (src.length > 430000) src = c.toDataURL("image/jpeg", 0.58);
        if (src.length > 445000) continue;
        const w = 600, h = clamp(Math.round(w * vp.height / vp.width), 300, 820);
        const col = (p - 1) % 2, row = Math.floor((p - 1) / 2);
        els.push({ id: uid(), type: "image", x: 90 + col * 720, y: 70 + row * 460, w, h: Math.min(h, 430),
          text: file.name + " · page " + p, color: "#ffffff", src, page: p, fileName: file.name });
        pagesRendered++;
      }
    } catch (e) { /* fall through to file-only element */ }
    if (file.size <= 900000) {
      const src = await fileToDataURL(file);
      els.push({ id: uid(), type: "file", x: BW / 2 - 190, y: BH - 190, w: 380, h: 150,
        text: file.name, color: "#ffffff", src, fileName: file.name, mime: "application/pdf" });
    }
    if (!els.length) throw new Error("PDF too large (max ~900 KB to share, pages could not render)");
    await bulkAdd(els);
    toast(pagesRendered
      ? "PDF page" + (pagesRendered > 1 ? "s" : "") + " added — draw over them to annotate ✏️"
        + (totalPages > pagesRendered ? " (first " + pagesRendered + " of " + totalPages + " pages)" : "")
      : "PDF added as downloadable file 📄", "ok");
  }

  /* ---------------- Timelapse video export ---------------- */
  async function exportVideo() {
    if (F.videoBusy) { toast("Video is already recording…"); return; }
    const probe = document.createElement("canvas");
    if (!probe.captureStream || typeof MediaRecorder === "undefined") {
      toast("Video export is not supported in this browser — try Chrome or Edge.", "err"); return;
    }
    const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
      .find(m => { try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; } });
    if (!mime) { toast("WebM recording is not supported in this browser — try Chrome or Edge.", "err"); return; }
    const strokes = R.board.strokes.slice();
    const els = R.board.elements.filter(e => !["connector", "arrow", "line"].includes(e.type));
    if (!strokes.length && !els.length) { toast("Board is empty — draw something first.", "err"); return; }
    F.videoBusy = true;
    const finalCanvas = renderBoardCanvas();
    const W = 1280, H = 800, sx = W / BW, sy = H / BH;
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const ctx = c.getContext("2d");
    const stream = c.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4000000 });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    const done = new Promise(res => rec.onstop = res);
    const duration = clamp(3500 + strokes.length * 120 + els.length * 350, 4000, 15000);
    toast("🎬 Recording timelapse (" + Math.round(duration / 1000) + "s)… keep this tab open");
    rec.start(200);
    const t0 = performance.now();
    await new Promise(resolve => {
      const frame = nowTs => {
        const t = clamp((nowTs - t0) / duration, 0, 1);
        const g = ctx.createLinearGradient(0, 0, W, H);
        g.addColorStop(0, "#eef7fd"); g.addColorStop(1, "#f1ebff");
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "rgba(122,110,190,.25)";
        for (let x = 16; x < W; x += 32) for (let y = 16; y < H; y += 32) {
          ctx.beginPath(); ctx.arc(x, y, 1.6, 0, 7); ctx.fill();
        }
        const elCount = Math.floor(t * els.length);
        for (let i = 0; i < elCount; i++) {
          const el = els[i], w = el.w || 220, h = el.h || 120;
          try { ctx.drawImage(finalCanvas, el.x, el.y, w, h, el.x * sx, el.y * sy, w * sx, h * sy); } catch (e) {}
        }
        ctx.save(); ctx.scale(sx, sy);
        const strokeFloat = t * strokes.length;
        strokes.forEach((s, i) => {
          if (i < Math.floor(strokeFloat)) drawStroke(ctx, s);
          else if (i === Math.floor(strokeFloat) && s.points && s.points.length > 1) {
            const n = Math.max(2, Math.floor((strokeFloat - i) * s.points.length));
            drawStroke(ctx, { ...s, points: s.points.slice(0, n) });
          }
        });
        ctx.restore();
        if (t >= 1) { ctx.drawImage(finalCanvas, 0, 0, W, H); resolve(); }
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await new Promise(r => setTimeout(r, 650)); // hold final frame
    rec.stop(); await done;
    F.videoBusy = false;
    downloadBlob(new Blob(chunks, { type: "video/webm" }), "onesketch-" + R.code + ".webm");
    toast("Video downloaded 🎬", "ok");
  }

  /* ---------------- Live overlays watcher (no extra polling) ---------------- */
  function beep() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ac = new AC(), o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; g.gain.setValueAtTime(0.18, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.9);
      o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.95);
    } catch (e) {}
  }
  function ensureOverlays() {
    const wrap = $("#boardwrap"); if (!wrap) return null;
    let host = $("#featurehost");
    if (!host) { host = document.createElement("div"); host.id = "featurehost"; wrap.appendChild(host); }
    return host;
  }
  function tick() {
    if (!R) { F.roomCode = null; return; }
    if (F.roomCode !== R.code) { F.roomCode = R.code; F.presenting = false; F.follow = true; F.lastStateSig = ""; F.lastVoteSig = ""; }
    const host = ensureOverlays(); if (!host) return;
    const st = state(), t = st.timer, pres = st.presentation;
    // timer chip + end alert
    let chip = $("#timer-chip");
    if (t && (timerRemaining(t) > 0 || t.running)) {
      if (!chip) {
        chip = document.createElement("button"); chip.id = "timer-chip"; chip.className = "timer-chip glass";
        chip.onclick = () => openPanel("session"); host.appendChild(chip);
      }
      chip.textContent = "⏱ " + fmtTime(timerRemaining(t)) + (t.running ? "" : " (paused)");
      chip.classList.toggle("ending", t.running && timerRemaining(t) <= 10);
    } else if (chip) chip.remove();
    if (t && t.running && t.endsAt && Date.now() >= t.endsAt && F.timerBeepedFor !== t.endsAt) {
      F.timerBeepedFor = t.endsAt; beep(); toast("⏱ Time up!", "ok");
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    }
    const disp = $("#tm-display");
    if (disp) disp.textContent = t ? fmtTime(timerRemaining(t)) : "0:00";
    // presentation follow + controls
    let bar = $("#present-bar");
    if (pres && pres.active) {
      const list = frames();
      const frame = list.find(f => f.id === pres.frameId) || list[pres.index || 0];
      const sig = pres.frameId + ":" + pres.index + ":" + F.follow;
      if (frame && F.follow && F._presSig !== sig) { F._presSig = sig; applyFrameView(frame); }
      if (!bar) {
        bar = document.createElement("div"); bar.id = "present-bar"; bar.className = "present-bar glass";
        host.appendChild(bar);
      }
      const mine = pres.presenterId === clientId;
      const html = '<span>▶ ' + esc(mine ? "You are presenting" : (pres.presenterName || "Presenting"))
        + " · slide " + ((pres.index || 0) + 1) + "/" + Math.max(1, list.length) + "</span>"
        + (mine
          ? '<button class="btn small" id="pb-prev">← Prev</button><button class="btn small" id="pb-next">Next →</button>'
            + '<button class="btn small danger" id="pb-stop">Stop</button>'
          : '<button class="btn small" id="pb-follow">' + (F.follow ? "Following ✓" : "Follow") + "</button>");
      if (bar._html !== html) {
        bar._html = html; bar.innerHTML = html;
        const prev = $("#pb-prev"), next = $("#pb-next"), stop = $("#pb-stop"), fol = $("#pb-follow");
        if (prev) prev.onclick = () => presentStep((pres.index || 0) - 1).catch(e => toast(e.message, "err"));
        if (next) next.onclick = () => presentStep((pres.index || 0) + 1).catch(e => toast(e.message, "err"));
        if (stop) stop.onclick = () => stopPresenting();
        if (fol) fol.onclick = () => { F.follow = !F.follow; F._presSig = ""; if (!F.follow) exitFrameView(); };
      }
    } else {
      if (bar) { bar.remove(); if (F._presSig) { F._presSig = ""; exitFrameView(); } }
      F.presenting = false;
    }
    // vote badges + open session panel refresh on remote changes
    const voteSig = JSON.stringify([st.voting, R.votes]);
    if (voteSig !== F.lastVoteSig) {
      const first = F.lastVoteSig === "";
      F.lastVoteSig = voteSig;
      if (!first && !R.dragging && !R.editing) renderElements();
      if (!first && R.panel === "session" && document.activeElement
        && !["tm-min", "vt-limit"].includes(document.activeElement.id))
        renderSession($("#panelhost"));
    }
    const stateSig = JSON.stringify([st.timer && st.timer.updatedAt, st.voting && st.voting.updatedAt]);
    if (stateSig !== F.lastStateSig) {
      const first = F.lastStateSig === "";
      F.lastStateSig = stateSig;
      if (!first && R.panel === "session") renderSession($("#panelhost"));
      if (!first && R.panel === "present") renderPresent($("#panelhost"));
    }
  }
  setInterval(tick, 300);
  document.addEventListener("keydown", e => {
    if (!R || !F.presenting) return;
    const t=e.target;if(t&&(["INPUT","TEXTAREA","SELECT"].includes(t.tagName)||t.isContentEditable))return;
    const pres = state().presentation; if (!pres || !pres.active) return;
    if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); presentStep((pres.index || 0) + 1).catch(() => {}); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); presentStep((pres.index || 0) - 1).catch(() => {}); }
    else if (e.key === "Escape") stopPresenting();
  });

  window.OSFeatures = {
    renderPanel(name, host) {
      if (name === "share") renderShare(host);
      else if (name === "boardai") renderBoardAI(host);
      else if (name === "present") renderPresent(host);
      else if (name === "session") renderSession(host);
    },
    annotatePDF, exportVideo,
  };
  tick();
})();
