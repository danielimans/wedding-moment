import { Redis } from '@upstash/redis';
import { put, list, del } from '@vercel/blob';
import crypto from 'crypto';

// ─────────────────────────────────────────────
// Shared Storage & Auth Helper
// Tier 1: Upstash Redis / Vercel KV (if reachable)
// Tier 2: Persistent Vercel Blob JSON Store (automatic fallback when KV is uninstalled!)
// Tier 3: In-Memory fallback (offline local dev without tokens)
// ─────────────────────────────────────────────

let _redis = null;
let _redisChecked = false;
let _redisUnavailable = false;

const BLOB_DB_PREFIX = 'wedding-db';

const memStore = {
  hashes: new Map(),
  sets: new Map(),
  values: new Map(),
};

function hasBlobStore() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export function getRedis() {
  if (_redisUnavailable) return null;
  if (_redisChecked) return _redis;
  _redisChecked = true;

  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (url && token) {
    _redis = new Redis({ url, token });
  }
  return _redis;
}

async function tryRedis(fn) {
  const redis = getRedis();
  if (!redis) return { ok: false, value: null };
  try {
    const value = await fn(redis);
    return { ok: true, value };
  } catch (err) {
    // Mark Redis unavailable for this warm instance so subsequent ops don't stall on dead KV
    _redisUnavailable = true;
    console.warn('Redis unavailable, falling back to Vercel Blob JSON store:', err.message);
    return { ok: false, value: null };
  }
}

export function safeParse(val) {
  if (val == null) return null;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return null;
  }
}

function encodeSegment(str) {
  return encodeURIComponent(String(str || '').trim());
}

async function fetchBlobJson(blob) {
  const v = blob.uploadedAt ? new Date(blob.uploadedAt).getTime() : Date.now();
  const res = await fetch(`${blob.url}?v=${v}`, { cache: 'no-store' });
  if (!res.ok) return null;
  return safeParse(await res.text());
}

async function listAllBlobs(prefix) {
  const all = [];
  let cursor = undefined;
  do {
    const page = await list({ prefix, limit: 1000, cursor });
    if (page && Array.isArray(page.blobs)) {
      all.push(...page.blobs);
    }
    cursor = page && page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return all;
}

async function putBlobJson(pathname, data) {
  await put(pathname, JSON.stringify(data), {
    access: 'public',
    addRandomSuffix: false,
    contentType: 'application/json',
    cacheControlMaxAge: 0,
  });
}

async function deleteBlobsByPrefix(prefix) {
  const blobs = await listAllBlobs(prefix);
  if (blobs.length > 0) {
    await del(blobs.map((b) => b.url));
  }
}

/* ── Hash JSON Operations (Media, Messages, RSVPs) ── */
export async function hsetJson(key, field, obj) {
  const r = await tryRedis((redis) => redis.hset(key, { [field]: JSON.stringify(obj) }));
  if (r.ok) return;

  if (hasBlobStore()) {
    await putBlobJson(`${BLOB_DB_PREFIX}/${encodeSegment(key)}/${encodeSegment(field)}.json`, obj);
    return;
  }

  if (!memStore.hashes.has(key)) memStore.hashes.set(key, new Map());
  memStore.hashes.get(key).set(field, obj);
}

export async function hgetAllJson(key) {
  const r = await tryRedis((redis) => redis.hgetall(key));
  if (r.ok) {
    const raw = r.value;
    if (!raw) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = safeParse(v);
    }
    return out;
  }

  if (hasBlobStore()) {
    const prefix = `${BLOB_DB_PREFIX}/${encodeSegment(key)}/`;
    const blobs = await listAllBlobs(prefix);
    const out = {};
    await Promise.all(
      blobs.map(async (blob) => {
        if (!blob.pathname.endsWith('.json')) return;
        const rawName = blob.pathname.slice(prefix.length, -5);
        const field = decodeURIComponent(rawName);
        const parsed = await fetchBlobJson(blob);
        if (parsed != null) out[field] = parsed;
      })
    );
    return out;
  }

  const map = memStore.hashes.get(key);
  if (!map) return {};
  return Object.fromEntries(map.entries());
}

export async function hdelField(key, field) {
  const r = await tryRedis((redis) => redis.hdel(key, field));
  if (r.ok) return;

  if (hasBlobStore()) {
    await deleteBlobsByPrefix(`${BLOB_DB_PREFIX}/${encodeSegment(key)}/${encodeSegment(field)}.json`);
    return;
  }

  const map = memStore.hashes.get(key);
  if (map) map.delete(field);
}

