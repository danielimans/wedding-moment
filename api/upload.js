import { put } from '@vercel/blob';
import { handleUpload } from '@vercel/blob/client';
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

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const contentType = (req.headers['content-type'] || '').toLowerCase();

  // ── Path 1: Vercel Blob Client Upload Token Exchange (supports up to 100 MB+ videos) ──
  if (contentType.includes('application/json')) {
    try {
      const body = await parseJsonBody(req);
      const jsonResponse = await handleUpload({
        body,
        request: req,
        onBeforeGenerateToken: async (pathname, clientPayload) => {
          let meta = {};
          if (clientPayload) {
            try { meta = JSON.parse(clientPayload); } catch { meta = {}; }
          }

          // Restrict admin uploads (DuitNow QR & custom MP3 tracks) with PIN
          if (meta.kind === 'duitnow-qr' || meta.kind === 'song') {
            if (!verifyPin({ headers: req.headers, body: { pin: meta.pin } })) {
              throw new Error('Unauthorized: invalid couple PIN');
            }
          }

          return {
            allowedContentTypes: ALLOWED_TYPES,
            maximumSizeInBytes: 105 * 1024 * 1024, // 105 MB
            addRandomSuffix: true,
            tokenPayload: JSON.stringify({
              kind: meta.kind || 'media',
            }),
          };
        },
        onUploadCompleted: async ({ blob }) => {
          // Metadata is persisted synchronously by the client via /api/media or /api/messages
          console.log('Client blob upload completed:', blob.url);
        },
      });

      return res.status(200).json(jsonResponse);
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
      console.warn('Redis store not configured yet:', e.message);
    }

    return res.status(200).json({ success: true, item: newItem, url: blob.url });
  } catch (err) {
    console.error('Vercel Blob Upload Error:', err);
    return res.status(500).json({ error: err.message || 'Upload failed' });
  }
}
