// ONESKETCH API — single handler, action from ?action= or body.action.
// All POST JSON except health/me/auth-config (GET allowed) and the Google
// OAuth redirects google-start/google-callback (GET, 302). No OTP login.
// Same-origin, no CORS.
// Records are whole JSON blobs (see _lib.js): concurrent writers to the
// same room/chat/presence record have a last-write-wins race window.
import crypto from 'node:crypto';
import {
  storageMode, uid, hashPw, checkPw, signSession, sessionEmail, cookie,
  clearCookie, loadJson, saveJson, deleteJson, deleteJsonPrefix,
  json, readBody, randCode, newId, hasGoogle, googleRedirectUri, listJson,
  signValue, verifyValue, loadJsonMany,
} from './_lib.js';

// ---- limits ----
const BOARD_W = 1600, BOARD_H = 1000;
const MAX_STROKES = 4000, MAX_ELEMENTS = 1000, MAX_CODE_DOCS = 50;
const MAX_POINTS = 5000, MAX_MESSAGES = 300, MAX_SNAPSHOTS = 50;
const MAX_MSG_TEXT = 2000, MAX_CODE_CONTENT = 200000;
const ELEMENT_TYPES = ['text', 'sticky', 'checklist', 'table', 'codeblock', 'node', 'shape', 'arrow', 'line', 'sticker', 'connector', 'image', 'frame', 'file'];
const VISIBILITIES = ['open', 'view', 'private'];
const TEAM_ROLES = ['admin', 'member', 'viewer'];

// ---- sanitize helpers ----
const s = (v, n = 500) => String(v ?? '').trim().slice(0, n);
const raw = (v, n) => String(v ?? '').slice(0, n); // no trim (code content, passwords)
const num = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const color = (v, dflt = '#6C5CE7') => {
  const c = s(v, 32);
  return /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : dflt;
};
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const normCode = (v) => s(v, 16).toUpperCase().replace(/[^A-Z0-9]/g, '');
const now = () => Date.now();

function sanitizeStroke(st) {
  if (!st || typeof st !== 'object') return null;
  const pts = (Array.isArray(st.points) ? st.points : [])
    .slice(0, MAX_POINTS)
    .filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [num(p[0], 0, BOARD_W, 0), num(p[1], 0, BOARD_H, 0)]);
  if (!pts.length) return null;
  return {
    id: s(st.id, 64) || newId('stroke'),
    clientId: s(st.clientId, 64),
    color: color(st.color, '#222222'),
    size: num(st.size, 1, 64, 4),
    tool: ['pen', 'pencil', 'marker', 'brush', 'spray', 'highlighter', 'eraser'].includes(st.tool) ? st.tool : 'pen',
    points: pts,
  };
}
function sanitizeElement(el) {
  if (!el || typeof el !== 'object' || !ELEMENT_TYPES.includes(el.type)) return null;
  return {
    id: s(el.id, 64) || newId('el'),
    type: el.type,
    x: num(el.x, 0, BOARD_W, 0),
    y: num(el.y, 0, BOARD_H, 0),
    w: num(el.w, 0, BOARD_W, 200),
    h: num(el.h, -BOARD_H, BOARD_H, 120),
    text: raw(el.text, 5000),
    color: color(el.color, '#FFF3B0'),
    fontSize: num(el.fontSize, 8, 96, 18),
    items: (Array.isArray(el.items) ? el.items : []).slice(0, 100)
      .map((i) => ({ text: s(i && i.text, 500), done: !!(i && i.done) })),
    rows: (Array.isArray(el.rows) ? el.rows : []).slice(0, 50)
      .map((r) => (Array.isArray(r) ? r : []).slice(0, 20).map((c) => s(c, 500))),
    shape: s(el.shape, 32),
    src: el.type === 'image' && typeof el.src === 'string'
      && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(el.src) && el.src.length <= 450000
      ? el.src
      : el.type === 'file' && typeof el.src === 'string'
        && /^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/.test(el.src) && el.src.length <= 1200000
        ? el.src : '',
    fileName: s(el.fileName, 160),
    mime: s(el.mime, 80),
    page: num(el.page, 0, 999, 0),
    fromId: s(el.fromId, 64),
    toId: s(el.toId, 64),
    lang: s(el.lang, 32),
    z: num(el.z, -1000, 1000, 0),
    hidden: !!el.hidden,
    locked: !!el.locked,
    groupId: s(el.groupId, 64),
  };
}
function sanitizeCodeDoc(d, by) {
  if (!d || typeof d !== 'object') return null;
  return {
    id: s(d.id, 64) || newId('doc'),
    name: s(d.name, 120) || 'Untitled',
    lang: s(d.lang, 32) || 'text',
    content: raw(d.content, MAX_CODE_CONTENT),
    updatedAt: Number(d.updatedAt) || now(),
    updatedBy: s(by ?? d.updatedBy, 120),
  };
}
const sanitizeBoard = (b) => ({
  strokes: (Array.isArray(b?.strokes) ? b.strokes : []).slice(0, MAX_STROKES).map(sanitizeStroke).filter(Boolean),
  elements: (Array.isArray(b?.elements) ? b.elements : []).slice(0, MAX_ELEMENTS).map(sanitizeElement).filter(Boolean),
  codeDocs: (Array.isArray(b?.codeDocs) ? b.codeDocs : []).slice(0, MAX_CODE_DOCS).map((d) => sanitizeCodeDoc(d)).filter(Boolean),
});

// ---- record paths ----
const userPath = (email) => `users/${uid(email)}.json`;
const roomPath = (code) => `rooms/${code}.json`;
const chatPath = (code) => `chat/${code}.json`;
const presencePath = (code) => `presence/${code}.json`;
const signalsPath = (code) => `signals/${code}.json`;
const snapIndexPath = (code) => `snapshots/${code}/index.json`;
const snapPath = (code, id) => `snapshots/${code}/${id}.json`;
const teamPath = (id) => `teams/${id}.json`;
const invitePath = (code) => `invites/${code}.json`;

// Per-entity records: one blob per stroke/element/doc/message/peer/signal.
// Concurrent writers touch different blobs, so nothing overwrites anything
// (the old whole-room read-modify-write lost concurrent strokes, presence
// peers and voice signals — the reported not-syncing / no-voice bugs).
const safeId = (v) => s(v, 80).replace(/[^A-Za-z0-9_-]/g, '_') || 'x';
const entPrefix = (code, kind) => `e/${code}/${kind}/`;
const entPath = (code, kind, id) => `${entPrefix(code, kind)}${safeId(id)}.json`;
const idFromPath = (pathname) => pathname.split('/').pop().replace(/\.json$/, '');
async function loadEntities(code, kind) {
  const list = await listJson(entPrefix(code, kind));
  const vals = await loadJsonMany(list.map((b) => b.pathname));
  return vals.map((v, i) => (v ? { ...v, _ts: list[i].uploadedAt } : null)).filter(Boolean);
}
const stripTs = ({ _ts, ...rest }) => rest;
// Board = legacy arrays inside the room record (pre-fix rooms, imports,
// restores) merged with per-entity records; entity wins by id.
async function assembleBoard(room) {
  const [strokes, elements, codeDocs] = await Promise.all([
    loadEntities(room.code, 'strokes'),
    loadEntities(room.code, 'elements'),
    loadEntities(room.code, 'docs'),
  ]);
  const merge = (legacy, ents) => {
    const byId = new Map();
    for (const it of legacy || []) if (it && it.id) byId.set(it.id, it);
    for (const it of ents) if (it && it.id) byId.set(it.id, stripTs(it));
    return [...byId.values()];
  };
  return {
    strokes: merge(room.strokes, strokes),
    elements: merge(room.elements, elements),
    codeDocs: merge(room.codeDocs, codeDocs),
  };
}
const loadUser = async (email) => (email ? loadJson(userPath(email)) : null);
const saveUser = (u) => saveJson(userPath(u.email), u);
const roomCache = (globalThis.__onesketchRoomCache ||= new Map());
const loadRoom = async (code) => {
  const hit = roomCache.get(code);
  if (hit && Date.now() - hit.at < 3000) return JSON.parse(JSON.stringify(hit.room));
  const room = await loadJson(roomPath(code));
  if (room) roomCache.set(code, { at: Date.now(), room: JSON.parse(JSON.stringify(room)) });
  return room;
};
const saveRoom = async (room) => {
  roomCache.set(room.code, { at: Date.now(), room: JSON.parse(JSON.stringify(room)) });
  await saveJson(roomPath(room.code), room);
};
const loadTeam = (id) => (id ? loadJson(teamPath(s(id, 64))) : null);
const saveTeam = (t) => saveJson(teamPath(t.id), t);

function publicUser(u) {
  if (!u) return null;
  return {
    email: u.email, name: u.name, color: u.color, picture: u.picture || null,
    google: !!(u.auth && u.auth.google), hasPassword: !!u.pw, createdAt: u.createdAt,
    rooms: Array.isArray(u.rooms) ? u.rooms : [],
    teams: Array.isArray(u.teams) ? u.teams : [],
    plan: u.plan || 'free', planSince: u.planSince || null,
    seats: Number(u.seats) || 0,
  };
}
const roomMeta = (r) => ({
  code: r.code, name: r.name, ownerEmail: r.ownerEmail || null,
  visibility: r.visibility, teamId: r.teamId || null,
  createdAt: r.createdAt, updatedAt: r.updatedAt, version: r.version,
});
const teamView = (t, email) => ({
  ...t, plan: t.plan || 'free', seats: Number(t.seats) || 0,
  myRole: (t.members.find((m) => m.email === email) || {}).role || null,
});

