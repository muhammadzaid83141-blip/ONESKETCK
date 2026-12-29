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
  json, readBody, randCode, newId, hasGoogle, googleRedirectUri,
  signValue, verifyValue,
} from './_lib.js';

// ---- limits ----
const BOARD_W = 1600, BOARD_H = 1000;
const MAX_STROKES = 4000, MAX_ELEMENTS = 1000, MAX_CODE_DOCS = 50;
const MAX_POINTS = 5000, MAX_MESSAGES = 300, MAX_SNAPSHOTS = 50;
const MAX_MSG_TEXT = 2000, MAX_CODE_CONTENT = 200000;
const ELEMENT_TYPES = ['text', 'sticky', 'checklist', 'table', 'codeblock', 'node', 'shape', 'arrow', 'line', 'sticker', 'connector'];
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
    tool: ['pen', 'highlighter', 'eraser'].includes(st.tool) ? st.tool : 'pen',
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
    h: num(el.h, 0, BOARD_H, 120),
    text: raw(el.text, 5000),
    color: color(el.color, '#FFF3B0'),
    fontSize: num(el.fontSize, 8, 96, 18),
    items: (Array.isArray(el.items) ? el.items : []).slice(0, 100)
      .map((i) => ({ text: s(i && i.text, 500), done: !!(i && i.done) })),
    rows: (Array.isArray(el.rows) ? el.rows : []).slice(0, 50)
      .map((r) => (Array.isArray(r) ? r : []).slice(0, 20).map((c) => s(c, 500))),
    shape: s(el.shape, 32),
    fromId: s(el.fromId, 64),
    toId: s(el.toId, 64),
    lang: s(el.lang, 32),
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

const loadUser = async (email) => (email ? loadJson(userPath(email)) : null);
const saveUser = (u) => saveJson(userPath(u.email), u);
const loadRoom = (code) => loadJson(roomPath(code));
const saveRoom = (room) => saveJson(roomPath(room.code), room);
const loadTeam = (id) => (id ? loadJson(teamPath(s(id, 64))) : null);
const saveTeam = (t) => saveJson(teamPath(t.id), t);

