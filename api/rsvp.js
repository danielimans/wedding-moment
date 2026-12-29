import {
  hsetJson,
  hgetAllJson,
  hdelField,
  verifyPin,
  parseJsonBody,
} from './_store.js';

const RSVP_MAP_KEY = 'wedding_rsvps_map';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    if (!verifyPin(req)) {
      return res.status(401).json({ error: 'Invalid couple PIN' });
    }
    try {
      const mapObj = await hgetAllJson(RSVP_MAP_KEY);
      const rsvps = Object.values(mapObj)
        .filter(Boolean)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      let attendingCount = 0;
      let totalPax = 0;
      let declinedCount = 0;

      for (const r of rsvps) {
        if (r.attending === 'yes') {
          attendingCount++;
          totalPax += Math.max(1, Number(r.pax) || 1);
        } else {
          declinedCount++;
        }
      }

      return res.status(200).json({
        success: true,
        rsvps,
        summary: {
          totalResponses: rsvps.length,
          attendingCount,
          totalPax,
          declinedCount,
        },
      });
    } catch (err) {
      console.error('RSVP GET error:', err);
      return res.status(500).json({ error: 'Failed to load RSVPs' });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);

      if (body.action === 'delete') {
        if (!verifyPin(req)) return res.status(401).json({ error: 'Invalid couple PIN' });
        if (!body.id) return res.status(400).json({ error: 'Missing RSVP id' });
        await hdelField(RSVP_MAP_KEY, body.id);
        return res.status(200).json({ success: true });
      }

      const name = String(body.name || '').trim().slice(0, 60);
      const attending = body.attending === 'no' ? 'no' : 'yes';
      const pax = attending === 'yes' ? Math.min(12, Math.max(1, Number(body.pax) || 1)) : 0;
      const relation = String(body.relation || 'Guest').trim().slice(0, 40);
      const dietary = String(body.dietary || '').trim().slice(0, 120);
      const note = String(body.note || '').trim().slice(0, 240);

      if (!name) {
        return res.status(400).json({ error: 'Please enter your name' });
      }

      const entry = {
        id: 'rsvp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        name,
        attending,
        pax,
        relation,
        dietary,
        note,
        createdAt: Date.now(),
      };

      await hsetJson(RSVP_MAP_KEY, entry.id, entry);
      return res.status(200).json({ success: true, rsvp: entry });
    } catch (err) {
      console.error('RSVP POST error:', err);
      return res.status(500).json({ error: 'Failed to save RSVP' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
