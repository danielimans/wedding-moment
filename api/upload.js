import { put } from '@vercel/blob';
import crypto from 'crypto';
import { hsetJson, parseJsonBody, verifyPin } from './_store.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const ALLOWED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/aac',
];

// Self-contained Vercel Blob client-token signer (matches @vercel/blob@0.27.x byte-for-byte
// without importing the '@vercel/blob/client' subpath that Vercel's CJS file tracer drops).
function signBlobPayload(payload, token) {
  return crypto.createHmac('sha256', token).update(payload).digest('hex');
}

function generateBlobClientToken(readWriteToken, options) {
  const [, , , storeId = null] = String(readWriteToken || '').split('_');
  if (!storeId) {
    throw new Error('Invalid or missing BLOB_READ_WRITE_TOKEN');
  }
  const validUntil = options.validUntil || Date.now() + 60 * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({
      ...options,
      validUntil,
    })
  ).toString('base64');
  const securedKey = signBlobPayload(payload, readWriteToken);
  return `vercel_blob_client_${storeId}_${Buffer.from(`${securedKey}.${payload}`).toString('base64')}`;
}

function verifyBlobCallbackSignature(token, signature, rawBody) {
  if (!signature || !token) return false;
  const digest = crypto.createHmac('sha256', token).update(rawBody).digest('hex');
  const a = Buffer.from(digest);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const contentType = (req.headers['content-type'] || '').toLowerCase();

  // ── Path 1: Vercel Blob Client Upload Token Exchange (supports up to 100 MB+ videos) ──
  if (contentType.includes('application/json')) {
    try {
      const readWriteToken = process.env.BLOB_READ_WRITE_TOKEN;
      if (!readWriteToken) {
        return res.status(500).json({ error: 'Vercel Blob storage is not configured (missing BLOB_READ_WRITE_TOKEN)' });
      }

      const body = await parseJsonBody(req);
      const eventType = body && body.type;

      if (eventType === 'blob.generate-client-token') {
        const { pathname, callbackUrl, clientPayload } = body.payload || {};
        if (!pathname) {
          return res.status(400).json({ error: 'Missing pathname' });
        }

        let meta = {};
        if (clientPayload) {
          try { meta = JSON.parse(clientPayload); } catch { meta = {}; }
        }

        // Restrict admin uploads (DuitNow QR & custom MP3 tracks) with PIN
        if (meta.kind === 'duitnow-qr' || meta.kind === 'song') {
          if (!verifyPin({ headers: req.headers, body: { pin: meta.pin } })) {
            return res.status(401).json({ error: 'Unauthorized: invalid couple PIN' });
          }
        }

        const clientToken = generateBlobClientToken(readWriteToken, {
          pathname,
          allowedContentTypes: ALLOWED_TYPES,
          maximumSizeInBytes: 105 * 1024 * 1024, // 105 MB
          addRandomSuffix: true,
          onUploadCompleted: {
            callbackUrl,
            tokenPayload: JSON.stringify({ kind: meta.kind || 'media' }),
          },
        });

        return res.status(200).json({
          type: eventType,
          clientToken,
        });
      }

      if (eventType === 'blob.upload-completed') {
        const signature = req.headers['x-vercel-signature'] || '';
        const ok = verifyBlobCallbackSignature(readWriteToken, signature, JSON.stringify(body));
        if (!ok) {
          return res.status(400).json({ error: 'Invalid callback signature' });
        }
        return res.status(200).json({ type: eventType, response: 'ok' });
      }

      return res.status(400).json({ error: 'Invalid upload event type' });
    } catch (err) {
      console.error('Vercel Blob Client Upload Token Error:', err);
      return res.status(400).json({ error: err.message || 'Client upload token failed' });
    }
  }

  // ── Path 2: Direct Server Stream Fallback (for small files < 4.5 MB) ──
  try {
    const filename = decodeURIComponent(req.headers['x-filename'] || `file-${Date.now()}`);
    const kind = req.headers['x-upload-kind'] || 'media';

    if ((kind === 'duitnow-qr' || kind === 'song') && !verifyPin(req)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const folder =
      kind === 'voice' ? 'wedding-voices'
        : kind === 'duitnow-qr' ? 'wedding-settings'
          : kind === 'song' ? 'wedding-songs'
            : 'wedding-media';

    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const blob = await put(`${folder}/${Date.now()}-${safeName}`, req, {
      access: 'public',
      addRandomSuffix: true,
    });

    // If voice note, QR upload, song upload, or client-managed metadata, just return the blob URL
    if (kind === 'voice' || kind === 'duitnow-qr' || kind === 'song' || req.headers['x-skip-db'] === 'true') {
      return res.status(200).json({ success: true, url: blob.url });
    }

    const name = decodeURIComponent(req.headers['x-guest-name'] || 'Anonymous Guest');
    const relation = decodeURIComponent(req.headers['x-relation'] || 'Guest');
    const caption = decodeURIComponent(req.headers['x-caption'] || '');
    const isVideo = req.headers['x-is-video'] === 'true';
    const isStory = req.headers['x-is-story'] === 'true';
    const filter = decodeURIComponent(req.headers['x-filter'] || '');
    const songUrl = decodeURIComponent(req.headers['x-song-url'] || '');
    const songTitle = decodeURIComponent(req.headers['x-song-title'] || '');
    const tag = decodeURIComponent(req.headers['x-tag'] || '');

    const newItem = {
      id: 'm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      name,
      relation: relation || 'Guest',
      caption,
      type: isVideo ? 'video' : 'image',
      storageUrl: blob.url,
      ts: Date.now(),
      likes: 0,
      isStory,
      filter,
      songUrl,
      songTitle,
      tag,
    };

    try {
      await hsetJson('wedding_media_map', newItem.id, newItem);
    } catch (e) {
      console.warn('Metadata store warning:', e.message);
    }

    return res.status(200).json({ success: true, item: newItem, url: blob.url });
  } catch (err) {
    console.error('Vercel Blob Upload Error:', err);
    return res.status(500).json({ error: err.message || 'Upload failed' });
  }
}
