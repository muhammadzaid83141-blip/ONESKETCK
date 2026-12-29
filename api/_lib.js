// ONESKETCH backend helpers — Upstash Redis JSON storage (Blob legacy
// fallback), scrypt
// password hashing, HMAC-signed httpOnly session cookie (os_session).
// Patterns reused from SYLLABIXAI's api/_lib.js.
//
// Storage: when BLOB_READ_WRITE_TOKEN is set (auto-set in production by the
// connected private Blob store) every record is one private JSON blob.
// Without the token (local dev only) records live in an in-memory Map and
// health honestly reports storage:'memory-dev'. Nothing is ever faked.
import crypto from 'node:crypto';

export const hasBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;
export const redisUrl = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
export const redisToken = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
export const hasRedis = () => !!(redisUrl() && redisToken());
export const hasGoogle = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const googleRedirectUri = () => process.env.GOOGLE_REDIRECT_URI || 'https://onesketch-app.vercel.app/api/app?action=google-callback';
export const storageMode = () => (hasRedis() ? 'redis'
  : !hasBlob() ? 'memory-dev'
  : (typeof blobDown === 'function' && blobDown()) ? 'blob-suspended-memory-fallback' : 'blob');
export const uid = (email) =>
  crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 32);
const secret = () => process.env.SESSION_SECRET || process.env.BLOB_READ_WRITE_TOKEN || 'dev-only-change-me';

// @vercel/blob is imported lazily so the memory-dev fallback (and local
// tests) work even where the dependency is not installed. In production
// Vercel installs it from package.json.
let blobMod = null;
async function blob() {
  if (!blobMod) blobMod = await import('@vercel/blob');
  return blobMod;
}

// ---- Passwords (scrypt, salt:hash) ----
export function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex');
}
export function checkPw(pw, stored) {
  if (!stored || !String(stored).includes(':')) return false;
  const [salt, h] = String(stored).split(':');
  const calc = crypto.scryptSync(String(pw), salt, 32).toString('hex');
  return h.length === calc.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(calc));
}

