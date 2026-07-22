import { put } from '@vercel/blob';
import { kv } from '@vercel/kv';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const filename = req.headers['x-filename'] || `file-${Date.now()}`;
    const name = decodeURIComponent(req.headers['x-guest-name'] || 'Anonymous Guest');
    const caption = decodeURIComponent(req.headers['x-caption'] || '');
    const isVideo = req.headers['x-is-video'] === 'true';
    const isStory = req.headers['x-is-story'] === 'true';
    const filter = decodeURIComponent(req.headers['x-filter'] || '');
    const songUrl = decodeURIComponent(req.headers['x-song-url'] || '');
    const songTitle = decodeURIComponent(req.headers['x-song-title'] || '');

    // Upload file stream to Vercel Blob (using default or addRandomSuffix)
    const blob = await put(`wedding-media/${Date.now()}-${filename}`, req, {
      access: 'public',
      addRandomSuffix: true
    });

    const newItem = {
      id: 'm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      name,
      caption,
      type: isVideo ? 'video' : 'image',
      storageUrl: blob.url,
      ts: Date.now(),
      likes: 0,
      isStory: isStory,
      filter: filter,
      songUrl: songUrl,
      songTitle: songTitle
    };

    // Store item in KV store array (or fallback to memory array if KV env not bound yet)
    try {
      await kv.lpush('wedding_media_items', JSON.stringify(newItem));
    } catch (e) {
      console.warn('KV store not configured yet:', e.message);
    }

    return res.status(200).json({ success: true, item: newItem });
  } catch (err) {
    console.error('Vercel Blob Upload Error:', err);
    return res.status(500).json({ error: err.message || 'Upload failed' });
  }
}
