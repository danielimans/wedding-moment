import { del } from '@vercel/blob';
import {
  hsetJson,
  hgetAllJson,
  hdelField,
  saddMember,
  sremMember,
  smembersSet,
  getLegacyList,
  verifyPin,
  parseJsonBody,
} from './_store.js';

const MSG_MAP_KEY = 'wedding_messages_map';
const MSG_PINNED_KEY = 'wedding_messages_pinned';
const MSG_DELETED_KEY = 'wedding_messages_deleted';
const LEGACY_MSG_KEY = 'wedding_messages';

async function loadAllMessages() {
  const [mapObj, legacyList, pinnedSet, deletedSet] = await Promise.all([
    hgetAllJson(MSG_MAP_KEY),
    getLegacyList(LEGACY_MSG_KEY),
    smembersSet(MSG_PINNED_KEY),
    smembersSet(MSG_DELETED_KEY),
  ]);

  const merged = new Map();
  for (const m of legacyList) {
    if (m && m.id && !deletedSet.has(m.id)) merged.set(m.id, m);
  }
  for (const [id, m] of Object.entries(mapObj)) {
    if (m && !deletedSet.has(id)) merged.set(id, m);
  }

  const messages = Array.from(merged.values()).map((m) => ({
    ...m,
    pinned: pinnedSet.has(m.id),
  }));

  messages.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return (b.createdAt || b.ts || 0) - (a.createdAt || a.ts || 0);
  });

  return messages;
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const messages = await loadAllMessages();
      return res.status(200).json({ success: true, messages });
    } catch (err) {
      console.warn('Error fetching messages:', err.message);
      return res.status(200).json({ success: true, messages: [] });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const { action } = body;

      // ── Couple-only: Pin / Unpin wish ──
      if (action === 'pin' || action === 'unpin') {
        if (!verifyPin(req)) return res.status(401).json({ error: 'Invalid couple PIN' });
        const { id } = body;
        if (!id) return res.status(400).json({ error: 'Missing message id' });
        if (action === 'pin') await saddMember(MSG_PINNED_KEY, id);
        else await sremMember(MSG_PINNED_KEY, id);
        return res.status(200).json({ success: true });
      }

      // ── Couple-only: Delete wish (and optional voice audio blob) ──
      if (action === 'delete') {
        if (!verifyPin(req)) return res.status(401).json({ error: 'Invalid couple PIN' });
        const { id, audioUrl } = body;
        if (!id) return res.status(400).json({ error: 'Missing message id' });

        await Promise.all([
          hdelField(MSG_MAP_KEY, id),
          sremMember(MSG_PINNED_KEY, id),
          saddMember(MSG_DELETED_KEY, id),
        ]);

        if (audioUrl && typeof audioUrl === 'string' && audioUrl.includes('blob.vercel-storage.com')) {
          try {
            await del(audioUrl);
          } catch (blobErr) {
            console.warn('Voice blob delete skipped:', blobErr.message);
          }
        }

        return res.status(200).json({ success: true });
      }

      // ── Create new wish (text, voice note, or both) ──
      const name = String(body.name || '').trim().slice(0, 50);
      const relation = String(body.relation || 'Guest').trim().slice(0, 40);
      const message = String(body.message || '').trim().slice(0, 500);
      const audioUrl =
        body.audioUrl && typeof body.audioUrl === 'string' && body.audioUrl.startsWith('https://')
          ? body.audioUrl
          : '';
      const audioDuration = Math.min(60, Math.max(0, Number(body.audioDuration) || 0));

      if (!name) {
        return res.status(400).json({ error: 'Your name is required' });
      }
      if (!message && !audioUrl) {
        return res.status(400).json({ error: 'Please write a message or record a voice wish' });
      }

      const newMsg = {
        id: 'msg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        name,
        relation: relation || 'Guest',
        message,
        audioUrl,
        audioDuration,
        createdAt: Date.now(),
      };

      await hsetJson(MSG_MAP_KEY, newMsg.id, newMsg);
      return res.status(200).json({ success: true, message: newMsg });
    } catch (err) {
      console.error('Message post error:', err);
      return res.status(500).json({ error: err.message || 'Failed to post message' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