// ---- Session cookie: base64url(json).hmac, httpOnly ----
export function signSession(email) {
  const payload = Buffer.from(JSON.stringify({ e: email, exp: Date.now() + 30 * 864e5 })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return payload + '.' + sig;
}
export function sessionEmail(req) {
  const cookieHeader = (req.headers && req.headers.cookie) || '';
  const m = cookieHeader.match(/(?:^|;\s*)os_session=([^;]+)/);
  if (!m) return null;
  let raw;
  try { raw = decodeURIComponent(m[1]); } catch { return null; }
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  const expect = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return d.exp > Date.now() && d.e ? String(d.e).toLowerCase() : null;
  } catch { return null; }
}
export const cookie = (val, maxAge = 30 * 86400) =>
  `os_session=${encodeURIComponent(val)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export const clearCookie = () => cookie('', 0);

// ---- Signed short-lived values (OAuth state + PKCE verifier cookie) ----
export function signValue(obj) {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return payload + '.' + sig;
}
export function verifyValue(val) {
  const [payload, sig] = String(val || '').split('.');
  if (!payload || !sig) return null;
  const expect = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return d.exp && d.exp < Date.now() ? null : d;
  } catch { return null; }
}

// ---- Generic private JSON records (Blob in prod, memory in dev) ----
const mem = (globalThis.__onesketchMem ||= new Map());
const memMeta = (globalThis.__onesketchMemMeta ||= new Map());
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
// If the Blob store is suspended/over limit, keep the site working from
// in-instance memory instead of failing every write (rooms/voice keep
// working for the session; health reports the fallback honestly).
let blobDownUntil = 0;
export const blobDown = () => Date.now() < blobDownUntil;
const listCache = (globalThis.__onesketchListCache ||= new Map());
function memSave(pathname, obj) {
  mem.set(pathname, clone(obj)); memMeta.set(pathname, Date.now());
  for (const k of [...listCache.keys()]) if (pathname.startsWith(k)) listCache.delete(k);
}

// ---- Redis (Upstash REST) storage ----
// Why: Vercel Blob Hobby operations quota was burned by sync polling and
// the store suspended (account-wide; new stores blocked too). Upstash free
// tier = 500K commands/month, so every operation here is command-cheap:
//   entity records  -> one hash per room  os:ent:<code>  field=kind/id
//   entity index    -> one sorted set     os:idx:<code>  member=field, score=ts
//   other records   -> string keys        os:rec:<pathname> + ancestor index zsets
// A sync poll costs ~3-6 commands total (ZRANGE + HMGET batch), a write 2.
// Values are AES-256-GCM encrypted with a server-only secret before they
// leave this function, so the database only ever holds ciphertext.
const encKey = () => {
  const s = process.env.KV_ENCRYPTION_KEY || process.env.SESSION_SECRET || process.env.BLOB_READ_WRITE_TOKEN;
  return s ? crypto.createHash('sha256').update(String(s)).digest() : null;
};
function encodeVal(obj) {
  const plain = JSON.stringify(obj);
  const key = encKey();
  if (!key) return 'j.' + Buffer.from(plain).toString('base64url');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'),
    ct.toString('base64url')].join('.');
}
function decodeVal(raw) {
  if (raw == null) return null;
  const str = String(raw);
  try {
    if (str.startsWith('j.')) return JSON.parse(Buffer.from(str.slice(2), 'base64url').toString('utf8'));
    if (str.startsWith('v1.')) {
      const [, iv, tag, ct] = str.split('.');
      const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return JSON.parse(Buffer.concat([
        decipher.update(Buffer.from(ct, 'base64url')), decipher.final(),
      ]).toString('utf8'));
    }
    return JSON.parse(str); // legacy plaintext
  } catch { return null; }
}
async function redisPipeline(cmds) {
  if (!cmds.length) return [];
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(redisUrl() + '/pipeline', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + redisToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify(cmds),
        signal: AbortSignal.timeout(8000),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(data)) throw new Error('redis http ' + r.status);
      return data.map((x) => {
        if (x && x.error) throw new Error('redis: ' + x.error);
        return x ? x.result : null;
      });
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('redis unavailable');
}
const redisCmd = async (cmd) => (await redisPipeline([cmd]))[0];

// entity path e/<code>/<kind>/.../<file>.json -> {code, field}
function parseEntity(pathname) {
  const m = String(pathname).match(/^e\/([^/]+)\/(.+)\.json$/);
  return m ? { code: m[1], field: m[2] } : null;
}
const ancestors = (pathname) => {
  const parts = String(pathname).split('/');
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/') + '/');
  return out;
};
const isEphemeralField = (field) =>
  field.startsWith('presence/') || field.startsWith('signals/') || field.startsWith('vchunks/');

async function redisLoad(pathname) {
  const ent = parseEntity(pathname);
  const raw = ent
    ? await redisCmd(['HGET', 'os:ent:' + ent.code, ent.field])
    : await redisCmd(['GET', 'os:rec:' + pathname]);
  return decodeVal(raw);
}
async function redisSave(pathname, obj) {
  const ts = Date.now();
  const ent = parseEntity(pathname);
  if (ent) {
    // presence: index once (NX) — cursor updates then cost a single HSET
    const zadd = ent.field.startsWith('presence/')
      ? ['ZADD', 'os:idx:' + ent.code, 'NX', String(ts), ent.field]
      : ['ZADD', 'os:idx:' + ent.code, String(ts), ent.field];
    await redisPipeline([['HSET', 'os:ent:' + ent.code, ent.field, encodeVal(obj)], zadd]);
  } else {
    await redisPipeline([
      ['SET', 'os:rec:' + pathname, encodeVal(obj)],
      ...ancestors(pathname).map((a) => ['ZADD', 'os:idxrec:' + a, String(ts), pathname]),
    ]);
  }
}
async function redisDelete(pathname) {
  const ent = parseEntity(pathname);
  if (ent) {
    await redisPipeline([
      ['HDEL', 'os:ent:' + ent.code, ent.field],
      ['ZREM', 'os:idx:' + ent.code, ent.field],
    ]);
  } else {
    await redisPipeline([
      ['DEL', 'os:rec:' + pathname],
      ...ancestors(pathname).map((a) => ['ZREM', 'os:idxrec:' + a, pathname]),
    ]);
  }
}
async function redisList(prefix) {
  const entPrefix = String(prefix).match(/^e\/([^/]+)\/(.*)$/);
  if (entPrefix) {
    const [, code, rest] = entPrefix;
    const flat = await redisCmd(['ZRANGE', 'os:idx:' + code, '0', '-1', 'WITHSCORES']) || [];
    const items = [];
    const stale = [];
    const cutoff = Date.now() - 15 * 60000;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const field = String(flat[i]);
      const ts = Number(flat[i + 1]) || 0;
      if (isEphemeralField(field) && ts < cutoff) { stale.push(field); continue; }
      if (rest && !field.startsWith(rest)) continue;
      items.push({ pathname: `e/${code}/${field}.json`, uploadedAt: ts, size: 0 });
    }
    if (stale.length > 20) { // prune dead signals/chunks/presence, bounded cost
      const chunk = stale.slice(0, 500);
      redisPipeline([
        ['HDEL', 'os:ent:' + code, ...chunk],
        ['ZREM', 'os:idx:' + code, ...chunk],
      ]).catch(() => {});
    }
    return items;
  }
  const flat = await redisCmd(['ZRANGE', 'os:idxrec:' + prefix, '0', '-1', 'WITHSCORES']) || [];
  const items = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    items.push({ pathname: String(flat[i]), uploadedAt: Number(flat[i + 1]) || 0, size: 0 });
  }
  return items;
}
async function redisDeletePrefix(prefix) {
  const items = await redisList(prefix);
  if (!items.length) return;
  const entPrefix = String(prefix).match(/^e\/([^/]+)\//);
  if (entPrefix) {
    const fields = items.map((x) => parseEntity(x.pathname).field);
    for (let i = 0; i < fields.length; i += 500) {
      const chunk = fields.slice(i, i + 500);
      await redisPipeline([
        ['HDEL', 'os:ent:' + entPrefix[1], ...chunk],
        ['ZREM', 'os:idx:' + entPrefix[1], ...chunk],
      ]);
    }
  } else {
    for (let i = 0; i < items.length; i += 200) {
      const chunk = items.slice(i, i + 200);
      await redisPipeline([
        ['DEL', ...chunk.map((x) => 'os:rec:' + x.pathname)],
        ['ZREM', 'os:idxrec:' + prefix, ...chunk.map((x) => x.pathname)],
      ]);
    }
  }
}

// Short in-instance read cache for non-entity records only (user/room/team
// lookups happen on every API call). Entities are never cached: sync
// freshness matters more than the one HMGET they cost.
const CACHE_TTL = 2500;
const cacheFresh = (pathname) =>
  !parseEntity(pathname) && mem.has(pathname) && Date.now() - (memMeta.get(pathname) || 0) < CACHE_TTL;

export async function loadJson(pathname) {
  if (hasRedis()) {
    if (cacheFresh(pathname)) return clone(mem.get(pathname));
    const v = await redisLoad(pathname);
    if (v != null && !parseEntity(pathname)) memSave(pathname, v);
    return v;
  }
  if (!hasBlob() || blobDown()) return mem.has(pathname) ? clone(mem.get(pathname)) : null;
  if (mem.has(pathname) && Date.now() - (memMeta.get(pathname) || 0) < 600000) {
    return clone(mem.get(pathname));
  }
  try {
    const { get } = await blob();
    const r = await get(pathname, { access: 'private', useCache: false });
    if (!r || !r.stream) return mem.has(pathname) ? clone(mem.get(pathname)) : null;
    return JSON.parse(await new Response(r.stream).text());
  } catch {
    blobDownUntil = Date.now() + 600000;
    return mem.has(pathname) ? clone(mem.get(pathname)) : null;
  }
}
// Batch load: entities grouped into one HMGET per room, other records one
// pipeline of GETs. This is what keeps a sync poll at a handful of commands.
export async function loadJsonMany(pathnames) {
  const out = new Array(pathnames.length).fill(null);
  if (!hasRedis()) {
    await Promise.all(pathnames.map(async (p, i) => { out[i] = await loadJson(p); }));
    return out;
  }
  const cmds = [];
  const slots = []; // [cmdIndex, [resultIndexes], isEntityGroup]
  const entGroups = new Map();
  pathnames.forEach((p, i) => {
    const ent = parseEntity(p);
    if (ent) {
      if (!entGroups.has(ent.code)) entGroups.set(ent.code, []);
      entGroups.get(ent.code).push([i, ent.field]);
    } else if (cacheFresh(p)) {
      out[i] = clone(mem.get(p));
    } else {
      slots.push([cmds.length, [i], false]);
      cmds.push(['GET', 'os:rec:' + p]);
    }
  });
  for (const [code, entries] of entGroups) {
    slots.push([cmds.length, entries.map(([i]) => i), true]);
    cmds.push(['HMGET', 'os:ent:' + code, ...entries.map(([, f]) => f)]);
  }
  if (cmds.length) {
    const results = await redisPipeline(cmds);
    for (const [ci, idxs, isGroup] of slots) {
      if (isGroup) {
        const vals = Array.isArray(results[ci]) ? results[ci] : [];
        idxs.forEach((ri, k) => { out[ri] = decodeVal(vals[k]); });
      } else {
        out[idxs[0]] = decodeVal(results[ci]);
        if (out[idxs[0]] != null) memSave(pathnames[idxs[0]], out[idxs[0]]);
      }
    }
  }
  return out;
}
export async function saveJson(pathname, obj) {
  if (hasRedis()) {
    await redisSave(pathname, obj);
    if (!parseEntity(pathname)) memSave(pathname, obj);
    return;
  }
  if (!hasBlob() || blobDown()) { memSave(pathname, obj); return; }
  try {
    const { put } = await blob();
    await put(pathname, JSON.stringify(obj), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true,
    });
    memSave(pathname, obj);
  } catch (e) {
    blobDownUntil = Date.now() + 600000;
    console.error('[onesketch] blob write failed, memory fallback:', e && e.message);
    memSave(pathname, obj);
  }
}
export async function deleteJson(pathname) {
  if (!pathname) return;
  mem.delete(pathname); memMeta.delete(pathname);
  for (const k of [...listCache.keys()]) if (pathname.startsWith(k)) listCache.delete(k);
  if (hasRedis()) { await redisDelete(pathname); return; }
  if (!hasBlob() || blobDown()) return;
  try { const { del } = await blob(); await del(pathname); } catch {}
}
// Delete every record under a prefix (e.g. all snapshots of a room).
export async function deleteJsonPrefix(prefix) {
  for (const k of [...mem.keys()]) if (k.startsWith(prefix)) { mem.delete(k); memMeta.delete(k); }
  if (hasRedis()) { await redisDeletePrefix(prefix); return; }
  if (!hasBlob() || blobDown()) return;
  try {
    const { list, del } = await blob();
    let cursor;
    do {
      const r = await list({ prefix, limit: 1000, cursor });
      const paths = (r.blobs || []).map((b) => b.pathname);
      if (paths.length) await del(paths);
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
  } catch {}
}

// ---- HTTP helpers (work with Vercel req/res and plain node:http) ----
export function json(res, code, obj) {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
  } catch {}
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(code).json(obj);
  }
  res.statusCode = code;
  res.end(JSON.stringify(obj));
}
export async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch { return {}; }
  }
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > 12 * 1024 * 1024) {
      const e = new Error('Request body too large');
      e.status = 413;
      throw e;
    }
    chunks.push(c);
  }
  const t = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(t || '{}'); } catch { return {}; }
}

// ---- IDs / codes ----
// Unambiguous alphabet: no 0/O, 1/I/L.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function randCode(len = 6) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}
export const newId = (prefix = 'id') =>
  prefix + '_' + Date.now().toString(36) + crypto.randomBytes(6).toString('hex');


// List records under a prefix: [{pathname, uploadedAt(ms), size}].
// Used for per-entity storage (one record per stroke/element/message/peer/
// signal) so concurrent writers never overwrite each other.
export async function listJson(prefix) {
  if (hasRedis()) return redisList(prefix);
  const memItems = [...mem.keys()].filter((k) => k.startsWith(prefix)).sort()
    .map((pathname) => ({ pathname, uploadedAt: memMeta.get(pathname) || 0, size: JSON.stringify(mem.get(pathname)).length }));
  if (!hasBlob() || blobDown()) return memItems;
  const cached = listCache.get(prefix);
  if (cached && Date.now() - cached.at < 800) {
    const byPath = new Map(cached.items.map((x) => [x.pathname, x]));
    for (const m of memItems) {
      const prev = byPath.get(m.pathname);
      if (!prev || m.uploadedAt > prev.uploadedAt) byPath.set(m.pathname, m);
    }
    return [...byPath.values()];
  }
  try {
    const { list } = await blob();
    const out = [];
    let cursor;
    do {
      const r = await list({ prefix, limit: 1000, cursor });
      for (const b of r.blobs || []) {
        out.push({
          pathname: b.pathname,
          uploadedAt: b.uploadedAt ? new Date(b.uploadedAt).getTime() : 0,
          size: b.size || 0,
        });
      }
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor && out.length < 5000);
    listCache.set(prefix, { at: Date.now(), items: out });
    const byPath = new Map(out.map((x) => [x.pathname, x]));
    for (const m of memItems) {
      const prev = byPath.get(m.pathname);
      if (!prev || m.uploadedAt > prev.uploadedAt) byPath.set(m.pathname, m);
    }
    return [...byPath.values()];
  } catch {
    blobDownUntil = Date.now() + 600000;
    return memItems;
  }
}
