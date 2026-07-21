import { kv } from '@vercel/kv';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const messages = await kv.lrange('wedding_messages', 0, -1);
      const parsed = (messages || []).map(m => typeof m === 'string' ? JSON.parse(m) : m);
      return res.status(200).json({ success: true, messages: parsed });
    } catch (err) {
      console.warn('KV Error fetching messages:', err.message);
      return res.status(200).json({ success: true, messages: [] });
    }
  }

  if (req.method === 'POST') {
    try {
      const { name, relation, message } = req.body || {};
      if (!name || !message) {
        return res.status(400).json({ error: 'Name and message are required' });
      }

      const newMsg = {
        id: 'msg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        name,
        relation: relation || 'Guest',
        message,
        createdAt: Date.now()
      };

      try {
        await kv.lpush('wedding_messages', JSON.stringify(newMsg));
      } catch (e) {
        console.warn('KV store not configured yet:', e.message);
      }

      return res.status(200).json({ success: true, message: newMsg });
    } catch (err) {
      console.error('Message post error:', err);
      return res.status(500).json({ error: 'Failed to post message' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