// ---- permissions ----
// role: owner | admin | member | viewer (team roles) | guest.
// open: anyone view+edit · view: anyone view, owner/admin/member edit ·
// private: owner/team only, viewer view-only. Chat+voice = anyone who can view.
async function resolveAccess(room, email) {
  let role = 'guest';
  if (email && room.ownerEmail && room.ownerEmail === email) role = 'owner';
  else if (email && room.teamId) {
    const team = await loadTeam(room.teamId);
    const member = team?.members?.find((m) => m.email === email);
    if (member && TEAM_ROLES.includes(member.role)) role = member.role;
  }
  let canView = false, canEdit = false;
  if (role === 'owner' || role === 'admin' || role === 'member') { canView = true; canEdit = true; }
  else if (role === 'viewer') { canView = true; }
  else if (room.visibility === 'open') { canView = true; canEdit = true; }
  else if (room.visibility === 'view') { canView = true; }
  return { role, canView, canEdit };
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

async function requireRoom(codeRaw) {
  const code = normCode(codeRaw);
  if (!code) fail(400, 'Room code required');
  const room = await loadRoom(code);
  if (!room) fail(404, 'Room not found');
  room.strokes = Array.isArray(room.strokes) ? room.strokes : [];
  room.elements = Array.isArray(room.elements) ? room.elements : [];
  room.codeDocs = Array.isArray(room.codeDocs) ? room.codeDocs : [];
  return room;
}
async function requireAccess(codeRaw, email, need) {
  const room = await requireRoom(codeRaw);
  const access = await resolveAccess(room, email);
  if (need === 'view' && !access.canView) fail(403, 'You do not have access to this room');
  if (need === 'edit' && !access.canEdit) fail(403, 'You cannot edit this room');
  return { room, ...access };
}
function touchBoard(room) {
  room.version = (Number(room.version) || 0) + 1;
  room.updatedAt = now();
}
async function uniqueRoomCode() {
  for (let i = 0; i < 20; i++) {
    const code = randCode(6);
    if (!(await loadRoom(code))) return code;
  }
  fail(500, 'Could not allocate a room code');
}
async function newRoom({ name, visibility, teamId, ownerEmail, board }) {
  const code = await uniqueRoomCode();
  const t = now();
  const room = {
    code, name: s(name, 80) || 'Untitled board', ownerEmail: ownerEmail || null,
    visibility: VISIBILITIES.includes(visibility) ? visibility : 'open',
    teamId: teamId || null, createdAt: t, updatedAt: t, version: 1,
    strokes: board?.strokes || [], elements: board?.elements || [], codeDocs: board?.codeDocs || [],
  };
  await saveRoom(room);
  return room;
}
async function rememberRoom(user, code) {
  if (!user) return;
  user.rooms = Array.isArray(user.rooms) ? user.rooms : [];
  if (!user.rooms.includes(code)) { user.rooms.push(code); await saveUser(user); }
}
async function snapshotRoom(room, name, by, boardArg) {
  const board = boardArg || await assembleBoard(room);
  const id = newId('snap');
  const meta = {
    id, name: s(name, 80) || 'Snapshot', at: now(), by: s(by, 120),
    counts: { strokes: board.strokes.length, elements: board.elements.length, codeDocs: board.codeDocs.length },
  };
  await saveJson(snapPath(room.code, id), {
    id, name: meta.name, at: meta.at, by: meta.by,
    room: { strokes: board.strokes, elements: board.elements, codeDocs: board.codeDocs },
  });
  const index = (await loadJson(snapIndexPath(room.code))) || [];
  index.unshift(meta);
  // Generous free cap; Pro room owners keep far more history.
  const owner = room.ownerEmail ? await loadUser(room.ownerEmail) : null;
  const overflow = index.splice(owner && owner.plan === 'pro' ? 500 : MAX_SNAPSHOTS);
  for (const old of overflow) await deleteJson(snapPath(room.code, old.id));
  await saveJson(snapIndexPath(room.code), index);
  return meta;
}
const roomPayload = async (room, access) => {
  const [board, stateEnts, voteEnts, commentEnts, handEnts, submissionEnts, extraEnts] = await Promise.all([
    assembleBoard(room), loadEntities(room.code, 'state'), loadEntities(room.code, 'votes'),
    loadEntities(room.code, 'comments'), loadEntities(room.code, 'hands'),
    loadEntities(room.code, 'submissions'), loadEntities(room.code, 'extras'),
  ]);
  return {
    room: roomMeta(room), board,
    state: stateEnts.map(stripTs).find((x) => x.id === 'main') || null,
    votes: voteEnts.map(stripTs),
    comments: commentEnts.map(stripTs),
    hands: handEnts.map(stripTs),
    submissions: isTeacher(room, access.role, access.canEdit) ? submissionEnts.map(stripTs) : [], extras: extraEnts.map(stripTs),
    role: access.role, canEdit: access.canEdit, canView: access.canView, version: room.version,
    serverNow: now(),
  };
};

async function loadChat(code) {
  const [legacy, ents] = await Promise.all([
    loadJson(chatPath(code)),
    loadEntities(code, 'chat'),
  ]);
  const byId = new Map();
  for (const m of (legacy && Array.isArray(legacy.messages) ? legacy.messages : [])) if (m && m.id) byId.set(m.id, m);
  for (const m of ents) if (m && m.id) byId.set(m.id, stripTs(m));
  return [...byId.values()].sort((a, z) => (Number(a.at) || 0) - (Number(z.at) || 0)).slice(-MAX_MESSAGES);
}
async function loadPeers(code) {
  const ents = await loadEntities(code, 'presence');
  const t = now();
  return ents.map(stripTs).filter((peer) => peer && t - (Number(peer.at) || 0) < 20000);
}

// ---- room state (timer / presentation / voting) ----
const statePath = (code) => entPath(code, 'state', 'main');
async function loadRoomState(code) {
  return (await loadJson(statePath(code)))
    || { id: 'main', timer: null, presentation: null, voting: null, classroom: null };
}
function sanitizeRoomState(prev, patch) {
  const out = {
    id: 'main', timer: prev.timer || null, presentation: prev.presentation || null,
    voting: prev.voting || null, classroom: prev.classroom || null,
  };
  if (patch.timer !== undefined) {
    const t = patch.timer;
    out.timer = t && typeof t === 'object' ? {
      durationSec: num(t.durationSec, 5, 7200, 300),
      endsAt: t.running ? num(t.endsAt, 0, 4102444800000, 0) : null,
      remainingSec: num(t.remainingSec, 0, 7200, 0),
      running: !!t.running, updatedAt: now(), by: s(t.by, 60),
    } : null;
  }
  if (patch.presentation !== undefined) {
    const pr = patch.presentation;
    out.presentation = pr && typeof pr === 'object' && pr.active ? {
      active: true, frameId: s(pr.frameId, 64), index: num(pr.index, 0, 999, 0),
      presenterId: s(pr.presenterId, 64), presenterName: s(pr.presenterName, 60), updatedAt: now(),
    } : null;
  }
  if (patch.voting !== undefined) {
    const v = patch.voting;
    out.voting = v && typeof v === 'object' ? {
      open: !!v.open, limit: num(v.limit, 1, 20, 3),
      sessionId: s(v.sessionId, 64) || (prev.voting && prev.voting.sessionId) || newId('vote'),
      updatedAt: now(),
    } : null;
  }
  if (patch.classroom !== undefined) {
    const c = patch.classroom;
    out.classroom = c && typeof c === 'object' ? {
      enabled: !!c.enabled,
      locked: !!c.locked, // student tools locked (board mutations blocked)
      assignment: c.assignment && typeof c.assignment === 'object' ? {
        title: s(c.assignment.title, 120),
        prompt: s(c.assignment.prompt, 2000),
        open: !!c.assignment.open,
        createdAt: num(c.assignment.createdAt, 0, 4102444800000, now()),
        by: s(c.assignment.by, 60),
      } : null,
      updatedAt: now(), by: s(c.by, 60),
    } : null;
  }
  return out;
}
// Teacher = room owner or team admin. Guest rooms have no owner, so any
// editor counts as teacher there — otherwise nobody could ever unlock a
// classroom or clear hands in an unclaimed room (deadlock).
const isTeacher = (room, role, canEdit) =>
  role === 'owner' || role === 'admin' || (!room.ownerEmail && !!canEdit);
// While a classroom is locked, non-teacher editors cannot mutate the board
// (chat, voice, voting and hand-raising stay open). Viewers never could.
async function assertNotClassroomLocked(room, role, canEdit) {
  if (isTeacher(room, role, canEdit)) return;
  const state = await loadRoomState(room.code);
  if (state.classroom && state.classroom.enabled && state.classroom.locked) {
    fail(403, 'Classroom is locked by your teacher');
  }
}

// ---- Gemini (shared by boardAI / summarizeBoard / cleanSketch) ----
// Real Gemini only when GEMINI_API_KEY is set; callers fall back to an
// honest local mode otherwise. parse(text) may throw to try the next model.
async function geminiAsk(ask, { temperature = 0.7, maxOutputTokens = 1200 } = {}, parse = (t) => t) {
  const envModel = String(process.env.GEMINI_MODEL || '').replace(/^models\//, '').trim();
  const usable = (m) => m && !/^gemini-[12]\./.test(m);
  const models = [...new Set([envModel, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash'].filter(usable))];
  let lastErr = null;
  for (const model of models) {
    try {
      const ctl = new AbortController();
      const killer = setTimeout(() => ctl.abort(), 25000);
      let r;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', signal: ctl.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ parts: [{ text: ask }] }], generationConfig: { temperature, maxOutputTokens } }),
        });
      } finally { clearTimeout(killer); }
      if (!r.ok) { lastErr = new Error('AI service ' + r.status); continue; }
      const data = await r.json();
      const text = (data.candidates?.[0]?.content?.parts || []).map((x) => x.text || '').join('');
      return parse(text);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('AI service unavailable');
}

// ---- plans / payments (Razorpay; honest coming-soon until keys exist) ----
const PRO_PRICE = 199, SEAT_PRICE = 149; // INR / month
const paymentsLive = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const orderPath = (id) => `orders/${safeId(id)}.json`;
// Generous free-tier room cap; Pro is unlimited. Existing users are far
// below this, so nobody loses access when it ships.
function assertRoomQuota(user) {
  if (user && user.plan !== 'pro' && Array.isArray(user.rooms) && user.rooms.length >= 200) {
    fail(403, 'Free plan room limit reached (200 rooms). Upgrade to Pro for unlimited rooms.');
  }
}

// ---- actions ----
const rateBuckets = globalThis.__osRate || (globalThis.__osRate = new Map());
function rateLimit(ctx, group, limit, windowMs) {
  const ip = String((ctx.req.headers && (ctx.req.headers['x-forwarded-for'] || ctx.req.headers['x-real-ip'])) || 'unknown').split(',')[0].trim();
  const key = group + ':' + ip + ':' + (ctx.email || '');
  const t = now(); const arr = (rateBuckets.get(key) || []).filter((x) => t - x < windowMs);
  if (arr.length >= limit) fail(429, 'Too many tries — please wait a minute and try again.');
  arr.push(t); rateBuckets.set(key, arr);
  if (rateBuckets.size > 5000) rateBuckets.clear();
}
const actions = {
  async health() {
    return {
      storage: storageMode(), version: 2, google: hasGoogle() ? 'configured' : 'pending-keys',
      otp: 'not-used', boardAI: process.env.GEMINI_API_KEY ? 'gemini' : 'smart-layout',
      ai: process.env.GEMINI_API_KEY ? 'gemini' : 'local',
      payments: paymentsLive() ? 'live' : 'coming-soon',
    };
  },
  async 'auth-config'() {
    return { google: hasGoogle(), password: true, guest: true };
  },
  // ICE servers for voice. STUN alone cannot cross mobile CGNAT / symmetric
  // NAT (the "speak on one device, silence on the other" bug), so TURN relay
  // servers are included. Defaults are the free OpenRelay public TURN;
  // override with TURN_URLS (comma-separated) + TURN_USERNAME +
  // TURN_CREDENTIAL env vars for a private/paid TURN account.
  async iceConfig() {
    const turnUrls = String(process.env.TURN_URLS || '')
      .split(',').map((u) => u.trim()).filter(Boolean);
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
    if (turnUrls.length && process.env.TURN_USERNAME) {
      iceServers.push({
        urls: turnUrls,
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL || '',
      });
    } else {
      iceServers.push(
        { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
        { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
        { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
        { urls: 'turns:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
      );
    }
    return { iceServers };
  },

  // -- auth --
  async signup(ctx) {
    rateLimit(ctx, 'auth', 10, 60000);
    const { body, res } = ctx;
    const name = s(body.name, 60);
    const email = s(body.email, 200).toLowerCase();
    const password = raw(body.password, 200);
    if (!name) fail(400, 'Name required');
    if (!validEmail(email)) fail(400, 'Valid email required');
    if (password.length < 6) fail(400, 'Password must be at least 6 characters');
    const existing = await loadUser(email);
    if (existing) fail(409, existing.pw ? 'An account with this email already exists' : 'This email uses Google login. Tap Continue with Google.');
    const user = {
      email, name, color: color(body.color), pw: hashPw(password),
      createdAt: now(), rooms: [], teams: [],
    };
    await saveUser(user);
    res.setHeader('Set-Cookie', cookie(signSession(email)));
    return { user: publicUser(user) };
  },
  async login(ctx) {
    rateLimit(ctx, 'auth', 15, 60000);
    const email = s(ctx.body.email, 200).toLowerCase();
    const user = await loadUser(email);
    if (user && !user.pw) fail(401, 'This account uses Google login. Tap Continue with Google.');
    if (!user || !checkPw(raw(ctx.body.password, 200), user.pw)) fail(401, 'Wrong email or password');
    ctx.res.setHeader('Set-Cookie', cookie(signSession(email)));
    return { user: publicUser(user) };
  },
  async logout(ctx) {
    ctx.res.setHeader('Set-Cookie', clearCookie());
    return {};
  },
  async me(ctx) {
    return { user: publicUser(ctx.user) };
  },
  async updateProfile(ctx) {
    const user = ctx.requireUser();
    if (ctx.body.name !== undefined) {
      const name = s(ctx.body.name, 60);
      if (!name) fail(400, 'Name required');
      user.name = name;
    }
    if (ctx.body.color !== undefined) user.color = color(ctx.body.color, user.color);
    await saveUser(user);
    return { user: publicUser(user) };
  },
  async changePassword(ctx) {
    const user = ctx.requireUser();
    if (user.pw && !checkPw(raw(ctx.body.current, 200), user.pw)) fail(401, 'Current password is wrong');
    const next = raw(ctx.body.next, 200);
    if (next.length < 6) fail(400, 'Password must be at least 6 characters');
    user.pw = hashPw(next);
    await saveUser(user);
    return {};
  },
  async deleteAccount(ctx) {
    const user = ctx.requireUser();
    if (user.pw) {
      if (!checkPw(raw(ctx.body.password, 200), user.pw)) fail(401, 'Password is wrong');
    } else if (raw(ctx.body.password, 200) !== 'DELETE') {
      fail(401, 'Type DELETE to delete your Google account');
    }
    await deleteJson(userPath(user.email));
    ctx.res.setHeader('Set-Cookie', clearCookie());
    return {};
  },

  // -- rooms --
  async createRoom(ctx) {
    rateLimit(ctx, 'create', 30, 60000);
    const { body, user } = ctx;
    assertRoomQuota(user);
    let teamId = s(body.teamId, 64) || null;
    if (teamId) {
      if (!user) fail(401, 'Log in to create a team room');
      const team = await loadTeam(teamId);
      if (!team) fail(404, 'Team not found');
      if (!team.members.some((m) => m.email === user.email)) fail(403, 'You are not a member of this team');
    }
    const room = await newRoom({
      name: body.name, visibility: body.visibility, teamId,
      ownerEmail: user ? user.email : null,
    });
    await rememberRoom(user, room.code);
    const access = await resolveAccess(room, ctx.email);
    return { room: roomMeta(room), role: access.role, canEdit: access.canEdit, canView: access.canView };
  },
  async listRooms(ctx) {
    const supplied = (Array.isArray(ctx.body.codes) ? ctx.body.codes : []).slice(0, 100).map(normCode);
    const codes = [...new Set([...(ctx.user?.rooms || []), ...supplied].filter(Boolean))];
    const rooms = [];
    for (const code of codes) {
      const room = await loadRoom(code);
      if (!room) continue;
      const access = await resolveAccess(room, ctx.email);
      if (!access.canView) continue; // never list private rooms to non-members
      rooms.push({ ...roomMeta(room), role: access.role, canEdit: access.canEdit, canView: access.canView });
    }
    rooms.sort((a, b) => b.updatedAt - a.updatedAt);
    return { rooms };
  },
  async getRoom(ctx) {
    const { room, ...access } = await requireAccess(ctx.body.code, ctx.email, 'view');
    return roomPayload(room, access);
  },
  // One lightweight poll for everything live: changed board entities only
  // (by uploadedAt > since), manifest ids for deletions, peers, new chat,
  // new voice signals. Optionally writes own presence record first.
  async sync(ctx) {
    const { room, ...access } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const b = ctx.body;
    const since = b.since && typeof b.since === 'object' ? b.since : {};
    const clientId = s(b.clientId, 64);
    const writes = [];
    if (clientId && b.presence) {
      writes.push(saveJson(entPath(room.code, 'presence', clientId), {
        clientId, name: s(b.name, 60) || 'Guest', color: color(b.color),
        x: num(b.x, -100, BOARD_W, -100), y: num(b.y, -100, BOARD_H, -100), at: now(),
        voice: !!b.voice, muted: !!b.muted, speaking: !!b.speaking, relay: !!b.relay,
        codeDocId: s(b.codeDocId, 64) || null,
        laser: b.laser && Number.isFinite(Number(b.laser.x))
          ? { x: num(b.laser.x, 0, BOARD_W, 0), y: num(b.laser.y, 0, BOARD_H, 0), at: now() } : null,
      }));
    }
    if (writes.length) await Promise.all(writes); // presence must land before peers are read
    // ONE index list for every entity in the room (was 7 lists = slow poll)
    const all = await listJson(`e/${room.code}/`);
    const byKind = { strokes: [], elements: [], docs: [], chat: [], presence: [], state: [], votes: [], comments: [], hands: [], submissions: [], extras: [] };
    const sigList = [];
    const chunkList = [];
    for (const b of all) {
      const parts = b.pathname.split('/'); // e, code, kind, [to,] file
      const kind = parts[2];
      if (kind === 'signals') {
        if (clientId && parts[3] === safeId(clientId)) sigList.push(b);
      } else if (kind === 'vchunks') {
        chunkList.push(b);
      } else if (byKind[kind]) byKind[kind].push(b);
    }
    const changed = {};
    const manifest = {};
    let hasMore = false;
    // Collect everything this poll needs, then fetch it in ONE batched
    // HMGET (one Redis round trip) instead of one pipeline per kind.
    const jobs = []; // {path, kind, ts}
    for (const kind of Object.keys(byKind)) {
      const list = byKind[kind];
      manifest[kind] = list.map((x) => idFromPath(x.pathname));
      if (kind === 'presence') {
        for (const x of list) jobs.push({ path: x.pathname, kind: 'peers', ts: x.uploadedAt });
      } else {
        const from = Number(since[kind]) || 0;
        const pending = list.filter((y) => y.uploadedAt > from).sort((a, z) => a.uploadedAt - z.uploadedAt);
        if (pending.length > 300) hasMore = true;
        for (const x of pending.slice(0, 300)) {
          jobs.push({ path: x.pathname, kind, ts: x.uploadedAt });
        }
      }
    }
    const voiceAfter = Number(b.voiceAfter) || 0;
    for (const x of sigList
      .map((y) => ({ ...y, at: Number(idFromPath(y.pathname).split('-')[0]) || y.uploadedAt }))
      .filter((y) => y.at > voiceAfter && now() - y.at <= 90000)
      .sort((a, z) => a.at - z.at).slice(-100)) {
      jobs.push({ path: x.pathname, kind: 'signals', ts: x.at });
    }
    if (b.voice) {
      const chunkAfter = Number(b.vchunkAfter) || 0;
      for (const x of chunkList
        .map((y) => ({ ...y, at: Number(idFromPath(y.pathname).split('-')[0]) || y.uploadedAt, from: y.pathname.split('/')[3] }))
        .filter((y) => y.at > chunkAfter && now() - y.at <= 30000 && y.from !== safeId(clientId))
        .sort((a, z) => a.at - z.at).slice(-24)) {
        jobs.push({ path: x.pathname, kind: 'vchunks', ts: x.at });
      }
    }
    const vals = jobs.length ? await loadJsonMany(jobs.map((j) => j.path)) : [];
    const signals = [];
    let vchunks = [];
    changed.peers = [];
    jobs.forEach((job, i) => {
      const v = vals[i];
      if (!v) return;
      if (job.kind === 'peers') {
        if (now() - (Number(v.at) || 0) < 20000) changed.peers.push(v);
      } else if (job.kind === 'signals') signals.push({ ...v, at: job.ts });
      else if (job.kind === 'vchunks') vchunks.push({ ...v, at: job.ts });
      else (changed[job.kind] ||= []).push({ ...v, _ts: job.ts });
    });
    // legacy arrays (old rooms / imports / restores): send when room record
    // changed since client's legacy cursor; ids always in manifest.
    const legacy = { strokes: room.strokes || [], elements: room.elements || [], codeDocs: room.codeDocs || [] };
    manifest.strokes.push(...legacy.strokes.map((x) => x.id));
    manifest.elements.push(...legacy.elements.map((x) => x.id));
    manifest.docs.push(...legacy.codeDocs.map((x) => x.id));
    if (!(Number(since.chat) > 0)) {
      changed.chat = (await loadChat(room.code)).map((m) => ({ ...m, _ts: Number(m.at) || 0 }));
    }
    const legacyChanged = (Number(room.updatedAt) || 0) > (Number(since.legacy) || 0);
    return {
      room: roomMeta(room), role: access.role, canEdit: access.canEdit, canView: access.canView,
      version: room.version, serverNow: now(), legacyAt: Number(room.updatedAt) || 0,
      legacy: legacyChanged ? legacy : null,
      manifest,
      strokes: changed.strokes || [], elements: changed.elements || [],
      codeDocs: changed.docs || [], chat: changed.chat || [],
      state: changed.state || [], votes: changed.votes || [],
      comments: changed.comments || [], hands: changed.hands || [],
      submissions: isTeacher(room, access.role, access.canEdit) ? (changed.submissions || []) : [], hasMore,
      peers: changed.peers || [], signals, vchunks, extras: changed.extras || [],
    };
  },
  async joinRoom(ctx) {
    rateLimit(ctx, 'join', 60, 60000);
    const { room, ...access } = await requireAccess(ctx.body.code, ctx.email, 'view');
    await rememberRoom(ctx.user, room.code);
    return roomPayload(room, access);
  },
  async renameRoom(ctx) {
    const { room, role } = await requireAccess(ctx.body.code, ctx.email, 'view');
    if (role !== 'owner' && role !== 'admin') fail(403, 'Only the owner or a team admin can rename this room');
    const name = s(ctx.body.name, 80);
    if (!name) fail(400, 'Name required');
    room.name = name;
    room.updatedAt = now();
    await saveRoom(room);
    return { room: roomMeta(room) };
  },
  async setRoomAccess(ctx) {
    const { room, role } = await requireAccess(ctx.body.code, ctx.email, 'view');
    if (role !== 'owner') fail(403, 'Only the owner can change room access');
    if (ctx.body.visibility !== undefined) {
      if (!VISIBILITIES.includes(ctx.body.visibility)) fail(400, 'Invalid visibility');
      room.visibility = ctx.body.visibility;
    }
    if (ctx.body.teamId !== undefined) {
      const teamId = s(ctx.body.teamId, 64) || null;
      if (teamId) {
        const team = await loadTeam(teamId);
        if (!team) fail(404, 'Team not found');
        if (!team.members.some((m) => m.email === ctx.email)) fail(403, 'You are not a member of this team');
      }
      room.teamId = teamId;
    }
    room.updatedAt = now();
    await saveRoom(room);
    return { room: roomMeta(room) };
  },
  async claimRoom(ctx) {
    const user = ctx.requireUser();
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    if (room.ownerEmail) fail(409, 'This room already has an owner');
    room.ownerEmail = user.email;
    room.updatedAt = now();
    await saveRoom(room);
    await rememberRoom(user, room.code);
    return { room: roomMeta(room) };
  },
  async deleteRoom(ctx) {
    const { room, role } = await requireAccess(ctx.body.code, ctx.email, 'view');
    if (role !== 'owner') fail(403, 'Only the owner can delete this room');
    await Promise.all([
      deleteJson(roomPath(room.code)),
      deleteJson(chatPath(room.code)),
      deleteJson(presencePath(room.code)),
      deleteJson(signalsPath(room.code)),
      deleteJsonPrefix(`snapshots/${room.code}/`),
      deleteJsonPrefix(`e/${room.code}/`),
    ]);
    if (ctx.user && Array.isArray(ctx.user.rooms) && ctx.user.rooms.includes(room.code)) {
      ctx.user.rooms = ctx.user.rooms.filter((c) => c !== room.code);
      await saveUser(ctx.user);
    }
    return {};
  },
  async duplicateRoom(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const copy = await newRoom({
      name: `${room.name} copy`, visibility: 'open', teamId: null,
      ownerEmail: ctx.user ? ctx.user.email : null,
      board: sanitizeBoard(await assembleBoard(room)),
    });
    await rememberRoom(ctx.user, copy.code);
    const access = await resolveAccess(copy, ctx.email);
    return { room: roomMeta(copy), role: access.role, canEdit: access.canEdit, canView: access.canView };
  },
  async exportRoom(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const [board, messages] = await Promise.all([assembleBoard(room), loadChat(room.code)]);
    return {
      backup: {
        app: 'ONESKETCH', version: 1, exportedAt: now(), name: room.name,
        strokes: board.strokes, elements: board.elements, codeDocs: board.codeDocs,
        messages,
      },
    };
  },
  async importRoom(ctx) {
    const backup = ctx.body.backup;
    if (!backup || typeof backup !== 'object') fail(400, 'Backup required');
    if (backup.app !== undefined && backup.app !== 'ONESKETCH') fail(400, 'Not a ONESKETCH backup');
    const room = await newRoom({
      name: ctx.body.name || backup.name, visibility: 'open', teamId: null,
      ownerEmail: ctx.user ? ctx.user.email : null,
      board: sanitizeBoard(backup),
    });
    const messages = (Array.isArray(backup.messages) ? backup.messages : []).slice(-MAX_MESSAGES)
      .map((m) => ({
        id: s(m?.id, 64) || newId('msg'), name: s(m?.name, 60) || 'Guest',
        color: color(m?.color), text: s(m?.text, MAX_MSG_TEXT),
        at: Number(m?.at) || now(), clientId: s(m?.clientId, 64),
      })).filter((m) => m.text);
    await Promise.all(messages.map((m) => saveJson(entPath(room.code, 'chat', m.id), m)));
    await rememberRoom(ctx.user, room.code);
    const access = await resolveAccess(room, ctx.email);
    return { room: roomMeta(room), role: access.role, canEdit: access.canEdit, canView: access.canView };
  },

  // -- board --
  async addStroke(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const stroke = sanitizeStroke(ctx.body.stroke);
    if (!stroke) fail(400, 'Invalid stroke');
    await saveJson(entPath(room.code, 'strokes', stroke.id), stroke);
    return { version: now(), id: stroke.id };
  },
  async undoStroke(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    const ents = await loadEntities(room.code, 'strokes');
    const mine = ents.filter((x) => x.clientId === clientId).sort((a, z) => (a._ts || 0) - (z._ts || 0));
    let removedId = null;
    if (mine.length) {
      removedId = mine[mine.length - 1].id;
      await deleteJson(entPath(room.code, 'strokes', removedId));
    } else {
      for (let i = room.strokes.length - 1; i >= 0; i--) {
        if (room.strokes[i].clientId === clientId) { removedId = room.strokes[i].id; room.strokes.splice(i, 1); break; }
      }
      if (removedId) { touchBoard(room); await saveRoom(room); }
    }
    return { version: now(), removedId };
  },
  async clearBoard(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    await snapshotRoom(room, 'Before clear', ctx.user?.name || ctx.body.by || '');
    await Promise.all([
      deleteJsonPrefix(entPrefix(room.code, 'strokes')),
      deleteJsonPrefix(entPrefix(room.code, 'elements')),
    ]);
    room.strokes = [];
    room.elements = []; // codeDocs are kept
    touchBoard(room);
    await saveRoom(room);
    return { version: now() };
  },
  async upsertElement(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const element = sanitizeElement(ctx.body.element);
    if (!element) fail(400, 'Invalid element');
    if ((element.type === 'image' || element.type === 'file') && !element.src) fail(400, 'File too large or invalid');
    await saveJson(entPath(room.code, 'elements', element.id), element);
    return { version: now(), id: element.id };
  },
  async deleteElement(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const id = s(ctx.body.id, 64);
    if (!id) fail(400, 'Element id required');
    const ents = await loadEntities(room.code, 'elements');
    const doomed = ents.filter((e) => e.id === id || (e.type === 'connector' && (e.fromId === id || e.toId === id)));
    await Promise.all(doomed.map((e) => deleteJson(entPath(room.code, 'elements', e.id))));
    const before = room.elements.length;
    room.elements = room.elements.filter(
      (e) => e.id !== id && !(e.type === 'connector' && (e.fromId === id || e.toId === id)),
    );
    if (room.elements.length !== before) { touchBoard(room); await saveRoom(room); }
    return { version: now() };
  },
  async bulkElements(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const added = (Array.isArray(ctx.body.elements) ? ctx.body.elements : [])
      .map(sanitizeElement).filter(Boolean).slice(0, 200);
    await Promise.all(added.map((el) => saveJson(entPath(room.code, 'elements', el.id), el)));
    return { version: now(), added: added.length };
  },

  // -- presence --
  async heartbeat(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    await saveJson(entPath(room.code, 'presence', clientId), {
      clientId, name: s(ctx.body.name, 60) || 'Guest', color: color(ctx.body.color),
      x: num(ctx.body.x, -100, BOARD_W, -100), y: num(ctx.body.y, -100, BOARD_H, -100), at: now(),
      voice: !!ctx.body.voice, muted: !!ctx.body.muted, speaking: !!ctx.body.speaking, relay: !!ctx.body.relay,
      codeDocId: s(ctx.body.codeDocId, 64) || null,
      laser: ctx.body.laser && Number.isFinite(Number(ctx.body.laser.x))
        ? { x: num(ctx.body.laser.x, 0, BOARD_W, 0), y: num(ctx.body.laser.y, 0, BOARD_H, 0), at: now() } : null,
    });
    return { peers: await loadPeers(room.code) };
  },
  async getPresence(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    return { peers: await loadPeers(room.code) };
  },

  // -- chat --
  async sendMessage(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const text = s(ctx.body.text, MAX_MSG_TEXT);
    if (!text) fail(400, 'Message text required');
    const message = {
      id: s(ctx.body.id, 64) || newId('msg'),
      name: s(ctx.body.name, 60) || ctx.user?.name || 'Guest',
      color: color(ctx.body.color, ctx.user?.color), text,
      at: now(), clientId: s(ctx.body.clientId, 64),
    };
    await saveJson(entPath(room.code, 'chat', message.id), message);
    return { message };
  },
  async getChat(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const messages = await loadChat(room.code);
    const after = Number(ctx.body.after);
    return { messages: Number.isFinite(after) && ctx.body.after != null
      ? messages.filter((m) => Number(m.at) > after)
      : messages.slice(-100) };
  },

  // -- code docs --
  async codeCreate(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const doc = sanitizeCodeDoc(
      { name: ctx.body.name, lang: ctx.body.lang, content: ctx.body.content },
      ctx.user?.name || ctx.body.by || '',
    );
    doc.id = newId('doc');
    doc.updatedAt = now();
    await saveJson(entPath(room.code, 'docs', doc.id), doc);
    return { doc, version: now() };
  },
  async codeSave(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const docId = s(ctx.body.id, 64);
    const doc = (await loadJson(entPath(room.code, 'docs', docId)))
      || room.codeDocs.find((d) => d.id === docId);
    if (!doc) fail(404, 'Code doc not found');
    const content = raw(ctx.body.content, MAX_CODE_CONTENT);
    const base = Number(ctx.body.baseUpdatedAt);
    // Last write wins; flag it when someone saved since the caller's base.
    const conflict = Number.isFinite(base) && ctx.body.baseUpdatedAt != null
      && doc.updatedAt > base && doc.content !== content;
    doc.content = content;
    if (ctx.body.name !== undefined) doc.name = s(ctx.body.name, 120) || doc.name;
    if (ctx.body.lang !== undefined) doc.lang = s(ctx.body.lang, 32) || doc.lang;
    doc.updatedAt = Math.max(now(), (Number(doc.updatedAt) || 0) + 1);
    doc.updatedBy = ctx.user?.name || s(ctx.body.by, 120) || doc.updatedBy || '';
    await saveJson(entPath(room.code, 'docs', doc.id), doc);
    return { doc, version: now(), ...(conflict ? { conflict: true } : {}) };
  },
  async codeDelete(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const id = s(ctx.body.id, 64);
    await deleteJson(entPath(room.code, 'docs', id));
    const before = room.codeDocs.length;
    room.codeDocs = room.codeDocs.filter((d) => d.id !== id);
    if (room.codeDocs.length !== before) { touchBoard(room); await saveRoom(room); }
    return { version: now() };
  },

  // -- snapshots --
  async saveSnapshot(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const snapshot = await snapshotRoom(room, ctx.body.name, ctx.body.by || ctx.user?.name || '');
    return { snapshot };
  },
  async listSnapshots(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const snapshots = (await loadJson(snapIndexPath(room.code))) || [];
    return { snapshots: Array.isArray(snapshots) ? snapshots : [] };
  },
  async restoreSnapshot(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await assertNotClassroomLocked(room, role, canEdit);
    const snap = await loadJson(snapPath(room.code, s(ctx.body.id, 64)));
    if (!snap || !snap.room) fail(404, 'Snapshot not found');
    await snapshotRoom(room, 'Before restore', ctx.user?.name || ctx.body.by || '');
    const board = sanitizeBoard(snap.room);
    await Promise.all([
      deleteJsonPrefix(entPrefix(room.code, 'strokes')),
      deleteJsonPrefix(entPrefix(room.code, 'elements')),
      deleteJsonPrefix(entPrefix(room.code, 'docs')),
    ]);
    room.strokes = board.strokes;
    room.elements = board.elements;
    room.codeDocs = board.codeDocs;
    touchBoard(room);
    await saveRoom(room);
    return { version: now() };
  },
  async deleteSnapshot(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const id = s(ctx.body.id, 64);
    await deleteJson(snapPath(room.code, id));
    const index = (await loadJson(snapIndexPath(room.code))) || [];
    await saveJson(snapIndexPath(room.code),
      (Array.isArray(index) ? index : []).filter((m) => m.id !== id));
    return {};
  },

  // -- teams --
  async createTeam(ctx) {
    const user = ctx.requireUser();
    const name = s(ctx.body.name, 80);
    if (!name) fail(400, 'Team name required');
    let invite = null;
    for (let i = 0; i < 20 && !invite; i++) {
      const candidate = randCode(8);
      if (!(await loadJson(invitePath(candidate)))) invite = candidate;
    }
    if (!invite) fail(500, 'Could not allocate an invite code');
    const team = {
      id: newId('team'), name, owner: user.email, invite,
      members: [{ email: user.email, name: user.name, role: 'admin' }],
      plan: 'free', seats: 0, createdAt: now(),
    };
    await saveTeam(team);
    await saveJson(invitePath(invite), { teamId: team.id });
    user.teams = Array.isArray(user.teams) ? user.teams : [];
    if (!user.teams.includes(team.id)) { user.teams.push(team.id); await saveUser(user); }
    return { team: teamView(team, user.email) };
  },
  async joinTeam(ctx) {
    const user = ctx.requireUser();
    const invite = normCode(ctx.body.invite);
    const ref = invite ? await loadJson(invitePath(invite)) : null;
    const team = ref ? await loadTeam(ref.teamId) : null;
    if (!team) fail(404, 'Invite not found');
    if (!team.members.some((m) => m.email === user.email)) {
      team.members.push({ email: user.email, name: user.name, role: 'member' });
      await saveTeam(team);
    }
    user.teams = Array.isArray(user.teams) ? user.teams : [];
    if (!user.teams.includes(team.id)) { user.teams.push(team.id); await saveUser(user); }
    return { team: teamView(team, user.email) };
  },
  async listTeams(ctx) {
    const user = ctx.requireUser();
    const teams = [];
    for (const id of Array.isArray(user.teams) ? user.teams : []) {
      const team = await loadTeam(id);
      if (team && team.members.some((m) => m.email === user.email)) teams.push(teamView(team, user.email));
    }
    return { teams };
  },
  async renameTeam(ctx) {
    const { team } = await requireTeamRole(ctx, ['admin']);
    const name = s(ctx.body.name, 80);
    if (!name) fail(400, 'Team name required');
    team.name = name;
    await saveTeam(team);
    return { team: teamView(team, ctx.email) };
  },
  async regenInvite(ctx) {
    const { team } = await requireTeamRole(ctx, ['admin']);
    let invite = null;
    for (let i = 0; i < 20 && !invite; i++) {
      const candidate = randCode(8);
      if (candidate !== team.invite && !(await loadJson(invitePath(candidate)))) invite = candidate;
    }
    if (!invite) fail(500, 'Could not allocate an invite code');
    await deleteJson(invitePath(team.invite));
    team.invite = invite;
    await saveTeam(team);
    await saveJson(invitePath(invite), { teamId: team.id });
    return { team: teamView(team, ctx.email) };
  },
  async setMemberRole(ctx) {
    const { team } = await requireTeamRole(ctx, ['admin']);
    const email = s(ctx.body.email, 200).toLowerCase();
    const role = ctx.body.role;
    if (!TEAM_ROLES.includes(role)) fail(400, 'Invalid role');
    const member = team.members.find((m) => m.email === email);
    if (!member) fail(404, 'Member not found');
    if (email === team.owner && role !== 'admin') fail(403, 'The team owner cannot be demoted');
    member.role = role;
    await saveTeam(team);
    return { team: teamView(team, ctx.email) };
  },
  async removeMember(ctx) {
    const user = ctx.requireUser();
    const team = await loadTeam(ctx.body.teamId);
    if (!team) fail(404, 'Team not found');
    const email = s(ctx.body.email, 200).toLowerCase();
    const me = team.members.find((m) => m.email === user.email);
    if (!me) fail(403, 'You are not a member of this team');
    if (me.role !== 'admin' && email !== user.email) fail(403, 'Only a team admin can remove other members');
    if (email === team.owner) fail(403, 'The team owner cannot be removed; delete the team instead');
    if (!team.members.some((m) => m.email === email)) fail(404, 'Member not found');
    team.members = team.members.filter((m) => m.email !== email);
    await saveTeam(team);
    await forgetTeam(email, team.id);
    return { team: teamView(team, user.email) };
  },
  async leaveTeam(ctx) {
    const user = ctx.requireUser();
    const team = await loadTeam(ctx.body.teamId);
    if (!team) fail(404, 'Team not found');
    if (team.owner === user.email) fail(403, 'The team owner must delete the team instead of leaving');
    if (!team.members.some((m) => m.email === user.email)) fail(403, 'You are not a member of this team');
    team.members = team.members.filter((m) => m.email !== user.email);
    await saveTeam(team);
    await forgetTeam(user.email, team.id);
    return {};
  },
  async deleteTeam(ctx) {
    const user = ctx.requireUser();
    const team = await loadTeam(ctx.body.teamId);
    if (!team) fail(404, 'Team not found');
    if (team.owner !== user.email) fail(403, 'Only the team owner can delete this team');
    const memberEmails = team.members.map((m) => m.email);
    await deleteJson(teamPath(team.id));
    await deleteJson(invitePath(team.invite));
    for (const email of memberEmails) await forgetTeam(email, team.id);
    return {};
  },

  // -- room state: timer / presentation / voting --
  async setRoomState(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const patch = ctx.body.state || {};
    // Timer/presentation/voting stay open to editors; classroom controls
    // (enable, lock, assignment) are teacher-only.
    if (patch.classroom !== undefined && !isTeacher(room, role, canEdit)) {
      fail(403, 'Only the teacher (owner or team admin) can change classroom settings');
    }
    const prev = await loadRoomState(room.code);
    const next = sanitizeRoomState(prev, patch);
    await saveJson(statePath(room.code), next);
    return { state: next };
  },
  async castVote(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const clientId = s(ctx.body.clientId, 64);
    const elementId = s(ctx.body.elementId, 64);
    const delta = Number(ctx.body.delta) < 0 ? -1 : 1;
    if (!clientId || !elementId) fail(400, 'clientId and elementId required');
    const state = await loadRoomState(room.code);
    if (!state.voting || !state.voting.open) fail(409, 'Voting is not open');
    const recId = `${safeId(state.voting.sessionId)}-${safeId(clientId)}`;
    const rec = (await loadJson(entPath(room.code, 'votes', recId)))
      || { id: recId, sessionId: state.voting.sessionId, clientId, votes: {}, updatedAt: now() };
    rec.votes = rec.votes && typeof rec.votes === 'object' ? rec.votes : {};
    const total = Object.values(rec.votes).reduce((a, n) => a + (Number(n) || 0), 0);
    const cur = Number(rec.votes[elementId]) || 0;
    if (delta > 0 && total >= state.voting.limit) fail(409, `Vote limit reached (${state.voting.limit})`);
    if (delta < 0 && cur <= 0) fail(409, 'No vote to remove');
    rec.votes[elementId] = cur + delta;
    if (!rec.votes[elementId]) delete rec.votes[elementId];
    rec.updatedAt = now();
    await saveJson(entPath(room.code, 'votes', recId), rec);
    return { vote: rec, limit: state.voting.limit };
  },
  // Board generator: real Gemini when GEMINI_API_KEY is set on this
  // project; otherwise returns mode:'local' and the client builds an
  // honest "Smart layout" from the prompt (never labelled AI).
  async boardAI(ctx) {
    rateLimit(ctx, 'ai', 30, 60000);
    await requireAccess(ctx.body.code, ctx.email, 'edit');
    const prompt = s(ctx.body.prompt, 500);
    const kind = ['mindmap', 'flowchart', 'brainstorm'].includes(ctx.body.kind) ? ctx.body.kind : 'mindmap';
    if (!prompt) fail(400, 'Describe your board first');
    if (!process.env.GEMINI_API_KEY) return { mode: 'local', kind, prompt };
    const ask = 'Create a ' + kind + ' board plan for: "' + prompt + '". Reply with ONLY JSON, no markdown: '
      + '{"title":"short title","branches":[{"label":"branch","children":["detail","detail"]}]} '
      + 'Use 4-6 branches, 2-3 short children each. For flowchart, branches are steps in order and children are sub-steps. Keep every label under 6 words.';
    try {
      return await geminiAsk(ask, {}, (text) => {
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('AI reply not understood');
        const plan = JSON.parse(match[0]);
        const branches = (Array.isArray(plan.branches) ? plan.branches : []).slice(0, 6).map((b) => ({
          label: s(b && b.label, 80),
          children: (Array.isArray(b && b.children) ? b.children : []).slice(0, 3).map((c) => s(c, 80)).filter(Boolean),
        })).filter((b) => b.label);
        if (!branches.length) throw new Error('AI plan was empty');
        return { mode: 'gemini', kind, plan: { title: s(plan.title, 80) || prompt, branches } };
      });
    } catch (e) {
      fail(502, 'AI board failed: ' + (e ? e.message : 'unknown') + '. Try again.');
    }
  },
  // -- board comments (pinned notes with @mentions) --
  async addComment(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const c = ctx.body.comment && typeof ctx.body.comment === 'object' ? ctx.body.comment : ctx.body;
    const text = s(c.text, 2000);
    if (!text) fail(400, 'Comment text required');
    const comment = {
      id: s(c.id, 64) || newId('comment'),
      x: num(c.x, 0, BOARD_W, 0), y: num(c.y, 0, BOARD_H, 0), text,
      author: s(c.author || c.name, 60) || ctx.user?.name || 'Guest',
      name: s(c.name || c.author, 60) || ctx.user?.name || 'Guest',
      color: color(c.color, ctx.user?.color),
      mentions: (Array.isArray(c.mentions) ? c.mentions : []).slice(0, 20).map((m) => s(m, 60)).filter(Boolean),
      clientId: s(c.clientId ?? ctx.body.clientId, 64),
      resolved: false, at: num(c.at, 0, 4102444800000, now()) || now(),
    };
    await saveJson(entPath(room.code, 'comments', comment.id), comment);
    if (comment.mentions.length) {
      const message = {
        id: newId('msg'), name: comment.author, color: comment.color,
        text: s(`📌 ${comment.mentions.map((m) => '@' + m).join(' ')} mentioned in a board comment: ${text}`, MAX_MSG_TEXT),
        at: now(), clientId: comment.clientId,
      };
      await saveJson(entPath(room.code, 'chat', message.id), message);
    }
    return { comment };
  },
  async resolveComment(ctx) {
    const { room, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const id = s(ctx.body.id, 64);
    const comment = await loadJson(entPath(room.code, 'comments', id));
    if (!comment) fail(404, 'Comment not found');
    if (!canEdit && !(comment.clientId && comment.clientId === s(ctx.body.clientId, 64))) {
      fail(403, 'Only an editor or the comment author can resolve this comment');
    }
    comment.resolved = ctx.body.resolved !== false;
    comment.resolvedAt = comment.resolved ? now() : null;
    comment.resolvedBy = s(ctx.body.by, 60) || ctx.user?.name || '';
    await saveJson(entPath(room.code, 'comments', comment.id), comment);
    return { comment };
  },
  async deleteComment(ctx) {
    const { room, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const id = s(ctx.body.id, 64);
    const comment = await loadJson(entPath(room.code, 'comments', id));
    if (!comment) fail(404, 'Comment not found');
    if (!canEdit && !(comment.clientId && comment.clientId === s(ctx.body.clientId, 64))) {
      fail(403, 'Only an editor or the comment author can delete this comment');
    }
    await deleteJson(entPath(room.code, 'comments', id));
    return {};
  },

  // -- generic synced extras: reactions, anon questions, polls, game --
  async upsertExtra(ctx) {
    const { room, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const item = ctx.body.item && typeof ctx.body.item === 'object' ? ctx.body.item : {};
    const kind = s(item.kind, 24);
    if (!['reaction','anon','poll','pollvote','game','guess'].includes(kind)) fail(400, 'Unknown item type');
    if (['poll','game'].includes(kind) && !canEdit) fail(403, 'Only editors can start this');
    const clean = { id: s(item.id, 64) || newId('x'), kind,
      text: s(item.text, 500), emoji: s(item.emoji, 8), name: s(item.name, 60),
      clientId: s(item.clientId, 64), at: now(),
      options: (Array.isArray(item.options) ? item.options : []).slice(0, 6).map((o) => s(o, 80)).filter(Boolean),
      choice: num(item.choice, -1, 5, -1), pollId: s(item.pollId, 64),
      word: kind === 'game' ? s(item.word, 40) : '', score: num(item.score, 0, 100000, 0),
      open: item.open !== false };
    await saveJson(entPath(room.code, 'extras', clean.id), clean);
    return { item: clean };
  },
  async deleteExtra(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const id = s(ctx.body.id, 64);
    const item = await loadJson(entPath(room.code, 'extras', id));
    if (!item) return {};
    const mine = item.clientId && item.clientId === s(ctx.body.clientId, 64);
    if (!canEdit && !mine && role !== 'owner') fail(403, 'Only an editor or the author can delete this');
    await deleteJson(entPath(room.code, 'extras', id));
    return {};
  },
  // -- classroom: hands, submissions, attendance --
  async raiseHand(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    const hand = {
      id: clientId, clientId,
      name: s(ctx.body.name, 60) || ctx.user?.name || 'Guest',
      color: color(ctx.body.color, ctx.user?.color),
      raised: ctx.body.raised !== false, at: now(),
    };
    await saveJson(entPath(room.code, 'hands', clientId), hand);
    return { hand };
  },
  async clearHands(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'view');
    if (!isTeacher(room, role, canEdit)) fail(403, 'Only the teacher can clear raised hands');
    await deleteJsonPrefix(entPrefix(room.code, 'hands'));
    return {};
  },
  async submitAssignment(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const state = await loadRoomState(room.code);
    const assignment = state.classroom && state.classroom.assignment;
    if (!state.classroom || !state.classroom.enabled || !assignment || !assignment.open) {
      fail(409, 'No open assignment to submit');
    }
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    const name = s(ctx.body.name, 60) || ctx.user?.name || 'Guest';
    const snapshot = await snapshotRoom(room, 'Submission: ' + name, name);
    const submission = {
      id: clientId, clientId, name, note: s(ctx.body.note, 1000), at: now(),
      snapshotId: snapshot.id, snapshotName: snapshot.name, assignmentTitle: assignment.title || '',
    };
    await saveJson(entPath(room.code, 'submissions', clientId), submission);
    return { submission };
  },
  async listSubmissions(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'view');
    if (!isTeacher(room, role, canEdit)) fail(403, 'Only the teacher can list submissions');
    const submissions = (await loadEntities(room.code, 'submissions')).map(stripTs)
      .sort((a, z) => (Number(a.at) || 0) - (Number(z.at) || 0));
    return { submissions };
  },
  async attendance(ctx) {
    const { room, role, canEdit } = await requireAccess(ctx.body.code, ctx.email, 'view');
    if (!isTeacher(room, role, canEdit)) fail(403, 'Only the teacher can take attendance');
    const [peers, hands, submissions] = await Promise.all([
      loadPeers(room.code), // active in the last 20s
      loadEntities(room.code, 'hands'),
      loadEntities(room.code, 'submissions'),
    ]);
    // Merge presence + hands + submissions, deduped by clientId (name as
    // fallback), so a student who submitted and left still appears.
    const byKey = new Map();
    const row = (clientId, name, colorVal, at) => {
      const key = clientId || ('name:' + String(name || 'Guest').toLowerCase());
      if (!byKey.has(key)) {
        byKey.set(key, {
          name: name || 'Guest', color: color(colorVal), clientId: clientId || '',
          lastSeen: Number(at) || 0, handRaised: false, submitted: false,
        });
      }
      const r = byKey.get(key);
      if (name) r.name = name;
      r.lastSeen = Math.max(r.lastSeen, Number(at) || 0);
      return r;
    };
    for (const p of peers) row(p.clientId, p.name, p.color, p.at);
    for (const h of hands.map(stripTs)) row(h.clientId, h.name, h.color, h.at).handRaised = !!h.raised;
    for (const sub of submissions.map(stripTs)) row(sub.clientId, sub.name, null, sub.at).submitted = true;
    const attendance = [...byKey.values()].sort((a, z) => a.name.localeCompare(z.name));
    return { attendance, takenAt: now() }; // client renders/downloads the CSV
  },

  // -- AI: board summary + sketch cleanup (Gemini or honest local) --
  async summarizeBoard(ctx) {
    rateLimit(ctx, 'ai', 30, 60000);
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const [board, messages] = await Promise.all([assembleBoard(room), loadChat(room.code)]);
    const texts = [], openItems = [], doneItems = [];
    for (const el of board.elements) {
      if (el.text && el.text.trim()) texts.push(el.text.trim());
      for (const item of el.items || []) {
        if (!item.text) continue;
        (item.done ? doneItems : openItems).push(item.text);
      }
      for (const r of el.rows || []) for (const cell of r) if (cell) texts.push(cell);
    }
    const chatLines = messages.slice(-50).map((m) => `${m.name}: ${m.text}`);
    const localSummary = () => {
      const uniq = [...new Set(texts)];
      const decisions = [...texts, ...messages.map((m) => m.text)]
        .filter((t) => /\b(decid\w*|agreed|final|action|todo|to-do|deadline)\b/i.test(t));
      const lines = [
        `Board "${room.name}": ${board.elements.length} elements, ${board.strokes.length} strokes, ${board.codeDocs.length} code docs, ${messages.length} chat messages.`,
      ];
      if (uniq.length) lines.push('Key points:\n' + uniq.slice(0, 8).map((t) => '- ' + s(t, 160)).join('\n'));
      if (openItems.length) lines.push('Open checklist items:\n' + openItems.slice(0, 10).map((t) => '- ' + t).join('\n'));
      if (doneItems.length) lines.push(`Completed: ${doneItems.length} checklist item(s).`);
      if (decisions.length) lines.push('Decisions / actions mentioned:\n' + [...new Set(decisions)].slice(0, 8).map((t) => '- ' + s(t, 160)).join('\n'));
      if (board.codeDocs.length) lines.push('Code docs: ' + board.codeDocs.map((d) => d.name).join(', '));
      if (!uniq.length && !openItems.length && !chatLines.length) lines.push('The board is still empty — add some notes first.');
      return lines.join('\n\n');
    };
    if (!process.env.GEMINI_API_KEY) return { mode: 'local', summary: localSummary() };
    const material = [
      'Board name: ' + room.name,
      'Elements:\n' + texts.slice(0, 120).map((t) => '- ' + s(t, 300)).join('\n'),
      'Open checklist items:\n' + openItems.slice(0, 40).map((t) => '- ' + t).join('\n'),
      'Done checklist items: ' + doneItems.length,
      'Code docs: ' + board.codeDocs.map((d) => d.name).join(', '),
      'Recent chat:\n' + chatLines.join('\n'),
    ].join('\n\n').slice(0, 14000);
    try {
      const summary = await geminiAsk(
        'Summarize this collaborative whiteboard for its team. Use short sections: Overview, Key points, Decisions, Open tasks. '
        + 'Only use what is written below; do not invent facts.\n\n' + material,
        { temperature: 0.4, maxOutputTokens: 900 },
        (text) => { const t = text.trim(); if (!t) throw new Error('AI summary was empty'); return s(t, 8000); },
      );
      return { mode: 'gemini', summary };
    } catch {
      return { mode: 'local', summary: localSummary() }; // honest fallback, labelled local
    }
  },
  async cleanSketch(ctx) {
    rateLimit(ctx, 'ai', 30, 60000);
    await requireAccess(ctx.body.code, ctx.email, 'edit');
    const rawBoxes = Array.isArray(ctx.body.boxes) ? ctx.body.boxes
      : Array.isArray(ctx.body.strokes) ? ctx.body.strokes : [];
    const boxes = rawBoxes.slice(0, 60).map((b) => ({
      x: num(b && b.x, 0, BOARD_W, 0), y: num(b && b.y, 0, BOARD_H, 0),
      w: num(b && b.w, 0, BOARD_W, 0), h: num(b && b.h, 0, BOARD_H, 0),
      points: num(b && (b.points ?? b.pointCount), 0, MAX_POINTS, 0),
      closed: !!(b && b.closed),
    })).filter((b) => b.w > 0 && b.h > 0);
    if (!boxes.length) fail(400, 'No stroke shapes to clean up');
    if (!process.env.GEMINI_API_KEY) return { mode: 'local', boxes }; // client converts locally
    try {
      const shapes = await geminiAsk(
        'Classify each hand-drawn stroke bounding box (board 1600x1000) as one clean shape. '
        + 'Reply with ONLY JSON, no markdown: {"shapes":[{"kind":"box|circle|diamond|triangle|line","x":0,"y":0,"w":0,"h":0}]} '
        + 'Return exactly one shape per input box, in the same order, keeping roughly the same x/y/w/h. '
        + 'Very wide or very tall thin boxes are lines; near-square closed boxes are circles or boxes.\n'
        + JSON.stringify(boxes),
        { temperature: 0.2, maxOutputTokens: 1500 },
        (text) => {
          const match = text.match(/\{[\s\S]*\}/);
          if (!match) throw new Error('AI reply not understood');
          const plan = JSON.parse(match[0]);
          const list = (Array.isArray(plan.shapes) ? plan.shapes : []).slice(0, boxes.length).map((sh, i) => ({
            kind: ['box', 'circle', 'diamond', 'triangle', 'line'].includes(sh && sh.kind) ? sh.kind : 'box',
            x: num(sh && sh.x, 0, BOARD_W, boxes[i].x), y: num(sh && sh.y, 0, BOARD_H, boxes[i].y),
            w: num(sh && sh.w, 1, BOARD_W, boxes[i].w), h: num(sh && sh.h, 1, BOARD_H, boxes[i].h),
          }));
          if (!list.length) throw new Error('AI shapes were empty');
          return list;
        },
      );
      return { mode: 'gemini', shapes };
    } catch {
      return { mode: 'local', boxes };
    }
  },

  // -- reusable components (personal + team libraries) --
  async saveComponent(ctx) {
    const user = ctx.requireUser();
    const name = s(ctx.body.name, 80);
    if (!name) fail(400, 'Component name required');
    const elements = (Array.isArray(ctx.body.elements) ? ctx.body.elements : [])
      .slice(0, 50).map(sanitizeElement).filter(Boolean);
    if (!elements.length) fail(400, 'Component needs at least one element');
    const scope = ctx.body.scope === 'team' ? 'team' : 'personal';
    let teamId = null;
    if (scope === 'team') {
      teamId = s(ctx.body.teamId, 64);
      const team = await loadTeam(teamId);
      if (!team) fail(404, 'Team not found');
      if (!team.members.some((m) => m.email === user.email)) fail(403, 'You are not a member of this team');
    }
    const id = s(ctx.body.id, 64) || newId('comp');
    const path = scope === 'team'
      ? `teamcomponents/${safeId(teamId)}/${safeId(id)}.json`
      : `components/${uid(user.email)}/${safeId(id)}.json`;
    const existing = await loadJson(path);
    if (existing && existing.owner !== user.email) {
      const team = scope === 'team' ? await loadTeam(teamId) : null;
      const me = team && team.members.find((m) => m.email === user.email);
      if (!me || me.role !== 'admin') fail(403, 'Only the component owner or a team admin can overwrite it');
    }
    const component = {
      id, name, elements, scope, teamId, owner: existing ? existing.owner : user.email,
      createdAt: existing ? existing.createdAt : now(), updatedAt: now(),
    };
    await saveJson(path, component);
    return { component };
  },
  async listComponents(ctx) {
    const user = ctx.requireUser();
    const loadPrefix = async (prefix) => {
      const list = await listJson(prefix);
      const vals = await loadJsonMany(list.map((b) => b.pathname));
      return vals.filter(Boolean);
    };
    const personal = await loadPrefix(`components/${uid(user.email)}/`);
    const team = [];
    for (const teamId of Array.isArray(user.teams) ? user.teams : []) {
      team.push(...await loadPrefix(`teamcomponents/${safeId(teamId)}/`));
    }
    const byUpdated = (a, z) => (Number(z.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    return { components: [...personal, ...team].sort(byUpdated), personal: personal.sort(byUpdated), team: team.sort(byUpdated) };
  },
  async deleteComponent(ctx) {
    const user = ctx.requireUser();
    const id = s(ctx.body.id, 64);
    if (!id) fail(400, 'Component id required');
    const scope = ctx.body.scope === 'team' ? 'team' : 'personal';
    const teamId = s(ctx.body.teamId, 64) || null;
    const path = scope === 'team'
      ? `teamcomponents/${safeId(teamId)}/${safeId(id)}.json`
      : `components/${uid(user.email)}/${safeId(id)}.json`;
    const component = await loadJson(path);
    if (!component) fail(404, 'Component not found');
    if (component.owner !== user.email) {
      const team = scope === 'team' ? await loadTeam(teamId) : null;
      const me = team && team.members.find((m) => m.email === user.email);
      if (!me || me.role !== 'admin') fail(403, 'Only the component owner or a team admin can delete it');
    }
    await deleteJson(path);
    return {};
  },

  // -- plans / monetization (Razorpay; no fake checkout) --
  async pricingInfo() {
    return {
      currency: 'INR', proPrice: PRO_PRICE, seatPrice: SEAT_PRICE,
      paymentsLive: paymentsLive(),
      plans: [
        { id: 'free', name: 'Free', price: 0, currency: '₹', period: 'forever', perSeat: false, per: 'forever', features: ['Unlimited collaborators', '200 rooms', '50 snapshots per room', 'Voice, chat, code canvas'] },
        { id: 'pro', name: 'Pro', price: PRO_PRICE, currency: '₹', period: 'month', perSeat: false, per: 'month', features: ['Unlimited rooms', '500 snapshots per room', 'Everything in Free'] },
        { id: 'team', name: 'Team', price: SEAT_PRICE, currency: '₹', period: 'month', perSeat: true, per: 'seat/month', features: ['Team rooms and roles', 'Shared component library', 'Everything in Pro'] },
      ],
    };
  },
  async createCheckout(ctx) {
    const user = ctx.requireUser();
    const plan = ctx.body.plan === 'team' ? 'team' : 'pro';
    const seats = plan === 'team' ? Math.round(num(ctx.body.seats, 1, 100, 1)) : 1;
    const amount = (plan === 'team' ? SEAT_PRICE * seats : PRO_PRICE) * 100; // paise
    if (!paymentsLive()) {
      return { status: 'coming-soon', message: 'Payments are coming soon — everything stays free for now.' };
    }
    let r;
    try {
      r = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST', signal: AbortSignal.timeout(20000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Basic ' + Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64'),
        },
        body: JSON.stringify({
          amount, currency: 'INR', receipt: `os_${Date.now().toString(36)}`,
          notes: { email: user.email, plan, seats: String(seats) },
        }),
      });
    } catch { fail(502, 'Payment service unreachable. Try again.'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.id) fail(502, 'Could not create the payment order. Try again.');
    await saveJson(orderPath(data.id), {
      id: data.id, email: user.email, plan, seats, amount, currency: 'INR',
      status: 'created', at: now(),
    });
    return { status: 'created', orderId: data.id, keyId: process.env.RAZORPAY_KEY_ID, amount, currency: 'INR', plan, seats };
  },
  async verifyPayment(ctx) {
    const user = ctx.requireUser();
    if (!paymentsLive()) fail(503, 'Payments are not live yet');
    const orderId = s(ctx.body.orderId ?? ctx.body.razorpay_order_id, 64);
    const paymentId = s(ctx.body.paymentId ?? ctx.body.razorpay_payment_id, 64);
    const signature = s(ctx.body.signature ?? ctx.body.razorpay_signature, 256);
    if (!orderId || !paymentId || !signature) fail(400, 'orderId, paymentId and signature required');
    const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${orderId}|${paymentId}`).digest('hex');
    const a = Buffer.from(expected), b = Buffer.from(signature);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) fail(400, 'Payment signature mismatch');
    const order = await loadJson(orderPath(orderId));
    if (!order) fail(404, 'Order not found');
    if (order.email !== user.email) fail(403, 'This order belongs to another account');
    order.status = 'paid'; order.paymentId = paymentId; order.paidAt = now();
    await saveJson(orderPath(orderId), order);
    user.plan = 'pro'; user.planSince = now(); user.seats = Number(order.seats) || 1;
    await saveUser(user);
    return { status: 'paid', user: publicUser(user) };
  },
  // Razorpay webhook. Signature is HMAC-SHA256 of the RAW request body, so
  // the handler captures raw bytes for this action (see handler). If the
  // platform pre-parsed the body into an object, raw bytes are unavailable
  // and JSON.stringify may not byte-match Razorpay's payload — verification
  // then fails closed with 400 rather than trusting an unverified event.
  async razorpayWebhook(ctx) {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) fail(503, 'Webhook secret not configured');
    const signature = s(ctx.req.headers && ctx.req.headers['x-razorpay-signature'], 256);
    const rawBody = typeof ctx.rawBody === 'string' ? ctx.rawBody : JSON.stringify(ctx.body || {});
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(expected), b = Buffer.from(signature);
    if (!signature || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      fail(400, 'Webhook signature mismatch');
    }
    if (ctx.body.event === 'payment.captured') {
      const entity = ctx.body.payload && ctx.body.payload.payment && ctx.body.payload.payment.entity;
      const orderId = s(entity && entity.order_id, 64);
      const order = orderId ? await loadJson(orderPath(orderId)) : null;
      if (order && order.status !== 'paid') {
        order.status = 'paid';
        order.paymentId = s(entity.id, 64);
        order.paidAt = now();
        await saveJson(orderPath(orderId), order);
        const user = await loadUser(order.email);
        if (user) {
          user.plan = 'pro'; user.planSince = now(); user.seats = Number(order.seats) || 1;
          await saveUser(user);
        }
      }
    }
    return { received: true };
  },
  async setTeamSeats(ctx) {
    const { team } = await requireTeamRole(ctx, ['admin']);
    const seats = Math.round(num(ctx.body.seats, 0, 1000, 0));
    // Seats only ever change through a verified payment/webhook.
    return { status: 'coming-soon', message: 'Team billing is coming soon — seats are free for now.', team: teamView(team, ctx.email) };
    team.seats = seats;
    team.plan = seats > 0 ? 'team' : 'free';
    await saveTeam(team);
    return { status: 'updated', team: teamView(team, ctx.email) };
  },

  // -- template rooms (seeded server-side, guest allowed) --
  async createTemplateRoom(ctx) {
    assertRoomQuota(ctx.user);
    const template = s(ctx.body.template, 32);
    const names = {
      mindmap: 'Mind Map', flowchart: 'Flowchart', kanban: 'Kanban Board',
      swot: 'SWOT Analysis', planner: 'Weekly Planner', brainstorm: 'Brainstorm',
      classroom: 'Classroom',
    };
    if (!names[template]) fail(400, 'Unknown template');
    const room = await newRoom({
      name: s(ctx.body.name, 80) || names[template],
      visibility: ctx.body.visibility, teamId: null,
      ownerEmail: ctx.user ? ctx.user.email : null,
    });
    const el = (type, x, y, w, h, text, colorVal, extra = {}) => sanitizeElement({
      id: newId('el'), type, x, y, w, h, text, color: colorVal, fontSize: 18, ...extra,
    });
    const link = (from, to) => el('connector', from.x + from.w, from.y + from.h / 2, 0, 0, '', '#6C5CE7',
      { fromId: from.id, toId: to.id });
    let elements = [];
    if (template === 'mindmap' || template === 'brainstorm') {
      const center = el('node', 650, 420, 300, 110, template === 'mindmap' ? 'Central idea' : 'Brainstorm topic', '#CDB4F0');
      const labels = template === 'mindmap'
        ? ['Branch 1', 'Branch 2', 'Branch 3', 'Branch 4']
        : ['Idea 1', 'Idea 2', 'Idea 3', 'Idea 4', 'Idea 5', 'Idea 6'];
      const spots = [[220, 180], [1150, 180], [220, 680], [1150, 680], [650, 130], [650, 740]];
      const kids = labels.map((label, i) => el(template === 'mindmap' ? 'node' : 'sticky',
        spots[i][0], spots[i][1], 230, 100, label, '#FFF3B0'));
      elements = [center, ...kids, ...kids.map((k) => link(center, k))];
    } else if (template === 'flowchart') {
      const steps = [['Start', 'rounded'], ['Step 1', 'box'], ['Decision?', 'diamond'], ['Step 2', 'box'], ['End', 'rounded']];
      const nodes = steps.map(([label, shape], i) =>
        el('shape', 150 + i * 290, 430, 210, 110, label, '#BDE0FE', { shape }));
      elements = [...nodes, ...nodes.slice(0, -1).map((n, i) => link(n, nodes[i + 1]))];
    } else if (template === 'kanban') {
      const cols = [['To do', '#FFC8DD'], ['Doing', '#FFF3B0'], ['Done', '#B9FBC0']];
      elements = cols.flatMap(([label, c], i) => [
        el('frame', 120 + i * 500, 110, 440, 780, label, c),
        el('sticky', 170 + i * 500, 210, 340, 110, i === 0 ? 'First task' : '', c),
        el('sticky', 170 + i * 500, 350, 340, 110, '', c),
      ]);
    } else if (template === 'swot') {
      const quads = [['Strengths', 120, 110, '#B9FBC0'], ['Weaknesses', 850, 110, '#FFC8DD'],
        ['Opportunities', 120, 540, '#BDE0FE'], ['Threats', 850, 540, '#FFF3B0']];
      elements = quads.flatMap(([label, x, y, c]) => [
        el('frame', x, y, 630, 360, label, c),
        el('sticky', x + 40, y + 90, 260, 110, '', c),
        el('sticky', x + 330, y + 90, 260, 110, '', c),
      ]);
    } else if (template === 'planner') {
      elements = [
        el('text', 120, 80, 500, 60, 'Weekly Planner', '#FFFFFF', { fontSize: 36 }),
        el('checklist', 120, 180, 460, 420, 'Today', '#FFF3B0', {
          items: [{ text: 'Top priority', done: false }, { text: 'Second task', done: false }, { text: 'Third task', done: false }],
        }),
        el('sticky', 660, 180, 380, 220, 'Week goals', '#CDB4F0'),
        el('table', 660, 460, 760, 300, '', '#FFFFFF', {
          rows: [['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], ['', '', '', '', ''], ['', '', '', '', '']],
        }),
        el('sticky', 120, 660, 460, 180, 'Notes', '#BDE0FE'),
      ];
    } else if (template === 'classroom') {
      elements = [
        el('text', 120, 80, 700, 70, 'Welcome to class!', '#FFFFFF', { fontSize: 40 }),
        el('sticky', 120, 200, 420, 220, 'Today we will learn…', '#FFF3B0'),
        el('checklist', 620, 200, 460, 320, 'Lesson plan', '#B9FBC0', {
          items: [{ text: 'Introduction', done: false }, { text: 'Activity', done: false }, { text: 'Assignment', done: false }],
        }),
        el('sticky', 120, 500, 420, 180, 'Raise your hand to ask a question ✋', '#FFC8DD'),
      ];
      await saveJson(statePath(room.code), sanitizeRoomState(
        { timer: null, presentation: null, voting: null, classroom: null },
        { classroom: { enabled: true, locked: false, assignment: null, by: ctx.user?.name || '' } },
      ));
    }
    elements = elements.filter(Boolean);
    await Promise.all(elements.map((e) => saveJson(entPath(room.code, 'elements', e.id), e)));
    await rememberRoom(ctx.user, room.code);
    const access = await resolveAccess(room, ctx.email);
    return {
      room: roomMeta(room), template, role: access.role,
      canEdit: access.canEdit, canView: access.canView,
    };
  },

  // -- voice signalling (WebRTC offer/answer/ICE relay via blob) --
  async voiceSignal(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const from = s(ctx.body.from, 64), to = s(ctx.body.to, 64), type = s(ctx.body.type, 64);
    if (!from || !to || !type) fail(400, 'from, to and type required');
    let payloadJson;
    try { payloadJson = JSON.stringify(ctx.body.payload ?? null); } catch { fail(400, 'Invalid payload'); }
    if (payloadJson.length > 30000) fail(400, 'Signal payload too large');
    const at = now();
    const sig = { id: newId('sig'), from, to, type, payload: ctx.body.payload ?? null, at };
    await saveJson(`${entPrefix(room.code, 'signals')}${safeId(to)}/${at}-${safeId(sig.id)}.json`, sig);
    return { at };
  },
  async voicePoll(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    const after = Number(ctx.body.after) || 0;
    const list = await listJson(`${entPrefix(room.code, 'signals')}${safeId(clientId)}/`);
    const fresh = list
      .map((x) => ({ ...x, at: Number(idFromPath(x.pathname).split('-')[0]) || x.uploadedAt }))
      .filter((x) => x.at > after && now() - x.at <= 90000)
      .sort((a, z) => a.at - z.at).slice(-100);
    const vals = await loadJsonMany(fresh.map((x) => x.pathname));
    const signals = vals.map((v, i) => (v ? { ...v, at: fresh[i].at } : null)).filter(Boolean);
    return { signals };
  },
  // Relay-voice fallback chunk: short base64 Int16 PCM (12 kHz mono) sent
  // only while a peer's WebRTC connection is not established, so voice
  // still works on networks where peer-to-peer audio cannot connect.
  async voiceChunk(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const from = s(ctx.body.from, 64);
    const data = typeof ctx.body.data === 'string' ? ctx.body.data : '';
    if (!from || !data || data.length > 60000) fail(400, 'from and data required');
    const at = now();
    const seq = Math.max(0, Math.min(1e9, Number(ctx.body.seq) || 0));
    await saveJson(`${entPrefix(room.code, 'vchunks')}${safeId(from)}/${at}-${seq}.json`,
      { from, seq, rate: 12000, data, at });
    return { at };
  },
};

function activePeers(data) {
  const t = now();
  const peers = data && data.peers && typeof data.peers === 'object' ? data.peers : {};
  return Object.values(peers)
    .filter((p) => p && t - (Number(p.at) || 0) < 20000)
    .map(({ email, ...peer }) => peer); // never expose peer emails
}
async function requireTeamRole(ctx, roles) {
  const user = ctx.requireUser();
  const team = await loadTeam(ctx.body.teamId);
  if (!team) fail(404, 'Team not found');
  const me = team.members.find((m) => m.email === user.email);
  if (!me) fail(403, 'You are not a member of this team');
  if (roles && !roles.includes(me.role)) fail(403, 'You do not have permission for this team action');
  return { team, me };
}
async function forgetTeam(email, teamId) {
  const user = await loadUser(email);
  if (user && Array.isArray(user.teams) && user.teams.includes(teamId)) {
    user.teams = user.teams.filter((id) => id !== teamId);
    await saveUser(user);
  }
}


// ---- Google login (OAuth authorization code + PKCE, no OTP) ----
// Reuses SYLLABIXAI's proven flow. Needs GOOGLE_CLIENT_ID +
// GOOGLE_CLIENT_SECRET env vars and this exact authorized redirect URI in
// Google Cloud Console: https://onesketch-app.vercel.app/api/app?action=google-callback
// Until the keys exist, google-start honestly redirects to a pending notice
// and email/password + guest keep working.
const USER_COLORS = ['#5b7fd9', '#7a5fd0', '#e05a8a', '#2e9e6b', '#e8912d', '#2aa5b8', '#d6455a', '#8a6d1f'];
function redirect(res, url, cookies) {
  if (cookies) res.setHeader('Set-Cookie', cookies);
  res.statusCode = 302;
  res.setHeader('Location', url);
  res.end();
}
async function upsertGoogleUser(email, { sub, name, picture }) {
  let user = await loadUser(email);
  const isNew = !user;
  if (isNew) {
    const seed = [...email].reduce((a, c) => a + c.charCodeAt(0), 0);
    user = {
      email, name: name || email.split('@')[0], color: USER_COLORS[seed % USER_COLORS.length],
      picture: picture || null, pw: null, createdAt: now(), rooms: [], teams: [], auth: {},
    };
  } else {
    if (!Array.isArray(user.rooms)) user.rooms = [];
    if (!Array.isArray(user.teams)) user.teams = [];
    if (name && !user.name) user.name = name;
    if (picture && !user.picture) user.picture = picture;
    if (!user.auth || typeof user.auth !== 'object') user.auth = {};
  }
  user.auth.google = {
    sub: sub || email,
    linkedAt: (user.auth.google && user.auth.google.linkedAt) || now(),
    lastLoginAt: now(),
  };
  await saveUser(user);
  return { user, isNew };
}
async function handleGoogle(req, res, action, url) {
  const clearState = 'os_oauth=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
  if (action === 'google-start') {
    if (!hasGoogle()) return redirect(res, '/?auth=google-pending#/login');
    const state = crypto.randomBytes(24).toString('base64url');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const stateCookie = 'os_oauth=' + encodeURIComponent(signValue({ state, verifier, exp: Date.now() + 10 * 60e3 }))
      + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600';
    const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: googleRedirectUri(),
      response_type: 'code', scope: 'openid email profile', state,
      code_challenge: challenge, code_challenge_method: 'S256',
      prompt: 'select_account', access_type: 'online',
    }).toString();
    return redirect(res, authUrl, [stateCookie]);
  }
  // google-callback
  try {
    if (!hasGoogle()) return redirect(res, '/?auth=google-pending#/login', [clearState]);
    const q = Object.fromEntries(url.searchParams.entries());
    if (q.error) return redirect(res, '/?auth=error&reason=google-denied#/login', [clearState]);
    const cookieMatch = ((req.headers && req.headers.cookie) || '').match(/(?:^|;\s*)os_oauth=([^;]+)/);
    const saved = cookieMatch ? verifyValue(decodeURIComponent(cookieMatch[1])) : null;
    if (!saved || !q.state || saved.state !== q.state || !q.code) {
      return redirect(res, '/?auth=error&reason=state#/login', [clearState]);
    }
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(q.code), client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: googleRedirectUri(),
        grant_type: 'authorization_code', code_verifier: saved.verifier,
      }).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const tok = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tok.access_token) return redirect(res, '/?auth=error&reason=google-token#/login', [clearState]);
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: 'Bearer ' + tok.access_token }, signal: AbortSignal.timeout(15000),
    });
    const info = await infoRes.json().catch(() => ({}));
    const email = s(info.email, 200).toLowerCase();
    if (!infoRes.ok || !validEmail(email) || info.email_verified === false) {
      return redirect(res, '/?auth=error&reason=google-email#/login', [clearState]);
    }
    await upsertGoogleUser(email, {
      sub: s(info.sub, 128), name: s(info.name, 60), picture: s(info.picture, 500),
    });
    return redirect(res, '/?auth=google-ok#/dashboard', [clearState, cookie(signSession(email))]);
  } catch {
    return redirect(res, '/?auth=error&reason=google-failed#/login', [clearState]);
  }
}

// ---- handler ----
export default async function handler(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store');
  } catch {}
  try {
    const url = new URL(req.url || '/', 'http://onesketch.local');
    const method = String(req.method || 'GET').toUpperCase();
    let body = {};
    let rawBody = null;
    if (method === 'POST') {
      // Razorpay signs the raw bytes: capture them before readBody parses
      // (only possible while the request stream is unread, or when the
      // platform left req.body as a string; a pre-parsed object body has
      // no raw form and the webhook fails closed — see razorpayWebhook).
      const qAction = s(url.searchParams.get('action'), 64);
      if (qAction === 'razorpayWebhook' && typeof req.body === 'string') {
        rawBody = req.body;
        body = (await readBody(req)) || {};
      } else if (qAction === 'razorpayWebhook' && !(req.body && typeof req.body === 'object')) {
        const chunks = [];
        let total = 0;
        for await (const c of req) {
          total += c.length;
          if (total > 12 * 1024 * 1024) { const e = new Error('Request body too large'); e.status = 413; throw e; }
          chunks.push(c);
        }
        rawBody = Buffer.concat(chunks).toString('utf8');
        try { body = JSON.parse(rawBody || '{}'); } catch { body = {}; }
      } else {
        body = (await readBody(req)) || {};
      }
    }
    const action = s(url.searchParams.get('action') || body.action, 64);
    if (action === 'google-start' || action === 'google-callback') {
      return await handleGoogle(req, res, action, url);
    }
    if (!action || !Object.hasOwn(actions, action)) return json(res, 400, { ok: false, error: 'That action is not available. Please refresh the page.', code: 'unknown_action' });
    if (method !== 'POST' && action !== 'health' && action !== 'me' && action !== 'auth-config') {
      return json(res, 405, { ok: false, error: 'Use POST for this action' });
    }
    // A session only counts if the account still exists (deleted accounts
    // with a stale cookie fall back to guest).
    const session = sessionEmail(req);
    const user = session ? await loadUser(session) : null;
    const ctx = {
      req, res, body, rawBody,
      user,
      email: user ? user.email : null,
      requireUser() {
        if (!user) fail(401, 'Log in required');
        return user;
      },
    };
    const result = await actions[action](ctx);
    return json(res, 200, { ok: true, ...result });
  } catch (e) {
    if (e instanceof HttpError || (e && e.status)) {
      return json(res, e.status, { ok: false, error: e.message, code: e.code || (e.status===401?'login_required':e.status===403?'forbidden':e.status===404?'not_found':e.status===429?'rate_limited':'error') });
    }
    console.error('[onesketch] api error:', e);
    return json(res, 500, { ok: false, error: 'Something went wrong on our side. Please try again in a moment.', code: 'server_error' });
  }
}
