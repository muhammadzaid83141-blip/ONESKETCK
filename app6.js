"use strict";
/* ONESKETCH Pro module (app6.js) — lazy companion to app1–app5.
   Phase 8 AI helpers · Phase 9 Classroom · Phase 10 Pro board
   (pan/zoom, layers, comments, components, version compare) ·
   Phase 11 Install / offline queue / local backup.
   Self-contained + defensive: every global from app1–app5 is guarded,
   so this file also loads on standalone pricing/template pages.
   Parent wiring (index.html / app2–app4) routes panel names
   'ai' | 'classroom' | 'pro' | 'app' to OSPro.renderPanel(name, host),
   merges comments/hands/submissions in applySync then calls
   OSPro.onSync(d), and calls OSPro.onRoomOpen() after a room opens. */
(function () {
  /* ---------- guarded access to app1–app5 globals ---------- */
  const q = (typeof $ !== "undefined") ? $ : (s => document.querySelector(s));
  const escH = (typeof esc !== "undefined") ? esc
    : (s => String(s == null ? "" : s).replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
  const uidL = (typeof uid !== "undefined") ? uid
    : (() => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4));
  const BWv = (typeof BW !== "undefined") ? BW : 1600;
  const BHv = (typeof BH !== "undefined") ? BH : 1000;
  const STICKYv = (typeof STICKY !== "undefined") ? STICKY
    : ["#fff3a6", "#ffd6e8", "#c9f2d8", "#c4e6ff", "#e6defc", "#ffe3c2"];
  const room = () => (typeof R !== "undefined" ? R : null);
  const myId = () => (typeof clientId !== "undefined" ? clientId : "guest");
  const myNm = () => (typeof myName !== "undefined" && myName) ? myName : "Guest";
  const myCol = () => (typeof myColor !== "undefined" && myColor) ? myColor : "#5b7fd9";
  const toastL = (m, k) => { if (typeof toast !== "undefined") toast(m, k); };
  const shell = (host, cls, title, body) => {
    if (typeof panelShell !== "undefined") { panelShell(host, cls, title, body); return; }
    host.innerHTML = '<section class="panel glass ' + cls + '"><h3>' + title + "</h3>" + body + "</section>";
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmtWhen = at => at ? new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const storeL = (typeof store !== "undefined") ? store : {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };

  const P = {
    panel: null, host: null, panelSig: "", roomCode: null,
    placingComment: false, commentDraft: null, commentText: "",
    summary: null, cleanPlan: null, voiceRec: null, voiceOn: false, voiceFinal: "",
    components: null, componentsAt: 0, snapshots: null, snapshotsAt: 0,
    compareUnsupported: false, attendance: null,
    deferredInstall: null, installed: false,
    lastBackupAt: 0, lastBackupCode: null, lastBackupTruncated: false,
    pinsSig: "", spaceDown: false, flushing: false,
  };
  const view = { x: 0, y: 0, k: 1 };

  /* ---------- api: offline queue wrapper (Phase 11) ----------
     api is a top-level function declaration, so window.api is writable
     and every bare api(...) call in app1–app5 resolves through it. */
  const QUEUE_KEY = "os_offline_queue";
  const QUEUEABLE = ["addStroke", "upsertElement", "bulkElements", "sendMessage", "addComment", "raiseHand"];
  const origApi = (typeof window !== "undefined" && typeof window.api === "function")
    ? window.api
    : async function (action, params) {
        let res;
        try {
          res = await fetch("/api/app?action=" + encodeURIComponent(action), {
            method: "POST", credentials: "same-origin",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify(params || {}),
          });
        } catch (e) { throw new Error("Network problem — check your connection and try again."); }
        let data = null; try { data = await res.json(); } catch (e) {}
        if (!data) throw new Error("Server not reachable yet (" + res.status + "). Please try again in a moment.");
        if (!data.ok) throw new Error(data.error || "Something went wrong.");
        return data;
      };
  const readQueue = () => { const v = storeL.get(QUEUE_KEY, []); return Array.isArray(v) ? v : []; };
  const writeQueue = list => storeL.set(QUEUE_KEY, list.slice(-200));
  const isNetworkErr = e => e.status === 0 || e.status >= 500 || !navigator.onLine
    || /network|not reachable|failed to fetch|load failed/i.test(String(e && e.message || e || ""));
  async function queuedApi(action, params) {
    try { return await origApi(action, params); }
    catch (e) {
      if (QUEUEABLE.includes(action) && isNetworkErr(e)) {
        const item = { action, params: params || {}, at: Date.now() };
        if (JSON.stringify(item).length > 300000) throw e; // too big to queue safely
        const list = readQueue(); list.push(item); writeQueue(list);
        if (readQueue().length === list.length) return { ok: true, queued: true };
      }
      throw e;
    }
  }
  if (typeof window !== "undefined") window.api = queuedApi;
  const callApi = (action, params) => queuedApi(action, params);

  async function flushQueue() {
    if (P.flushing || !navigator.onLine) return 0;
    const list = readQueue(); if (!list.length) return 0;
    P.flushing = true; let sent = 0;
    try {
      while (list.length) {
        try { await origApi(list[0].action, list[0].params); list.shift(); sent++; writeQueue(list); }
        catch (e) {
          if (e.status >= 400 && e.status < 500 && e.status !== 429) { list.shift(); writeQueue(list); toastL("One offline change could not sync: " + e.message, "err"); }
          else { setTimeout(flushQueue, 15000); break; }
        }
      }
    } finally { P.flushing = false; }
    if (sent) {
      toastL(sent + " offline change(s) synced ✓", "ok");
      if (typeof syncNow !== "undefined") syncNow();
      refreshPanel(true);
    }
    return sent;
  }

  /* ---------- shared room helpers ---------- */
  const comments = () => { const r = room(); return (r && Array.isArray(r.comments)) ? r.comments : []; };
  const hands = () => { const r = room(); return (r && Array.isArray(r.hands)) ? r.hands : []; };
  const submissions = () => { const r = room(); return (r && Array.isArray(r.submissions)) ? r.submissions : []; };
  const classroom = () => {
    const r = room(); const c = (r && r.roomState && r.roomState.classroom) || {};
    return { enabled: !!c.enabled, locked: !!c.locked, assignment: c.assignment || null };
  };
  const isTeacher = () => {
    const r = room(); if (!r) return false;
    return r.role === "owner" || r.role === "admin";
  };
  async function setClassroom(next) {
    const r = room(); if (!r) return;
    const d = await callApi("setRoomState", { code: r.code, state: { classroom: next } });
    if (d && d.state) r.roomState = d.state;
    else { r.roomState = r.roomState || {}; r.roomState.classroom = next; }
    if (typeof syncNow !== "undefined") syncNow();
  }
  async function bulkAdd(els) {
    const r = room(); if (!r || !els.length) return;
    els.forEach(el => { if (r.pending) r.pending[el.id] = Date.now(); });
    r.board.elements.push(...els);
    if (typeof renderElements !== "undefined") renderElements();
    if (typeof renderWires !== "undefined") renderWires();
    try { await callApi("bulkElements", { code: r.code, elements: els }); }
    finally { els.forEach(el => { if (r.pending) delete r.pending[el.id]; }); }
  }
  function addSticky(text, w, h) {
    const r = room(); if (!r) return Promise.resolve();
    const el = { id: uidL(), type: "sticky",
      x: clamp(BWv / 2 - (w || 300) / 2 + Math.round(Math.random() * 80 - 40), 10, BWv - (w || 300) - 10),
      y: clamp(BHv / 2 - (h || 220) / 2 + Math.round(Math.random() * 60 - 30), 10, BHv - (h || 220) - 10),
      w: w || 300, h: h || 220, text: String(text || "").slice(0, 1200),
      color: STICKYv[Math.floor(Math.random() * STICKYv.length)] };
    return bulkAdd([el]).then(() => el);
  }
  const elLabel = el => {
    const t = String(el.text || el.fileName || "").replace(/\s+/g, " ").trim().slice(0, 34);
    const kind = el.type === "shape" ? (el.shape || "shape") : el.type;
    return kind + (t ? " · " + t : "");
  };

  /* ---------- Phase 10: pan / zoom view ---------- */
  function baseScale() {
    const wrap = q("#boardwrap"), r = room();
    if (wrap && wrap.clientWidth) return Math.max(wrap.clientWidth / BWv, wrap.clientHeight / BHv); // cover = full-screen, matches fitBoard
    return (r && r.scale) || 0.5;
  }
  function applyView() {
    const board = q("#board"); if (!board || !room()) return;
    const s = baseScale() * view.k;
    board.style.transform = "translate(-50%,-50%) translate(" + Math.round(view.x) + "px,"
      + Math.round(view.y) + "px) scale(" + s + ")";
    const lbl = q("#os-zoom-pct"); if (lbl) lbl.textContent = Math.round(view.k * 100) + "%";
  }
  function resetView() { view.x = 0; view.y = 0; view.k = 1; applyView(); }
  function zoomBy(f, clientX, clientY) {
    const wrap = q("#boardwrap"); if (!wrap) { view.k = clamp(view.k * f, 0.25, 4); applyView(); return; }
    const wr = wrap.getBoundingClientRect();
    const cx = (clientX == null ? wr.left + wr.width / 2 : clientX);
    const cy = (clientY == null ? wr.top + wr.height / 2 : clientY);
    const eff0 = baseScale() * view.k;
    const centerX = wr.left + wr.width / 2 + view.x, centerY = wr.top + wr.height / 2 + view.y;
    const bx = (cx - centerX) / eff0, by = (cy - centerY) / eff0; // board offset from centre
    view.k = clamp(view.k * f, 0.25, 4);
    const eff1 = baseScale() * view.k;
    view.x = (cx - bx * eff1) - (wr.left + wr.width / 2);
    view.y = (cy - by * eff1) - (wr.top + wr.height / 2);
    applyView();
  }
  /* Board coordinates from client coords. The rect already reflects the
     transform, so effective scale = rect.width / BW (R.scale is stale
     once zoomed). Parent boardPoint patch should delegate here. */
  function toBoard(clientX, clientY) {
    const board = q("#board"); if (!board) return { x: 0, y: 0 };
    const r = board.getBoundingClientRect();
    const eff = r.width / BWv || baseScale() * view.k || 1;
    return { x: clamp((clientX - r.left) / eff, 0, BWv),
             y: clamp((clientY - r.top) / eff, 0, BHv) };
  }
  function ensureZoomCtl(wrap) {
    if (!wrap || wrap.querySelector(".zoomctl")) return;
    const ctl = document.createElement("div");
    ctl.className = "zoomctl glass";
    ctl.innerHTML = '<button type="button" data-z="out" aria-label="Zoom out">−</button>'
      + '<button type="button" id="os-zoom-pct" data-z="reset" title="Reset view">100%</button>'
      + '<button type="button" data-z="in" aria-label="Zoom in">+</button>';
    ctl.querySelectorAll("[data-z]").forEach(b => b.onclick = () => {
      if (b.dataset.z === "in") zoomBy(1.25);
      else if (b.dataset.z === "out") zoomBy(0.8);
      else resetView();
    });
    wrap.appendChild(ctl);
  }
  function bindGestures(wrap) {
    if (!wrap || wrap.dataset.osBound) return;
    wrap.dataset.osBound = "1";
    const pointers = new Map();
    let pan = null, pinch = null;
    const inChrome = t => t && t.closest && t.closest(".panel,.mainbar,.side-fabs,.selbar,.zoomctl,.editor-wrap,.present-bar,.timer-chip");
    wrap.addEventListener("wheel", e => {
      if (!room() || inChrome(e.target)) return;
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
    }, { passive: false });
    wrap.addEventListener("pointerdown", e => {
      if (!room()) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (P.placingComment && !inChrome(e.target)) {
        e.preventDefault(); e.stopPropagation();
        P.placingComment = false;
        P.commentDraft = toBoard(e.clientX, e.clientY);
        if (typeof openPanel !== "undefined") openPanel("pro");
        else if (P.host) renderPanel("pro", P.host);
        setTimeout(() => { const t = q("#os-comment-text"); if (t) t.focus(); }, 60);
        return;
      }
      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        pinch = { d0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1, k0: view.k,
                  mx: (pts[0].x + pts[1].x) / 2, my: (pts[0].y + pts[1].y) / 2, x0: view.x, y0: view.y };
        pan = null;
        const r = room();
        if (r) { r.drawing = null; r.dragging = null; if (typeof redrawStrokes !== "undefined") redrawStrokes(); }
        e.preventDefault(); e.stopPropagation();
        return;
      }
      if (inChrome(e.target)) return;
      const r = room();
      const emptyBoard = e.target.id === "board" || e.target.id === "strokes"
        || e.target.id === "wires" || e.target.id === "els" || e.target.id === "commenthost";
      const wantPan = P.spaceDown || e.button === 1 || (r && r.tool === "move" && emptyBoard);
      if (wantPan) {
        pan = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x0: view.x, y0: view.y, moved: false, emptyBoard };
        e.preventDefault(); e.stopPropagation();
      }
    }, true);
    wrap.addEventListener("pointermove", e => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size >= 2) {
        const pts = [...pointers.values()];
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        view.k = clamp(pinch.k0 * d / pinch.d0, 0.25, 4);
        view.x = pinch.x0 + ((pts[0].x + pts[1].x) / 2 - pinch.mx);
        view.y = pinch.y0 + ((pts[0].y + pts[1].y) / 2 - pinch.my);
        applyView(); e.preventDefault(); e.stopPropagation();
      } else if (pan && e.pointerId === pan.id) {
        const dx = e.clientX - pan.sx, dy = e.clientY - pan.sy;
        if (Math.abs(dx) + Math.abs(dy) > 4) pan.moved = true;
        if (pan.moved) { view.x = pan.x0 + dx; view.y = pan.y0 + dy; applyView(); }
        e.preventDefault(); e.stopPropagation();
      }
    }, true);
    const endPointer = e => {
      const wasPinch = !!pinch;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pan && e.pointerId === pan.id) {
        if (!pan.moved && pan.emptyBoard && typeof selectElement !== "undefined") selectElement(null);
        pan = null; e.stopPropagation();
      } else if (wasPinch) e.stopPropagation();
    };
    wrap.addEventListener("pointerup", endPointer, true);
    wrap.addEventListener("pointercancel", endPointer, true);
  }

  /* ---------- overlays: comment pins, lock veil, layer DOM ---------- */
  function ensureOverlays() {
    const wrap = q("#boardwrap"), board = q("#board");
    if (!wrap || !board || !room()) return;
    ensureZoomCtl(wrap); bindGestures(wrap);
    if (!board.querySelector("#commenthost")) {
      const host = document.createElement("div");
      host.id = "commenthost"; board.appendChild(host);
      P.pinsSig = "";
    }
    renderPins(); renderLockVeil(wrap); applyLayerDom();
  }
  function renderPins() {
    const host = q("#commenthost"); if (!host) return;
    const list = comments();
    const sig = JSON.stringify(list.map(c => [c.id, c.x, c.y, c.resolved, c.text]));
    if (sig === P.pinsSig) return;
    P.pinsSig = sig;
    host.innerHTML = list.map(c =>
      '<button type="button" class="comment-pin' + (c.resolved ? " resolved" : "") + '" data-pin="' + escH(c.id)
      + '" style="left:' + clamp(+c.x || 0, 0, BWv) + "px;top:" + clamp(+c.y || 0, 0, BHv)
      + "px;background:" + escH(c.color || "#e05a8a") + '" title="'
      + escH((c.name || "Guest") + ": " + String(c.text || "").slice(0, 90)) + '">'
      + (c.resolved ? "✓" : "💬") + "</button>").join("");
    host.querySelectorAll("[data-pin]").forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (typeof openPanel !== "undefined") openPanel("pro");
    });
  }
  function renderLockVeil(wrap) {
    const cls = classroom();
    const locked = cls.enabled && cls.locked && !isTeacher();
    let veil = wrap.querySelector("#os-lockveil");
    if (locked && !veil) {
      veil = document.createElement("div");
      veil.id = "os-lockveil";
      veil.innerHTML = '<div class="os-lockbanner glass">🔒 Teacher locked student tools — you can watch, chat and raise your hand.</div>';
      wrap.appendChild(veil);
    } else if (!locked && veil) veil.remove();
  }
  /* Fallback until parent renderElements respects hidden/z/locked:
     adjust the live DOM nodes (observer re-applies after re-renders). */
  function applyLayerDom() {
    const r = room(), host = q("#els"); if (!r || !host) return;
    const byId = new Map(r.board.elements.map(el => [el.id, el]));
    host.querySelectorAll(".el").forEach(node => {
      const el = byId.get(node.dataset.id); if (!el) return;
      node.style.display = el.hidden ? "none" : "";
      if (el.z != null) node.style.zIndex = el.z;
      node.style.pointerEvents = el.locked ? "none" : "";
      node.classList.toggle("os-locked-el", !!el.locked);
    });
    if (!host.dataset.osObserved && typeof MutationObserver !== "undefined") {
      host.dataset.osObserved = "1";
      new MutationObserver(() => applyLayerDom()).observe(host, { childList: true });
    }
  }

  /* ---------- local board backup (Phase 11) ---------- */
  function backupBoard() {
    const r = room(); if (!r || document.hidden || Date.now() - P.lastBackupAt < 30000) return;
    const strip = el => {
      const c = Object.assign({}, el);
      if (c.src && String(c.src).length > 50000) c.src = "";
      return c;
    };
    let payload = { at: Date.now(), code: r.code, truncated: false,
      board: { strokes: r.board.strokes, elements: r.board.elements.map(strip), codeDocs: r.board.codeDocs || [] } };
    let text = JSON.stringify(payload);
    if (text.length > 900000) {
      payload = { at: Date.now(), code: r.code, truncated: true,
        board: { strokes: [], elements: r.board.elements.map(strip), codeDocs: [] },
        counts: { strokes: r.board.strokes.length, elements: r.board.elements.length } };
      text = JSON.stringify(payload);
      if (text.length > 900000) return; // too large even trimmed — skip honestly
    }
    try {
      localStorage.setItem("os_board_" + r.code, text);
      P.lastBackupAt = payload.at; P.lastBackupCode = r.code; P.lastBackupTruncated = payload.truncated;
    } catch (e) { /* quota — backup is best-effort */ }
  }

  /* ---------- sync / room lifecycle ---------- */
  function mergeList(local, incoming, manifestIds, keyOf) {
    const byKey = new Map((local || []).map(x => [keyOf(x), x]));
    (incoming || []).forEach(item => {
      if (!item) return;
      const clean = Object.assign({}, item); delete clean._ts;
      byKey.set(keyOf(clean), clean);
    });
    if (Array.isArray(manifestIds)) {
      const keep = new Set(manifestIds);
      [...byKey.keys()].forEach(k => { if (!keep.has(k)) byKey.delete(k); });
    }
    return [...byKey.values()];
  }
  function panelSig() {
    const r = room(); if (!r) return "";
    return JSON.stringify([
      comments().map(c => [c.id, c.resolved]), hands().map(h => [h.clientId, h.raised]),
      submissions().length, classroom(), r.canEdit, r.selected,
      r.board.elements.map(e => [e.id, e.z, e.hidden, e.locked, e.text]),
      readQueue().length, navigator.onLine, P.lastBackupAt,
    ]);
  }
  function refreshPanel(force) {
    if (!P.panel || !P.host || !document.contains(P.host)) return;
    if (!["classroom", "pro", "app"].includes(P.panel)) return; // never wipe AI panel state
    const ae = document.activeElement;
    if (!force && ae && P.host.contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) return;
    const sig = panelSig();
    if (!force && sig === P.panelSig) return;
    P.panelSig = sig;
    renderPanel(P.panel, P.host);
  }
  function onSync(d) {
    const r = room(); if (!r) return;
    if (d) {
      const man = d.manifest || {};
      if (Array.isArray(d.comments)) r.comments = mergeList(r.comments, d.comments, man.comments, c => c.id);
      if (Array.isArray(d.hands)) r.hands = mergeList(r.hands, d.hands, man.hands, h => h.clientId);
      if (Array.isArray(d.submissions)) r.submissions = mergeList(r.submissions, d.submissions, man.submissions, s => s.id || (s.clientId + ":" + s.at));
    }
    if (!Array.isArray(r.comments)) r.comments = [];
    if (!Array.isArray(r.hands)) r.hands = [];
    if (!Array.isArray(r.submissions)) r.submissions = [];
    ensureOverlays();
    backupBoard();
    refreshPanel(false);
  }
  function onRoomOpen() {
    const r = room(); if (!r) return;
    if (P.roomCode !== r.code) {
      P.roomCode = r.code; view.x = 0; view.y = 0; view.k = 1;
      P.placingComment = false; P.commentDraft = null; P.cleanPlan = null;
      P.components = null; P.snapshots = null; P.attendance = null; P.pinsSig = "";
      if (!Array.isArray(r.comments)) r.comments = [];
      if (!Array.isArray(r.hands)) r.hands = [];
      if (!Array.isArray(r.submissions)) r.submissions = [];
    }
    ensureOverlays(); applyView();
    setTimeout(flushQueue, 800);
  }

  /* ================= Phase 8: AI panel ================= */
  function strokeBox(s) {
    const pts = s.points || []; if (!pts.length) return null;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, len = 0;
    pts.forEach((p, i) => {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
      if (i) len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    });
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0),
             pts, len, closed: Math.hypot(pts[0][0] - pts[pts.length - 1][0],
                                          pts[0][1] - pts[pts.length - 1][1]) };
  }
  function simplify(pts, eps) {
    if (pts.length < 3) return pts.slice();
    const keep = new Array(pts.length).fill(false);
    keep[0] = keep[pts.length - 1] = true;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a], [bx, by] = pts[b];
      const dx = bx - ax, dy = by - ay, norm = Math.hypot(dx, dy) || 1;
      let far = -1, farD = eps;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / norm;
        if (d > farD) { farD = d; far = i; }
      }
      if (far > 0) { keep[far] = true; stack.push([a, far], [far, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  function classifyStroke(s) {
    const b = strokeBox(s); if (!b) return null;
    const diag = Math.hypot(b.w, b.h);
    if (diag < 24) return null; // scribble / dot — too small to clean
    const first = b.pts[0], last = b.pts[b.pts.length - 1];
    const aspect = b.w / b.h;
    if (b.h < Math.max(20, b.w * 0.16) || b.w < Math.max(20, b.h * 0.16)
        || (b.closed > diag * 0.75 && b.len < diag * 1.25)) {
      return { kind: "line", x: first[0], y: first[1], w: last[0] - first[0], h: last[1] - first[1], color: s.color };
    }
    const verts = simplify(b.pts, diag * 0.055);
    const closedish = b.closed < diag * 0.38;
    const vCount = closedish ? Math.max(3, verts.length - 1) : verts.length;
    let kind = "box";
    if (vCount === 3) kind = "triangle";
    else if (vCount === 4) {
      // diamond if vertices sit near edge midpoints, else box
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const nearMid = verts.slice(0, 4).filter(p =>
        Math.abs(p[0] - cx) < b.w * 0.22 || Math.abs(p[1] - cy) < b.h * 0.22).length;
      kind = nearMid >= 3 ? "diamond" : "box";
    } else if (vCount >= 5 && aspect > 0.62 && aspect < 1.6) kind = "circle";
    else if (!closedish && aspect > 0.7 && aspect < 1.45 && b.len > diag * 1.7) kind = "circle";
    return { kind, x: Math.round(b.x), y: Math.round(b.y),
             w: Math.round(Math.max(50, b.w)), h: Math.round(Math.max(44, b.h)) };
  }
  function planToElements(plan) {
    const pastels = ["#c4e6ff", "#e6defc", "#c9f2d8", "#ffd6e8", "#ffe3c2", "#fff3a6"];
    return plan.map((sh, i) => sh.kind === "line"
      ? { id: uidL(), type: "line", x: Math.round(sh.x), y: Math.round(sh.y),
          w: Math.round(sh.w), h: Math.round(sh.h), text: "", color: sh.color || "#5b7fd9" }
      : { id: uidL(), type: "shape", shape: sh.kind,
          x: clamp(Math.round(sh.x), 0, BWv - 60), y: clamp(Math.round(sh.y), 0, BHv - 50),
          w: clamp(Math.round(sh.w), 50, BWv), h: clamp(Math.round(sh.h), 44, BHv),
          text: sh.text || "", color: sh.color || pastels[i % pastels.length] });
  }
  function renderAI(host) {
    const r = room(); if (!r) return;
    const strokeCount = r.board.strokes.filter(s => s.tool !== "eraser").length;
    const sum = P.summary;
    shell(host, "side-panel", "AI helpers ✨",
      '<div class="os-scroll">'
      + '<div class="os-sec"><h4>Summarize board</h4>'
      + '<p class="muted small">Reads the notes, text and shapes on this board and writes a short summary.</p>'
      + '<button class="btn primary" id="os-sum-go" style="width:100%">✨ Summarize board</button>'
      + (sum ? '<div class="os-badge" style="margin-top:10px">'
          + (sum.mode === "gemini" ? "AI summary (Gemini)" : "Smart summary (on-device)") + "</div>"
          + '<div class="os-summary">' + escH(sum.text) + "</div>"
          + '<div class="row"><button class="btn small" id="os-sum-copy">⧉ Copy</button>'
          + (r.canEdit ? '<button class="btn small" id="os-sum-sticky">🗒️ Add as sticky</button>' : "")
          + "</div>" : "")
      + "</div>"
      + '<div class="os-sec"><h4>Clean up sketch</h4>'
      + '<p class="muted small">Turns rough pen strokes into clean, editable shapes aligned to your drawing. '
      + 'Original strokes stay underneath — erase or undo them if you want only the clean shapes.</p>'
      + '<p class="muted small">' + strokeCount + " stroke(s) on this board.</p>"
      + '<div class="row"><button class="btn" id="os-clean-analyze" style="flex:1">🔍 Preview clean shapes</button>'
      + '<button class="btn primary" id="os-clean-apply" style="flex:1"'
      + (P.cleanPlan && P.cleanPlan.length && r.canEdit ? "" : " disabled") + ">Apply</button></div>"
      + '<div id="os-clean-out" class="muted small" style="margin-top:8px">'
      + (P.cleanPlan ? escH(cleanPlanText()) : "") + "</div></div>"
      + '<div class="os-sec"><h4>Voice notes 🎙️</h4>'
      + '<p class="muted small" id="os-voice-hint"></p>'
      + '<div class="row"><button class="btn primary" id="os-voice-toggle" style="flex:1">● Start speaking</button></div>'
      + '<textarea class="field" id="os-voice-text" rows="4" maxlength="1200" '
      + 'placeholder="Your words appear here — or just type a note."></textarea>'
      + '<div class="row" style="margin-top:8px">'
      + (r.canEdit ? '<button class="btn small" id="os-voice-sticky">🗒️ Add as sticky</button>' : "")
      + '<button class="btn small" id="os-voice-chat">💬 Add to chat</button></div></div>'
      + '<div class="os-sec"><h4>Smart layout</h4>'
      + '<p class="muted small">Build a mind map, flowchart or brainstorm board from a topic.</p>'
      + '<button class="btn" id="os-smart" style="width:100%">✨ Open Smart layout</button></div>'
      + "</div>");
    const cleanPlanTextEl = q("#os-clean-out");
    function cleanPlanText() {
      if (!P.cleanPlan) return "";
      if (!P.cleanPlan.length) return "No clean shapes found — draw a bigger box, circle or line first.";
      const counts = {};
      P.cleanPlan.forEach(s => counts[s.kind] = (counts[s.kind] || 0) + 1);
      return P.cleanPlan.length + " clean shape(s) ready: "
        + Object.entries(counts).map(([k, n]) => n + " " + k).join(", ")
        + (P.cleanMode === "gemini" ? " (AI-detected)" : " (detected on-device)") + ". Tap Apply to add them.";
    }
    if (cleanPlanTextEl && P.cleanPlan) cleanPlanTextEl.textContent = cleanPlanText();
    q("#os-sum-go").onclick = async e => {
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Summarizing…";
      try {
        const d = await callApi("summarizeBoard", { code: r.code });
        let text = "";
        if (typeof d.summary === "string") text = d.summary;
        else if (d.summary) text = [d.summary.title, d.summary.text,
          ...(d.summary.bullets || d.summary.points || []).map(b => "• " + b)].filter(Boolean).join("\n");
        P.summary = { mode: d.mode || "local", text: text || "Nothing to summarize yet — add some notes first." };
        renderAI(host);
      } catch (err) { toastL(err.message, "err"); btn.disabled = false; btn.textContent = "✨ Summarize board"; }
    };
    const copyBtn = q("#os-sum-copy");
    if (copyBtn) copyBtn.onclick = () => {
      if (typeof copyText !== "undefined") copyText(P.summary.text, "Summary");
      else if (navigator.clipboard) navigator.clipboard.writeText(P.summary.text).then(() => toastL("Summary copied", "ok"));
    };
    const stickyBtn = q("#os-sum-sticky");
    if (stickyBtn) stickyBtn.onclick = async () => {
      try { await addSticky("✨ Summary\n" + P.summary.text, 440, 340); toastL("Summary sticky added 🗒️", "ok"); }
      catch (err) { toastL(err.message, "err"); }
    };
    q("#os-clean-analyze").onclick = async e => {
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Analyzing…";
      const strokes = r.board.strokes.filter(s => s.tool !== "eraser" && (s.points || []).length >= 2).slice(-120);
      const boxes = strokes.map(s => { const b = strokeBox(s); return b && {
        x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h),
        points: b.pts.length, closed: Math.round(b.closed) }; }).filter(Boolean);
      P.cleanPlan = null; P.cleanMode = "local";
      try {
        const d = await callApi("cleanSketch", { code: r.code, boxes });
        if (d && d.mode === "gemini" && Array.isArray(d.shapes) && d.shapes.length) {
          P.cleanMode = "gemini";
          P.cleanPlan = d.shapes.slice(0, 60).map(sh => ({
            kind: ["box", "circle", "diamond", "triangle", "line"].includes(sh.kind || sh.shape || sh.type)
              ? (sh.kind || sh.shape || sh.type) : "box",
            x: +sh.x || 0, y: +sh.y || 0, w: +sh.w || 160, h: +sh.h || 110,
            text: sh.text || "", color: sh.color }));
        }
      } catch (err) { /* server clean-up optional — local detection below */ }
      if (!P.cleanPlan) P.cleanPlan = strokes.map(classifyStroke).filter(Boolean).slice(0, 60);
      renderAI(host);
    };
    q("#os-clean-apply").onclick = async e => {
      if (!P.cleanPlan || !P.cleanPlan.length) return;
      const btn = e.currentTarget; btn.disabled = true;
      try {
        const els = planToElements(P.cleanPlan);
        await bulkAdd(els);
        toastL(els.length + " clean shape(s) added — originals kept underneath", "ok");
        P.cleanPlan = null; renderAI(host);
      } catch (err) { toastL(err.message, "err"); btn.disabled = false; }
    };
    /* voice notes */
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const hint = q("#os-voice-hint"), vText = q("#os-voice-text"), vBtn = q("#os-voice-toggle");
    if (P.voiceFinal) vText.value = P.voiceFinal;
    if (!SR) {
      hint.textContent = "Speech recognition is not supported in this browser — type your note below instead.";
      vBtn.disabled = true; vBtn.textContent = "🎙️ Voice typing unavailable here";
    } else {
      hint.textContent = "Tap start, speak, then add the note as a sticky or send it to chat. Recognition runs in your browser.";
      const paintBtn = () => { vBtn.textContent = P.voiceOn ? "■ Stop" : "● Start speaking"; };
      paintBtn();
      vBtn.onclick = () => {
        if (P.voiceOn && P.voiceRec) { P.voiceRec.stop(); return; }
        const rec = new SR();
        rec.lang = navigator.language || "en-IN";
        rec.continuous = true; rec.interimResults = true;
        P.voiceFinal = vText.value.trim() ? vText.value.trim() + " " : "";
        rec.onresult = ev => {
          let interim = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const t = ev.results[i][0].transcript;
            if (ev.results[i].isFinal) P.voiceFinal += t.trim() + " ";
            else interim += t;
          }
          vText.value = (P.voiceFinal + interim).trim();
        };
        rec.onerror = ev => {
          if (ev.error === "not-allowed") toastL("Microphone permission was denied.", "err");
          else if (ev.error !== "aborted" && ev.error !== "no-speech") toastL("Voice typing stopped: " + ev.error, "err");
        };
        rec.onend = () => { P.voiceOn = false; P.voiceRec = null; P.voiceFinal = vText.value.trim(); paintBtn(); };
        try { rec.start(); P.voiceRec = rec; P.voiceOn = true; paintBtn(); }
        catch (err) { toastL("Could not start voice typing.", "err"); }
      };
    }
    const vSticky = q("#os-voice-sticky");
    if (vSticky) vSticky.onclick = async () => {
      const text = vText.value.trim(); if (!text) { toastL("Say or type a note first.", "err"); return; }
      try { await addSticky("🎙️ " + text, 320, 240); toastL("Voice note sticky added 🗒️", "ok"); }
      catch (err) { toastL(err.message, "err"); }
    };
    q("#os-voice-chat").onclick = async () => {
      const text = vText.value.trim(); if (!text) { toastL("Say or type a note first.", "err"); return; }
      const msg = { id: uidL(), name: myNm(), color: myCol(), text: text.slice(0, 500), at: Date.now(), clientId: myId() };
      if (Array.isArray(r.chat)) r.chat.push(msg);
      try {
        const d = await callApi("sendMessage", { code: r.code, id: msg.id, clientId: myId(), name: myNm(), color: myCol(), text: msg.text });
        toastL(d && d.queued ? "Queued — will send when you are back online" : "Sent to chat 💬", "ok");
        if (typeof syncNow !== "undefined") syncNow();
      } catch (err) { toastL(err.message, "err"); }
    };
    q("#os-smart").onclick = () => { if (typeof openPanel !== "undefined") openPanel("boardai"); };
  }

  /* ================= Phase 9: Classroom panel ================= */
  function renderClassroom(host) {
    const r = room(); if (!r) return;
    const cls = classroom(), teacher = isTeacher(), asg = cls.assignment;
    const raised = hands().filter(h => h.raised).slice().sort((a, b) => (a.at || 0) - (b.at || 0));
    const myHand = hands().find(h => h.clientId === myId());
    const myRaised = !!(myHand && myHand.raised);
    const subs = submissions().slice().sort((a, b) => (b.at || 0) - (a.at || 0));
    const handRow = h => '<div class="os-row"><span class="avatar" style="background:' + escH(h.color || "#5b7fd9")
      + '">' + escH((h.name || "?").charAt(0).toUpperCase()) + '</span><div style="flex:1;min-width:0"><b>'
      + escH(h.name || "Student") + '</b><div class="muted small">✋ raised ' + escH(fmtWhen(h.at)) + "</div></div></div>";
    const subRow = s => '<div class="os-row"><div style="flex:1;min-width:0"><b>' + escH(s.name || "Student")
      + '</b> <span class="muted small">' + escH(fmtWhen(s.at)) + "</span>"
      + (s.snapshotName || s.snapshot ? '<div class="muted small">📸 ' + escH(s.snapshotName || s.snapshot) + "</div>" : "")
      + (s.note ? '<div class="small">' + escH(s.note) + "</div>" : "") + "</div></div>";
    let body = '<div class="os-scroll">';
    if (!cls.enabled && !teacher)
      body += '<div class="empty">Classroom mode is off for this room.<br>Your teacher can turn it on from this panel.</div>';
    if (teacher) {
      body += '<div class="os-sec"><h4>Teacher controls</h4>'
        + '<div class="row"><button class="btn ' + (cls.enabled ? "" : "primary") + '" id="os-cls-toggle" style="flex:1">'
        + (cls.enabled ? "Turn classroom off" : "🎓 Turn classroom on") + "</button></div>"
        + (cls.enabled
          ? '<div class="row" style="margin-top:8px"><button class="btn ' + (cls.locked ? "primary" : "")
            + '" id="os-cls-lock" style="flex:1">' + (cls.locked ? "🔓 Unlock student tools" : "🔒 Lock student tools") + "</button></div>"
            + '<p class="muted small">Locked students can watch, chat and raise hands, but cannot draw or move things.</p>'
          : "")
        + "</div>";
      if (cls.enabled) {
        body += '<div class="os-sec"><h4>Assignment</h4>'
          + '<label class="lbl">Title</label><input class="field" id="os-asg-title" maxlength="90" value="'
          + escH(asg && asg.title || "") + '" placeholder="e.g. Photosynthesis diagram">'
          + '<label class="lbl">Prompt for students</label><textarea class="field" id="os-asg-prompt" rows="3" maxlength="600" '
          + 'placeholder="What should students do on the board?">' + escH(asg && asg.prompt || "") + "</textarea>"
          + '<div class="row" style="margin-top:10px"><button class="btn primary" id="os-asg-save" style="flex:1">Save assignment</button>'
          + '<button class="btn" id="os-asg-toggle" style="flex:1">'
          + (asg && asg.open ? "Close submissions" : "Open submissions") + "</button></div>"
          + '<p class="muted small">Submissions are ' + (asg && asg.open ? "<b>open</b>" : "<b>closed</b>") + ".</p></div>"
          + '<div class="os-sec"><h4>✋ Hand-raise queue (' + raised.length + ")</h4>"
          + (raised.length ? raised.map(handRow).join("")
              + '<button class="btn small" id="os-hands-clear" style="margin-top:8px">Clear all hands</button>'
              : '<p class="muted small">No hands raised.</p>')
          + "</div>"
          + '<div class="os-sec"><h4>Attendance</h4><div id="os-att"><p class="muted small">Loading…</p></div>'
          + '<button class="btn small" id="os-att-csv" style="margin-top:8px">⬇ Download CSV</button></div>'
          + '<div class="os-sec"><h4>Submissions (' + subs.length + ")</h4>"
          + (subs.length ? subs.map(subRow).join("") : '<p class="muted small">No submissions yet.</p>')
          + "</div>";
      }
    }
    if (cls.enabled) {
      body += '<div class="os-sec"><h4>' + (teacher ? "Your hand" : "Raise your hand") + "</h4>"
        + '<button class="btn ' + (myRaised ? "primary" : "") + '" id="os-hand-toggle" style="width:100%;padding:13px">'
        + (myRaised ? "✋ Hand raised — tap to lower" : "✋ Raise hand") + "</button>"
        + (!teacher && raised.length
            ? '<p class="muted small">' + raised.length + " hand(s) up: "
              + escH(raised.map(h => h.name || "Student").join(", ")) + "</p>" : "")
        + "</div>";
      if (!teacher) {
        if (cls.locked)
          body += '<div class="os-banner">🔒 Student tools are locked by your teacher. You can watch, chat and raise your hand.</div>';
        if (asg && (asg.title || asg.prompt)) {
          body += '<div class="os-sec"><h4>📚 ' + escH(asg.title || "Assignment") + "</h4>"
            + (asg.prompt ? '<p class="small" style="white-space:pre-wrap">' + escH(asg.prompt) + "</p>" : "")
            + (asg.open
              ? '<label class="lbl">Note for your teacher (optional)</label>'
                + '<input class="field" id="os-sub-note" maxlength="300" placeholder="e.g. Done — top-left corner">'
                + '<button class="btn primary" id="os-sub-go" style="width:100%;margin-top:10px;padding:13px">✅ Submit assignment</button>'
              : '<p class="muted small">Submissions are closed right now.</p>')
            + "</div>";
        } else body += '<p class="muted small">No assignment yet — your teacher will post one here.</p>';
        const mine = subs.filter(s => s.clientId === myId());
        if (mine.length)
          body += '<div class="os-sec"><h4>Your submissions</h4>' + mine.map(subRow).join("") + "</div>";
      }
    }
    body += "</div>";
    shell(host, "side-panel", "Classroom 🎓", body);
    const rerender = () => { P.panelSig = panelSig(); renderClassroom(host); ensureOverlays(); };
    const saveCls = async next => {
      try { await setClassroom(next); rerender(); }
      catch (err) { toastL(err.message, "err"); }
    };
    const tgl = q("#os-cls-toggle");
    if (tgl) tgl.onclick = () => saveCls({ enabled: !cls.enabled, locked: cls.enabled ? false : cls.locked, assignment: asg });
    const lock = q("#os-cls-lock");
    if (lock) lock.onclick = () => saveCls({ enabled: true, locked: !cls.locked, assignment: asg });
    const asgSave = q("#os-asg-save");
    if (asgSave) asgSave.onclick = () => saveCls({ enabled: true, locked: cls.locked, assignment: {
      title: q("#os-asg-title").value.trim(), prompt: q("#os-asg-prompt").value.trim(),
      open: !!(asg && asg.open) } });
    const asgTgl = q("#os-asg-toggle");
    if (asgTgl) asgTgl.onclick = () => saveCls({ enabled: true, locked: cls.locked, assignment: {
      title: q("#os-asg-title").value.trim(), prompt: q("#os-asg-prompt").value.trim(),
      open: !(asg && asg.open) } });
    const clear = q("#os-hands-clear");
    if (clear) clear.onclick = async () => {
      try {
        await callApi("clearHands", { code: r.code });
        r.hands = hands().map(h => Object.assign({}, h, { raised: false }));
        rerender();
      } catch (err) { toastL(err.message, "err"); }
    };
    const handBtn = q("#os-hand-toggle");
    if (handBtn) handBtn.onclick = async () => {
      const next = !myRaised;
      const entry = { clientId: myId(), name: myNm(), color: myCol(), raised: next, at: Date.now() };
      r.hands = hands().filter(h => h.clientId !== myId()).concat([entry]);
      rerender();
      try {
        const d = await callApi("raiseHand", { code: r.code, clientId: myId(), name: myNm(), color: myCol(), raised: next });
        if (d && d.queued) toastL("Offline — hand " + (next ? "raise" : "lower") + " queued", "ok");
        if (typeof syncNow !== "undefined") syncNow();
      } catch (err) { toastL(err.message, "err"); }
    };
    const subGo = q("#os-sub-go");
    if (subGo) subGo.onclick = async e => {
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Submitting…";
      try {
        await callApi("submitAssignment", { code: r.code, clientId: myId(), name: myNm(),
          note: (q("#os-sub-note") || {}).value ? q("#os-sub-note").value.trim() : "" });
        toastL("Assignment submitted ✅", "ok");
        if (typeof syncNow !== "undefined") syncNow();
        rerender();
      } catch (err) { toastL(err.message, "err"); btn.disabled = false; btn.textContent = "✅ Submit assignment"; }
    };
    const attHost = q("#os-att");
    if (attHost) {
      const paintAtt = list => {
        attHost.innerHTML = list.length ? list.map(a =>
          '<div class="os-row"><span class="avatar" style="background:' + escH(a.color || "#5b7fd9") + '">'
          + escH((a.name || "?").charAt(0).toUpperCase()) + '</span><div style="flex:1;min-width:0"><b>'
          + escH(a.name || "Student") + '</b><div class="muted small">'
          + escH([a.role, a.joinedAt ? "joined " + fmtWhen(a.joinedAt) : "",
                  a.lastSeen ? "last seen " + fmtWhen(a.lastSeen) : ""].filter(Boolean).join(" · "))
          + "</div></div></div>").join("")
          : '<p class="muted small">No attendance recorded yet.</p>';
      };
      if (P.attendance) paintAtt(P.attendance);
      callApi("attendance", { code: r.code })
        .then(d => { P.attendance = d.attendance || []; if (document.contains(attHost)) paintAtt(P.attendance); })
        .catch(() => {
          P.attendance = (r.peers || []).map(p => ({ name: p.name, color: p.color, clientId: p.clientId }));
          if (document.contains(attHost)) paintAtt(P.attendance);
        });
      q("#os-att-csv").onclick = () => {
        const list = P.attendance || [];
        const csvCell = v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
        const csv = ["name,clientId,role,joinedAt,lastSeen"]
          .concat(list.map(a => [a.name, a.clientId, a.role,
            a.joinedAt ? new Date(a.joinedAt).toISOString() : "",
            a.lastSeen ? new Date(a.lastSeen).toISOString() : ""].map(csvCell).join(",")))
          .join("\n");
        if (typeof downloadBlob !== "undefined")
          downloadBlob(new Blob([csv], { type: "text/csv" }), "onesketch-attendance-" + r.code + ".csv");
      };
    }
  }

  /* ================= Phase 10: Pro panel ================= */
  const sortedLayers = () => {
    const r = room(); if (!r) return [];
    return r.board.elements.slice()
      .sort((a, b) => ((b.z != null ? b.z : r.board.elements.indexOf(b))
                     - (a.z != null ? a.z : r.board.elements.indexOf(a))));
  };
  function saveEl(el) {
    if (typeof saveElement !== "undefined") return saveElement(el);
    const r = room();
    return callApi("upsertElement", { code: r.code, element: el }).catch(e => toastL(e.message, "err"));
  }
  function renderPro(host) {
    const r = room(); if (!r) return;
    const layers = sortedLayers();
    const list = comments().slice().sort((a, b) => (a.resolved - b.resolved) || ((b.at || 0) - (a.at || 0)));
    const openCount = list.filter(c => !c.resolved).length;
    const peers = (r.peers || []).filter(p => p.clientId !== myId());
    const layerRow = (el, i) =>
      '<div class="os-row os-layer' + (r.selected === el.id ? " sel" : "") + (el.hidden ? " hidden-el" : "")
      + '" data-layer="' + escH(el.id) + '"><span class="os-layer-name">' + escH(elLabel(el)) + "</span>"
      + '<button type="button" class="os-iconbtn" data-lact="up" data-id="' + escH(el.id) + '" title="Bring forward"'
      + (i === 0 || !r.canEdit ? " disabled" : "") + ">▲</button>"
      + '<button type="button" class="os-iconbtn" data-lact="down" data-id="' + escH(el.id) + '" title="Send backward"'
      + (i === layers.length - 1 || !r.canEdit ? " disabled" : "") + ">▼</button>"
      + '<button type="button" class="os-iconbtn" data-lact="eye" data-id="' + escH(el.id) + '" title="'
      + (el.hidden ? "Show" : "Hide") + '"' + (r.canEdit ? "" : " disabled") + ">" + (el.hidden ? "🙈" : "👁️") + "</button>"
      + '<button type="button" class="os-iconbtn" data-lact="lock" data-id="' + escH(el.id) + '" title="'
      + (el.locked ? "Unlock" : "Lock") + '"' + (r.canEdit ? "" : " disabled") + ">" + (el.locked ? "🔒" : "🔓") + "</button></div>";
    const commentRow = c => {
      const mine = c.clientId === myId();
      return '<div class="os-row os-comment' + (c.resolved ? " resolved" : "") + '">'
        + '<span class="avatar" style="background:' + escH(c.color || "#e05a8a") + '">'
        + escH((c.name || "?").charAt(0).toUpperCase()) + '</span>'
        + '<div style="flex:1;min-width:0"><b>' + escH(c.name || "Guest") + '</b> <span class="muted small">'
        + escH(fmtWhen(c.at)) + (c.resolved ? " · resolved ✓" : "") + '</span>'
        + '<div class="small" style="white-space:pre-wrap">' + escH(c.text || "") + "</div>"
        + '<div class="row" style="margin-top:5px">'
        + ((mine || isTeacher())
            ? '<button class="btn small" data-cact="resolve" data-id="' + escH(c.id) + '">'
              + (c.resolved ? "Reopen" : "Resolve") + "</button>"
              + '<button class="btn small danger" data-cact="delete" data-id="' + escH(c.id) + '">Delete</button>'
            : "")
        + "</div></div></div>";
    };
    shell(host, "side-panel", "Pro board 🛠️",
      '<div class="os-scroll">'
      + '<div class="os-sec"><h4>View</h4><div class="row">'
      + '<button class="btn small" id="os-z-out">− Zoom out</button>'
      + '<button class="btn small" id="os-z-reset">Reset (' + Math.round(view.k * 100) + "%)</button>"
      + '<button class="btn small" id="os-z-in">+ Zoom in</button></div>'
      + '<p class="muted small">Scroll or pinch to zoom. Drag empty board (Move tool), hold Space, or middle-drag to pan.</p></div>'
      + '<div class="os-sec"><h4>Layers (' + layers.length + ")</h4>"
      + (layers.length ? '<div class="os-list">' + layers.map(layerRow).join("") + "</div>"
          : '<p class="muted small">No elements yet.</p>')
      + '<p class="muted small">Top row is front-most. 👁️ hide/show · 🔒 lock against dragging.</p></div>'
      + '<div class="os-sec"><h4>Comments ' + (openCount ? '<span class="os-badge">' + openCount + " open</span>" : "") + "</h4>"
      + (P.commentDraft
          ? '<p class="muted small">📍 Pin placed — write your comment:</p>'
            + '<textarea class="field" id="os-comment-text" rows="3" maxlength="600" placeholder="Comment… use @Name to mention">'
            + escH(P.commentText || "") + "</textarea>"
            + (peers.length ? '<div class="row" style="margin-top:6px">'
                + peers.map(p => '<button type="button" class="btn small" data-mention="' + escH(p.name || "Guest")
                    + '">@' + escH(p.name || "Guest") + "</button>").join("") + "</div>" : "")
            + '<div class="row" style="margin-top:8px"><button class="btn primary" id="os-comment-post" style="flex:1">Post comment</button>'
            + '<button class="btn" id="os-comment-cancel">Cancel</button></div>'
          : '<button class="btn" id="os-comment-add" style="width:100%">📍 Add comment pin</button>'
            + '<p class="muted small">Tap the button, then tap anywhere on the board to drop the pin.</p>')
      + (list.length ? '<div class="os-list" style="margin-top:8px">' + list.map(commentRow).join("") + "</div>"
          : '<p class="muted small">No comments yet.</p>')
      + "</div>"
      + '<div class="os-sec"><h4>Components 🧩</h4>'
      + (r.canEdit
          ? '<label class="lbl">Save ' + (r.selected ? "selected element" : "whole board (up to 50 elements)") + ' as</label>'
            + '<input class="field" id="os-comp-name" maxlength="60" placeholder="Component name">'
            + '<label class="lbl">Scope</label><select class="field" id="os-comp-scope">'
            + '<option value="personal">Personal</option>'
            + (r.teams || []).map(t => '<option value="team:' + escH(t.id) + '">Team · ' + escH(t.name) + "</option>").join("")
            + '</select><button class="btn primary" id="os-comp-save" style="width:100%;margin-top:10px">Save component</button>'
          : '<p class="muted small">View-only — you can still insert components below if editing opens up.</p>')
      + '<div id="os-comp-list" style="margin-top:10px"><p class="muted small">Loading components…</p></div></div>'
      + '<div class="os-sec"><h4>Compare versions</h4><div id="os-ver"><p class="muted small">Loading versions…</p></div></div>'
      + "</div>");
    const rerender = () => { P.panelSig = panelSig(); renderPro(host); ensureOverlays(); };
    q("#os-z-in").onclick = () => { zoomBy(1.25); rerender(); };
    q("#os-z-out").onclick = () => { zoomBy(0.8); rerender(); };
    q("#os-z-reset").onclick = () => { resetView(); rerender(); };
    host.querySelectorAll("[data-layer]").forEach(row => row.onclick = e => {
      if (e.target.closest("[data-lact]")) return;
      if (typeof selectElement !== "undefined") selectElement(row.dataset.layer);
      rerender();
    });
    host.querySelectorAll("[data-lact]").forEach(b => b.onclick = () => {
      const el = r.board.elements.find(x => x.id === b.dataset.id); if (!el || !r.canEdit) return;
      const act = b.dataset.lact;
      if (act === "eye") { el.hidden = !el.hidden; saveEl(el); }
      else if (act === "lock") { el.locked = !el.locked; saveEl(el); }
      else {
        const order = sortedLayers(); // front-first
        const i = order.findIndex(x => x.id === el.id);
        const j = act === "up" ? i - 1 : i + 1;
        if (j < 0 || j >= order.length) return;
        [order[i], order[j]] = [order[j], order[i]];
        order.forEach((x, idx) => { x.z = order.length - idx; });
        saveEl(order[i]); saveEl(order[j]);
      }
      if (typeof renderElements !== "undefined") renderElements();
      if (typeof renderWires !== "undefined") renderWires();
      rerender();
    });
    const addPin = q("#os-comment-add");
    if (addPin) addPin.onclick = () => {
      P.placingComment = true;
      toastL("Tap anywhere on the board to drop the comment pin 📍");
      if (typeof openPanel !== "undefined") openPanel(null);
    };
    const cText = q("#os-comment-text");
    if (cText) cText.oninput = () => { P.commentText = cText.value; };
    host.querySelectorAll("[data-mention]").forEach(b => b.onclick = () => {
      if (!cText) return;
      cText.value = (cText.value ? cText.value.replace(/\s*$/, " ") : "") + "@" + b.dataset.mention + " ";
      P.commentText = cText.value; cText.focus();
    });
    const cancel = q("#os-comment-cancel");
    if (cancel) cancel.onclick = () => { P.commentDraft = null; P.commentText = ""; rerender(); };
    const post = q("#os-comment-post");
    if (post) post.onclick = async () => {
      const text = (cText && cText.value || "").trim();
      if (!text) { toastL("Write the comment first.", "err"); return; }
      const mentions = peers.filter(p => p.name && text.includes("@" + p.name)).map(p => p.name);
      const comment = { id: uidL(), x: Math.round(P.commentDraft.x), y: Math.round(P.commentDraft.y),
        text, name: myNm(), color: myCol(), clientId: myId(), at: Date.now(), resolved: false, mentions };
      r.comments = comments().concat([comment]);
      P.commentDraft = null; P.commentText = ""; P.pinsSig = "";
      rerender();
      try {
        const d = await callApi("addComment", { code: r.code, comment });
        if (d && d.queued) toastL("Offline — comment queued", "ok");
        if (typeof syncNow !== "undefined") syncNow();
      } catch (err) {
        r.comments = comments().filter(c => c.id !== comment.id); P.pinsSig = "";
        toastL(err.message, "err"); rerender();
      }
    };
    host.querySelectorAll("[data-cact]").forEach(b => b.onclick = async () => {
      const id = b.dataset.id, act = b.dataset.cact;
      const prev = comments();
      if (act === "resolve")
        r.comments = prev.map(c => c.id === id ? Object.assign({}, c, { resolved: !c.resolved }) : c);
      else r.comments = prev.filter(c => c.id !== id);
      P.pinsSig = ""; rerender();
      try {
        await callApi(act === "resolve" ? "resolveComment" : "deleteComment",
          { code: r.code, id, clientId: myId() });
        if (typeof syncNow !== "undefined") syncNow();
      } catch (err) { r.comments = prev; P.pinsSig = ""; toastL(err.message, "err"); rerender(); }
    });
    /* components */
    const paintComponents = () => {
      const listHost = q("#os-comp-list"); if (!listHost) return;
      const comps = P.components || [];
      listHost.innerHTML = comps.length ? comps.map(c =>
        '<div class="os-row"><div style="flex:1;min-width:0"><b>' + escH(c.name || "Component") + "</b>"
        + '<div class="muted small">' + ((c.elements || []).length) + " element(s) · "
        + escH(c.scope === "team" ? "team" : "personal")
        + (c.by ? " · by " + escH(c.by) : "") + "</div></div>"
        + '<button class="btn small" data-comp-insert="' + escH(c.id) + '"' + (r.canEdit ? "" : " disabled") + ">Insert</button>"
        + '<button class="btn small danger" data-comp-del="' + escH(c.id) + '">✕</button></div>').join("")
        : '<p class="muted small">No saved components yet.</p>';
      listHost.querySelectorAll("[data-comp-insert]").forEach(b => b.onclick = async () => {
        const comp = comps.find(c => c.id === b.dataset.compInsert); if (!comp) return;
        const idMap = new Map();
        const clones = (comp.elements || []).slice(0, 50).map(el => {
          const c = JSON.parse(JSON.stringify(el));
          const oldId = c.id; c.id = uidL(); idMap.set(oldId, c.id);
          c.x = clamp((+c.x || 0) + 40, 0, BWv - 60); c.y = clamp((+c.y || 0) + 40, 0, BHv - 50);
          delete c.hidden; delete c.locked;
          return c;
        });
        clones.forEach(c => {
          if (c.fromId && idMap.has(c.fromId)) c.fromId = idMap.get(c.fromId);
          if (c.toId && idMap.has(c.toId)) c.toId = idMap.get(c.toId);
        });
        try { await bulkAdd(clones); toastL("Component inserted 🧩", "ok"); }
        catch (err) { toastL(err.message, "err"); }
      });
      listHost.querySelectorAll("[data-comp-del]").forEach(b => b.onclick = async () => {
        const comp = comps.find(c => c.id === b.dataset.compDel); if (!comp) return;
        try {
          await callApi("deleteComponent", { id: comp.id, scope: comp.scope || "personal", teamId: comp.teamId || null });
          P.components = comps.filter(c => c.id !== comp.id); paintComponents();
          toastL("Component deleted", "ok");
        } catch (err) { toastL(err.message, "err"); }
      });
    };
    if (P.components && Date.now() - P.componentsAt < 30000) paintComponents();
    else callApi("listComponents", {}).then(d => {
      P.components = d.components || []; P.componentsAt = Date.now();
      if (document.contains(host)) paintComponents();
    }).catch(err => {
      const lh = q("#os-comp-list");
      if (lh) lh.innerHTML = '<p class="muted small">Components unavailable: ' + escH(err.message) + "</p>";
    });
    const compSave = q("#os-comp-save");
    if (compSave) compSave.onclick = async () => {
      const name = q("#os-comp-name").value.trim();
      if (!name) { toastL("Name the component first.", "err"); return; }
      const scopeVal = q("#os-comp-scope").value;
      const scope = scopeVal.startsWith("team:") ? "team" : "personal";
      const teamId = scope === "team" ? scopeVal.slice(5) : null;
      let els;
      if (r.selected) {
        const sel = r.board.elements.find(e => e.id === r.selected);
        els = sel ? [sel].concat(r.board.elements.filter(e => e.fromId === sel.id || e.toId === sel.id)) : [];
      } else els = r.board.elements.slice(0, 50);
      if (!els.length) { toastL("Nothing on the board to save.", "err"); return; }
      compSave.disabled = true;
      try {
        await callApi("saveComponent", { name, elements: JSON.parse(JSON.stringify(els.slice(0, 50))), scope, teamId });
        toastL("Component saved 🧩", "ok");
        P.components = null;
        const d = await callApi("listComponents", {});
        P.components = d.components || []; P.componentsAt = Date.now(); paintComponents();
      } catch (err) { toastL(err.message, "err"); }
      compSave.disabled = false;
    };
    /* version compare */
    const paintVersions = () => {
      const vHost = q("#os-ver"); if (!vHost) return;
      const snaps = P.snapshots || [];
      const opts = sel => '<option value="current"' + (sel === "current" ? " selected" : "") + ">Current board</option>"
        + snaps.map(s => '<option value="' + escH(s.id) + '"' + (sel === s.id ? " selected" : "") + ">"
            + escH(s.name || "Version") + " · " + escH(fmtWhen(s.at)) + "</option>").join("");
      vHost.innerHTML =
        '<label class="lbl">Version A</label><select class="field" id="os-ver-a">' + opts("current") + "</select>"
        + '<label class="lbl">Version B</label><select class="field" id="os-ver-b">'
        + opts(snaps.length ? snaps[0].id : "current") + "</select>"
        + '<button class="btn primary" id="os-ver-go" style="width:100%;margin-top:10px">Compare</button>'
        + '<div id="os-ver-out" class="small" style="margin-top:10px"></div>'
        + (snaps.length ? "" : '<p class="muted small">No saved versions yet — save one from Save &amp; export 💾.</p>');
      q("#os-ver-go").onclick = async () => {
        const aId = q("#os-ver-a").value, bId = q("#os-ver-b").value;
        const out = q("#os-ver-out");
        const countsOf = id => id === "current"
          ? { strokes: r.board.strokes.length, elements: r.board.elements.length, label: "Current board" }
          : (() => { const s = snaps.find(x => x.id === id) || {};
              return { strokes: (s.counts && s.counts.strokes) || 0,
                       elements: (s.counts && s.counts.elements) || 0,
                       label: s.name || "Version" }; })();
        if (!P.compareUnsupported && aId !== "current" && bId !== "current") {
          try {
            const d = await callApi("compareSnapshots", { code: r.code, aId, bId });
            const diff = d.diff || d;
            out.innerHTML = '<div class="os-summary">'
              + escH(diff.summary || ("Added " + (diff.added || 0) + " · Removed " + (diff.removed || 0)
                + " · Changed " + (diff.changed || 0))) + "</div>";
            return;
          } catch (err) { P.compareUnsupported = true; /* fall through to meta diff */ }
        }
        const a = countsOf(aId), b = countsOf(bId);
        const dEl = b.elements - a.elements, dSt = b.strokes - a.strokes;
        const sign = n => (n > 0 ? "+" + n : String(n));
        out.innerHTML = '<div class="os-summary"><b>' + escH(a.label) + " → " + escH(b.label) + "</b><br>"
          + "Elements: " + a.elements + " → " + b.elements + " (" + sign(dEl) + ")<br>"
          + "Strokes: " + a.strokes + " → " + b.strokes + " (" + sign(dSt) + ")<br>"
          + '<span class="muted">Count comparison from version metadata — restore a version to see it on the board.</span></div>';
      };
    };
    if (P.snapshots && Date.now() - P.snapshotsAt < 30000) paintVersions();
    else callApi("listSnapshots", { code: r.code }).then(d => {
      P.snapshots = d.snapshots || []; P.snapshotsAt = Date.now();
      if (document.contains(host)) paintVersions();
    }).catch(err => {
      const vh = q("#os-ver");
      if (vh) vh.innerHTML = '<p class="muted small">Versions unavailable: ' + escH(err.message) + "</p>";
    });
  }

  /* ================= Phase 11: App / install / offline ================= */
  const isStandalone = () => window.matchMedia && window.matchMedia("(display-mode: standalone)").matches
    || window.navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function offlineStatus() {
    return {
      online: navigator.onLine,
      queued: readQueue().length,
      installable: !!P.deferredInstall,
      installed: P.installed || isStandalone(),
      standalone: isStandalone(),
      serviceWorker: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
      lastBackupAt: P.lastBackupAt || null,
      lastBackupCode: P.lastBackupCode,
    };
  }
  async function installPrompt() {
    if (isStandalone()) { toastL("ONESKETCH is already installed on this device ✓", "ok"); return { outcome: "installed" }; }
    if (P.deferredInstall) {
      const ev = P.deferredInstall; P.deferredInstall = null;
      ev.prompt();
      try { return await ev.userChoice; } catch (e) { return { outcome: "dismissed" }; }
    }
    toastL(isIOS()
      ? "On iPhone/iPad: tap Share, then “Add to Home Screen”."
      : "Install is not offered by this browser yet — use the browser menu “Install app / Add to Home screen”.");
    return { outcome: "unavailable" };
  }
  function renderApp(host) {
    const r = room();
    const st = offlineStatus();
    const backupAt = st.lastBackupAt
      || (r ? (storeL.get("os_board_" + r.code, null) || {}).at : null);
    shell(host, "side-panel", "App & offline 📲",
      '<div class="os-scroll">'
      + '<div class="os-sec"><h4>Install ONESKETCH</h4>'
      + (st.standalone
          ? '<p class="small">✅ Running as an installed app.</p>'
          : '<button class="btn primary" id="os-install" style="width:100%;padding:13px">📲 Install app</button>'
            + (isIOS()
              ? '<p class="muted small">iPhone/iPad: tap the <b>Share</b> button in Safari, then <b>Add to Home Screen</b>.</p>'
              : '<p class="muted small">If no install prompt appears, open the browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>'))
      + "</div>"
      + '<div class="os-sec"><h4>Connection</h4>'
      + '<p class="small">' + (st.online ? "🟢 Online" : "🔴 Offline — changes queue on this device and sync when you reconnect.")
      + "</p>"
      + '<p class="small">Queued offline changes: <b>' + st.queued + "</b></p>"
      + (st.queued ? '<div class="row"><button class="btn small" id="os-flush">Sync now</button>'
          + '<button class="btn small danger" id="os-queue-clear">Discard queue</button></div>' : "")
      + '<p class="muted small">Offline queue covers strokes, elements, chat, comments and hand raises. '
      + "Other actions need a connection.</p></div>"
      + '<div class="os-sec"><h4>Local board backup</h4>'
      + (backupAt
          ? '<p class="small">Last saved on this device: <b>' + escH(fmtWhen(backupAt)) + "</b>"
            + (P.lastBackupTruncated ? ' <span class="muted">(large board — strokes trimmed)</span>' : "") + "</p>"
            + (r ? '<button class="btn small" id="os-backup-dl">⬇ Download backup JSON</button>' : "")
          : '<p class="muted small">No local backup yet — one is saved automatically while a room is open.</p>')
      + '<p class="muted small">The backup lives only in this browser. It is a safety copy, not a sync replacement.</p></div>'
      + '<div class="os-sec"><h4>App shell</h4><p class="small">'
      + (st.serviceWorker
          ? "✅ Offline app shell active — ONESKETCH opens without a connection."
          : "Offline app shell not active yet on this device (it activates after the service worker registers and the page reloads).")
      + "</p></div>"
      + "</div>");
    const inst = q("#os-install");
    if (inst) inst.onclick = async () => { await installPrompt(); P.panelSig = panelSig(); renderApp(host); };
    const flush = q("#os-flush");
    if (flush) flush.onclick = async () => { await flushQueue(); P.panelSig = panelSig(); renderApp(host); };
    const clearQ = q("#os-queue-clear");
    if (clearQ) clearQ.onclick = () => {
      if (!confirm("Discard " + readQueue().length + " queued offline change(s)? They will not sync.")) return;
      writeQueue([]); P.panelSig = panelSig(); renderApp(host);
    };
    const dl = q("#os-backup-dl");
    if (dl && r) dl.onclick = () => {
      const raw = localStorage.getItem("os_board_" + r.code);
      if (raw && typeof downloadBlob !== "undefined")
        downloadBlob(new Blob([raw], { type: "application/json" }), "onesketch-backup-" + r.code + ".json");
    };
  }

  /* ================= Pricing + template routes ================= */
  function normalizePlans(d) {
    const raw = (d && (d.plans || (d.pricing && d.pricing.plans))) || [];
    if (Array.isArray(raw) && raw.length) return raw.map(p => ({
      id: p.id || p.plan || String(p.name || "plan").toLowerCase().replace(/\s+/g, "-"),
      name: p.name || p.id || "Plan",
      price: p.price != null ? p.price : (p.amount != null ? p.amount : null),
      currency: p.currency || "₹",
      period: p.period || p.interval || "month",
      perSeat: !!p.perSeat,
      features: Array.isArray(p.features) ? p.features : [],
      cta: p.cta || null,
    }));
    return [
      { id: "free", name: "Free", price: 0, currency: "₹", period: "forever", perSeat: false,
        features: ["Unlimited rooms & boards", "Draw, write, map, chat & voice", "Code canvas", "Templates & export"], cta: "Start free" },
      { id: "pro", name: "Pro", price: null, currency: "₹", period: "month", perSeat: true,
        features: ["Everything in Free", "Classroom tools", "Components & version compare", "Priority support"], cta: null },
    ];
  }
  async function startCheckout(planId, seats, statusEl, btn) {
    if (planId === "free") { location.hash = "#/dashboard"; return; }
    btn.disabled = true; const old = btn.textContent; btn.textContent = "Opening checkout…";
    try {
      const d = await callApi("createCheckout", { plan: planId, seats: Math.max(1, seats || 1) });
      if (d.status === "coming-soon") {
        statusEl.innerHTML = '<div class="os-banner">💳 Payments are coming soon — no charge was made. '
          + "Everything on ONESKETCH is free right now.</div>";
        btn.disabled = false; btn.textContent = old; return;
      }
      const url = d.url || d.checkoutUrl || d.paymentUrl;
      if (url) { location.href = url; return; }
      if (d.orderId && (d.keyId || d.key)) {
        await loadRazorpay();
        const rzp = new window.Razorpay({
          key: d.keyId || d.key, amount: d.amount, currency: d.currency || "INR",
          order_id: d.orderId, name: "ONESKETCH", description: planId + " plan",
          handler: async resp => {
            try {
              await callApi("verifyPayment", { orderId: resp.razorpay_order_id,
                paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature });
              statusEl.innerHTML = '<div class="os-banner">✅ Payment verified — thank you! Your plan is active.</div>';
            } catch (err) {
              statusEl.innerHTML = '<div class="os-banner">Payment received but verification failed: '
                + escH(err.message) + " — keep your payment ID " + escH(resp.razorpay_payment_id) + ".</div>";
            }
          },
          modal: { ondismiss: () => { btn.disabled = false; btn.textContent = old; } },
        });
        rzp.open(); return;
      }
      statusEl.innerHTML = '<div class="os-banner">Checkout could not start — please try again later. No charge was made.</div>';
      btn.disabled = false; btn.textContent = old;
    } catch (err) {
      statusEl.innerHTML = '<div class="os-banner">' + escH(err.message) + "</div>";
      btn.disabled = false; btn.textContent = old;
    }
  }
  function loadRazorpay() {
    if (window.Razorpay) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "https://checkout.razorpay.com/v1/checkout.js";
      sc.onload = resolve; sc.onerror = () => reject(new Error("Payment script could not load"));
      document.head.appendChild(sc);
    });
  }
  async function renderPricing(hostEl) {
    if (!hostEl) return;
    hostEl.innerHTML = '<div class="spinner"></div>';
    let plans;
    try { plans = normalizePlans(await callApi("pricingInfo", {})); }
    catch (e) { plans = normalizePlans(null); }
    hostEl.innerHTML =
      '<div class="os-pricing"><h2 style="text-align:center">ONESKETCH pricing</h2>'
      + '<p class="muted" style="text-align:center">Free for everyone today. Pro adds classroom and team power when payments launch.</p>'
      + '<label class="lbl" style="max-width:220px;margin:14px auto 4px">Seats (for per-seat plans)</label>'
      + '<input class="field" id="os-seats" type="number" min="1" max="500" value="1" style="max-width:220px;margin:0 auto;display:block">'
      + '<div class="os-price-grid">'
      + plans.map(p =>
          '<div class="os-price-card glass"><h3>' + escH(p.name) + "</h3>"
          + '<div class="os-price">' + (p.price == null ? "Coming soon"
              : escH(p.currency) + escH(p.price) + '<span class="muted small"> / ' + escH(p.period)
                + (p.perSeat ? " / seat" : "") + "</span>") + "</div>"
          + "<ul>" + p.features.map(f => "<li>" + escH(f) + "</li>").join("") + "</ul>"
          + '<button class="btn ' + (p.id === "free" ? "" : "primary") + '" data-plan="' + escH(p.id)
          + '" style="width:100%">' + escH(p.cta || (p.id === "free" ? "Start free" : "Upgrade to " + p.name)) + "</button></div>")
        .join("")
      + '</div><div id="os-pay-status" style="margin-top:16px"></div></div>';
    hostEl.querySelectorAll("[data-plan]").forEach(b => b.onclick = () =>
      startCheckout(b.dataset.plan, parseInt((q("#os-seats") || {}).value, 10) || 1,
        q("#os-pay-status"), b));
  }
  async function handleTemplateRoute(slug) {
    const template = String(slug || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
    const app = q("#app");
    if (app) app.innerHTML = (typeof topbar !== "undefined" ? topbar() : "")
      + '<main class="wrap"><div class="spinner"></div>'
      + '<p class="muted" style="text-align:center">Creating your ' + escH(template || "template") + " board…</p></main>";
    try {
      const d = await callApi("createTemplateRoom", { template });
      const code = d && d.room && d.room.code;
      if (!code) throw new Error("Template room could not be created.");
      if (typeof rememberRoom !== "undefined") rememberRoom(code);
      if (typeof markFreshRoom !== "undefined") markFreshRoom(code);
      location.hash = "#/room/" + code;
      return code;
    } catch (err) {
      if (app) app.innerHTML = (typeof topbar !== "undefined" ? topbar() : "")
        + '<main class="wrap"><div class="card glass center-box" style="text-align:center">'
        + "<h2>Template unavailable</h2><p class=\"muted\">" + escH(err.message) + "</p>"
        + '<a class="btn primary" href="#/dashboard">Go to dashboard</a> '
        + '<a class="btn" href="/templates.html">All templates</a></div></main>';
      return null;
    }
  }

  /* ================= panel router + global listeners ================= */
  function renderPanel(name, host) {
    if (!host) return;
    P.panel = name; P.host = host;
    if (!room()) {
      shell(host, "side-panel", "ONESKETCH Pro",
        '<div class="empty">Open a room first — these tools live inside a board.</div>');
      return;
    }
    if (name === "ai") renderAI(host);
    else if (name === "classroom") renderClassroom(host);
    else if (name === "pro") renderPro(host);
    else if (name === "app") renderApp(host);
    P.panelSig = panelSig();
  }
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); P.deferredInstall = e; refreshPanel(true); });
  window.addEventListener("appinstalled", () => { P.installed = true; P.deferredInstall = null; refreshPanel(true); });
  window.addEventListener("online", () => { toastL("Back online 🟢", "ok"); flushQueue(); refreshPanel(true); });
  window.addEventListener("offline", () => { toastL("You are offline — changes will queue on this device."); refreshPanel(true); });
  // timeout so this runs after parent fitBoard (registered per-room) on resize
  window.addEventListener("resize", () => {
    if (room() && (view.k !== 1 || view.x || view.y)) setTimeout(applyView, 0);
  });
  window.addEventListener("keydown", e => {
    const ae = document.activeElement;
    if (ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) return;
    if (e.code === "Space" && room() && !e.repeat) P.spaceDown = true;
  });
  window.addEventListener("keyup", e => { if (e.code === "Space") P.spaceDown = false; });

  window.OSPro = {
    renderPanel, onSync, onRoomOpen, applyView, view, resetView, zoomBy,
    toBoard, handleTemplateRoute, renderPricing, installPrompt, offlineStatus,
    flushQueue,
  };
  if (room()) onRoomOpen();
})();