function publicUser(u) {
  if (!u) return null;
  return {
    email: u.email, name: u.name, color: u.color, picture: u.picture || null,
    google: !!(u.auth && u.auth.google), hasPassword: !!u.pw, createdAt: u.createdAt,
    rooms: Array.isArray(u.rooms) ? u.rooms : [],
    teams: Array.isArray(u.teams) ? u.teams : [],
  };
}
const roomMeta = (r) => ({
  code: r.code, name: r.name, ownerEmail: r.ownerEmail || null,
  visibility: r.visibility, teamId: r.teamId || null,
  createdAt: r.createdAt, updatedAt: r.updatedAt, version: r.version,
});
const teamView = (t, email) => ({
  ...t,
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
async function snapshotRoom(room, name, by) {
  const id = newId('snap');
  const meta = {
    id, name: s(name, 80) || 'Snapshot', at: now(), by: s(by, 120),
    counts: { strokes: room.strokes.length, elements: room.elements.length, codeDocs: room.codeDocs.length },
  };
  await saveJson(snapPath(room.code, id), {
    id, name: meta.name, at: meta.at, by: meta.by,
    room: { strokes: room.strokes, elements: room.elements, codeDocs: room.codeDocs },
  });
  const index = (await loadJson(snapIndexPath(room.code))) || [];
  index.unshift(meta);
  const overflow = index.splice(MAX_SNAPSHOTS);
  for (const old of overflow) await deleteJson(snapPath(room.code, old.id));
  await saveJson(snapIndexPath(room.code), index);
  return meta;
}
const roomPayload = (room, access) => ({
  room: roomMeta(room),
  board: { strokes: room.strokes, elements: room.elements, codeDocs: room.codeDocs },
  role: access.role, canEdit: access.canEdit, canView: access.canView, version: room.version,
});

// ---- actions ----
const actions = {
  async health() {
    return { storage: storageMode(), version: 1, google: hasGoogle() ? 'configured' : 'pending-keys', otp: 'not-used' };
  },
  async 'auth-config'() {
    return { google: hasGoogle(), password: true, guest: true };
  },

  // -- auth --
  async signup(ctx) {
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
    const { body, user } = ctx;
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
  async joinRoom(ctx) {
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
    const room = await requireRoom(ctx.body.code);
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
    ]);
    if (ctx.user && Array.isArray(ctx.user.rooms) && ctx.user.rooms.includes(room.code)) {
      ctx.user.rooms = ctx.user.rooms.filter((c) => c !== room.code);
      await saveUser(ctx.user);
    }
    return {};
  },
  async duplicateRoom(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const copy = await newRoom({
      name: `${room.name} copy`, visibility: 'open', teamId: null,
      ownerEmail: ctx.user ? ctx.user.email : null,
      board: sanitizeBoard(room),
    });
    await rememberRoom(ctx.user, copy.code);
    const access = await resolveAccess(copy, ctx.email);
    return { room: roomMeta(copy), role: access.role, canEdit: access.canEdit, canView: access.canView };
  },
  async exportRoom(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const chat = (await loadJson(chatPath(room.code))) || { messages: [] };
    return {
      backup: {
        app: 'ONESKETCH', version: 1, exportedAt: now(), name: room.name,
        strokes: room.strokes, elements: room.elements, codeDocs: room.codeDocs,
        messages: Array.isArray(chat.messages) ? chat.messages : [],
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
    if (messages.length) await saveJson(chatPath(room.code), { messages });
    await rememberRoom(ctx.user, room.code);
    const access = await resolveAccess(room, ctx.email);
    return { room: roomMeta(room), role: access.role, canEdit: access.canEdit, canView: access.canView };
  },

  // -- board --
  async addStroke(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const stroke = sanitizeStroke(ctx.body.stroke);
    if (!stroke) fail(400, 'Invalid stroke');
    if (room.strokes.length >= MAX_STROKES) fail(409, 'Stroke limit reached for this room');
    room.strokes.push(stroke);
    touchBoard(room);
    await saveRoom(room);
    return { version: room.version };
  },
  async undoStroke(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    let removedId = null;
    for (let i = room.strokes.length - 1; i >= 0; i--) {
      if (room.strokes[i].clientId === clientId) {
        removedId = room.strokes[i].id;
        room.strokes.splice(i, 1);
        break;
      }
    }
    if (removedId) { touchBoard(room); await saveRoom(room); }
    return { version: room.version, removedId };
  },
  async clearBoard(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    await snapshotRoom(room, 'Before clear', ctx.user?.name || ctx.body.by || '');
    room.strokes = [];
    room.elements = []; // codeDocs are kept
    touchBoard(room);
    await saveRoom(room);
    return { version: room.version };
  },
  async upsertElement(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const element = sanitizeElement(ctx.body.element);
    if (!element) fail(400, 'Invalid element');
    const idx = room.elements.findIndex((e) => e.id === element.id);
    if (idx >= 0) room.elements[idx] = element;
    else {
      if (room.elements.length >= MAX_ELEMENTS) fail(409, 'Element limit reached for this room');
      room.elements.push(element);
    }
    touchBoard(room);
    await saveRoom(room);
    return { version: room.version };
  },
  async deleteElement(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const id = s(ctx.body.id, 64);
    if (!id) fail(400, 'Element id required');
    room.elements = room.elements.filter(
      (e) => e.id !== id && !(e.type === 'connector' && (e.fromId === id || e.toId === id)),
    );
    touchBoard(room);
    await saveRoom(room);
    return { version: room.version };
  },
  async bulkElements(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const incoming = (Array.isArray(ctx.body.elements) ? ctx.body.elements : [])
      .map(sanitizeElement).filter(Boolean);
    const roomLeft = Math.max(0, MAX_ELEMENTS - room.elements.length);
    const added = incoming.slice(0, roomLeft);
    room.elements.push(...added);
    touchBoard(room);
    await saveRoom(room);
    return { version: room.version, added: added.length };
  },

  // -- presence --
  async heartbeat(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    const data = (await loadJson(presencePath(room.code))) || { peers: {} };
    data.peers = data.peers && typeof data.peers === 'object' ? data.peers : {};
    const t = now();
    for (const [id, p] of Object.entries(data.peers)) {
      if (!p || t - (Number(p.at) || 0) > 30000) delete data.peers[id];
    }
    data.peers[clientId] = {
      clientId, name: s(ctx.body.name, 60) || 'Guest', color: color(ctx.body.color),
      x: num(ctx.body.x, 0, BOARD_W, 0), y: num(ctx.body.y, 0, BOARD_H, 0), at: t,
      voice: !!ctx.body.voice, muted: !!ctx.body.muted, speaking: !!ctx.body.speaking,
      codeDocId: s(ctx.body.codeDocId, 64) || null, email: ctx.email || null,
    };
    await saveJson(presencePath(room.code), data);
    return { peers: activePeers(data) };
  },
  async getPresence(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const data = (await loadJson(presencePath(room.code))) || { peers: {} };
    return { peers: activePeers(data) };
  },

  // -- chat --
  async sendMessage(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const text = s(ctx.body.text, MAX_MSG_TEXT);
    if (!text) fail(400, 'Message text required');
    const chat = (await loadJson(chatPath(room.code))) || { messages: [] };
    chat.messages = Array.isArray(chat.messages) ? chat.messages : [];
    const lastAt = chat.messages.length ? Number(chat.messages[chat.messages.length - 1].at) || 0 : 0;
    const message = {
      id: newId('msg'), name: s(ctx.body.name, 60) || ctx.user?.name || 'Guest',
      color: color(ctx.body.color, ctx.user?.color), text,
      at: Math.max(now(), lastAt + 1), clientId: s(ctx.body.clientId, 64),
    };
    chat.messages.push(message);
    chat.messages = chat.messages.slice(-MAX_MESSAGES);
    await saveJson(chatPath(room.code), chat);
    return { message };
  },
  async getChat(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const chat = (await loadJson(chatPath(room.code))) || { messages: [] };
    const messages = Array.isArray(chat.messages) ? chat.messages : [];
    const after = Number(ctx.body.after);
    return { messages: Number.isFinite(after) && ctx.body.after != null
      ? messages.filter((m) => Number(m.at) > after)
      : messages.slice(-100) };
  },

  // -- code docs --
  async codeCreate(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    if (room.codeDocs.length >= MAX_CODE_DOCS) fail(409, 'Code doc limit reached for this room');
    const doc = sanitizeCodeDoc(
      { name: ctx.body.name, lang: ctx.body.lang, content: ctx.body.content },
      ctx.user?.name || ctx.body.by || '',
    );
    doc.id = newId('doc');
    doc.updatedAt = now();
    room.codeDocs.push(doc);
    touchBoard(room);
    await saveRoom(room);
    return { doc, version: room.version };
  },
  async codeSave(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const doc = room.codeDocs.find((d) => d.id === s(ctx.body.id, 64));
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
    touchBoard(room);
    await saveRoom(room);
    return { doc, version: room.version, ...(conflict ? { conflict: true } : {}) };
  },
  async codeDelete(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const id = s(ctx.body.id, 64);
    room.codeDocs = room.codeDocs.filter((d) => d.id !== id);
    touchBoard(room);
    await saveRoom(room);
    return { version: room.version };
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
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'edit');
    const snap = await loadJson(snapPath(room.code, s(ctx.body.id, 64)));
    if (!snap || !snap.room) fail(404, 'Snapshot not found');
    await snapshotRoom(room, 'Before restore', ctx.user?.name || ctx.body.by || '');
    const board = sanitizeBoard(snap.room);
    room.strokes = board.strokes;
    room.elements = board.elements;
    room.codeDocs = board.codeDocs;
    touchBoard(room);
    await saveRoom(room);
    return { version: room.version };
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
      createdAt: now(),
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

  // -- voice signalling (WebRTC offer/answer/ICE relay via blob) --
  async voiceSignal(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const from = s(ctx.body.from, 64), to = s(ctx.body.to, 64), type = s(ctx.body.type, 64);
    if (!from || !to || !type) fail(400, 'from, to and type required');
    let payloadJson;
    try { payloadJson = JSON.stringify(ctx.body.payload ?? null); } catch { fail(400, 'Invalid payload'); }
    if (payloadJson.length > 20000) fail(400, 'Signal payload too large');
    const data = (await loadJson(signalsPath(room.code))) || { signals: [] };
    const t = now();
    const signals = (Array.isArray(data.signals) ? data.signals : [])
      .filter((sig) => t - (Number(sig.at) || 0) <= 60000);
    const lastAt = signals.length ? Number(signals[signals.length - 1].at) || 0 : 0;
    signals.push({
      id: newId('sig'), from, to, type,
      payload: ctx.body.payload ?? null, at: Math.max(t, lastAt + 1),
    });
    await saveJson(signalsPath(room.code), { signals: signals.slice(-500) });
    return {};
  },
  async voicePoll(ctx) {
    const { room } = await requireAccess(ctx.body.code, ctx.email, 'view');
    const clientId = s(ctx.body.clientId, 64);
    if (!clientId) fail(400, 'clientId required');
    const after = Number(ctx.body.after) || 0;
    const data = (await loadJson(signalsPath(room.code))) || { signals: [] };
    const t = now();
    const signals = (Array.isArray(data.signals) ? data.signals : [])
      .filter((sig) => sig.to === clientId && Number(sig.at) > after && t - (Number(sig.at) || 0) <= 60000);
    return { signals };
  },
};

function activePeers(data) {
  const t = now();
  const peers = data && data.peers && typeof data.peers === 'object' ? data.peers : {};
  return Object.values(peers)
    .filter((p) => p && t - (Number(p.at) || 0) < 8000)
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
    if (method === 'POST') body = (await readBody(req)) || {};
    const action = s(url.searchParams.get('action') || body.action, 64);
    if (action === 'google-start' || action === 'google-callback') {
      return await handleGoogle(req, res, action, url);
    }
    if (!action || !actions[action]) return json(res, 400, { ok: false, error: 'Unknown action' });
    if (method !== 'POST' && action !== 'health' && action !== 'me' && action !== 'auth-config') {
      return json(res, 405, { ok: false, error: 'Use POST for this action' });
    }
    // A session only counts if the account still exists (deleted accounts
    // with a stale cookie fall back to guest).
    const session = sessionEmail(req);
    const user = session ? await loadUser(session) : null;
    const ctx = {
      req, res, body,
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
      return json(res, e.status, { ok: false, error: e.message });
    }
    console.error('[onesketch] api error:', e);
    return json(res, 500, { ok: false, error: 'Server error' });
  }
}