/* ── Numeric Counter Hash (Likes) ── */
export async function hincrBy(key, field, delta) {
  const r = await tryRedis(async (redis) => {
    const next = await redis.hincrby(key, field, delta);
    if (next < 0) {
      await redis.hset(key, { [field]: 0 });
      return 0;
    }
    return next;
  });
  if (r.ok) return r.value;

  if (hasBlobStore()) {
    const pathname = `${BLOB_DB_PREFIX}/${encodeSegment(key)}/${encodeSegment(field)}.json`;
    const existing = await listAllBlobs(pathname);
    let cur = 0;
    if (existing.length > 0) {
      const val = await fetchBlobJson(existing[0]);
      cur = Number(val && typeof val === 'object' ? val.count : val) || 0;
    }
    const next = Math.max(0, cur + delta);
    await putBlobJson(pathname, { count: next });
    return next;
  }

  if (!memStore.hashes.has(key)) memStore.hashes.set(key, new Map());
  const map = memStore.hashes.get(key);
  const cur = Number(map.get(field) || 0);
  const next = Math.max(0, cur + delta);
  map.set(field, next);
  return next;
}

export async function hgetAllNumbers(key) {
  const r = await tryRedis((redis) => redis.hgetall(key));
  if (r.ok) {
    const raw = r.value;
    if (!raw) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = Number(v) || 0;
    }
    return out;
  }

  if (hasBlobStore()) {
    const prefix = `${BLOB_DB_PREFIX}/${encodeSegment(key)}/`;
    const blobs = await listAllBlobs(prefix);
    const out = {};
    await Promise.all(
      blobs.map(async (blob) => {
        if (!blob.pathname.endsWith('.json')) return;
        const field = decodeURIComponent(blob.pathname.slice(prefix.length, -5));
        const val = await fetchBlobJson(blob);
        out[field] = Number(val && typeof val === 'object' ? val.count : val) || 0;
      })
    );
    return out;
  }

  const map = memStore.hashes.get(key);
  if (!map) return {};
  const out = {};
  for (const [k, v] of map.entries()) out[k] = Number(v) || 0;
  return out;
}

/* ── Set Operations (Pinned & Deleted IDs) ── */
export async function saddMember(key, member) {
  const r = await tryRedis((redis) => redis.sadd(key, member));
  if (r.ok) return;

  if (hasBlobStore()) {
    await putBlobJson(`${BLOB_DB_PREFIX}/${encodeSegment(key)}/${encodeSegment(member)}.json`, { m: 1 });
    return;
  }

  if (!memStore.sets.has(key)) memStore.sets.set(key, new Set());
  memStore.sets.get(key).add(member);
}

export async function sremMember(key, member) {
  const r = await tryRedis((redis) => redis.srem(key, member));
  if (r.ok) return;

  if (hasBlobStore()) {
    await deleteBlobsByPrefix(`${BLOB_DB_PREFIX}/${encodeSegment(key)}/${encodeSegment(member)}.json`);
    return;
  }

  const set = memStore.sets.get(key);
  if (set) set.delete(member);
}

export async function smembersSet(key) {
  const r = await tryRedis((redis) => redis.smembers(key));
  if (r.ok) return new Set(r.value || []);

  if (hasBlobStore()) {
    const prefix = `${BLOB_DB_PREFIX}/${encodeSegment(key)}/`;
    const blobs = await listAllBlobs(prefix);
    const set = new Set();
    for (const blob of blobs) {
      if (!blob.pathname.endsWith('.json')) continue;
      set.add(decodeURIComponent(blob.pathname.slice(prefix.length, -5)));
    }
    return set;
  }

  return new Set(memStore.sets.get(key) || []);
}

export async function getLegacyList(key) {
  const r = await tryRedis((redis) => redis.lrange(key, 0, -1));
  if (r.ok) return (r.value || []).map(safeParse).filter(Boolean);
  return [];
}

/* ── Single JSON Value (Couple Settings) ── */
export async function getJsonValue(key) {
  const r = await tryRedis((redis) => redis.get(key));
  if (r.ok) return safeParse(r.value);

  if (hasBlobStore()) {
    const pathname = `${BLOB_DB_PREFIX}/kv/${encodeSegment(key)}.json`;
    const blobs = await listAllBlobs(pathname);
    if (blobs.length === 0) return null;
    return fetchBlobJson(blobs[0]);
  }

  return memStore.values.get(key) || null;
}

export async function setJsonValue(key, obj) {
  const r = await tryRedis((redis) => redis.set(key, JSON.stringify(obj)));
  if (r.ok) return;

  if (hasBlobStore()) {
    await putBlobJson(`${BLOB_DB_PREFIX}/kv/${encodeSegment(key)}.json`, obj);
    return;
  }

  memStore.values.set(key, obj);
}

/* ── Couple PIN Auth ── */
export function getCouplePin() {
  return (process.env.COUPLE_PIN || '030629').trim();
}

export function verifyPin(req) {
  const provided = String(
    req.headers['x-couple-pin'] ||
    (req.body && req.body.pin) ||
    (req.query && req.query.pin) ||
    ''
  ).trim();
  const expected = getCouplePin();
  if (!provided || provided.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  } catch {
    return false;
  }
}

export async function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}
