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
};

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const saved = await getJsonValue(SETTINGS_KEY);
      return res.status(200).json({
        success: true,
        settings: { ...DEFAULT_SETTINGS, ...(saved || {}) },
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

      if (action === 'save_settings') {
        const current = (await getJsonValue(SETTINGS_KEY)) || {};
        const next = {
          ...DEFAULT_SETTINGS,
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

      return res.status(400).json({ error: 'Unknown action' });
    } catch (err) {
      console.error('Admin POST error:', err);
      return res.status(500).json({ error: 'Admin action failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
