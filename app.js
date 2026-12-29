// ─────────────────────────────────────────────
// WEDDING WEBSITE — app.js  (Vercel Blob Client Uploads + Upstash Redis)
// Live Gallery · Stories (Filters & Music) · Voice Wishes · Moment Tags
// Salam Kaut (DuitNow) · RSVP · Couple Dashboard · Bulk ZIP Export
// ─────────────────────────────────────────────

(function () {
  'use strict';

  /* ════════════════════════════════════════
     STATE
  ════════════════════════════════════════ */
  let mediaItems = [];
  let messages = [];
  let rsvpData = { rsvps: [], summary: { totalResponses: 0, attendingCount: 0, totalPax: 0, declinedCount: 0 } };
  let siteSettings = {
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

  const BUILTIN_SONGS = [
    { category: 'Romantic Pop', title: 'A Thousand Years - Christina Perri 🎤', url: 'https://archive.org/download/JhePlalist/A%20Thousand%20Years%20-%20Christina%20Perri.mp3' },
    { category: 'Romantic Pop', title: 'Perfect - Ed Sheeran 🎤', url: 'https://archive.org/download/fave2/Ed%20Sheeran%20-%20Perfect.mp3' },
    { category: 'Romantic Pop', title: 'All of Me - John Legend 🎤', url: 'https://archive.org/download/JhePlalist/All%20of%20Me%20-%20John%20Legend.mp3' },
    { category: 'Romantic Pop', title: "Can't Help Falling in Love - Elvis Presley 🎻", url: 'https://archive.org/download/CantHelpFallingInLoveElvisPresley/Can%27t%20Help%20Falling%20in%20Love%20-%20Elvis%20Presley.mp3' },
    { category: 'Instrumental & Piano', title: 'Canon in D (Wedding Piano) 🎹', url: 'https://archive.org/download/CanonInD_261/Pachelbel-CanonInD.mp3' },
    { category: 'Instrumental & Piano', title: 'River Flows in You (Piano) 🎹', url: 'https://archive.org/download/YirumaRiverFlowsInYou_201507/Yiruma%20-%20River%20Flows%20in%20You.mp3' },
    { category: 'Instrumental & Piano', title: 'Clair de Lune - Debussy 🌙', url: 'https://archive.org/download/ClairDeLune_201503/Clair%20de%20Lune.mp3' },
  ];

  const WEDDING_FRAMES = [
    { id: 'none', name: 'No Frame' },
    { id: 'polaroid', name: 'Polaroid 🤍' },
    { id: 'gold', name: 'Gold Floral ✨' },
    { id: 'film35', name: '35mm Film 🎞️' },
    { id: 'songket', name: 'Songket Gold 👑' },
    { id: 'vogue', name: 'Magazine 📰' },
  ];

  let selectedFrame = 'none';
  let selectedSongStart = 0;
  let storyStickers = [];
  let ambientAudio = null;
  let ambientPlaying = false;
  let pendingPreviewBgUrl = '';

  let currentFilter = 'all';
  let currentTagFilter = 'all';
  let currentSearch = '';
  let currentSort = 'newest';
  let selectedUploadTag = '';

  let lightboxIndex = -1;
  let filteredItems = [];
  let likedItems = {};
  let galleryLoaded = false;
  let currentUploadMode = 'gallery';
  let selectedFilter = 'none';
  let selectedFilterName = 'Normal';
  let previewAudio = null;
  let storyAudio = null;

  // Couple Admin state
  let couplePin = sessionStorage.getItem('weddingCouplePin') || '';
  let activeAdminTab = 'media';
  let adminMediaGroupByRelation = true;
  let adminMediaRelationFilter = 'all';

  // Canonical Relation Ordering & Labels
  const RELATION_GROUPS = [
    { key: 'Family of Bride', label: '👰 Family of Bride' },
    { key: 'Family of Groom', label: '🤵 Family of Groom' },
    { key: 'Friend of Bride', label: '💐 Friend of Bride' },
    { key: 'Friend of Groom', label: '🥂 Friend of Groom' },
    { key: 'Colleague', label: '💼 Colleague' },
    { key: 'Guest', label: '🌸 Guests' },
  ];

  function normalizeRelation(rel) {
    const clean = String(rel || '').trim();
    if (!clean) return 'Guest';
    const match = RELATION_GROUPS.find((g) => g.key.toLowerCase() === clean.toLowerCase());
    return match ? match.key : clean;
  }

  function relationRank(rel) {
    const norm = normalizeRelation(rel);
    const idx = RELATION_GROUPS.findIndex((g) => g.key === norm);
    return idx === -1 ? RELATION_GROUPS.length : idx;
  }

  function relationDisplayLabel(rel) {
    const norm = normalizeRelation(rel);
    const found = RELATION_GROUPS.find((g) => g.key === norm);
    return found ? found.label : `🌸 ${norm}`;
  }

  // Voice Wish state
  let voiceRecorder = null;
  let voiceStream = null;
  let voiceChunks = [];
  let voiceBlob = null;
  let voiceDuration = 0;
  let voiceTimerInterval = null;
  let voiceStartTime = 0;

  // Lazy-loaded @vercel/blob/client module
  let blobClientPromise = null;

  /* ── Session ID ── */
  const SESSION_KEY = 'weddingSession';
  if (!sessionStorage.getItem(SESSION_KEY)) {
    sessionStorage.setItem(SESSION_KEY, uid());
  }

  /* ════════════════════════════════════════
     HELPERS
  ════════════════════════════════════════ */
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function fmtDate(ts) {
    if (!ts) return '';
    const date = typeof ts === 'number' ? new Date(ts) : new Date(ts);
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  function fmtSeconds(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function initials(name) {
    return (name || 'G').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'G';
  }

  function escHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function safeFilename(str) {
    return String(str || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
  }

  function scrollToSection(id) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  window.scrollToSection = scrollToSection;

  /* ── Remember Guest Name & Relation (localStorage) ── */
  const GUEST_NAME_KEY = 'weddingGuestName';
  const GUEST_REL_KEY = 'weddingGuestRelation';

  function getSavedGuestName() {
    try { return localStorage.getItem(GUEST_NAME_KEY) || ''; } catch { return ''; }
  }
  function saveGuestName(name) {
    const clean = (name || '').trim();
    if (!clean) return;
    try { localStorage.setItem(GUEST_NAME_KEY, clean); } catch { /* ignore */ }
    syncGuestNameInputs(clean);
  }
  function syncGuestNameInputs(val) {
    ['guest-name', 'msg-name', 'rsvp-name'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.value !== val) el.value = val;
    });
  }
  function getSavedGuestRelation() {
    try { return localStorage.getItem(GUEST_REL_KEY) || ''; } catch { return ''; }
  }
  function saveGuestRelation(rel) {
    if (!rel) return;
    try { localStorage.setItem(GUEST_REL_KEY, rel); } catch { /* ignore */ }
    ['upload-relation', 'msg-relation', 'rsvp-relation'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.value !== rel) el.value = rel;
    });
  }

  function initRememberGuest() {
    const savedName = getSavedGuestName();
    const savedRel = getSavedGuestRelation();
    if (savedName) syncGuestNameInputs(savedName);
    if (savedRel) saveGuestRelation(savedRel);

    ['guest-name', 'msg-name', 'rsvp-name'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', () => saveGuestName(el.value));
        el.addEventListener('blur', () => saveGuestName(el.value));
      }
    });
    ['upload-relation', 'msg-relation', 'rsvp-relation'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', () => saveGuestRelation(el.value));
      }
    });
  }

  /* ── Vercel Blob Client Upload Helper (>4.5 MB supported!) ── */
  async function loadBlobClient() {
    if (!blobClientPromise) {
      blobClientPromise = import('https://esm.sh/@vercel/blob@0.27.3/client').catch((err) => {
        console.warn('Could not load @vercel/blob/client from CDN:', err);
        blobClientPromise = null;
        return null;
      });
    }
    return blobClientPromise;
  }

  async function uploadFileToBlob(file, folder, { clientPayload = {}, onProgress = null, extraHeaders = {} } = {}) {
    const pathname = `${folder}/${Date.now()}-${safeFilename(file.name)}`;
    const blobClient = await loadBlobClient();

    // Primary path: direct-to-Blob client upload (handles large videos up to 100 MB+)
    if (blobClient && typeof blobClient.upload === 'function') {
      try {
        const result = await blobClient.upload(pathname, file, {
          access: 'public',
          handleUploadUrl: '/api/upload',
          multipart: file.size > 5 * 1024 * 1024,
          clientPayload: JSON.stringify(clientPayload),
          onUploadProgress: (evt) => {
            if (onProgress && evt && typeof evt.percentage === 'number') {
              onProgress(evt.percentage);
            }
          },
        });
        return result.url;
      } catch (clientErr) {
        // For files > 4.2 MB, surface the real client upload error; for small files, fall back to direct stream
        if (file.size > 4.2 * 1024 * 1024) {
          throw clientErr;
        }
        console.warn('Client upload failed for small file, falling back to direct stream:', clientErr);
      }
    }

    // Fallback path: direct serverless stream (only for files < 4.2 MB)
    if (file.size > 4.2 * 1024 * 1024) {
      throw new Error('Large file uploader could not load. Please check your internet connection and retry.');
    }

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload', true);
      xhr.setRequestHeader('x-filename', encodeURIComponent(file.name));
      xhr.setRequestHeader('x-upload-kind', clientPayload.kind || 'media');
      xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
      Object.entries(extraHeaders).forEach(([k, v]) => xhr.setRequestHeader(k, v));

      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable) {
          onProgress((e.loaded / e.total) * 100);
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText);
            resolve(data.url || (data.item && data.item.storageUrl));
          } catch {
            reject(new Error('Invalid upload response'));
          }
        } else {
          try {
            const errData = JSON.parse(xhr.responseText);
            reject(new Error(errData.error || 'Upload failed'));
          } catch {
            reject(new Error('Upload failed with status ' + xhr.status));
          }
        }
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(file);
    });
  }

  function stopPreviewAudio() {
    if (previewAudio) {
      previewAudio.pause();
      previewAudio = null;
    }
    const btn = document.getElementById('btn-play-preview');
    if (btn) btn.textContent = '▶ Preview';
  }

  function setUploadMode(mode) {
    currentUploadMode = mode;
    const tabGallery = document.getElementById('tab-gallery');
    const tabStory = document.getElementById('tab-story');
    const uploadBtnText = document.getElementById('upload-btn-text');
    const customizer = document.getElementById('story-customizer');

    if (tabGallery && tabStory) {
      if (mode === 'gallery') {
        tabGallery.classList.add('active');
        tabStory.classList.remove('active');
        if (uploadBtnText) uploadBtnText.textContent = 'Post to Gallery 🖼️';
        if (customizer) customizer.style.display = 'none';
        stopPreviewAudio();
      } else {
        tabGallery.classList.remove('active');
        tabStory.classList.add('active');
        if (uploadBtnText) uploadBtnText.textContent = 'Post to Stories ✨';
        if (customizer) customizer.style.display = 'block';
      }
    }
  }
  window.setUploadMode = setUploadMode;

  function selectUploadMode(mode) {
    setUploadMode(mode);
    scrollToSection('upload-section');
  }
  window.selectUploadMode = selectUploadMode;

  /* ── Likes (localStorage + session fallback) ── */
  function loadLikes() {
    try {
      likedItems = JSON.parse(localStorage.getItem('weddingLikes') || sessionStorage.getItem('weddingLikes')) || {};
    } catch {
      likedItems = {};
    }
  }
  function saveLikes() {
    try { localStorage.setItem('weddingLikes', JSON.stringify(likedItems)); } catch { /* ignore */ }
  }

  /* ════════════════════════════════════════
     TOAST
  ════════════════════════════════════════ */
  const toastEl = document.getElementById('toast');
  let toastTimer;
  function showToast(msg, duration = 3200) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
  }

  /* ════════════════════════════════════════
     FLOATING PETALS
  ════════════════════════════════════════ */
  function createPetals() {
    const container = document.getElementById('petals');
    if (!container) return;
    for (let i = 0; i < 18; i++) {
      const p = document.createElement('div');
      p.className = 'petal';
      p.style.left = Math.random() * 100 + 'vw';
      p.style.width = 10 + Math.random() * 12 + 'px';
      p.style.height = 10 + Math.random() * 12 + 'px';
      p.style.animationDuration = 8 + Math.random() * 14 + 's';
      p.style.animationDelay = Math.random() * 12 + 's';
      container.appendChild(p);
    }
  }

  /* ════════════════════════════════════════
     NAVBAR
  ════════════════════════════════════════ */
  function initNav() {
    const nav = document.createElement('nav');
    nav.className = 'nav';
    nav.id = 'navbar';
    nav.innerHTML = `
      <div class="nav-brand">Yana &amp; Daniel</div>
      <ul class="nav-links">
        <li><a href="#" onclick="scrollToSection('upload-section');return false;">Upload</a></li>
        <li><a href="#" onclick="scrollToSection('gallery-section');return false;">Gallery</a></li>
        <li><a href="#" onclick="scrollToSection('messages-section');return false;">Wishes</a></li>
        <li><a href="#" onclick="openGiftModal();return false;">Gift</a></li>
        <li><a href="#" onclick="openRsvpModal();return false;">RSVP</a></li>
        <li><a href="#" onclick="openQrModal();return false;" class="nav-qr-link">&#128241; QR</a></li>
      </ul>`;
    document.body.prepend(nav);
    window.addEventListener('scroll', () => {
      nav.classList.toggle('scrolled', window.scrollY > 60);
    });
  }

  /* ════════════════════════════════════════
     VERCEL API DATA FETCHING & POLLING
  ════════════════════════════════════════ */
  async function fetchMedia() {
    try {
      const res = await fetch('/api/media');
      const data = await res.json();
      if (data.success) {
        mediaItems = data.items || [];
        galleryLoaded = true;
        renderGallery();
        renderStoriesRow();
        updateLiveBadge();
        updateScavengerProgress();
        if (!document.getElementById('admin-modal').hidden && couplePin) {
          renderAdminMedia();
          updateAdminStats();
        }
      }
    } catch (err) {
      console.error('Fetch media error:', err);
      galleryLoaded = true;
      renderGallery();
    }
  }

  async function fetchMessages() {
    try {
      const res = await fetch('/api/messages');
      const data = await res.json();
      if (data.success) {
        messages = data.messages || [];
        renderMessages();
        if (!document.getElementById('admin-modal').hidden && couplePin) {
          renderAdminWishes();
          updateAdminStats();
        }
      }
    } catch (err) {
      console.error('Fetch messages error:', err);
    }
  }

  async function fetchSiteSettings() {
    try {
      const res = await fetch('/api/admin');
      const data = await res.json();
      if (data.success && data.settings) {
        siteSettings = { ...siteSettings, ...data.settings };
        applySiteSettingsToUI();
      }
    } catch (err) {
      console.error('Fetch settings error:', err);
    }
  }

  function startDataSync() {
    fetchMedia();
    fetchMessages();
    fetchSiteSettings();
    setInterval(fetchMedia, 8000);
    setInterval(fetchMessages, 8000);
  }

  function updateLiveBadge() {
    const badge = document.getElementById('live-badge');
    if (badge) {
      badge.textContent = `🟢 Live · ${mediaItems.length} ${mediaItems.length === 1 ? 'memory' : 'memories'}`;
    }
  }

  function updateScavengerProgress() {
    const allTags = ['With the Couple', 'Table Groupfie', 'Best Outfit', 'Candid', 'Feast & Cake', 'Joy & Tears'];
    const captured = new Set(mediaItems.map((m) => m.tag).filter(Boolean));
    const count = allTags.filter((t) => captured.has(t)).length;

    const progEl = document.getElementById('scavenger-progress');
    if (progEl) {
      progEl.textContent =
        count === allTags.length
          ? `🎉 All ${allTags.length} moments captured!`
          : `${count} / ${allTags.length} moments captured`;
    }

    document.querySelectorAll('#upload-moment-tags .moment-tag-chip').forEach((chip) => {
      const t = chip.dataset.tag;
      chip.classList.toggle('captured', captured.has(t));
    });
  }

  /* ════════════════════════════════════════
     UPLOAD PROGRESS BAR
  ════════════════════════════════════════ */
  function showProgressBar(pct) {
    const wrap = document.getElementById('upload-progress');
    const fill = document.getElementById('upload-progress-fill');
    const label = document.getElementById('upload-progress-label');
    if (!wrap) return;
    wrap.style.display = 'flex';
    fill.style.width = Math.min(100, pct) + '%';
    label.textContent = Math.round(pct) + '%';
  }
  function hideProgressBar() {
    const wrap = document.getElementById('upload-progress');
    if (wrap) setTimeout(() => { wrap.style.display = 'none'; }, 700);
  }

  /* ════════════════════════════════════════
     UPLOAD LOGIC (VERCEL BLOB CLIENT UPLOAD)
  ════════════════════════════════════════ */
  function initUpload() {
    const zone = document.getElementById('upload-zone');
    const fileIn = document.getElementById('file-input');
    const strip = document.getElementById('preview-strip');
    const btn = document.getElementById('upload-btn');
    const btnTxt = document.getElementById('upload-btn-text');
    const spinner = document.getElementById('upload-spinner');
    const pendingFiles = [];

    zone.addEventListener('click', (e) => {
      if (e.target.closest('#open-camera-btn')) return;
      fileIn.click();
    });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      addFiles([...e.dataTransfer.files]);
    });
    fileIn.addEventListener('change', () => {
      addFiles([...fileIn.files]);
      fileIn.value = '';
    });

    // Moment tag chips
    document.querySelectorAll('#upload-moment-tags .moment-tag-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const tag = chip.dataset.tag;
        if (selectedUploadTag === tag) {
          selectedUploadTag = '';
          chip.classList.remove('active');
        } else {
          selectedUploadTag = tag;
          document.querySelectorAll('#upload-moment-tags .moment-tag-chip').forEach((c) => c.classList.remove('active'));
          chip.classList.add('active');
        }
      });
    });

    const tabGallery = document.getElementById('tab-gallery');
    const tabStory = document.getElementById('tab-story');
    if (tabGallery && tabStory) {
      tabGallery.addEventListener('click', () => setUploadMode('gallery'));
      tabStory.addEventListener('click', () => setUploadMode('story'));
    }

    function addFiles(files) {
      files.forEach((file) => {
        if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) return;
        if (file.size > 100 * 1024 * 1024) {
          showToast(`⚠️ ${file.name} exceeds 100 MB`);
          return;
        }
        if (file.type.startsWith('video/') && file.size > 30 * 1024 * 1024) {
          showToast(`📹 Large video (${(file.size / 1024 / 1024).toFixed(0)} MB) — direct upload ready!`);
        }
        pendingFiles.push(file);
        renderThumb(file);
      });
      updateBtn();
    }

    function processImageWithEffects(file, filterCss = 'none', frameId = 'none', maxPx = 1600, quality = 0.85) {
      return new Promise((resolve) => {
        if (!file.type.startsWith('image/') || file.type === 'image/gif') {
          resolve(file);
          return;
        }
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(url);
          let { width, height } = img;
          const hasFilter = filterCss && filterCss !== 'none';
          const hasFrame = frameId && frameId !== 'none';
          const isDisposable = selectedFilterName === 'Disposable 📷';

          if (!hasFilter && !hasFrame && !isDisposable && width <= maxPx && height <= maxPx) {
            resolve(file);
            return;
          }

          if (width > maxPx || height > maxPx) {
            const ratio = Math.min(maxPx / width, maxPx / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');

          if (frameId === 'polaroid') {
            const pad = Math.round(Math.min(width, height) * 0.055);
            const bottomPad = Math.round(Math.min(width, height) * 0.2);
            canvas.width = width + pad * 2;
            canvas.height = height + pad + bottomPad;
            ctx.fillStyle = '#fdfaf5';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.save();
            if (hasFilter) ctx.filter = filterCss;
            ctx.drawImage(img, pad, pad, width, height);
            ctx.restore();
            ctx.strokeStyle = 'rgba(201,168,76,0.28)';
            ctx.lineWidth = Math.max(2, Math.round(pad * 0.06));
            ctx.strokeRect(pad, pad, width, height);
            ctx.fillStyle = '#5c2b3e';
            ctx.font = `italic ${Math.round(bottomPad * 0.34)}px "Cormorant Garamond", Georgia, serif`;
            ctx.textAlign = 'center';
            ctx.fillText('Yana & Daniel  ·  03.06.2029', canvas.width / 2, pad + height + Math.round(bottomPad * 0.62));
          } else if (frameId === 'film35') {
            const side = Math.round(Math.min(width, height) * 0.11);
            const tb = Math.round(Math.min(width, height) * 0.045);
            canvas.width = width + side * 2;
            canvas.height = height + tb * 2;
            ctx.fillStyle = '#151214';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            // Sprocket holes
            const holeW = Math.round(side * 0.45);
            const holeH = Math.round(holeW * 0.68);
            const step = Math.round(holeH * 2.1);
            ctx.fillStyle = '#fdf9f4';
            for (let y = tb; y < canvas.height - holeH; y += step) {
              ctx.fillRect(Math.round((side - holeW) / 2), y, holeW, holeH);
              ctx.fillRect(canvas.width - side + Math.round((side - holeW) / 2), y, holeW, holeH);
            }
            ctx.save();
            if (hasFilter) ctx.filter = filterCss;
            ctx.drawImage(img, side, tb, width, height);
            ctx.restore();
            // Retro amber film date stamp
            ctx.fillStyle = 'rgba(255, 166, 48, 0.92)';
            ctx.font = `bold ${Math.max(16, Math.round(height * 0.04))}px monospace`;
            ctx.textAlign = 'right';
            ctx.fillText("03 06 '29", side + width - Math.round(width * 0.04), tb + height - Math.round(height * 0.04));
          } else if (frameId === 'songket') {
            const pad = Math.round(Math.min(width, height) * 0.06);
            const bottomPad = Math.round(Math.min(width, height) * 0.13);
            canvas.width = width + pad * 2;
            canvas.height = height + pad + bottomPad;
            ctx.fillStyle = '#4a152c';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.save();
            if (hasFilter) ctx.filter = filterCss;
            ctx.drawImage(img, pad, pad, width, height);
            ctx.restore();
            // Royal gold songket double border + corner diamonds
            ctx.strokeStyle = '#d8b45a';
            ctx.lineWidth = Math.max(3, Math.round(pad * 0.1));
            ctx.strokeRect(pad * 0.45, pad * 0.45, canvas.width - pad * 0.9, canvas.height - pad * 0.9);
            ctx.lineWidth = Math.max(2, Math.round(pad * 0.05));
            ctx.strokeRect(pad, pad, width, height);
            ctx.fillStyle = '#f5e2a8';
            ctx.font = `600 ${Math.round(bottomPad * 0.34)}px "Cormorant Garamond", Georgia, serif`;
            ctx.textAlign = 'center';
            ctx.fillText('✦  Selamat Pengantin Baru  ·  Yana & Daniel  ✦', canvas.width / 2, pad + height + Math.round(bottomPad * 0.62));
          } else {
            canvas.width = width;
            canvas.height = height;
            ctx.save();
            if (hasFilter) ctx.filter = filterCss;
            ctx.drawImage(img, 0, 0, width, height);
            ctx.restore();

            if (frameId === 'gold') {
              const inset = Math.round(Math.min(width, height) * 0.035);
              ctx.strokeStyle = 'rgba(229, 193, 108, 0.9)';
              ctx.lineWidth = Math.max(3, Math.round(inset * 0.12));
              ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
              ctx.lineWidth = Math.max(1.5, Math.round(inset * 0.05));
              ctx.strokeRect(inset * 1.5, inset * 1.5, width - inset * 3, height - inset * 3);
              ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
              ctx.shadowColor = 'rgba(0,0,0,0.45)';
              ctx.shadowBlur = 8;
              ctx.font = `italic ${Math.max(20, Math.round(Math.min(width, height) * 0.048))}px "Cormorant Garamond", Georgia, serif`;
              ctx.textAlign = 'center';
              ctx.fillText('Y & D · 03.06.2029', width / 2, height - inset * 2.1);
              ctx.shadowBlur = 0;
            } else if (frameId === 'vogue') {
              const gradTop = ctx.createLinearGradient(0, 0, 0, height * 0.25);
              gradTop.addColorStop(0, 'rgba(0,0,0,0.55)');
              gradTop.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = gradTop;
              ctx.fillRect(0, 0, width, height * 0.25);
              const gradBot = ctx.createLinearGradient(0, height * 0.78, 0, height);
              gradBot.addColorStop(0, 'rgba(0,0,0,0)');
              gradBot.addColorStop(1, 'rgba(0,0,0,0.65)');
              ctx.fillStyle = gradBot;
              ctx.fillRect(0, height * 0.78, width, height * 0.22);

              ctx.fillStyle = '#ffffff';
              ctx.textAlign = 'center';
              ctx.font = `600 ${Math.round(width * 0.13)}px "Cormorant Garamond", Georgia, serif`;
              ctx.fillText('VOGUE', width / 2, Math.round(height * 0.14));
              ctx.font = `500 ${Math.max(12, Math.round(width * 0.028))}px Inter, sans-serif`;
              ctx.fillStyle = '#f5e8c0';
              ctx.fillText('THE WEDDING ISSUE  ·  JUNE 03, 2029', width / 2, Math.round(height * 0.18));
              ctx.fillStyle = '#ffffff';
              ctx.font = `italic ${Math.max(18, Math.round(width * 0.055))}px "Cormorant Garamond", Georgia, serif`;
              ctx.fillText('Yana & Daniel', width / 2, Math.round(height * 0.91));
              ctx.font = `400 ${Math.max(11, Math.round(width * 0.024))}px Inter, sans-serif`;
              ctx.fillText('JOHOR BAHRU, MALAYSIA', width / 2, Math.round(height * 0.95));
            }
          }

          // Disposable camera amber date stamp if selected without 35mm frame
          if (isDisposable && frameId !== 'film35') {
            ctx.fillStyle = 'rgba(255, 166, 48, 0.92)';
            ctx.shadowColor = 'rgba(0,0,0,0.6)';
            ctx.shadowBlur = 4;
            ctx.font = `bold ${Math.max(18, Math.round(canvas.height * 0.036))}px monospace`;
            ctx.textAlign = 'right';
            ctx.fillText("03 06 '29", canvas.width - Math.round(canvas.width * 0.05), canvas.height - Math.round(canvas.height * 0.05));
            ctx.shadowBlur = 0;
          }

          canvas.toBlob(
            (blob) => {
              if (!blob) { resolve(file); return; }
              resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg', lastModified: file.lastModified }));
            },
            'image/jpeg',
            quality
          );
        };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
        img.src = url;
      });
    }

    function refreshUploadPreviewStyles() {
      document.querySelectorAll('.preview-thumb').forEach((wrap) => {
        wrap.className = `preview-thumb frame-preview-${selectedFrame}`;
        const media = wrap.querySelector('img, video');
        if (media) media.style.filter = selectedFilter === 'none' ? '' : selectedFilter;
      });
      updateStoryStickerStageBg();
    }
    window.refreshUploadPreviewStyles = refreshUploadPreviewStyles;

    function updateStoryStickerStageBg() {
      const bg = document.getElementById('story-stage-bg');
      if (!bg) return;
      if (pendingFiles.length > 0 && pendingFiles[0].type.startsWith('image/')) {
        if (pendingPreviewBgUrl) URL.revokeObjectURL(pendingPreviewBgUrl);
        pendingPreviewBgUrl = URL.createObjectURL(pendingFiles[0]);
        bg.style.backgroundImage = `url("${pendingPreviewBgUrl}")`;
        bg.style.filter = selectedFilter === 'none' ? '' : selectedFilter;
      } else {
        bg.style.backgroundImage = '';
      }
    }

    function renderThumb(file) {
      const wrap = document.createElement('div');
      wrap.className = `preview-thumb frame-preview-${selectedFrame}`;
      const isVideo = file.type.startsWith('video/');
      const media = document.createElement(isVideo ? 'video' : 'img');
      media.src = URL.createObjectURL(file);
      if (selectedFilter !== 'none') {
        media.style.filter = selectedFilter;
      }
      if (isVideo) { media.muted = true; media.loop = true; media.play().catch(() => {}); }

      const rm = document.createElement('button');
      rm.className = 'remove-thumb';
      rm.textContent = '✕';
      rm.onclick = (e) => {
        e.stopPropagation();
        const idx = pendingFiles.indexOf(file);
        if (idx > -1) pendingFiles.splice(idx, 1);
        wrap.remove();
        updateBtn();
        updateStoryStickerStageBg();
      };

      if (isVideo) {
        const badge = document.createElement('span');
        badge.className = 'vid-badge';
        badge.textContent = '▶ Video';
        wrap.appendChild(badge);
      }

      wrap.appendChild(media);
      wrap.appendChild(rm);
      strip.appendChild(wrap);
      updateStoryStickerStageBg();
    }

    function updateBtn() {
      btn.disabled = pendingFiles.length === 0;
    }

    window.addCapturedFile = function (file) {
      pendingFiles.push(file);
      renderThumb(file);
      updateBtn();
    };

    btn.addEventListener('click', async () => {
      if (pendingFiles.length === 0) return;

      const rawName = document.getElementById('guest-name').value.trim();
      if (rawName) saveGuestName(rawName);
      const name = rawName || 'Anonymous Guest';
      const relationEl = document.getElementById('upload-relation');
      const relation = (relationEl && relationEl.value) ? relationEl.value : 'Guest';
      if (relation) saveGuestRelation(relation);
      const caption = document.getElementById('upload-caption').value.trim();

      btn.disabled = true;
      btnTxt.textContent = 'Preparing…';
      spinner.classList.remove('hidden');
      showProgressBar(0);

      try {
        // Bake selected filter & wedding frame directly into photos via canvas!
        const processedFiles = await Promise.all(
          pendingFiles.map((f) => processImageWithEffects(f, selectedFilter, selectedFrame))
        );
        const isStoryFlag = currentUploadMode === 'story';
        const musicSelect = document.getElementById('music-select');
        const selectedOption = musicSelect ? musicSelect.options[musicSelect.selectedIndex] : null;
        const songUrlVal = isStoryFlag && selectedOption ? selectedOption.value : '';
        const songTitleVal = isStoryFlag && selectedOption ? selectedOption.getAttribute('data-title') || '' : '';
        const songStartVal = isStoryFlag && songUrlVal ? selectedSongStart : 0;
        const stickersPayload = isStoryFlag ? storyStickers.map((s) => ({ text: s.text, x: s.x, y: s.y, style: s.style })) : [];

        btnTxt.textContent = 'Uploading…';
        let completed = 0;
        const totalUploads = processedFiles.length;

        for (let i = 0; i < totalUploads; i++) {
          const file = processedFiles[i];
          const isVideo = file.type.startsWith('video/');
          // For images, filter is already baked into the canvas pixels; keep CSS filter only for videos!
          const savedFilterVal = isVideo ? selectedFilter : '';

          const blobUrl = await uploadFileToBlob(file, 'wedding-media', {
            clientPayload: { kind: 'media' },
            onProgress: (filePct) => {
              const overallPct = ((completed + filePct / 100) / totalUploads) * 100;
              showProgressBar(overallPct);
            },
            extraHeaders: {
              'x-skip-db': 'true',
              'x-guest-name': encodeURIComponent(name),
              'x-relation': encodeURIComponent(relation),
              'x-caption': encodeURIComponent(caption),
              'x-is-video': isVideo ? 'true' : 'false',
              'x-is-story': isStoryFlag ? 'true' : 'false',
              'x-filter': encodeURIComponent(savedFilterVal),
              'x-song-url': encodeURIComponent(songUrlVal),
              'x-song-title': encodeURIComponent(songTitleVal),
              'x-tag': encodeURIComponent(selectedUploadTag),
            },
          });

          // Register metadata synchronously in Redis
          const metaRes = await fetch('/api/media', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'create',
              name,
              relation,
              caption,
              type: isVideo ? 'video' : 'image',
              storageUrl: blobUrl,
              isStory: isStoryFlag,
              filter: savedFilterVal,
              songUrl: songUrlVal,
              songTitle: songTitleVal,
              songStart: songStartVal,
              frame: selectedFrame,
              stickers: stickersPayload,
              tag: selectedUploadTag,
            }),
          });
          if (!metaRes.ok) {
            const errBody = await metaRes.json().catch(() => ({}));
            throw new Error(errBody.error || 'Could not save memory details');
          }

          completed++;
          showProgressBar((completed / totalUploads) * 100);
        }

        // Clear upload form (keep remembered guest name & relation!)
        pendingFiles.length = 0;
        strip.innerHTML = '';
        document.getElementById('upload-caption').value = '';
        selectedUploadTag = '';
        document.querySelectorAll('#upload-moment-tags .moment-tag-chip').forEach((c) => c.classList.remove('active'));
        selectedFilter = 'none';
        selectedFilterName = 'Normal';
        selectedFrame = 'none';
        selectedSongStart = 0;
        storyStickers = [];
        renderStoryStickerStage();
        if (musicSelect) musicSelect.value = '';
        const trimRow = document.getElementById('music-trim-row');
        if (trimRow) trimRow.classList.add('hidden');
        const trimRange = document.getElementById('music-start-range');
        if (trimRange) trimRange.value = '0';
        const trimLbl = document.getElementById('music-start-label');
        if (trimLbl) trimLbl.textContent = '0:00';
        stopPreviewAudio();
        document.querySelectorAll('#filters-scroll .filter-option-btn').forEach((b, idx) => b.classList.toggle('active', idx === 0));
        document.querySelectorAll('#frames-scroll .filter-option-btn').forEach((b, idx) => b.classList.toggle('active', idx === 0));

        showToast(isStoryFlag ? '✨ Your story is live!' : '🖼️ Your memory is live on the gallery!');
        hideProgressBar();
        await fetchMedia();
        setTimeout(() => scrollToSection('gallery-section'), 500);
      } catch (err) {
        console.error('Upload error:', err);
        showToast('❌ Upload failed: ' + (err.message || 'Please try again'));
        hideProgressBar();
      } finally {
        btn.disabled = false;
        if (btnTxt) {
          btnTxt.textContent = currentUploadMode === 'gallery' ? 'Post to Gallery 🖼️' : 'Post to Stories ✨';
        }
        btnTxt.classList.remove('hidden');
        spinner.classList.add('hidden');
        updateBtn();
      }
    });
  }

  /* ════════════════════════════════════════
     GALLERY (FILTER, TAGS, SEARCH, SORT)
  ════════════════════════════════════════ */
  function initGallery() {
    document.querySelectorAll('.filter-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.filter-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        currentFilter = tab.dataset.filter;
        renderGallery();
      });
    });

    document.querySelectorAll('#gallery-tag-filters .tag-filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('#gallery-tag-filters .tag-filter-pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        currentTagFilter = pill.dataset.tag;
        renderGallery();
      });
    });

    const searchInput = document.getElementById('gallery-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        currentSearch = searchInput.value.trim().toLowerCase();
        renderGallery();
      });
    }

    const sortSelect = document.getElementById('gallery-sort');
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        currentSort = sortSelect.value;
        renderGallery();
      });
    }
  }

  function getFiltered() {
    let list = mediaItems.filter((m) => !m.isStory);

    if (currentFilter !== 'all') {
      list = list.filter((m) => m.type === currentFilter);
    }

    if (currentTagFilter !== 'all') {
      list = list.filter((m) => m.tag === currentTagFilter);
    }

    if (currentSearch) {
      list = list.filter((m) => {
        const hay = `${m.name || ''} ${m.relation || ''} ${m.caption || ''} ${m.tag || ''}`.toLowerCase();
        return hay.includes(currentSearch);
      });
    }

    const sorted = [...list];
    if (currentSort === 'relation') {
      sorted.sort((a, b) => {
        const rDiff = relationRank(a.relation) - relationRank(b.relation);
        if (rDiff !== 0) return rDiff;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.ts || 0) - (a.ts || 0);
      });
    } else if (currentSort === 'likes') {
      sorted.sort((a, b) => {
        const diff = (b.likes || 0) - (a.likes || 0);
        if (diff !== 0) return diff;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.ts || 0) - (a.ts || 0);
      });
    } else if (currentSort === 'oldest') {
      sorted.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    } else {
      sorted.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.ts || 0) - (a.ts || 0);
      });
    }

    return sorted;
  }

  function renderGallery() {
    const grid = document.getElementById('gallery-grid');
    const stats = document.getElementById('gallery-stats');
    if (!grid) return;
    filteredItems = getFiltered();

    if (!galleryLoaded) return;

    grid.innerHTML = '';

    if (filteredItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'gallery-empty';
      const hasFilter = currentFilter !== 'all' || currentTagFilter !== 'all' || currentSearch;
      empty.innerHTML = hasFilter
        ? '<div class="empty-icon">🔍</div><p>No memories match your filter yet.</p>'
        : '<div class="empty-icon">🌸</div><p>No memories yet — be the first to share!</p>';
      grid.appendChild(empty);
      if (stats) stats.textContent = '';
      return;
    }

    if (stats) {
      const count = filteredItems.length;
      stats.textContent = `${count} ${count === 1 ? 'memory' : 'memories'}`;
    }

    if (currentSort === 'relation') {
      let lastRel = null;
      const counts = {};
      filteredItems.forEach((it) => {
        const k = normalizeRelation(it.relation);
        counts[k] = (counts[k] || 0) + 1;
      });
      filteredItems.forEach((item, idx) => {
        const relKey = normalizeRelation(item.relation);
        if (relKey !== lastRel) {
          lastRel = relKey;
          const header = document.createElement('div');
          header.className = 'gallery-relation-divider';
          header.innerHTML = `<span>${escHtml(relationDisplayLabel(relKey))}</span><span class="rel-count">${counts[relKey]} ${counts[relKey] === 1 ? 'memory' : 'memories'}</span>`;
          grid.appendChild(header);
        }
        grid.appendChild(createCard(item, idx));
      });
    } else {
      filteredItems.forEach((item, idx) => {
        const card = createCard(item, idx);
        grid.appendChild(card);
      });
    }
  }

  function createCard(item, idx) {
    const card = document.createElement('div');
    card.className = `gallery-card ${item.pinned ? 'is-pinned' : ''}`;

    const isVideo = item.type === 'video';
    const isLiked = !!likedItems[item.id];
    const likesCount = item.likes || 0;

    const topBadges = [];
    if (item.pinned) topBadges.push('<span class="card-badge-pinned">📌 Featured</span>');
    if (item.tag) topBadges.push(`<span class="card-badge-tag">${escHtml(item.tag)}</span>`);

    const badgeOverlay = topBadges.length ? `<div class="card-top-badges">${topBadges.join('')}</div>` : '';

    let mediaHtml = '';
    if (isVideo) {
      mediaHtml = `
        <div class="card-media-wrap video-wrap">
          <video src="${escHtml(item.storageUrl)}" preload="metadata" muted loop playsinline></video>
          <div class="play-overlay"><span>▶</span></div>
          <span class="vid-badge-card">▶ Video</span>
        </div>`;
    } else {
      mediaHtml = `
        <div class="card-media-wrap">
          <img src="${escHtml(item.storageUrl)}" alt="${escHtml(item.caption || 'Wedding memory')}" loading="lazy" />
        </div>`;
    }

    card.innerHTML = `
      ${mediaHtml}
      ${badgeOverlay}
      <div class="card-body">
        <div class="card-author">
          <div class="author-avatar">${initials(item.name)}</div>
          <div class="author-info">
            <span class="author-name">${escHtml(item.name)}</span>
            <span class="card-time">${item.relation && item.relation !== 'Guest' ? `${escHtml(item.relation)} · ` : ''}${fmtDate(item.ts)}</span>
          </div>
        </div>
        ${item.caption ? `<p class="card-caption">${escHtml(item.caption)}</p>` : ''}
        <div class="card-footer">
          <button class="like-btn ${isLiked ? 'liked' : ''}" data-id="${item.id}">
            <span class="heart">${isLiked ? '❤️' : '♡'}</span>
            <span class="like-count">${likesCount}</span>
          </button>
          <div class="card-actions-right">
            <button class="action-btn view-btn" data-idx="${idx}" title="View Fullscreen">🔍 View</button>
            <a class="action-btn dl-btn" href="${escHtml(item.storageUrl)}" download target="_blank" title="Download">⬇️</a>
          </div>
        </div>
      </div>`;

    if (isVideo) {
      const vid = card.querySelector('video');
      const wrap = card.querySelector('.card-media-wrap');
      wrap.addEventListener('mouseenter', () => vid.play().catch(() => {}));
      wrap.addEventListener('mouseleave', () => { vid.pause(); vid.currentTime = 0; });
      wrap.addEventListener('click', () => openLightbox(idx));
    } else {
      card.querySelector('.card-media-wrap').addEventListener('click', () => openLightbox(idx));
    }

    const likeBtn = card.querySelector('.like-btn');
    likeBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const liked = likedItems[item.id];
      if (liked) {
        delete likedItems[item.id];
        item.likes = Math.max(0, (item.likes || 0) - 1);
      } else {
        likedItems[item.id] = true;
        item.likes = (item.likes || 0) + 1;
      }
      saveLikes();
      renderGallery();

      fetch('/api/media', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: item.id, action: liked ? 'unlike' : 'like' }),
      }).catch((err) => console.error('Like sync error:', err));
    });

    card.querySelector('.view-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      openLightbox(parseInt(e.currentTarget.dataset.idx, 10));
    });

    return card;
  }

  /* ════════════════════════════════════════
     LIGHTBOX (WITH MOBILE TOUCH SWIPE)
  ════════════════════════════════════════ */
  function initLightbox() {
    const lb = document.getElementById('lightbox');
    document.getElementById('lb-close').addEventListener('click', closeLightbox);
    document.getElementById('lb-backdrop').addEventListener('click', closeLightbox);
    document.getElementById('lb-prev').addEventListener('click', () => navigateLightbox(-1));
    document.getElementById('lb-next').addEventListener('click', () => navigateLightbox(1));

    document.addEventListener('keydown', (e) => {
      if (lb.hidden) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') navigateLightbox(-1);
      if (e.key === 'ArrowRight') navigateLightbox(1);
    });

    // Touch swipe support (left/right to navigate, down to close)
    let touchStartX = 0;
    let touchStartY = 0;
    let touchActive = false;

    lb.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchActive = true;
    }, { passive: true });

    lb.addEventListener('touchend', (e) => {
      if (!touchActive || !e.changedTouches.length) return;
      touchActive = false;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;

      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 45) {
        if (filteredItems.length > 1) {
          navigateLightbox(dx < 0 ? 1 : -1);
        }
      } else if (dy > 85 && Math.abs(dy) > Math.abs(dx)) {
        closeLightbox();
      }
    }, { passive: true });
  }

  function openLightbox(idx) {
    filteredItems = getFiltered();
    lightboxIndex = idx;
    renderLightbox();
    document.getElementById('lightbox').removeAttribute('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    const lb = document.getElementById('lightbox');
    lb.setAttribute('hidden', '');
    document.body.style.overflow = '';
    const vid = lb.querySelector('video');
    if (vid) vid.pause();
  }

  function navigateLightbox(dir) {
    filteredItems = getFiltered();
    if (!filteredItems.length) return;
    lightboxIndex = (lightboxIndex + dir + filteredItems.length) % filteredItems.length;
    renderLightbox();
  }

  function renderLightbox() {
    const item = filteredItems[lightboxIndex];
    if (!item) return;

    const content = document.getElementById('lb-content');
    const info = document.getElementById('lb-info');
    const dl = document.getElementById('lb-download');
    const prev = document.getElementById('lb-prev');
    const next = document.getElementById('lb-next');

    const oldVid = content.querySelector('video');
    if (oldVid) oldVid.pause();
    content.innerHTML = '';

    if (item.type === 'image') {
      const img = document.createElement('img');
      img.src = item.storageUrl;
      img.alt = item.caption || 'Wedding memory';
      content.appendChild(img);
    } else {
      const vid = document.createElement('video');
      vid.src = item.storageUrl;
      vid.controls = true;
      vid.autoplay = true;
      vid.loop = true;
      vid.playsInline = true;
      content.appendChild(vid);
    }

    info.innerHTML = `
      <div class="lb-name">
        ${escHtml(item.name)}
        ${item.tag ? `<span class="lb-tag">${escHtml(item.tag)}</span>` : ''}
      </div>
      ${item.caption ? `<div class="lb-caption">"${escHtml(item.caption)}"</div>` : ''}
      <div class="lb-date">${fmtDate(item.ts)} · ${lightboxIndex + 1} / ${filteredItems.length}</div>`;

    dl.href = item.storageUrl;
    dl.onclick = () => showToast('⬇️ Opening in new tab to download...');
    prev.disabled = filteredItems.length <= 1;
    next.disabled = filteredItems.length <= 1;
  }

  /* ════════════════════════════════════════
     MESSAGES & AUDIO GUESTBOOK (VOICE WISHES)
  ════════════════════════════════════════ */
  function initVoiceRecorder() {
    const recordBtn = document.getElementById('voice-record-btn');
    const stopBtn = document.getElementById('voice-stop-btn');
    const clearBtn = document.getElementById('voice-clear-btn');
    const idleBox = document.getElementById('voice-controls-idle');
    const recBox = document.getElementById('voice-controls-recording');
    const prevBox = document.getElementById('voice-controls-preview');
    const timerEl = document.getElementById('voice-rec-timer');
    const previewAudioEl = document.getElementById('voice-preview-audio');

    if (!recordBtn) return;

    function resetVoiceUI() {
      voiceBlob = null;
      voiceDuration = 0;
      if (previewAudioEl.src) {
        URL.revokeObjectURL(previewAudioEl.src);
        previewAudioEl.src = '';
      }
      idleBox.classList.remove('hidden');
      recBox.classList.add('hidden');
      prevBox.classList.add('hidden');
    }
    window.resetVoiceRecorderUI = resetVoiceUI;

    function stopRecording() {
      clearInterval(voiceTimerInterval);
      if (voiceRecorder && voiceRecorder.state === 'recording') {
        voiceRecorder.stop();
      }
      if (voiceStream) {
        voiceStream.getTracks().forEach((t) => t.stop());
        voiceStream = null;
      }
    }

    recordBtn.addEventListener('click', async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showToast('⚠️ Voice recording is not supported in this browser.');
        return;
      }
      try {
        voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        voiceChunks = [];

        const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
        let mimeType = '';
        for (const c of candidates) {
          if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c)) {
            mimeType = c;
            break;
          }
        }

        voiceRecorder = mimeType
          ? new MediaRecorder(voiceStream, { mimeType })
          : new MediaRecorder(voiceStream);

        voiceRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) voiceChunks.push(e.data);
        };

        voiceRecorder.onstop = () => {
          const finalType = voiceRecorder.mimeType || mimeType || 'audio/webm';
          voiceBlob = new Blob(voiceChunks, { type: finalType });
          voiceDuration = Math.max(1, Math.round((Date.now() - voiceStartTime) / 1000));
          previewAudioEl.src = URL.createObjectURL(voiceBlob);
          recBox.classList.add('hidden');
          prevBox.classList.remove('hidden');
          showToast(`🎙️ Voice wish recorded (${voiceDuration}s)`);
        };

        voiceRecorder.start();
        voiceStartTime = Date.now();
        idleBox.classList.add('hidden');
        recBox.classList.remove('hidden');
        timerEl.textContent = '00:00 / 00:30';

        voiceTimerInterval = setInterval(() => {
          const elapsed = Math.floor((Date.now() - voiceStartTime) / 1000);
          timerEl.textContent = `${fmtSeconds(elapsed)} / 00:30`;
          if (elapsed >= 30) {
            stopRecording();
          }
        }, 250);
      } catch (err) {
        console.error('Microphone error:', err);
        showToast('❌ Could not access microphone. Please allow permission.');
      }
    });

    stopBtn.addEventListener('click', stopRecording);
    clearBtn.addEventListener('click', resetVoiceUI);
  }

  function initMessages() {
    initVoiceRecorder();

    const textarea = document.getElementById('msg-text');
    const charCount = document.getElementById('char-count');
    const postBtn = document.getElementById('post-msg-btn');

    textarea.addEventListener('input', () => {
      charCount.textContent = textarea.value.length + ' / 500';
    });

    postBtn.addEventListener('click', async () => {
      const name = document.getElementById('msg-name').value.trim();
      const relation = document.getElementById('msg-relation').value;
      const text = textarea.value.trim();

      if (!name) { showToast('Please enter your name 😊'); return; }
      if (!text && !voiceBlob) {
        showToast('Please write a message or record a voice wish 💌');
        return;
      }

      saveGuestName(name);
      if (relation) saveGuestRelation(relation);

      postBtn.disabled = true;
      postBtn.textContent = voiceBlob ? 'Uploading voice wish...' : 'Sending...';

      try {
        let audioUrl = '';
        if (voiceBlob) {
          const ext = (voiceBlob.type || '').includes('mp4') ? 'm4a' : (voiceBlob.type || '').includes('ogg') ? 'ogg' : 'webm';
          const voiceFile = new File([voiceBlob], `voice-wish-${Date.now()}.${ext}`, {
            type: voiceBlob.type || 'audio/webm',
          });
          audioUrl = await uploadFileToBlob(voiceFile, 'wedding-voices', {
            clientPayload: { kind: 'voice' },
          });
        }

        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name,
            relation,
            message: text,
            audioUrl,
            audioDuration: voiceDuration,
          }),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Failed to post message');
        }

        textarea.value = '';
        charCount.textContent = '0 / 500';
        if (window.resetVoiceRecorderUI) window.resetVoiceRecorderUI();

        showToast(audioUrl ? '🎙️ Your voice wish has been shared!' : '💌 Your wishes have been shared with everyone!');
        await fetchMessages();
      } catch (err) {
        console.error('Message error:', err);
        showToast('❌ Could not send: ' + (err.message || 'Please try again.'));
      } finally {
        postBtn.disabled = false;
        postBtn.innerHTML = 'Send Wishes &#128140;';
      }
    });
  }

  function renderMessages() {
    const wall = document.getElementById('messages-wall');
    if (!wall) return;
    wall.innerHTML = '';
    if (messages.length === 0) {
      wall.innerHTML = '<div class="gallery-empty"><div class="empty-icon">💌</div><p>Be the first to send your wishes!</p></div>';
      return;
    }
    messages.forEach((msg) => {
      const card = document.createElement('div');
      card.className = `msg-card ${msg.pinned ? 'msg-pinned' : ''}`;
      const textBody = msg.message || msg.text || '';
      const audioHtml = msg.audioUrl
        ? `<div class="msg-voice-wrap">
             <div class="msg-voice-label">🎙️ Voice Wish ${msg.audioDuration ? `· ${fmtSeconds(msg.audioDuration)}` : ''}</div>
             <audio controls preload="none" src="${escHtml(msg.audioUrl)}"></audio>
           </div>`
        : '';

      card.innerHTML = `
        <div class="msg-header">
          <div class="msg-avatar">${initials(msg.name)}</div>
          <div class="msg-header-meta">
            <div class="msg-name-row">
              <span class="msg-name">${escHtml(msg.name)}</span>
              ${msg.pinned ? '<span class="msg-pin-badge">📌 Pinned</span>' : ''}
            </div>
            ${msg.relation ? `<span class="msg-relation">${escHtml(msg.relation)}</span>` : ''}
          </div>
        </div>
        ${textBody ? `<div class="msg-body"><span class="msg-quote-mark">&ldquo;</span>${escHtml(textBody)}</div>` : ''}
        ${audioHtml}
        <div class="msg-footer">${fmtDate(msg.createdAt || msg.ts)}</div>`;
      wall.appendChild(card);
    });
  }

  /* ════════════════════════════════════════
     SALAM KAUT / DUITNOW GIFT MODAL
  ════════════════════════════════════════ */
  function applySiteSettingsToUI() {
    const s = siteSettings;
    const secNote = document.getElementById('gift-section-note');
    const modNote = document.getElementById('gift-modal-note');
    if (secNote && s.giftNote) secNote.textContent = s.giftNote;
    if (modNote && s.giftNote) modNote.textContent = s.giftNote;

    const qrImg = document.getElementById('duitnow-qr-img');
    const qrPlaceholder = document.getElementById('duitnow-qr-placeholder');
    const qrDl = document.getElementById('gift-qr-download');

    if (s.duitnowQrUrl) {
      qrImg.src = s.duitnowQrUrl;
      qrImg.classList.remove('hidden');
      qrPlaceholder.classList.add('hidden');
      qrDl.href = s.duitnowQrUrl;
      qrDl.classList.remove('hidden');
    } else {
      qrImg.classList.add('hidden');
      qrPlaceholder.classList.remove('hidden');
      qrDl.classList.add('hidden');
    }

    const bankEl = document.getElementById('gift-bank-name');
    const accNameEl = document.getElementById('gift-account-name');
    const accNumRow = document.getElementById('gift-account-num-row');
    const accNumEl = document.getElementById('gift-account-number');
    const regLink = document.getElementById('gift-registry-link');

    if (bankEl) bankEl.textContent = s.bankName || 'DuitNow';
    if (accNameEl) accNameEl.textContent = s.accountName || 'Liyana & Daniel Iman';

    if (s.accountNumber) {
      accNumEl.textContent = s.accountNumber;
      accNumRow.classList.remove('hidden');
    } else {
      accNumRow.classList.add('hidden');
    }

    if (s.registryUrl) {
      regLink.href = s.registryUrl;
      regLink.classList.remove('hidden');
    } else {
      regLink.classList.add('hidden');
    }

    // Populate Admin form fields if open
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
    setVal('admin-duitnow-url', s.duitnowQrUrl);
    setVal('admin-bank-name', s.bankName);
    setVal('admin-account-name', s.accountName);
    setVal('admin-account-number', s.accountNumber);
    setVal('admin-registry-url', s.registryUrl);
    setVal('admin-gift-note', s.giftNote);

    renderMusicSelectOptions();
    renderAdminSongs();
  }

  function openGiftModal() {
    applySiteSettingsToUI();
    document.getElementById('gift-modal').removeAttribute('hidden');
    document.body.style.overflow = 'hidden';
  }
  window.openGiftModal = openGiftModal;

  function closeGiftModal() {
    document.getElementById('gift-modal').setAttribute('hidden', '');
    document.body.style.overflow = '';
  }

  function initGiftModal() {
    document.getElementById('gift-close').addEventListener('click', closeGiftModal);
    document.getElementById('gift-backdrop').addEventListener('click', closeGiftModal);
    document.getElementById('copy-account-btn').addEventListener('click', () => {
      if (!siteSettings.accountNumber) return;
      navigator.clipboard.writeText(siteSettings.accountNumber)
        .then(() => showToast('📋 Account number copied!'))
        .catch(() => showToast('Account: ' + siteSettings.accountNumber));
    });
  }

  /* ════════════════════════════════════════
     RSVP MODAL
  ════════════════════════════════════════ */
  let rsvpAttending = 'yes';

  function openRsvpModal() {
    const savedName = getSavedGuestName();
    if (savedName) document.getElementById('rsvp-name').value = savedName;
    document.getElementById('rsvp-modal').removeAttribute('hidden');
    document.body.style.overflow = 'hidden';
  }
  window.openRsvpModal = openRsvpModal;

  function closeRsvpModal() {
    document.getElementById('rsvp-modal').setAttribute('hidden', '');
    document.body.style.overflow = '';
  }

  function initRsvpModal() {
    document.getElementById('rsvp-close').addEventListener('click', closeRsvpModal);
    document.getElementById('rsvp-backdrop').addEventListener('click', closeRsvpModal);

    const choiceBtns = document.querySelectorAll('.rsvp-choice-btn');
    const attendingFields = document.getElementById('rsvp-attending-fields');

    choiceBtns.forEach((b) => {
      b.addEventListener('click', () => {
        choiceBtns.forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        rsvpAttending = b.dataset.attending;
        attendingFields.classList.toggle('hidden', rsvpAttending === 'no');
      });
    });

    const submitBtn = document.getElementById('rsvp-submit-btn');
    submitBtn.addEventListener('click', async () => {
      const name = document.getElementById('rsvp-name').value.trim();
      if (!name) { showToast('Please enter your name 😊'); return; }

      const pax = Number(document.getElementById('rsvp-pax').value) || 1;
      const relation = document.getElementById('rsvp-relation').value || 'Guest';
      const dietary = document.getElementById('rsvp-dietary').value.trim();
      const note = document.getElementById('rsvp-note').value.trim();

      saveGuestName(name);
      saveGuestRelation(relation);

      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving RSVP...';

      try {
        const res = await fetch('/api/rsvp', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, attending: rsvpAttending, pax, relation, dietary, note }),
        });
        if (!res.ok) throw new Error('Failed to save RSVP');

        document.getElementById('rsvp-dietary').value = '';
        document.getElementById('rsvp-note').value = '';
        closeRsvpModal();
        showToast(rsvpAttending === 'yes' ? '🎉 Thank you! Your RSVP is confirmed!' : '💐 Thank you for letting us know!');
      } catch (err) {
        console.error('RSVP submit error:', err);
        showToast('❌ Could not save RSVP. Please try again.');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Confirm RSVP 💌';
      }
    });
  }

  /* ════════════════════════════════════════
     QR CODE MODAL
  ════════════════════════════════════════ */
  let qrGenerated = false;
  function openQrModal() {
    const modal = document.getElementById('qr-modal');
    modal.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';

    const url = window.location.origin + window.location.pathname;
    document.getElementById('qr-url').textContent = url;

    if (!qrGenerated && typeof QRCode !== 'undefined') {
      const container = document.getElementById('qr-code-container');
      container.innerHTML = '';
      new QRCode(container, {
        text: url,
        width: 200,
        height: 200,
        colorDark: '#7c2d44',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.H,
      });
      qrGenerated = true;
    }
  }
  window.openQrModal = openQrModal;

  function initQr() {
    document.getElementById('qr-close').addEventListener('click', closeQrModal);
    document.getElementById('qr-backdrop').addEventListener('click', closeQrModal);
    document.getElementById('copy-url-btn').addEventListener('click', () => {
      const url = window.location.origin + window.location.pathname;
      navigator.clipboard.writeText(url).then(() => showToast('📋 Link copied to clipboard!'));
    });
  }

  function closeQrModal() {
    document.getElementById('qr-modal').setAttribute('hidden', '');
    document.body.style.overflow = '';
  }

  /* ════════════════════════════════════════
     PIN-PROTECTED COUPLE DASHBOARD & BULK EXPORT
  ════════════════════════════════════════ */
  function openCoupleDashboard() {
    const modal = document.getElementById('admin-modal');
    modal.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';

    if (couplePin) {
      showUnlockedDashboard();
    } else {
      document.getElementById('admin-pin-gate').classList.remove('hidden');
      document.getElementById('admin-panel').classList.add('hidden');
      setTimeout(() => document.getElementById('admin-pin-input').focus(), 80);
    }
  }
  window.openCoupleDashboard = openCoupleDashboard;

  function closeCoupleDashboard() {
    document.getElementById('admin-modal').setAttribute('hidden', '');
    document.body.style.overflow = '';
  }

  async function showUnlockedDashboard() {
    document.getElementById('admin-pin-gate').classList.add('hidden');
    document.getElementById('admin-panel').classList.remove('hidden');
    applySiteSettingsToUI();
    updateAdminStats();
    renderAdminMedia();
    renderAdminWishes();
    await fetchAdminRsvps();
  }

  function updateAdminStats() {
    const galleryCount = mediaItems.filter((m) => !m.isStory).length;
    const storyCount = mediaItems.filter((m) => m.isStory).length;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
    set('stat-media', galleryCount);
    set('stat-stories', storyCount);
    set('stat-wishes', messages.length);
    set('stat-rsvp-pax', rsvpData.summary ? rsvpData.summary.totalPax : 0);
  }

  async function fetchAdminRsvps() {
    if (!couplePin) return;
    try {
      const res = await fetch('/api/rsvp', {
        headers: { 'x-couple-pin': couplePin },
      });
      if (res.status === 401) {
        lockCoupleDashboard();
        return;
      }
      const data = await res.json();
      if (data.success) {
        rsvpData = data;
        updateAdminStats();
        renderAdminRsvps();
      }
    } catch (err) {
      console.error('Admin RSVP fetch error:', err);
    }
  }

  function lockCoupleDashboard() {
    couplePin = '';
    sessionStorage.removeItem('weddingCouplePin');
    document.getElementById('admin-pin-input').value = '';
    document.getElementById('admin-pin-gate').classList.remove('hidden');
    document.getElementById('admin-panel').classList.add('hidden');
  }

  function createAdminMediaRow(item) {
    const row = document.createElement('div');
    row.className = 'admin-item-row';
    const thumb =
      item.type === 'video'
        ? `<video src="${escHtml(item.storageUrl)}" muted preload="metadata"></video>`
        : `<img src="${escHtml(item.storageUrl)}" loading="lazy" alt="" />`;
    const relLabel = normalizeRelation(item.relation);
    row.innerHTML = `
      <div class="admin-thumb">${thumb}</div>
      <div class="admin-item-info">
        <div class="admin-item-title">
          <strong>${escHtml(item.name)}</strong>
          <span class="admin-pill pill-rel">${escHtml(relLabel)}</span>
          ${item.isStory ? '<span class="admin-pill pill-story">Story</span>' : '<span class="admin-pill">Gallery</span>'}
          ${item.tag ? `<span class="admin-pill pill-tag">${escHtml(item.tag)}</span>` : ''}
          ${item.pinned ? '<span class="admin-pill pill-pin">📌 Pinned</span>' : ''}
        </div>
        <div class="admin-item-sub">${escHtml(item.caption || 'No caption')} · ❤️ ${item.likes || 0} · ${fmtDate(item.ts)}</div>
      </div>
      <div class="admin-item-actions">
        <button type="button" class="btn-admin-act btn-pin" title="${item.pinned ? 'Unpin' : 'Pin to top'}">${item.pinned ? 'Unpin' : '📌 Pin'}</button>
        <button type="button" class="btn-admin-act btn-del" title="Delete permanently">🗑️</button>
      </div>`;

    row.querySelector('.btn-pin').addEventListener('click', async () => {
      const action = item.pinned ? 'unpin' : 'pin';
      const res = await fetch('/api/media', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
        body: JSON.stringify({ action, id: item.id }),
      });
      if (res.ok) {
        showToast(action === 'pin' ? '📌 Pinned to top!' : 'Unpinned');
        await fetchMedia();
      } else {
        showToast('❌ Action failed');
      }
    });

    row.querySelector('.btn-del').addEventListener('click', async () => {
      if (!confirm(`Delete this ${item.type} by ${item.name}? This cannot be undone.`)) return;
      const res = await fetch('/api/media', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
        body: JSON.stringify({ action: 'delete', id: item.id, storageUrl: item.storageUrl }),
      });
      if (res.ok) {
        showToast('🗑️ Deleted memory');
        await fetchMedia();
      } else {
        showToast('❌ Could not delete');
      }
    });

    return row;
  }

  function renderAdminMedia() {
    const list = document.getElementById('admin-media-list');
    if (!list) return;

    let items = [...mediaItems];
    if (adminMediaRelationFilter !== 'all') {
      items = items.filter((m) => normalizeRelation(m.relation) === adminMediaRelationFilter);
    }

    if (!items.length) {
      list.innerHTML = '<p class="admin-empty">No photos or stories match this relation yet.</p>';
      return;
    }

    list.innerHTML = '';

    if (adminMediaGroupByRelation) {
      // Auto-sort by relation group order, then pinned, then newest
      items.sort((a, b) => {
        const rDiff = relationRank(a.relation) - relationRank(b.relation);
        if (rDiff !== 0) return rDiff;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.ts || 0) - (a.ts || 0);
      });

      const grouped = new Map();
      items.forEach((item) => {
        const key = normalizeRelation(item.relation);
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(item);
      });

      for (const [relKey, groupItems] of grouped.entries()) {
        const groupHeader = document.createElement('div');
        groupHeader.className = 'admin-relation-group-header';
        groupHeader.innerHTML = `
          <span>${escHtml(relationDisplayLabel(relKey))}</span>
          <span class="admin-group-count">${groupItems.length} ${groupItems.length === 1 ? 'item' : 'items'}</span>`;
        list.appendChild(groupHeader);

        groupItems.forEach((item) => list.appendChild(createAdminMediaRow(item)));
      }
    } else {
      items.forEach((item) => list.appendChild(createAdminMediaRow(item)));
    }
  }

  function renderAdminWishes() {
    const list = document.getElementById('admin-wishes-list');
    if (!list) return;
    if (!messages.length) {
      list.innerHTML = '<p class="admin-empty">No guest wishes yet.</p>';
      return;
    }
    list.innerHTML = '';
    messages.forEach((msg) => {
      const row = document.createElement('div');
      row.className = 'admin-item-row';
      row.innerHTML = `
        <div class="admin-item-info">
          <div class="admin-item-title">
            <strong>${escHtml(msg.name)}</strong>
            <span class="admin-pill">${escHtml(msg.relation || 'Guest')}</span>
            ${msg.audioUrl ? '<span class="admin-pill pill-story">🎙️ Voice</span>' : ''}
            ${msg.pinned ? '<span class="admin-pill pill-pin">📌 Pinned</span>' : ''}
          </div>
          <div class="admin-item-sub">${escHtml(msg.message || msg.text || '(Voice wish only)')} · ${fmtDate(msg.createdAt || msg.ts)}</div>
        </div>
        <div class="admin-item-actions">
          <button type="button" class="btn-admin-act btn-pin">${msg.pinned ? 'Unpin' : '📌 Pin'}</button>
          <button type="button" class="btn-admin-act btn-del">🗑️</button>
        </div>`;

      row.querySelector('.btn-pin').addEventListener('click', async () => {
        const action = msg.pinned ? 'unpin' : 'pin';
        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
          body: JSON.stringify({ action, id: msg.id }),
        });
        if (res.ok) {
          showToast(action === 'pin' ? '📌 Wish pinned!' : 'Unpinned');
          await fetchMessages();
        }
      });

      row.querySelector('.btn-del').addEventListener('click', async () => {
        if (!confirm(`Delete wish from ${msg.name}?`)) return;
        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
          body: JSON.stringify({ action: 'delete', id: msg.id, audioUrl: msg.audioUrl || '' }),
        });
        if (res.ok) {
          showToast('🗑️ Wish deleted');
          await fetchMessages();
        }
      });

      list.appendChild(row);
    });
  }

  function renderAdminRsvps() {
    const sumEl = document.getElementById('admin-rsvp-summary');
    const list = document.getElementById('admin-rsvp-list');
    if (!sumEl || !list) return;

    const s = rsvpData.summary || { totalResponses: 0, attendingCount: 0, totalPax: 0, declinedCount: 0 };
    sumEl.innerHTML = `
      <span>✅ Attending: <strong>${s.attendingCount}</strong> (${s.totalPax} pax)</span>
      <span>💐 Declined: <strong>${s.declinedCount}</strong></span>
      <span>📬 Total Responses: <strong>${s.totalResponses}</strong></span>`;

    const rsvps = rsvpData.rsvps || [];
    if (!rsvps.length) {
      list.innerHTML = '<p class="admin-empty">No RSVPs received yet.</p>';
      return;
    }

    list.innerHTML = '';
    rsvps.forEach((r) => {
      const row = document.createElement('div');
      row.className = 'admin-item-row';
      row.innerHTML = `
        <div class="admin-item-info">
          <div class="admin-item-title">
            <strong>${escHtml(r.name)}</strong>
            ${r.attending === 'yes'
              ? `<span class="admin-pill pill-ok">✅ Attending · ${r.pax} pax</span>`
              : '<span class="admin-pill pill-no">Declined</span>'}
            <span class="admin-pill">${escHtml(r.relation || 'Guest')}</span>
          </div>
          <div class="admin-item-sub">
            ${r.dietary ? `🍽️ ${escHtml(r.dietary)} · ` : ''}
            ${r.note ? `"${escHtml(r.note)}" · ` : ''}
            ${fmtDate(r.createdAt)}
          </div>
        </div>
        <div class="admin-item-actions">
          <button type="button" class="btn-admin-act btn-del">🗑️</button>
        </div>`;

      row.querySelector('.btn-del').addEventListener('click', async () => {
        if (!confirm(`Remove RSVP from ${r.name}?`)) return;
        const res = await fetch('/api/rsvp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
          body: JSON.stringify({ action: 'delete', id: r.id }),
        });
        if (res.ok) {
          showToast('🗑️ RSVP removed');
          await fetchAdminRsvps();
        }
      });

      list.appendChild(row);
    });
  }

  async function downloadAllMemoriesZip() {
    if (typeof JSZip === 'undefined') {
      showToast('❌ ZIP library not loaded. Please refresh and try again.');
      return;
    }

    const zipBtn = document.getElementById('btn-download-zip');
    const progWrap = document.getElementById('zip-progress');
    const progFill = document.getElementById('zip-progress-fill');
    const progLabel = document.getElementById('zip-progress-label');

    const voiceMsgs = messages.filter((m) => m.audioUrl);
    const totalFiles = mediaItems.length + voiceMsgs.length;

    if (totalFiles === 0 && messages.length === 0) {
      showToast('Nothing to download yet!');
      return;
    }

    zipBtn.disabled = true;
    zipBtn.textContent = 'Bundling memories…';
    progWrap.style.display = 'flex';
    progFill.style.width = '5%';
    progLabel.textContent = '5%';

    try {
      const zip = new JSZip();
      let done = 0;

      // Add formatted text guestbook inside the ZIP
      const wishesTxt = messages.map((m, idx) =>
        `#${idx + 1} — ${m.name} (${m.relation || 'Guest'}) [${fmtDate(m.createdAt || m.ts)}]\n${m.message || m.text || '(Voice wish)'}\n${m.audioUrl ? 'Voice note: ' + m.audioUrl + '\n' : ''}`
      ).join('\n----------------------------------------\n\n');
      zip.file('wishes-guestbook.txt', `Yana & Daniel — Wedding Wishes (${messages.length})\n========================================\n\n${wishesTxt}`);

      // Fetch media files
      for (const item of mediaItems) {
        try {
          const resp = await fetch(item.storageUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            const extFromUrl = (item.storageUrl.split('?')[0].split('.').pop() || '').slice(0, 5);
            const ext = /^[a-zA-Z0-9]+$/.test(extFromUrl)
              ? extFromUrl
              : item.type === 'video' ? 'mp4' : 'jpg';
            const folder = item.isStory ? 'stories' : item.type === 'video' ? 'videos' : 'photos';
            const relFolder = safeFilename(normalizeRelation(item.relation));
            const fname = `${folder}/${relFolder}/${safeFilename(item.name)}-${item.id}.${ext}`;
            zip.file(fname, blob);
          }
        } catch (e) {
          console.warn('Skipped file in zip:', item.id, e);
        }
        done++;
        const pct = Math.min(90, Math.round((done / Math.max(1, totalFiles)) * 85) + 5);
        progFill.style.width = pct + '%';
        progLabel.textContent = pct + '%';
      }

      // Fetch voice wishes
      for (const msg of voiceMsgs) {
        try {
          const resp = await fetch(msg.audioUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            const ext = (msg.audioUrl.split('?')[0].split('.').pop() || 'webm').slice(0, 5);
            zip.file(`voice-wishes/${safeFilename(msg.name)}-${msg.id}.${ext}`, blob);
          }
        } catch (e) {
          console.warn('Skipped voice in zip:', msg.id, e);
        }
        done++;
        const pct = Math.min(92, Math.round((done / Math.max(1, totalFiles)) * 85) + 5);
        progFill.style.width = pct + '%';
        progLabel.textContent = pct + '%';
      }

      progLabel.textContent = 'Zipping…';
      const content = await zip.generateAsync({ type: 'blob' }, (meta) => {
        const pct = 90 + Math.round((meta.percent || 0) * 0.1);
        progFill.style.width = pct + '%';
        progLabel.textContent = pct + '%';
      });

      const dlUrl = URL.createObjectURL(content);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `Yana-Daniel-Wedding-Memories-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 4000);

      showToast('📦 All memories downloaded!');
    } catch (err) {
      console.error('ZIP export error:', err);
      showToast('❌ Export failed: ' + err.message);
    } finally {
      zipBtn.disabled = false;
      zipBtn.textContent = '⬇️ Download All Memories (.zip)';
      setTimeout(() => { progWrap.style.display = 'none'; }, 1000);
    }
  }

  function exportPrintableGuestbook() {
    const win = window.open('', '_blank');
    if (!win) {
      showToast('⚠️ Please allow pop-ups to open the printable guestbook.');
      return;
    }

    const cards = messages.map((m) => `
      <div class="wish ${m.pinned ? 'pinned' : ''}">
        <div class="wish-head">
          <strong>${escHtml(m.name)}</strong>
          <span>${escHtml(m.relation || 'Guest')} · ${escHtml(fmtDate(m.createdAt || m.ts))}</span>
        </div>
        ${(m.message || m.text) ? `<p class="wish-text">"${escHtml(m.message || m.text)}"</p>` : ''}
        ${m.audioUrl ? `<p class="wish-voice">🎙️ Includes Voice Wish (${fmtSeconds(m.audioDuration)})</p>` : ''}
      </div>`).join('');

    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>Yana & Daniel — Wedding Guestbook Keepsake</title>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,600;1,400&family=Inter:wght@300;400;600&display=swap" rel="stylesheet" />
  <style>
    body { font-family: 'Inter', sans-serif; color: #3a2a35; background: #fdf9f4; margin: 0; padding: 40px; }
    .cover { text-align: center; padding-bottom: 32px; border-bottom: 2px solid #f0d0dc; margin-bottom: 32px; }
    h1 { font-family: 'Cormorant Garamond', serif; font-size: 3rem; font-weight: 400; margin: 0; color: #7c2d44; }
    .sub { color: #7a6070; letter-spacing: 0.14em; text-transform: uppercase; font-size: 0.85rem; margin-top: 8px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 18px; }
    .wish { background: #fff; border: 1px solid #f0d8e0; border-left: 4px solid #e8a0b0; border-radius: 10px; padding: 16px 18px; break-inside: avoid; }
    .wish.pinned { border-left-color: #c9a84c; background: #fffcf5; }
    .wish-head { display: flex; justify-content: space-between; gap: 8px; font-size: 0.82rem; margin-bottom: 8px; color: #7a6070; }
    .wish-head strong { color: #3a2a35; font-size: 0.95rem; }
    .wish-text { font-family: 'Cormorant Garamond', serif; font-size: 1.2rem; font-style: italic; line-height: 1.5; margin: 0; }
    .wish-voice { font-size: 0.78rem; color: #c97b90; margin-top: 8px; }
    @media print { body { background: #fff; padding: 16px; } }
  </style>
</head>
<body>
  <div class="cover">
    <h1>Yana &amp; Daniel</h1>
    <div class="sub">Wedding Wishes Keepsake · June 03, 2029 · ${messages.length} Wishes</div>
  </div>
  <div class="grid">${cards || '<p>No wishes yet.</p>'}</div>
  <script>window.onload = () => setTimeout(() => window.print(), 400);</script>
</body>
</html>`);
    win.document.close();
  }

  function exportJsonBackup() {
    const backup = {
      exportedAt: new Date().toISOString(),
      couple: 'Yana & Daniel',
      mediaItems,
      messages,
      rsvps: rsvpData.rsvps || [],
      settings: siteSettings,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yana-daniel-wedding-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast('📄 Backup JSON downloaded!');
  }

  function initCoupleDashboard() {
    document.getElementById('admin-close').addEventListener('click', closeCoupleDashboard);
    document.getElementById('admin-backdrop').addEventListener('click', closeCoupleDashboard);
    document.getElementById('admin-logout-btn').addEventListener('click', lockCoupleDashboard);

    const pinInput = document.getElementById('admin-pin-input');
    const pinBtn = document.getElementById('admin-pin-submit');

    async function tryUnlock() {
      const pin = pinInput.value.trim();
      if (!pin) { showToast('Please enter PIN'); return; }
      pinBtn.disabled = true;
      pinBtn.textContent = 'Checking…';
      try {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-couple-pin': pin },
          body: JSON.stringify({ action: 'verify', pin }),
        });
        if (!res.ok) {
          showToast('❌ Incorrect PIN');
          return;
        }
        couplePin = pin;
        sessionStorage.setItem('weddingCouplePin', pin);
        showToast('🔓 Couple Dashboard unlocked');
        await showUnlockedDashboard();
      } catch {
        showToast('❌ Could not verify PIN');
      } finally {
        pinBtn.disabled = false;
        pinBtn.textContent = 'Unlock';
      }
    }

    pinBtn.addEventListener('click', tryUnlock);
    pinInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryUnlock(); });

    // Admin tabs
    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        activeAdminTab = tab.dataset.adminTab;
        document.querySelectorAll('.admin-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        document.querySelectorAll('.admin-tab-pane').forEach((p) => p.classList.add('hidden'));
        const pane = document.getElementById(`admin-pane-${activeAdminTab}`);
        if (pane) pane.classList.remove('hidden');
        if (activeAdminTab === 'rsvps') fetchAdminRsvps();
      });
    });

    // Upload DuitNow QR image
    document.getElementById('admin-upload-qr-btn').addEventListener('click', async () => {
      const fileEl = document.getElementById('admin-duitnow-file');
      const file = fileEl.files && fileEl.files[0];
      if (!file) { showToast('Choose a DuitNow QR image first'); return; }
      const btn = document.getElementById('admin-upload-qr-btn');
      btn.disabled = true;
      btn.textContent = 'Uploading…';
      try {
        const url = await uploadFileToBlob(file, 'wedding-settings', {
          clientPayload: { kind: 'duitnow-qr', pin: couplePin },
          extraHeaders: { 'x-couple-pin': couplePin },
        });
        document.getElementById('admin-duitnow-url').value = url;
        showToast('✅ QR uploaded! Click Save to publish.');
      } catch (err) {
        showToast('❌ Upload failed: ' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '⬆️ Upload QR';
      }
    });

    // Save Salam Kaut / DuitNow settings
    document.getElementById('admin-save-settings-btn').addEventListener('click', async () => {
      const btn = document.getElementById('admin-save-settings-btn');
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        const payload = {
          action: 'save_settings',
          duitnowQrUrl: document.getElementById('admin-duitnow-url').value.trim(),
          bankName: document.getElementById('admin-bank-name').value.trim(),
          accountName: document.getElementById('admin-account-name').value.trim(),
          accountNumber: document.getElementById('admin-account-number').value.trim(),
          registryUrl: document.getElementById('admin-registry-url').value.trim(),
          giftNote: document.getElementById('admin-gift-note').value.trim(),
        };
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Save failed');
        siteSettings = data.settings;
        applySiteSettingsToUI();
        showToast('💾 Salam Kaut settings saved!');
      } catch (err) {
        showToast('❌ ' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '💾 Save Salam Kaut Details';
      }
    });

    // Admin media relation grouping toggle & filter
    const byRelBtn = document.getElementById('admin-media-by-relation');
    const chronoBtn = document.getElementById('admin-media-chronological');
    const relFilterSel = document.getElementById('admin-relation-filter');

    if (byRelBtn && chronoBtn) {
      byRelBtn.addEventListener('click', () => {
        adminMediaGroupByRelation = true;
        byRelBtn.classList.add('active');
        chronoBtn.classList.remove('active');
        renderAdminMedia();
      });
      chronoBtn.addEventListener('click', () => {
        adminMediaGroupByRelation = false;
        chronoBtn.classList.add('active');
        byRelBtn.classList.remove('active');
        renderAdminMedia();
      });
    }
    if (relFilterSel) {
      relFilterSel.addEventListener('change', () => {
        adminMediaRelationFilter = relFilterSel.value;
        renderAdminMedia();
      });
    }

    // Export actions
    document.getElementById('btn-download-zip').addEventListener('click', downloadAllMemoriesZip);
    document.getElementById('btn-export-guestbook').addEventListener('click', exportPrintableGuestbook);
    document.getElementById('btn-export-json').addEventListener('click', exportJsonBackup);

    // Couple Custom Songs Upload & Ambient Music Settings
    const uploadSongBtn = document.getElementById('admin-upload-song-btn');
    if (uploadSongBtn) {
      uploadSongBtn.addEventListener('click', async () => {
        const fileInput = document.getElementById('admin-song-file');
        const titleInput = document.getElementById('admin-song-title');
        const catSelect = document.getElementById('admin-song-category');
        const file = fileInput.files && fileInput.files[0];
        const title = titleInput.value.trim();

        if (!file) { showToast('Choose an MP3 / audio file first 🎵'); return; }
        if (!title) { showToast('Enter a song title & artist'); return; }

        uploadSongBtn.disabled = true;
        uploadSongBtn.textContent = 'Uploading…';
        try {
          const url = await uploadFileToBlob(file, 'wedding-songs', {
            clientPayload: { kind: 'song', pin: couplePin },
            extraHeaders: { 'x-couple-pin': couplePin },
          });
          const res = await fetch('/api/admin', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
            body: JSON.stringify({
              action: 'add_song',
              title,
              category: catSelect.value || 'Couple Picks',
              url,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Could not save track');
          siteSettings = data.settings;
          titleInput.value = '';
          fileInput.value = '';
          applySiteSettingsToUI();
          showToast('🎵 Track added to Wedding Playlist!');
        } catch (err) {
          showToast('❌ ' + (err.message || 'Song upload failed'));
        } finally {
          uploadSongBtn.disabled = false;
          uploadSongBtn.textContent = '⬆️ Upload Track';
        }
      });
    }

    const saveAmbientBtn = document.getElementById('admin-save-ambient-btn');
    if (saveAmbientBtn) {
      saveAmbientBtn.addEventListener('click', async () => {
        const sel = document.getElementById('admin-ambient-select');
        const opt = sel.options[sel.selectedIndex];
        saveAmbientBtn.disabled = true;
        saveAmbientBtn.textContent = 'Saving…';
        try {
          const res = await fetch('/api/admin', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
            body: JSON.stringify({
              action: 'save_ambient',
              ambientMusicUrl: opt ? opt.value : '',
              ambientMusicTitle: opt ? opt.textContent : '',
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Could not save ambient music');
          siteSettings = data.settings;
          if (ambientAudio) {
            ambientAudio.pause();
            ambientAudio = null;
            ambientPlaying = false;
            updateAmbientFabUI();
          }
          showToast('✨ Ambient soundtrack updated!');
        } catch (err) {
          showToast('❌ ' + err.message);
        } finally {
          saveAmbientBtn.disabled = false;
          saveAmbientBtn.textContent = '💾 Save';
        }
      });
    }
  }

  function getAllSongsCatalog() {
    const custom = Array.isArray(siteSettings.customSongs) ? siteSettings.customSongs : [];
    return [
      ...custom.map((s) => ({ ...s, isCustom: true })),
      ...BUILTIN_SONGS.map((s) => ({ ...s, isCustom: false })),
    ];
  }

  function renderMusicSelectOptions() {
    const musicSelect = document.getElementById('music-select');
    const ambientSelect = document.getElementById('admin-ambient-select');
    const catalog = getAllSongsCatalog();

    // Group by category
    const groups = new Map();
    catalog.forEach((song) => {
      const cat = song.isCustom ? `💖 ${song.category || 'Couple Picks'}` : song.category;
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(song);
    });

    if (musicSelect) {
      const prevVal = musicSelect.value;
      musicSelect.innerHTML = '<option value="" data-title="">— No Music —</option>';
      for (const [cat, tracks] of groups.entries()) {
        const og = document.createElement('optgroup');
        og.label = cat;
        tracks.forEach((t) => {
          const opt = document.createElement('option');
          opt.value = t.url;
          opt.setAttribute('data-title', t.title);
          opt.textContent = t.title;
          og.appendChild(opt);
        });
        musicSelect.appendChild(og);
      }
      if (prevVal) musicSelect.value = prevVal;
    }

    if (ambientSelect) {
      ambientSelect.innerHTML = '<option value="">— Disabled —</option>';
      for (const [cat, tracks] of groups.entries()) {
        const og = document.createElement('optgroup');
        og.label = cat;
        tracks.forEach((t) => {
          const opt = document.createElement('option');
          opt.value = t.url;
          opt.textContent = t.title;
          og.appendChild(opt);
        });
        ambientSelect.appendChild(og);
      }
      if (siteSettings.ambientMusicUrl) {
        ambientSelect.value = siteSettings.ambientMusicUrl;
      }
    }
  }

  function renderAdminSongs() {
    const list = document.getElementById('admin-songs-list');
    if (!list) return;
    const custom = Array.isArray(siteSettings.customSongs) ? siteSettings.customSongs : [];
    if (!custom.length) {
      list.innerHTML = '<p class="admin-empty">No custom tracks uploaded yet. Upload your favorite Malay or romantic MP3s above!</p>';
      return;
    }
    list.innerHTML = '';
    custom.forEach((song) => {
      const row = document.createElement('div');
      row.className = 'admin-item-row';
      row.innerHTML = `
        <div class="admin-item-info">
          <div class="admin-item-title">
            <strong>🎵 ${escHtml(song.title)}</strong>
            <span class="admin-pill pill-story">${escHtml(song.category || 'Couple Picks')}</span>
          </div>
          <audio controls preload="none" src="${escHtml(song.url)}" style="width:100%;height:32px;margin-top:6px;"></audio>
        </div>
        <div class="admin-item-actions">
          <button type="button" class="btn-admin-act btn-del">🗑️</button>
        </div>`;

      row.querySelector('.btn-del').addEventListener('click', async () => {
        if (!confirm(`Remove "${song.title}" from the wedding playlist?`)) return;
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-couple-pin': couplePin },
          body: JSON.stringify({ action: 'delete_song', id: song.id }),
        });
        const data = await res.json();
        if (res.ok) {
          siteSettings = data.settings;
          applySiteSettingsToUI();
          showToast('🗑️ Track removed');
        }
      });

      list.appendChild(row);
    });
  }

  /* ════════════════════════════════════════
     AMBIENT BACKGROUND MUSIC FAB
  ════════════════════════════════════════ */
  function updateAmbientFabUI() {
    const fab = document.getElementById('ambient-music-fab');
    const icon = document.getElementById('ambient-fab-icon');
    const label = document.getElementById('ambient-fab-label');
    if (!fab) return;
    fab.classList.toggle('playing', ambientPlaying);
    if (icon) icon.textContent = ambientPlaying ? '🔊' : '🎵';
    if (label) label.textContent = ambientPlaying ? 'Playing' : 'Music';
  }

  function pauseAmbientForForegroundAudio() {
    if (ambientPlaying && ambientAudio) {
      ambientAudio.pause();
      ambientPlaying = false;
      updateAmbientFabUI();
    }
  }

  function initAmbientMusic() {
    const fab = document.getElementById('ambient-music-fab');
    if (!fab) return;

    fab.addEventListener('click', () => {
      const url = siteSettings.ambientMusicUrl;
      if (!url) {
        showToast('🎵 Ambient music is disabled by the couple');
        return;
      }

      if (ambientPlaying && ambientAudio) {
        ambientAudio.pause();
        ambientPlaying = false;
        updateAmbientFabUI();
        return;
      }

      if (!ambientAudio || ambientAudio.src !== url) {
        if (ambientAudio) ambientAudio.pause();
        ambientAudio = new Audio(url);
        ambientAudio.loop = true;
        ambientAudio.volume = 0.36;
      }

      ambientAudio.play().then(() => {
        ambientPlaying = true;
        updateAmbientFabUI();
        showToast(`🎵 Playing: ${siteSettings.ambientMusicTitle || 'Wedding Soundtrack'}`);
      }).catch(() => {
        showToast('⚠️ Could not start audio — tap again');
      });
    });
  }

  /* ════════════════════════════════════════
     CAMERA LOGIC (LIVE FILTERS · FRAMES · 3s SELF-TIMER · PHOTO BOOTH 3-SHOT)
  ════════════════════════════════════════ */
  let cameraStream = null;
  let cameraFacingMode = 'user';
  let cameraMode = 'photo'; // 'photo' | 'booth' | 'video'
  let cameraTimerSeconds = 0; // 0 or 3
  let cameraActiveFilter = 'none';
  let cameraActiveFilterName = 'Normal';
  let cameraActiveFrame = 'none';
  let cameraBusy = false;
  let mediaRecorder = null;
  let recordedChunks = [];
  let recordingInterval = null;
  let recordingStartTime = null;

  function initCamera() {
    const trigger = document.getElementById('open-camera-btn');
    const modal = document.getElementById('camera-modal');
    const closeBtn = document.getElementById('camera-close');
    const video = document.getElementById('camera-video');
    const flipBtn = document.getElementById('camera-flip-btn');
    const timerBtn = document.getElementById('camera-timer-btn');
    const captureBtn = document.getElementById('camera-capture-btn');
    const retryBtn = document.getElementById('camera-retry-btn');
    const useBtn = document.getElementById('camera-use-btn');
    const photoModeBtn = document.getElementById('mode-btn-photo');
    const boothModeBtn = document.getElementById('mode-btn-booth');
    const videoModeBtn = document.getElementById('mode-btn-video');
    const previewContainer = document.getElementById('camera-preview-container');
    const previewImg = document.getElementById('camera-preview-img');
    const previewVid = document.getElementById('camera-preview-vid');
    const recIndicator = document.getElementById('camera-recording-indicator');
    const timerLabel = document.getElementById('recording-timer');
    const countdownEl = document.getElementById('camera-countdown');
    const flashEl = document.getElementById('camera-flash');
    const boothStatusEl = document.getElementById('camera-booth-status');
    const frameOverlayEl = document.getElementById('camera-frame-overlay');
    const camFiltersScroll = document.getElementById('camera-filters-scroll');
    const camFramesScroll = document.getElementById('camera-frames-scroll');
    const effectsBar = document.getElementById('camera-effects-bar');
    let capturedFile = null;

    // Populate live camera filter strip & frame strip
    if (camFiltersScroll) {
      camFiltersScroll.innerHTML = '';
      STYLED_FILTERS.forEach((f, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `cam-chip ${idx === 0 ? 'active' : ''}`;
        b.textContent = f.name;
        b.addEventListener('click', () => {
          camFiltersScroll.querySelectorAll('.cam-chip').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          cameraActiveFilter = f.css;
          cameraActiveFilterName = f.name;
          video.style.filter = f.css === 'none' ? '' : f.css;
        });
        camFiltersScroll.appendChild(b);
      });
    }

    if (camFramesScroll) {
      camFramesScroll.innerHTML = '';
      WEDDING_FRAMES.forEach((fr, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `cam-chip cam-frame-chip ${idx === 0 ? 'active' : ''}`;
        b.textContent = fr.name;
        b.addEventListener('click', () => {
          camFramesScroll.querySelectorAll('.cam-chip').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          cameraActiveFrame = fr.id;
          frameOverlayEl.className = `camera-frame-overlay cam-ov-${fr.id}`;
        });
        camFramesScroll.appendChild(b);
      });
    }

    if (timerBtn) {
      timerBtn.addEventListener('click', () => {
        cameraTimerSeconds = cameraTimerSeconds === 0 ? 3 : 0;
        timerBtn.textContent = cameraTimerSeconds ? `⏱️ ${cameraTimerSeconds}s` : '⏱️ Off';
        timerBtn.classList.toggle('active', cameraTimerSeconds > 0);
      });
    }

    trigger.addEventListener('click', async (e) => {
      e.stopPropagation();
      modal.removeAttribute('hidden');
      document.body.style.overflow = 'hidden';
      await startCamera();
    });

    closeBtn.addEventListener('click', stopCameraAndClose);
    document.getElementById('camera-backdrop').addEventListener('click', stopCameraAndClose);

    function stopCameraAndClose() {
      cameraBusy = false;
      stopCamera();
      modal.setAttribute('hidden', '');
      document.body.style.overflow = '';
      resetCameraUI();
    }

    async function startCamera() {
      stopCamera();
      try {
        const constraints = {
          video: { facingMode: cameraFacingMode },
          audio: cameraMode === 'video',
        };
        cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
        video.srcObject = cameraStream;
        video.style.filter = cameraActiveFilter === 'none' ? '' : cameraActiveFilter;
        video.play().catch(() => {});
        video.hidden = false;
      } catch (err) {
        console.error('Camera access failed:', err);
        showToast('❌ Camera access failed: ' + (err.message || 'Check permissions'));
        stopCameraAndClose();
      }
    }

    function stopCamera() {
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
        cameraStream = null;
      }
      video.srcObject = null;
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
      }
      clearInterval(recordingInterval);
    }

    function resetCameraUI() {
      capturedFile = null;
      cameraBusy = false;
      previewContainer.hidden = true;
      previewImg.hidden = true;
      previewVid.hidden = true;
      previewVid.src = '';
      video.hidden = false;
      captureBtn.hidden = false;
      retryBtn.hidden = true;
      useBtn.hidden = true;
      flipBtn.hidden = false;
      if (timerBtn) timerBtn.hidden = cameraMode === 'video';
      if (effectsBar) effectsBar.classList.toggle('hidden', cameraMode === 'video');
      if (countdownEl) countdownEl.classList.add('hidden');
      if (boothStatusEl) boothStatusEl.classList.add('hidden');
      recIndicator.hidden = true;
      document.querySelector('.camera-container').classList.remove('recording');
    }

    function setCameraMode(mode) {
      if (mediaRecorder && mediaRecorder.state === 'recording') return;
      if (cameraBusy) return;
      cameraMode = mode;
      photoModeBtn.classList.toggle('active', mode === 'photo');
      if (boothModeBtn) boothModeBtn.classList.toggle('active', mode === 'booth');
      videoModeBtn.classList.toggle('active', mode === 'video');
      resetCameraUI();
      startCamera();
    }

    flipBtn.addEventListener('click', async () => {
      if (cameraBusy) return;
      cameraFacingMode = cameraFacingMode === 'user' ? 'environment' : 'user';
      await startCamera();
    });

    photoModeBtn.addEventListener('click', () => setCameraMode('photo'));
    if (boothModeBtn) boothModeBtn.addEventListener('click', () => setCameraMode('booth'));
    videoModeBtn.addEventListener('click', () => setCameraMode('video'));

    function runCountdown(seconds) {
      return new Promise((resolve) => {
        if (!seconds || seconds <= 0) { resolve(); return; }
        let rem = seconds;
        countdownEl.textContent = String(rem);
        countdownEl.classList.remove('hidden');
        const iv = setInterval(() => {
          rem--;
          if (rem <= 0) {
            clearInterval(iv);
            countdownEl.classList.add('hidden');
            resolve();
          } else {
            countdownEl.textContent = String(rem);
          }
        }, 850);
      });
    }

    function triggerFlash() {
      if (!flashEl) return;
      flashEl.classList.remove('flash-now');
      flashEl.offsetWidth;
      flashEl.classList.add('flash-now');
    }

    captureBtn.addEventListener('click', async () => {
      if (cameraBusy) return;
      if (cameraMode === 'photo') {
        cameraBusy = true;
        if (cameraTimerSeconds > 0) await runCountdown(cameraTimerSeconds);
        triggerFlash();
        await snapPhoto();
        cameraBusy = false;
      } else if (cameraMode === 'booth') {
        cameraBusy = true;
        await runPhotoBoothStrip();
        cameraBusy = false;
      } else if (mediaRecorder && mediaRecorder.state === 'recording') {
        stopVideoRecording();
      } else {
        startVideoRecording();
      }
    });

    retryBtn.addEventListener('click', () => {
      resetCameraUI();
      startCamera();
    });

    useBtn.addEventListener('click', () => {
      if (capturedFile) {
        if (window.addCapturedFile) {
          window.addCapturedFile(capturedFile);
          showToast(cameraMode === 'booth' ? '🎞️ Photo Booth strip added!' : '📸 Added captured media!');
        }
        stopCameraAndClose();
      }
    });

    function captureVideoFrameCanvas() {
      const c = document.createElement('canvas');
      c.width = video.videoWidth || 720;
      c.height = video.videoHeight || 960;
      const ctx = c.getContext('2d');
      ctx.save();
      if (cameraActiveFilter && cameraActiveFilter !== 'none') {
        ctx.filter = cameraActiveFilter;
      }
      if (cameraFacingMode === 'user') {
        ctx.translate(c.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, c.width, c.height);
      ctx.restore();
      return c;
    }

    function drawFrameOntoCanvas(sourceCanvas, frameId, isDisposable) {
      const width = sourceCanvas.width;
      const height = sourceCanvas.height;
      const out = document.createElement('canvas');
      const ctx = out.getContext('2d');

      if (frameId === 'polaroid') {
        const pad = Math.round(Math.min(width, height) * 0.055);
        const bottomPad = Math.round(Math.min(width, height) * 0.2);
        out.width = width + pad * 2;
        out.height = height + pad + bottomPad;
        ctx.fillStyle = '#fdfaf5';
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(sourceCanvas, pad, pad);
        ctx.fillStyle = '#5c2b3e';
        ctx.font = `italic ${Math.round(bottomPad * 0.34)}px "Cormorant Garamond", Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.fillText('Yana & Daniel  ·  03.06.2029', out.width / 2, pad + height + Math.round(bottomPad * 0.62));
      } else if (frameId === 'film35') {
        const side = Math.round(Math.min(width, height) * 0.11);
        const tb = Math.round(Math.min(width, height) * 0.045);
        out.width = width + side * 2;
        out.height = height + tb * 2;
        ctx.fillStyle = '#151214';
        ctx.fillRect(0, 0, out.width, out.height);
        const holeW = Math.round(side * 0.45);
        const holeH = Math.round(holeW * 0.68);
        const step = Math.round(holeH * 2.1);
        ctx.fillStyle = '#fdf9f4';
        for (let y = tb; y < out.height - holeH; y += step) {
          ctx.fillRect(Math.round((side - holeW) / 2), y, holeW, holeH);
          ctx.fillRect(out.width - side + Math.round((side - holeW) / 2), y, holeW, holeH);
        }
        ctx.drawImage(sourceCanvas, side, tb);
        ctx.fillStyle = 'rgba(255, 166, 48, 0.92)';
        ctx.font = `bold ${Math.max(16, Math.round(height * 0.04))}px monospace`;
        ctx.textAlign = 'right';
        ctx.fillText("03 06 '29", side + width - Math.round(width * 0.04), tb + height - Math.round(height * 0.04));
      } else if (frameId === 'songket') {
        const pad = Math.round(Math.min(width, height) * 0.06);
        const bottomPad = Math.round(Math.min(width, height) * 0.13);
        out.width = width + pad * 2;
        out.height = height + pad + bottomPad;
        ctx.fillStyle = '#4a152c';
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(sourceCanvas, pad, pad);
        ctx.strokeStyle = '#d8b45a';
        ctx.lineWidth = Math.max(3, Math.round(pad * 0.1));
        ctx.strokeRect(pad * 0.45, pad * 0.45, out.width - pad * 0.9, out.height - pad * 0.9);
        ctx.fillStyle = '#f5e2a8';
        ctx.font = `600 ${Math.round(bottomPad * 0.34)}px "Cormorant Garamond", Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.fillText('✦  Selamat Pengantin Baru  ·  Yana & Daniel  ✦', out.width / 2, pad + height + Math.round(bottomPad * 0.62));
      } else {
        out.width = width;
        out.height = height;
        ctx.drawImage(sourceCanvas, 0, 0);
        if (frameId === 'gold') {
          const inset = Math.round(Math.min(width, height) * 0.035);
          ctx.strokeStyle = 'rgba(229, 193, 108, 0.92)';
          ctx.lineWidth = Math.max(3, Math.round(inset * 0.12));
          ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
          ctx.fillStyle = '#fff';
          ctx.font = `italic ${Math.max(20, Math.round(Math.min(width, height) * 0.048))}px "Cormorant Garamond", Georgia, serif`;
          ctx.textAlign = 'center';
          ctx.fillText('Y & D · 03.06.2029', width / 2, height - inset * 2.1);
        } else if (frameId === 'vogue') {
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.font = `600 ${Math.round(width * 0.13)}px "Cormorant Garamond", Georgia, serif`;
          ctx.fillText('VOGUE', width / 2, Math.round(height * 0.14));
          ctx.font = `italic ${Math.max(18, Math.round(width * 0.055))}px "Cormorant Garamond", Georgia, serif`;
          ctx.fillText('Yana & Daniel', width / 2, Math.round(height * 0.92));
        }
      }

      if (isDisposable && frameId !== 'film35') {
        ctx.fillStyle = 'rgba(255, 166, 48, 0.92)';
        ctx.font = `bold ${Math.max(18, Math.round(out.height * 0.036))}px monospace`;
        ctx.textAlign = 'right';
        ctx.fillText("03 06 '29", out.width - Math.round(out.width * 0.05), out.height - Math.round(out.height * 0.05));
      }

      return out;
    }

    function snapPhoto() {
      return new Promise((resolve) => {
        const rawCanvas = captureVideoFrameCanvas();
        const finalCanvas = drawFrameOntoCanvas(rawCanvas, cameraActiveFrame, cameraActiveFilterName === 'Disposable 📷');
        finalCanvas.toBlob(
          (blob) => {
            const file = new File([blob], `snap-${Date.now()}.jpg`, { type: 'image/jpeg' });
            capturedFile = file;

            previewImg.src = URL.createObjectURL(blob);
            previewImg.hidden = false;
            previewContainer.hidden = false;
            video.hidden = true;
            if (effectsBar) effectsBar.classList.add('hidden');

            captureBtn.hidden = true;
            retryBtn.hidden = false;
            useBtn.hidden = false;
            flipBtn.hidden = true;
            if (timerBtn) timerBtn.hidden = true;
            resolve();
          },
          'image/jpeg',
          0.92
        );
      });
    }

    async function runPhotoBoothStrip() {
      const shots = [];
      if (effectsBar) effectsBar.classList.add('hidden');
      captureBtn.hidden = true;
      flipBtn.hidden = true;
      if (timerBtn) timerBtn.hidden = true;

      for (let i = 1; i <= 3; i++) {
        if (!cameraStream) return;
        boothStatusEl.textContent = `📸 Pose! Shot ${i} of 3`;
        boothStatusEl.classList.remove('hidden');
        await runCountdown(i === 1 ? (cameraTimerSeconds || 3) : 2);
        if (!cameraStream) return;
        triggerFlash();
        shots.push(captureVideoFrameCanvas());
      }

      boothStatusEl.classList.add('hidden');

      // Composite 3-shot vertical Wedding Photo Booth Strip
      const slotW = 640;
      const slotH = 480;
      const pad = 32;
      const gap = 22;
      const footerH = 140;

      const strip = document.createElement('canvas');
      strip.width = slotW + pad * 2;
      strip.height = pad + slotH * 3 + gap * 2 + footerH;
      const ctx = strip.getContext('2d');

      // Ivory strip card + champagne border
      ctx.fillStyle = '#fdf9f4';
      ctx.fillRect(0, 0, strip.width, strip.height);
      ctx.strokeStyle = '#d6b25e';
      ctx.lineWidth = 5;
      ctx.strokeRect(12, 12, strip.width - 24, strip.height - 24);

      shots.forEach((shot, idx) => {
        const y = pad + idx * (slotH + gap);
        // Center-crop cover into 4:3 slot
        const sRatio = shot.width / shot.height;
        const dRatio = slotW / slotH;
        let sx = 0, sy = 0, sw = shot.width, sh = shot.height;
        if (sRatio > dRatio) {
          sw = shot.height * dRatio;
          sx = (shot.width - sw) / 2;
        } else {
          sh = shot.width / dRatio;
          sy = (shot.height - sh) / 2;
        }
        ctx.drawImage(shot, sx, sy, sw, sh, pad, y, slotW, slotH);
        ctx.strokeStyle = 'rgba(201,123,144,0.35)';
        ctx.lineWidth = 2;
        ctx.strokeRect(pad, y, slotW, slotH);
      });

      const textY = pad + slotH * 3 + gap * 2 + 56;
      ctx.fillStyle = '#7c2d44';
      ctx.font = 'italic 44px "Cormorant Garamond", Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('Yana & Daniel', strip.width / 2, textY);
      ctx.fillStyle = '#8b6f7c';
      ctx.font = '500 18px Inter, sans-serif';
      ctx.fillText('JUNE 03, 2029  ·  JOHOR BAHRU', strip.width / 2, textY + 38);

      await new Promise((resolve) => {
        strip.toBlob(
          (blob) => {
            capturedFile = new File([blob], `photobooth-${Date.now()}.jpg`, { type: 'image/jpeg' });
            previewImg.src = URL.createObjectURL(blob);
            previewImg.hidden = false;
            previewContainer.hidden = false;
            video.hidden = true;
            retryBtn.hidden = false;
            useBtn.hidden = false;
            resolve();
          },
          'image/jpeg',
          0.92
        );
      });
    }

    function startVideoRecording() {
      recordedChunks = [];
      const options = { mimeType: 'video/webm;codecs=vp9' };
      if (!MediaRecorder.isTypeSupported(options.mimeType)) {
        options.mimeType = 'video/webm;codecs=vp8';
        if (!MediaRecorder.isTypeSupported(options.mimeType)) {
          options.mimeType = 'video/webm';
          if (!MediaRecorder.isTypeSupported(options.mimeType)) {
            options.mimeType = '';
          }
        }
      }

      try {
        mediaRecorder = options.mimeType ? new MediaRecorder(cameraStream, options) : new MediaRecorder(cameraStream);
      } catch {
        mediaRecorder = new MediaRecorder(cameraStream);
      }

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunks.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'video/webm' });
        const ext = mediaRecorder.mimeType && mediaRecorder.mimeType.includes('mp4') ? 'mp4' : 'webm';
        capturedFile = new File([blob], `clip-${Date.now()}.${ext}`, { type: blob.type });

        previewVid.src = URL.createObjectURL(blob);
        previewVid.hidden = false;
        previewContainer.hidden = false;
        previewVid.play().catch(() => {});
        video.hidden = true;

        captureBtn.hidden = true;
        retryBtn.hidden = false;
        useBtn.hidden = false;
        flipBtn.hidden = true;
      };

      mediaRecorder.start();
      document.querySelector('.camera-container').classList.add('recording');
      recIndicator.hidden = false;
      recordingStartTime = Date.now();
      timerLabel.textContent = '00:00';

      recordingInterval = setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordingStartTime) / 1000);
        timerLabel.textContent = fmtSeconds(elapsed);
        if (elapsed >= 15) stopVideoRecording();
      }, 1000);
    }

    function stopVideoRecording() {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
      clearInterval(recordingInterval);
      recIndicator.hidden = true;
      document.querySelector('.camera-container').classList.remove('recording');
    }
  }

  /* ════════════════════════════════════════
     STORIES LOGIC (WITH FILTERS & MUSIC PLAYBACK)
  ════════════════════════════════════════ */
  let groupedStories = {};
  let currentStoryGroupKey = null;
  let currentStoryIndex = 0;
  let storyPlayTimeout = null;
  let storyStartTime = 0;
  let storyDuration = 5000;
  let storyPaused = false;
  let storyElapsed = 0;
  let holdTimeout = null;
  let isHolding = false;

  function initStories() {
    const viewer = document.getElementById('story-viewer');
    const container = viewer.querySelector('.story-viewer-container');
    const closeBtn = document.getElementById('story-viewer-close');

    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeStoryViewer();
    });
    document.getElementById('story-viewer-backdrop').addEventListener('click', (e) => {
      e.stopPropagation();
      closeStoryViewer();
    });

    function isInteractiveStoryTarget(target) {
      return Boolean(
        target.closest('#story-viewer-close') ||
        target.closest('.viewer-react-btn') ||
        target.closest('.story-music-sticker')
      );
    }

    function startPress(e) {
      if (isInteractiveStoryTarget(e.target)) return;
      isHolding = false;

      clearTimeout(holdTimeout);
      holdTimeout = setTimeout(() => {
        isHolding = true;
        pauseStory();
      }, 250);
    }

    function endPress(e) {
      if (isInteractiveStoryTarget(e.target)) return;
      clearTimeout(holdTimeout);

      if (isHolding) {
        isHolding = false;
        resumeStory();
      } else {
        const rect = container.getBoundingClientRect();
        const clientX =
          e.clientX || (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : 0);
        const relativeX = clientX - rect.left;

        if (relativeX < rect.width * 0.3) {
          navigateStory(-1);
        } else {
          navigateStory(1);
        }
      }
    }

    container.addEventListener('mousedown', startPress);
    container.addEventListener('mouseup', endPress);
    container.addEventListener('mouseleave', () => {
      clearTimeout(holdTimeout);
      if (isHolding) {
        isHolding = false;
        resumeStory();
      }
    });

    container.addEventListener('touchstart', startPress, { passive: true });
    container.addEventListener('touchend', endPress, { passive: true });

    document.querySelectorAll('.viewer-react-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        spawnFloatingReaction(e.currentTarget.dataset.reaction);
      });
    });
  }

  function getStoryViewedState() {
    try { return JSON.parse(localStorage.getItem('viewedStories')) || {}; } catch { return {}; }
  }

  function setStoryViewed(id) {
    try {
      const viewed = getStoryViewedState();
      viewed[id] = true;
      localStorage.setItem('viewedStories', JSON.stringify(viewed));
    } catch { /* ignore */ }
  }

  function renderStoriesRow() {
    const scrollContainer = document.getElementById('stories-scroll');
    if (!scrollContainer) return;
    scrollContainer.innerHTML = '';

    groupedStories = {};
    const stories = mediaItems.filter((m) => m.isStory);

    document.getElementById('stories-row-container').style.display = 'block';

    const addBubble = document.createElement('div');
    addBubble.className = 'story-bubble add-story-bubble';
    addBubble.innerHTML = `
      <div class="story-avatar-wrap" style="background: linear-gradient(135deg, var(--rose-light), var(--rose));">
        <div class="story-avatar">
          <span style="font-size: 2.2rem; font-weight: 300; line-height: 1; color: var(--rose-deep); margin-top: -4px;">+</span>
        </div>
      </div>
      <div class="story-username">Add Story</div>`;
    addBubble.addEventListener('click', () => selectUploadMode('story'));
    scrollContainer.appendChild(addBubble);

    stories.forEach((item) => {
      const name = item.name || 'Anonymous Guest';
      if (!groupedStories[name]) groupedStories[name] = [];
      groupedStories[name].push(item);
    });

    Object.keys(groupedStories).forEach((name) => {
      groupedStories[name].sort((a, b) => a.ts - b.ts);
    });

    const viewedMap = getStoryViewedState();

    Object.keys(groupedStories).forEach((name) => {
      const group = groupedStories[name];
      const isGroupViewed = group.every((item) => viewedMap[item.id]);

      const bubble = document.createElement('div');
      bubble.className = `story-bubble ${isGroupViewed ? 'viewed' : ''}`;

      const initialsText = initials(name);
      const latestStory = group[group.length - 1];
      const thumbFilter = latestStory.filter && latestStory.filter !== 'none' ? `filter:${escHtml(latestStory.filter)};` : '';

      bubble.innerHTML = `
        <div class="story-avatar-wrap">
          <div class="story-avatar">
            ${latestStory.type === 'image'
              ? `<img src="${escHtml(latestStory.storageUrl)}" style="width:100%;height:100%;object-fit:cover;${thumbFilter}" />`
              : initialsText}
          </div>
        </div>
        <div class="story-username">${escHtml(name)}</div>`;

      bubble.addEventListener('click', () => openStoryViewer(name));
      scrollContainer.appendChild(bubble);
    });
  }

  function openStoryViewer(name) {
    currentStoryGroupKey = name;
    const group = groupedStories[name];
    const viewedMap = getStoryViewedState();
    let startIndex = group.findIndex((item) => !viewedMap[item.id]);
    if (startIndex === -1) startIndex = 0;

    currentStoryIndex = startIndex;

    const viewer = document.getElementById('story-viewer');
    viewer.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';

    playStory();
  }

  function cleanupStoryAudio() {
    if (storyAudio) {
      storyAudio.pause();
      storyAudio.currentTime = 0;
      storyAudio = null;
    }
    const oldSticker = document.querySelector('.story-music-sticker');
    if (oldSticker) oldSticker.remove();
  }

  function closeStoryViewer() {
    try {
      clearTimeout(storyPlayTimeout);
      clearTimeout(holdTimeout);
      storyPaused = false;
      isHolding = false;
      const container = document.querySelector('.story-viewer-container');
      if (container) container.classList.remove('paused');

      const mediaContainer = document.getElementById('story-viewer-media');
      if (mediaContainer) {
        const oldVid = mediaContainer.querySelector('video');
        if (oldVid) oldVid.pause();
      }

      cleanupStoryAudio();

      const viewer = document.getElementById('story-viewer');
      if (viewer) viewer.setAttribute('hidden', '');
      document.body.style.overflow = '';

      renderStoriesRow();
    } catch (err) {
      console.error('Error closing story viewer:', err);
    }
  }

  function playStory() {
    clearTimeout(storyPlayTimeout);
    cleanupStoryAudio();

    const group = groupedStories[currentStoryGroupKey];
    if (!group) return;
    const item = group[currentStoryIndex];
    if (!item) {
      const keys = Object.keys(groupedStories);
      const currentKeyIdx = keys.indexOf(currentStoryGroupKey);
      if (currentKeyIdx < keys.length - 1) {
        openStoryViewer(keys[currentKeyIdx + 1]);
      } else {
        closeStoryViewer();
      }
      return;
    }

    setStoryViewed(item.id);

    document.getElementById('story-viewer-name').textContent = item.name;
    document.getElementById('story-viewer-avatar').textContent = initials(item.name);
    document.getElementById('story-viewer-time').textContent = fmtDate(item.ts);
    document.getElementById('story-viewer-caption').textContent = item.caption || '';

    const mediaContainer = document.getElementById('story-viewer-media');
    mediaContainer.innerHTML = '';

    const progressContainer = document.getElementById('story-viewer-progress');
    progressContainer.innerHTML = '';
    group.forEach((story, idx) => {
      const segment = document.createElement('div');
      segment.className = `story-progress-segment ${idx < currentStoryIndex ? 'completed' : ''}`;
      const fill = document.createElement('div');
      fill.className = 'story-progress-fill';
      segment.appendChild(fill);
      progressContainer.appendChild(segment);
    });

    storyDuration = 5000;
    storyElapsed = 0;
    storyPaused = false;
    const container = document.querySelector('.story-viewer-container');
    if (container) container.classList.remove('paused');

    const activeFilter = item.filter && item.filter !== 'none' ? item.filter : '';

    // Render saved Story Stickers in exact dragged positions
    const stickersOverlay = document.getElementById('story-viewer-stickers');
    if (stickersOverlay) {
      stickersOverlay.innerHTML = '';
      if (Array.isArray(item.stickers) && item.stickers.length) {
        item.stickers.forEach((st) => {
          const pill = document.createElement('div');
          pill.className = `story-rendered-sticker ${st.style === 'text' ? 'style-text' : ''}`;
          pill.textContent = st.text;
          pill.style.left = `${st.x}%`;
          pill.style.top = `${st.y}%`;
          stickersOverlay.appendChild(pill);
        });
      }
    }

    // Start background music + render music sticker if attached
    if (item.songUrl) {
      pauseAmbientForForegroundAudio();
      storyAudio = new Audio(item.songUrl);
      storyAudio.loop = true;
      const startOffset = Number(item.songStart) || 0;
      if (startOffset > 0) {
        storyAudio.addEventListener('loadedmetadata', () => {
          try {
            if (storyAudio && startOffset < storyAudio.duration) {
              storyAudio.currentTime = startOffset;
            }
          } catch { /* ignore */ }
        }, { once: true });
      }

      const sticker = document.createElement('button');
      sticker.type = 'button';
      sticker.className = 'story-music-sticker';
      const titleLabel = item.songTitle || 'Wedding Soundtrack';
      sticker.innerHTML = `<span class="music-icon">🎵</span><span class="music-title">${escHtml(titleLabel)}</span>`;
      sticker.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!storyAudio) return;
        if (storyAudio.paused) {
          storyAudio.play().then(() => {
            sticker.querySelector('.music-icon').textContent = '🎵';
          }).catch(() => {});
        } else {
          storyAudio.pause();
          sticker.querySelector('.music-icon').textContent = '🔇';
        }
      });

      if (container) container.appendChild(sticker);

      storyAudio.play().catch(() => {
        // Mobile autoplay blocked — invite tap on sticker
        const icon = sticker.querySelector('.music-icon');
        if (icon) icon.textContent = '🔇 Tap';
      });
    }

    if (item.type === 'image') {
      const img = document.createElement('img');
      img.src = item.storageUrl;
      if (activeFilter) img.style.filter = activeFilter;
      mediaContainer.appendChild(img);
      startStoryTimer(storyDuration);
    } else {
      const vid = document.createElement('video');
      vid.src = item.storageUrl;
      vid.autoplay = true;
      vid.playsInline = true;
      // Mute original video audio if user chose background music
      vid.muted = Boolean(item.songUrl);
      if (activeFilter) vid.style.filter = activeFilter;

      vid.onloadedmetadata = () => {
        storyDuration = Math.min(15000, vid.duration * 1000) || 10000;
        startStoryTimer(storyDuration);
      };

      vid.onended = () => navigateStory(1);
      mediaContainer.appendChild(vid);
    }
  }

  function startStoryTimer(duration) {
    const progressFills = document.querySelectorAll('.story-progress-fill');
    const activeFill = progressFills[currentStoryIndex];
    if (activeFill) {
      activeFill.style.transition = 'none';
      activeFill.style.width = '0%';
      activeFill.offsetWidth;
      activeFill.style.transition = `width ${duration}ms linear`;
      activeFill.style.width = '100%';
    }

    storyStartTime = Date.now();
    storyPlayTimeout = setTimeout(() => navigateStory(1), duration);
  }

  function navigateStory(direction) {
    clearTimeout(storyPlayTimeout);
    const group = groupedStories[currentStoryGroupKey];
    if (!group) return;

    currentStoryIndex += direction;
    if (currentStoryIndex < 0) {
      const keys = Object.keys(groupedStories);
      const currentKeyIdx = keys.indexOf(currentStoryGroupKey);
      if (currentKeyIdx > 0) {
        const prevKey = keys[currentKeyIdx - 1];
        currentStoryGroupKey = prevKey;
        currentStoryIndex = groupedStories[prevKey].length - 1;
        playStory();
      } else {
        currentStoryIndex = 0;
        playStory();
      }
    } else {
      playStory();
    }
  }

  function pauseStory() {
    if (storyPaused) return;
    storyPaused = true;

    const container = document.querySelector('.story-viewer-container');
    if (container) container.classList.add('paused');

    const mediaContainer = document.getElementById('story-viewer-media');
    if (mediaContainer) {
      const vid = mediaContainer.querySelector('video');
      if (vid) vid.pause();
    }

    if (storyAudio) storyAudio.pause();

    clearTimeout(storyPlayTimeout);
    const progressFills = document.querySelectorAll('.story-progress-fill');
    const activeFill = progressFills[currentStoryIndex];
    if (activeFill) {
      const computedWidth = window.getComputedStyle(activeFill).width;
      activeFill.style.width = computedWidth;
      activeFill.style.transition = 'none';
    }

    storyElapsed += Date.now() - storyStartTime;
  }

  function resumeStory() {
    if (!storyPaused) return;
    storyPaused = false;

    const container = document.querySelector('.story-viewer-container');
    if (container) container.classList.remove('paused');

    const mediaContainer = document.getElementById('story-viewer-media');
    if (mediaContainer) {
      const vid = mediaContainer.querySelector('video');
      if (vid) vid.play().catch(() => {});
    }

    if (storyAudio) storyAudio.play().catch(() => {});

    const progressFills = document.querySelectorAll('.story-progress-fill');
    const activeFill = progressFills[currentStoryIndex];
    const remaining = Math.max(0, storyDuration - storyElapsed);

    if (activeFill) {
      activeFill.offsetWidth;
      activeFill.style.transition = `width ${remaining}ms linear`;
      activeFill.style.width = '100%';
    }

    storyStartTime = Date.now();
    storyPlayTimeout = setTimeout(() => navigateStory(1), remaining);
  }

  const STYLED_FILTERS = [
    { name: 'Normal', css: 'none' },
    { name: 'Soft Film 🎞️', css: 'contrast(0.95) brightness(1.06) saturate(1.12) sepia(0.14)' },
    { name: 'Champagne ✨', css: 'sepia(0.22) brightness(1.09) contrast(1.04) saturate(1.18)' },
    { name: 'Rose Mist 🌸', css: 'sepia(0.18) hue-rotate(-14deg) saturate(1.22) brightness(1.05)' },
    { name: 'Disposable 📷', css: 'contrast(1.14) saturate(1.15) sepia(0.26) hue-rotate(-6deg) brightness(0.98)' },
    { name: 'Clarendon', css: 'contrast(1.2) saturate(1.3)' },
    { name: 'Juno', css: 'sepia(0.2) saturate(1.4) contrast(1.15)' },
    { name: 'Valencia', css: 'sepia(0.15) contrast(1.05) saturate(1.3)' },
    { name: 'Gingham', css: 'sepia(0.15) contrast(0.85) brightness(1.05)' },
    { name: 'Sunrise 🌅', css: 'sepia(0.3) saturate(1.3) contrast(1.1) brightness(1.05) hue-rotate(10deg)' },
    { name: 'Sunset 🌇', css: 'sepia(0.2) saturate(1.5) contrast(1.1) hue-rotate(-10deg) brightness(1.02)' },
    { name: 'Dreamy ☁️', css: 'contrast(1.1) brightness(1.05) hue-rotate(-15deg) saturate(1.1)' },
    { name: 'Dramatic 🎬', css: 'contrast(1.35) saturate(0.9) brightness(0.95)' },
    { name: 'Golden ✨', css: 'sepia(0.35) saturate(1.25) contrast(1.05) brightness(1.08)' },
    { name: 'Mono 🖤', css: 'grayscale(1) contrast(1.25)' },
    { name: 'Inkwell ✒️', css: 'grayscale(1) contrast(1.4) brightness(0.95)' },
    { name: 'Vintage 🎞️', css: 'sepia(0.4) contrast(0.9) brightness(0.95)' },
  ];

  function renderStoryStickerStage() {
    const stage = document.getElementById('story-sticker-stage');
    const clearBtn = document.getElementById('clear-stickers-btn');
    if (!stage) return;

    stage.querySelectorAll('.draggable-sticker').forEach((el) => el.remove());

    if (!storyStickers.length) {
      stage.classList.add('hidden');
      if (clearBtn) clearBtn.classList.add('hidden');
      return;
    }

    stage.classList.remove('hidden');
    if (clearBtn) clearBtn.classList.remove('hidden');

    storyStickers.forEach((st) => {
      const el = document.createElement('div');
      el.className = `draggable-sticker ${st.style === 'text' ? 'style-text' : ''}`;
      el.style.left = `${st.x}%`;
      el.style.top = `${st.y}%`;
      el.innerHTML = `<span>${escHtml(st.text)}</span><button type="button" class="sticker-rm-x" title="Remove">×</button>`;

      el.querySelector('.sticker-rm-x').addEventListener('click', (e) => {
        e.stopPropagation();
        storyStickers = storyStickers.filter((item) => item.id !== st.id);
        renderStoryStickerStage();
      });

      // Pointer drag (works smoothly on both desktop mouse & mobile touch!)
      let dragging = false;
      el.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.sticker-rm-x')) return;
        dragging = true;
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const rect = stage.getBoundingClientRect();
        const pctX = Math.min(90, Math.max(10, ((e.clientX - rect.left) / rect.width) * 100));
        const pctY = Math.min(86, Math.max(14, ((e.clientY - rect.top) / rect.height) * 100));
        st.x = Math.round(pctX);
        st.y = Math.round(pctY);
        el.style.left = `${st.x}%`;
        el.style.top = `${st.y}%`;
      });
      el.addEventListener('pointerup', () => { dragging = false; });
      el.addEventListener('pointercancel', () => { dragging = false; });

      stage.appendChild(el);
    });
  }

  function addStorySticker(text, style = 'pill') {
    const clean = (text || '').trim().slice(0, 50);
    if (!clean) return;
    if (storyStickers.length >= 6) {
      showToast('✨ Maximum 6 stickers per story');
      return;
    }
    const yPositions = [25, 45, 65, 32, 55, 75];
    storyStickers.push({
      id: uid(),
      text: clean,
      x: 50,
      y: yPositions[storyStickers.length % yPositions.length],
      style,
    });
    renderStoryStickerStage();
  }

  function initStoryCustomizer() {
    // 1. Curated Wedding Filters
    const filtersScroll = document.getElementById('filters-scroll');
    if (filtersScroll) {
      filtersScroll.innerHTML = '';
      STYLED_FILTERS.forEach((f, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `filter-option-btn ${idx === 0 ? 'active' : ''}`;
        btn.textContent = f.name;
        btn.addEventListener('click', () => {
          filtersScroll.querySelectorAll('.filter-option-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          selectedFilter = f.css;
          selectedFilterName = f.name;
          if (window.refreshUploadPreviewStyles) window.refreshUploadPreviewStyles();
        });
        filtersScroll.appendChild(btn);
      });
    }

    // 2. Wedding Photo Frames
    const framesScroll = document.getElementById('frames-scroll');
    if (framesScroll) {
      framesScroll.innerHTML = '';
      WEDDING_FRAMES.forEach((fr, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `filter-option-btn ${idx === 0 ? 'active' : ''}`;
        btn.textContent = fr.name;
        btn.addEventListener('click', () => {
          framesScroll.querySelectorAll('.filter-option-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          selectedFrame = fr.id;
          if (window.refreshUploadPreviewStyles) window.refreshUploadPreviewStyles();
        });
        framesScroll.appendChild(btn);
      });
    }

    // 3. Music Selector + Chorus Start Time Trim
    renderMusicSelectOptions();
    const musicSelect = document.getElementById('music-select');
    const playPreviewBtn = document.getElementById('btn-play-preview');
    const trimRow = document.getElementById('music-trim-row');
    const trimRange = document.getElementById('music-start-range');
    const trimLabel = document.getElementById('music-start-label');

    if (trimRange && trimLabel) {
      trimRange.addEventListener('input', () => {
        selectedSongStart = Number(trimRange.value) || 0;
        trimLabel.textContent = fmtSeconds(selectedSongStart);
        if (previewAudio && !previewAudio.paused) {
          try { previewAudio.currentTime = selectedSongStart; } catch { /* ignore */ }
        }
      });
    }

    if (musicSelect && playPreviewBtn) {
      playPreviewBtn.addEventListener('click', () => {
        const url = musicSelect.value;
        if (!url) {
          showToast('🎵 Please select a song to preview first');
          return;
        }

        if (previewAudio && !previewAudio.paused) {
          stopPreviewAudio();
        } else {
          stopPreviewAudio();
          pauseAmbientForForegroundAudio();
          previewAudio = new Audio(url);
          previewAudio.addEventListener('loadedmetadata', () => {
            if (trimRange && previewAudio && isFinite(previewAudio.duration)) {
              trimRange.max = String(Math.max(15, Math.floor(previewAudio.duration - 10)));
            }
            if (selectedSongStart > 0 && previewAudio) {
              try { previewAudio.currentTime = selectedSongStart; } catch { /* ignore */ }
            }
          }, { once: true });

          previewAudio.play().then(() => {
            playPreviewBtn.textContent = '⏸ Pause';
          }).catch((err) => {
            console.error('Audio play error:', err);
            showToast('⚠️ Could not preview song');
          });

          previewAudio.onended = () => {
            playPreviewBtn.textContent = '▶ Preview';
          };
        }
      });

      musicSelect.addEventListener('change', () => {
        stopPreviewAudio();
        selectedSongStart = 0;
        if (trimRange) trimRange.value = '0';
        if (trimLabel) trimLabel.textContent = '0:00';
        if (trimRow) trimRow.classList.toggle('hidden', !musicSelect.value);
      });
    }

    // 4. Story Stickers & Custom Text
    document.querySelectorAll('#sticker-palette .sticker-pick-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        addStorySticker(btn.dataset.sticker, 'pill');
      });
    });

    const customTxtIn = document.getElementById('story-custom-text-input');
    const customTxtBtn = document.getElementById('add-custom-sticker-btn');
    if (customTxtBtn && customTxtIn) {
      customTxtBtn.addEventListener('click', () => {
        if (!customTxtIn.value.trim()) return;
        addStorySticker(customTxtIn.value.trim(), 'text');
        customTxtIn.value = '';
      });
      customTxtIn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          customTxtBtn.click();
        }
      });
    }

    const clearStickersBtn = document.getElementById('clear-stickers-btn');
    if (clearStickersBtn) {
      clearStickersBtn.addEventListener('click', () => {
        storyStickers = [];
        renderStoryStickerStage();
      });
    }
  }

  function spawnFloatingReaction(emoji) {
    const container = document.querySelector('.story-viewer-container');
    if (!container) return;

    const div = document.createElement('div');
    div.className = 'floating-reaction';
    div.textContent = emoji;
    div.style.left = `${30 + Math.random() * 40}%`;
    container.appendChild(div);

    div.addEventListener('animationend', () => div.remove());
  }

  /* ════════════════════════════════════════
     INIT ALL
  ════════════════════════════════════════ */
  document.addEventListener('DOMContentLoaded', () => {
    loadLikes();
    initRememberGuest();
    createPetals();
    initNav();
    initUpload();
    initStoryCustomizer();
    initCamera();
    initStories();
    initGallery();
    initLightbox();
    initMessages();
    initGiftModal();
    initRsvpModal();
    initQr();
    initCoupleDashboard();
    initAmbientMusic();
    startDataSync();
  });
})();
