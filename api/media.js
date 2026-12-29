import { del } from '@vercel/blob';
import {
  hsetJson,
  hgetAllJson,
  hdelField,
  hincrBy,
  hgetAllNumbers,
  saddMember,
  sremMember,
  smembersSet,
  getLegacyList,
  verifyPin,
  parseJsonBody,
} from './_store.js';

const MEDIA_MAP_KEY = 'wedding_media_map';
const MEDIA_LIKES_KEY = 'wedding_media_likes';
const MEDIA_PINNED_KEY = 'wedding_media_pinned';
const MEDIA_DELETED_KEY = 'wedding_media_deleted';
const LEGACY_LIST_KEY = 'wedding_media_items';

async function loadAllMedia() {
  const [mapObj, legacyList, likesMap, pinnedSet, deletedSet] = await Promise.all([
    hgetAllJson(MEDIA_MAP_KEY),
    getLegacyList(LEGACY_LIST_KEY),
    hgetAllNumbers(MEDIA_LIKES_KEY),
    smembersSet(MEDIA_PINNED_KEY),
    smembersSet(MEDIA_DELETED_KEY),
  ]);

  const merged = new Map();

  // Include legacy list items first (backward compatibility)
  for (const item of legacyList) {
    if (item && item.id && !deletedSet.has(item.id)) {
      merged.set(item.id, item);
    }
  }

  // Hash map items override legacy entries
  for (const [id, item] of Object.entries(mapObj)) {
    if (item && !deletedSet.has(id)) {
      merged.set(id, item);
    }
  }

  const items = Array.from(merged.values()).map((item) => {
    const baseLikes = Number(item.likes || 0);
    const deltaLikes = Number(likesMap[item.id] || 0);
    return {
      ...item,
      likes: Math.max(0, baseLikes + deltaLikes),
      pinned: pinnedSet.has(item.id),
    };
  });

  // Sort: pinned first, then newest first
  items.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return (b.ts || 0) - (a.ts || 0);
  });

  return items;
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const items = await loadAllMedia();
      return res.status(200).json({ success: true, items });
    } catch (err) {
      console.warn('Error fetching media:', err.message);
      return res.status(200).json({ success: true, items: [] });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const { action } = body;

      // ── Register a newly client-uploaded media item ──
      if (action === 'create') {
        const {
          name,
          relation,
          caption,
          type,
          storageUrl,
          isStory,
          filter,
          songUrl,
          songTitle,
          songStart,
          frame,
          stickers,
          tag,
        } = body;

        if (!storageUrl || typeof storageUrl !== 'string' || !storageUrl.startsWith('https://')) {
          return res.status(400).json({ error: 'Valid storageUrl is required' });
        }

        const cleanStickers = Array.isArray(stickers)
          ? stickers.slice(0, 8).map((s) => ({
              text: String(s && s.text || '').trim().slice(0, 60),
              x: Math.min(92, Math.max(8, Number(s && s.x) || 50)),
              y: Math.min(88, Math.max(12, Number(s && s.y) || 50)),
              style: String(s && s.style || 'pill').slice(0, 20),
            })).filter((s) => s.text)
          : [];

        const newItem = {
          id: 'm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          name: String(name || 'Anonymous Guest').trim().slice(0, 50) || 'Anonymous Guest',
          relation: String(relation || 'Guest').trim().slice(0, 40) || 'Guest',
          caption: String(caption || '').trim().slice(0, 200),
          type: type === 'video' ? 'video' : 'image',
          storageUrl,
          ts: Date.now(),
          likes: 0,
          isStory: Boolean(isStory),
          filter: String(filter || '').slice(0, 160),
          songUrl: String(songUrl || '').slice(0, 400),
          songTitle: String(songTitle || '').slice(0, 120),
          songStart: Math.min(600, Math.max(0, Math.round(Number(songStart) || 0))),
          frame: String(frame || 'none').slice(0, 30),
          stickers: cleanStickers,
          tag: String(tag || '').slice(0, 50),
        };

        await hsetJson(MEDIA_MAP_KEY, newItem.id, newItem);
        return res.status(200).json({ success: true, item: newItem });
      }

      // ── Atomic like / unlike (no list deletion or race condition) ──
      if (action === 'like' || action === 'unlike') {
        const { id } = body;
        if (!id) return res.status(400).json({ error: 'Missing media id' });
        const delta = action === 'like' ? 1 : -1;
        await hincrBy(MEDIA_LIKES_KEY, id, delta);
        return res.status(200).json({ success: true });
      }

      // ── Couple-only: Pin / Unpin ──
      if (action === 'pin' || action === 'unpin') {
        if (!verifyPin(req)) return res.status(401).json({ error: 'Invalid couple PIN' });
        const { id } = body;
        if (!id) return res.status(400).json({ error: 'Missing media id' });
        if (action === 'pin') await saddMember(MEDIA_PINNED_KEY, id);
        else await sremMember(MEDIA_PINNED_KEY, id);
        return res.status(200).json({ success: true });
      }

      // ── Couple-only: Delete media item & blob ──
      if (action === 'delete') {
        if (!verifyPin(req)) return res.status(401).json({ error: 'Invalid couple PIN' });
        const { id, storageUrl } = body;
        if (!id) return res.status(400).json({ error: 'Missing media id' });

        await Promise.all([
          hdelField(MEDIA_MAP_KEY, id),
          sremMember(MEDIA_PINNED_KEY, id),
          saddMember(MEDIA_DELETED_KEY, id),
        ]);

        if (storageUrl && typeof storageUrl === 'string' && storageUrl.includes('blob.vercel-storage.com')) {
          try {
            await del(storageUrl);
          } catch (blobErr) {
            console.warn('Blob delete skipped:', blobErr.message);
          }
        }

        return res.status(200).json({ success: true });
      }

      return res.status(400).json({ error: 'Unknown action' });
    } catch (err) {
      console.error('Media POST error:', err);
      return res.status(500).json({ error: err.message || 'Media action failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
