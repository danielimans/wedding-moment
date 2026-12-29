import { del } from '@vercel/blob';
import {
  getJsonValue,
  setJsonValue,
  verifyPin,
  parseJsonBody,
} from './_store.js';

const SETTINGS_KEY = 'wedding_settings';

const DEFAULT_SETTINGS = {
  duitnowQrUrl: '',
  bankName: 'Maybank / DuitNow',
  accountName: 'Liyana & Daniel Iman',
  accountNumber: '',
  registryUrl: '',
  giftNote: 'Your presence is the greatest gift of all. If you wish to bless us with a digital Salam Kaut, you may scan the DuitNow QR below.',
  customSongs: [],
  ambientMusicUrl: 'https://archive.org/download/JhePlalist/A%20Thousand%20Years%20-%20Christina%20Perri.mp3',
  ambientMusicTitle: 'A Thousand Years - Christina Perri',
};

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const saved = await getJsonValue(SETTINGS_KEY);
      const merged = { ...DEFAULT_SETTINGS, ...(saved || {}) };
      if (!Array.isArray(merged.customSongs)) merged.customSongs = [];
      return res.status(200).json({
        success: true,
        settings: merged,
      });
    } catch (err) {
      console.warn('Settings GET error:', err.message);
      return res.status(200).json({ success: true, settings: DEFAULT_SETTINGS });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const { action } = body;

      if (!verifyPin(req)) {
        return res.status(401).json({ error: 'Invalid couple PIN' });
      }

      if (action === 'verify') {
        return res.status(200).json({ success: true });
      }

      const current = { ...DEFAULT_SETTINGS, ...((await getJsonValue(SETTINGS_KEY)) || {}) };
      if (!Array.isArray(current.customSongs)) current.customSongs = [];

      if (action === 'save_settings') {
        const next = {
          ...current,
          duitnowQrUrl: String(body.duitnowQrUrl ?? current.duitnowQrUrl ?? '').trim().slice(0, 600),
          bankName: String(body.bankName ?? current.bankName ?? '').trim().slice(0, 80),
          accountName: String(body.accountName ?? current.accountName ?? '').trim().slice(0, 100),
          accountNumber: String(body.accountNumber ?? current.accountNumber ?? '').trim().slice(0, 60),
          registryUrl: String(body.registryUrl ?? current.registryUrl ?? '').trim().slice(0, 400),
          giftNote: String(body.giftNote ?? current.giftNote ?? '').trim().slice(0, 300),
        };
        await setJsonValue(SETTINGS_KEY, next);
        return res.status(200).json({ success: true, settings: next });
      }

      if (action === 'add_song') {
        const title = String(body.title || '').trim().slice(0, 80);
        const category = String(body.category || 'Couple Picks').trim().slice(0, 40);
        const url = String(body.url || '').trim().slice(0, 600);
        if (!title || !url.startsWith('https://')) {
          return res.status(400).json({ error: 'Song title and valid https:// URL are required' });
        }
        const song = {
          id: 'song_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          title,
          category,
          url,
        };
        const next = {
          ...current,
          customSongs: [song, ...current.customSongs].slice(0, 30),
        };
        await setJsonValue(SETTINGS_KEY, next);
        return res.status(200).json({ success: true, settings: next, song });
      }

      if (action === 'delete_song') {
        const id = String(body.id || '');
        const target = current.customSongs.find((s) => s.id === id);
        const next = {
          ...current,
          customSongs: current.customSongs.filter((s) => s.id !== id),
        };
        await setJsonValue(SETTINGS_KEY, next);
        if (target && target.url && target.url.includes('blob.vercel-storage.com')) {
          try { await del(target.url); } catch { /* ignore */ }
        }
        return res.status(200).json({ success: true, settings: next });
      }

      if (action === 'save_ambient') {
        const next = {
          ...current,
          ambientMusicUrl: String(body.ambientMusicUrl ?? '').trim().slice(0, 600),
          ambientMusicTitle: String(body.ambientMusicTitle ?? '').trim().slice(0, 120),
        };
        await setJsonValue(SETTINGS_KEY, next);
        return res.status(200).json({ success: true, settings: next });
      }

      return res.status(400).json({ error: 'Unknown action' });
    } catch (err) {
      console.error('Admin POST error:', err);
      return res.status(500).json({ error: 'Admin action failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
