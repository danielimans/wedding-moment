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
  };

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
  let previewAudio = null;
  let storyAudio = null;

  // Couple Admin state
  let couplePin = sessionStorage.getItem('weddingCouplePin') || '';
  let activeAdminTab = 'media';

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
    ['msg-relation', 'rsvp-relation'].forEach((id) => {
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
    ['msg-relation', 'rsvp-relation'].forEach((id) => {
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

    function compressImage(file, maxPx = 1600, quality = 0.82) {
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
          if (width <= maxPx && height <= maxPx) {
            resolve(file);
            return;
          }
          const ratio = Math.min(maxPx / width, maxPx / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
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

    function renderThumb(file) {
      const wrap = document.createElement('div');
      wrap.className = 'preview-thumb';
      const isVideo = file.type.startsWith('video/');
      const media = document.createElement(isVideo ? 'video' : 'img');
      media.src = URL.createObjectURL(file);
      if (currentUploadMode === 'story' && selectedFilter !== 'none') {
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
      const caption = document.getElementById('upload-caption').value.trim();

      btn.disabled = true;
      btnTxt.textContent = 'Preparing…';
      spinner.classList.remove('hidden');
      showProgressBar(0);

      try {
        const processedFiles = await Promise.all(pendingFiles.map((f) => compressImage(f)));
        const isStoryFlag = currentUploadMode === 'story';
        const filterVal = isStoryFlag ? selectedFilter : '';
        const musicSelect = document.getElementById('music-select');
        const selectedOption = musicSelect ? musicSelect.options[musicSelect.selectedIndex] : null;
        const songUrlVal = isStoryFlag && selectedOption ? selectedOption.value : '';
        const songTitleVal = isStoryFlag && selectedOption ? selectedOption.getAttribute('data-title') || '' : '';

        btnTxt.textContent = 'Uploading…';
        let completed = 0;
        const totalUploads = processedFiles.length;

        for (let i = 0; i < totalUploads; i++) {
          const file = processedFiles[i];
          const isVideo = file.type.startsWith('video/');

          const blobUrl = await uploadFileToBlob(file, 'wedding-media', {
            clientPayload: { kind: 'media' },
            onProgress: (filePct) => {
              const overallPct = ((completed + filePct / 100) / totalUploads) * 100;
              showProgressBar(overallPct);
            },
            extraHeaders: {
              'x-skip-db': 'true',
              'x-guest-name': encodeURIComponent(name),
              'x-caption': encodeURIComponent(caption),
              'x-is-video': isVideo ? 'true' : 'false',
              'x-is-story': isStoryFlag ? 'true' : 'false',
              'x-filter': encodeURIComponent(filterVal),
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
              caption,
              type: isVideo ? 'video' : 'image',
              storageUrl: blobUrl,
              isStory: isStoryFlag,
              filter: filterVal,
              songUrl: songUrlVal,
              songTitle: songTitleVal,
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

        // Clear upload form (keep remembered guest name!)
        pendingFiles.length = 0;
        strip.innerHTML = '';
        document.getElementById('upload-caption').value = '';
        selectedUploadTag = '';
        document.querySelectorAll('#upload-moment-tags .moment-tag-chip').forEach((c) => c.classList.remove('active'));
        selectedFilter = 'none';
        if (musicSelect) musicSelect.value = '';
        stopPreviewAudio();
        document.querySelectorAll('.filter-option-btn').forEach((b, idx) => {
          b.classList.toggle('active', idx === 0);
        });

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
        const hay = `${m.name || ''} ${m.caption || ''} ${m.tag || ''}`.toLowerCase();
        return hay.includes(currentSearch);
      });
    }

    const sorted = [...list];
    if (currentSort === 'likes') {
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

    filteredItems.forEach((item, idx) => {
      const card = createCard(item, idx);
      grid.appendChild(card);
    });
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
            <span class="card-time">${fmtDate(item.ts)}</span>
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

  function renderAdminMedia() {
    const list = document.getElementById('admin-media-list');
    if (!list) return;
    if (!mediaItems.length) {
      list.innerHTML = '<p class="admin-empty">No photos or stories uploaded yet.</p>';
      return;
    }
    list.innerHTML = '';
    mediaItems.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'admin-item-row';
      const thumb =
        item.type === 'video'
          ? `<video src="${escHtml(item.storageUrl)}" muted preload="metadata"></video>`
          : `<img src="${escHtml(item.storageUrl)}" loading="lazy" alt="" />`;
      row.innerHTML = `
        <div class="admin-thumb">${thumb}</div>
        <div class="admin-item-info">
          <div class="admin-item-title">
            <strong>${escHtml(item.name)}</strong>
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

      list.appendChild(row);
    });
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
            const fname = `${folder}/${safeFilename(item.name)}-${item.id}.${ext}`;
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

    // Export actions
    document.getElementById('btn-download-zip').addEventListener('click', downloadAllMemoriesZip);
    document.getElementById('btn-export-guestbook').addEventListener('click', exportPrintableGuestbook);
    document.getElementById('btn-export-json').addEventListener('click', exportJsonBackup);
  }

  /* ════════════════════════════════════════
     CAMERA LOGIC
  ════════════════════════════════════════ */
  let cameraStream = null;
  let cameraFacingMode = 'user';
  let cameraMode = 'photo';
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
    const captureBtn = document.getElementById('camera-capture-btn');
    const retryBtn = document.getElementById('camera-retry-btn');
    const useBtn = document.getElementById('camera-use-btn');
    const photoModeBtn = document.getElementById('mode-btn-photo');
    const videoModeBtn = document.getElementById('mode-btn-video');
    const previewContainer = document.getElementById('camera-preview-container');
    const previewImg = document.getElementById('camera-preview-img');
    const previewVid = document.getElementById('camera-preview-vid');
    const recIndicator = document.getElementById('camera-recording-indicator');
    const timerLabel = document.getElementById('recording-timer');
    let capturedFile = null;

    trigger.addEventListener('click', async (e) => {
      e.stopPropagation();
      modal.removeAttribute('hidden');
      document.body.style.overflow = 'hidden';
      await startCamera();
    });

    closeBtn.addEventListener('click', stopCameraAndClose);
    document.getElementById('camera-backdrop').addEventListener('click', stopCameraAndClose);

    function stopCameraAndClose() {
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
      previewContainer.hidden = true;
      previewImg.hidden = true;
      previewVid.hidden = true;
      previewVid.src = '';
      video.hidden = false;
      captureBtn.hidden = false;
      retryBtn.hidden = true;
      useBtn.hidden = true;
      flipBtn.hidden = false;
      recIndicator.hidden = true;
      document.querySelector('.camera-container').classList.remove('recording');
    }

    flipBtn.addEventListener('click', async () => {
      cameraFacingMode = cameraFacingMode === 'user' ? 'environment' : 'user';
      await startCamera();
    });

    photoModeBtn.addEventListener('click', () => {
      if (mediaRecorder && mediaRecorder.state === 'recording') return;
      cameraMode = 'photo';
      photoModeBtn.classList.add('active');
      videoModeBtn.classList.remove('active');
      resetCameraUI();
      startCamera();
    });

    videoModeBtn.addEventListener('click', () => {
      if (mediaRecorder && mediaRecorder.state === 'recording') return;
      cameraMode = 'video';
      videoModeBtn.classList.add('active');
      photoModeBtn.classList.remove('active');
      resetCameraUI();
      startCamera();
    });

    captureBtn.addEventListener('click', () => {
      if (cameraMode === 'photo') {
        snapPhoto();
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
          showToast('📸 Added captured media!');
        }
        stopCameraAndClose();
      }
    });

    function snapPhoto() {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      const ctx = canvas.getContext('2d');
      if (cameraFacingMode === 'user') {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          const file = new File([blob], `snap-${Date.now()}.jpg`, { type: 'image/jpeg' });
          capturedFile = file;

          previewImg.src = URL.createObjectURL(blob);
          previewImg.hidden = false;
          previewContainer.hidden = false;
          video.hidden = true;

          captureBtn.hidden = true;
          retryBtn.hidden = false;
          useBtn.hidden = false;
          flipBtn.hidden = true;
        },
        'image/jpeg',
        0.9
      );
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

    // Start background music + render music sticker if attached
    if (item.songUrl) {
      storyAudio = new Audio(item.songUrl);
      storyAudio.loop = true;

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

  function initStoryCustomizer() {
    const filtersScroll = document.getElementById('filters-scroll');
    if (filtersScroll) {
      filtersScroll.innerHTML = '';
      STYLED_FILTERS.forEach((f, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `filter-option-btn ${idx === 0 ? 'active' : ''}`;
        btn.textContent = f.name;
        btn.addEventListener('click', () => {
          document.querySelectorAll('.filter-option-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          selectedFilter = f.css;

          const thumbs = document.querySelectorAll('.preview-strip img, .preview-strip video');
          thumbs.forEach((el) => { el.style.filter = f.css; });
        });
        filtersScroll.appendChild(btn);
      });
    }

    const musicSelect = document.getElementById('music-select');
    const playPreviewBtn = document.getElementById('btn-play-preview');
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
          previewAudio = new Audio(url);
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

      musicSelect.addEventListener('change', stopPreviewAudio);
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
    startDataSync();
  });
})();
