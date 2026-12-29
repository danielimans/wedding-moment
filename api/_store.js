import { Redis } from '@upstash/redis';
import crypto from 'crypto';

// ─────────────────────────────────────────────
// Shared Storage & Auth Helper (Upstash Redis + Legacy KV Env Support)
// ─────────────────────────────────────────────

let _redis = null;
let _redisChecked = false;

// In-memory fallback for local dev when Redis env vars are not yet configured
const memStore = {
  hashes: new Map(),
  sets: new Map(),
  values: new Map(),
};

export function getRedis() {
  if (_redisChecked) return _redis;
  _redisChecked = true;

  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (url && token) {
    _redis = new Redis({ url, token });
  }
  return _redis;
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

export async function hsetJson(key, field, obj) {
  const redis = getRedis();
  if (redis) {
    await redis.hset(key, { [field]: JSON.stringify(obj) });
    return;
  }
  if (!memStore.hashes.has(key)) memStore.hashes.set(key, new Map());
  memStore.hashes.get(key).set(field, obj);
}

export async function hgetAllJson(key) {
  const redis = getRedis();
  if (redis) {
    const raw = await redis.hgetall(key);
    if (!raw) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = safeParse(v);
    }
    return out;
  }
  const map = memStore.hashes.get(key);
  if (!map) return {};
  return Object.fromEntries(map.entries());
}

export async function hdelField(key, field) {
  const redis = getRedis();
  if (redis) {
    await redis.hdel(key, field);
    return;
  }
  const map = memStore.hashes.get(key);
  if (map) map.delete(field);
}

export async function hincrBy(key, field, delta) {
  const redis = getRedis();
  if (redis) {
    const next = await redis.hincrby(key, field, delta);
    if (next < 0) {
      await redis.hset(key, { [field]: 0 });
      return 0;
    }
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
  const redis = getRedis();
  if (redis) {
    const raw = await redis.hgetall(key);
    if (!raw) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = Number(v) || 0;
    }
    return out;
  }
  const map = memStore.hashes.get(key);
  if (!map) return {};
  const out = {};
  for (const [k, v] of map.entries()) out[k] = Number(v) || 0;
  return out;
}

export async function saddMember(key, member) {
  const redis = getRedis();
  if (redis) {
    await redis.sadd(key, member);
    return;
  }
  if (!memStore.sets.has(key)) memStore.sets.set(key, new Set());
  memStore.sets.get(key).add(member);
}

export async function sremMember(key, member) {
  const redis = getRedis();
  if (redis) {
    await redis.srem(key, member);
    return;
  }
  const set = memStore.sets.get(key);
  if (set) set.delete(member);
}

export async function smembersSet(key) {
  const redis = getRedis();
  if (redis) {
    const list = await redis.smembers(key);
    return new Set(list || []);
  }
  return new Set(memStore.sets.get(key) || []);
}

export async function getLegacyList(key) {
  const redis = getRedis();
  if (!redis) return [];
  try {
    const items = await redis.lrange(key, 0, -1);
    return (items || []).map(safeParse).filter(Boolean);
  } catch {
    return [];
  }
}

export async function getJsonValue(key) {
  const redis = getRedis();
  if (redis) {
    const raw = await redis.get(key);
    return safeParse(raw);
  }
  return memStore.values.get(key) || null;
}

export async function setJsonValue(key, obj) {
  const redis = getRedis();
  if (redis) {
    await redis.set(key, JSON.stringify(obj));
    return;
  }
  memStore.values.set(key, obj);
}

export function getCouplePin() {
  // Default PIN is the wedding date (03 June 2029 -> 030629).
  // Override in Vercel Environment Variables via COUPLE_PIN.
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
