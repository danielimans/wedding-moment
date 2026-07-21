import { kv } from '@vercel/kv';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const items = await kv.lrange('wedding_media_items', 0, -1);
      const parsed = (items || []).map(item => typeof item === 'string' ? JSON.parse(item) : item);
      return res.status(200).json({ success: true, items: parsed });
    } catch (err) {
      console.warn('KV Error fetching media:', err.message);
      return res.status(200).json({ success: true, items: [] });
    }
  }

  if (req.method === 'POST') {
    // Like media item endpoint
    try {
      const { id, action } = req.body || {};
      if (!id) return res.status(400).json({ error: 'Missing media id' });

      const items = await kv.lrange('wedding_media_items', 0, -1);
      let found = false;
      
      const updated = (items || []).map(raw => {
        const item = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (item.id === id) {
          found = true;
          item.likes = Math.max(0, (item.likes || 0) + (action === 'like' ? 1 : -1));
        }
        return item;
      });

      if (found) {
        await kv.del('wedding_media_items');
        if (updated.length > 0) {
          await kv.rpush('wedding_media_items', ...updated.map(i => JSON.stringify(i)));
        }
      }

      return res.status(200).json({ success: true });
    } catch (err) {
      console.error('Like error:', err);
      return res.status(500).json({ error: 'Failed to update like' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
