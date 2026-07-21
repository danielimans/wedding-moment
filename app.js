// ─────────────────────────────────────────────
// WEDDING WEBSITE — app.js  (Vercel Serverless & Blob Edition)
// Native Vercel Storage · Vercel Blob · Vercel KV · QR
// ─────────────────────────────────────────────

(function () {
  'use strict';

  /* ════════════════════════════════════════
     STATE
  ════════════════════════════════════════ */
  let mediaItems = [];
  let messages = [];
  let storiesList = [];
  let currentFilter = 'all';
  let lightboxIndex = -1;
  let filteredItems = [];
  let likedItems = {};       // { mediaId: true } — session-based
  let galleryLoaded = false;

  /* ── Session ID (per browser tab) ── */
  const SESSION_KEY = 'weddingSession';
  if (!sessionStorage.getItem(SESSION_KEY)) {
    sessionStorage.setItem(SESSION_KEY, uid());
  }

  /* ════════════════════════════════════════
     PHOTO FILTERS
  ════════════════════════════════════════ */
  const PHOTO_FILTERS = [
    { key: 'none', label: 'Original', css: 'none' },
    { key: 'vintage', label: 'Vintage', css: 'sepia(0.4) contrast(1.1) brightness(1.05) saturate(1.3)' },
    { key: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.25) brightness(1.05)' },
    { key: 'warm', label: 'Warm', css: 'sepia(0.25) saturate(1.4) hue-rotate(-8deg) brightness(1.05)' },
    { key: 'cool', label: 'Cool', css: 'saturate(1.15) hue-rotate(15deg) brightness(1.05) contrast(1.05)' },
    { key: 'fade', label: 'Fade', css: 'contrast(0.85) brightness(1.12) saturate(0.7)' },
    { key: 'vivid', label: 'Vivid', css: 'contrast(1.18) saturate(1.55)' },
    { key: 'dramatic', label: 'Dramatic', css: 'contrast(1.35) brightness(0.9) saturate(1.15)' }
  ];
  function getFilterByKey(key) {
    return PHOTO_FILTERS.find(f => f.key === key) || PHOTO_FILTERS[0];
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
      month: 'short', day: 'numeric',
      year: 'numeric', hour: 'numeric', minute: '2-digit'
    });
  }

  function initials(name) {
    return (name || 'G').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  }

  function escHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function scrollToSection(id) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  window.scrollToSection = scrollToSection;

  /* ── Likes (sessionStorage) ── */
  function loadLikes() {
    try { likedItems = JSON.parse(sessionStorage.getItem('weddingLikes')) || {}; }
    catch { likedItems = {}; }
  }
  function saveLikes() {
    sessionStorage.setItem('weddingLikes', JSON.stringify(likedItems));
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
      p.style.width = (10 + Math.random() * 12) + 'px';
      p.style.height = (10 + Math.random() * 12) + 'px';
      p.style.animationDuration = (8 + Math.random() * 14) + 's';
      p.style.animationDelay = (Math.random() * 12) + 's';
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
        <li><a href="#" onclick="scrollToSection('story-section');return false;">Stories</a></li>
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
        updateLiveBadge();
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
      }
    } catch (err) {
      console.error('Fetch messages error:', err);
    }
  }

  function startDataSync() {
    fetchMedia();
    fetchMessages();
    setInterval(fetchMedia, 8000);
    setInterval(fetchMessages, 8000);
  }

  function updateLiveBadge() {
    const badge = document.getElementById('live-badge');
    if (badge) {
      badge.textContent = `🟢 Live · ${mediaItems.length} ${mediaItems.length === 1 ? 'memory' : 'memories'}`;
    }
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
     UPLOAD LOGIC (VERCEL BLOB)
  ════════════════════════════════════════ */
  function initUpload() {
    const zone = document.getElementById('upload-zone');
    const fileIn = document.getElementById('file-input');
    const strip = document.getElementById('preview-strip');
    const btn = document.getElementById('upload-btn');
    const btnTxt = document.getElementById('upload-btn-text');
    const spinner = document.getElementById('upload-spinner');
    const pendingFiles = [];

    zone.addEventListener('click', () => fileIn.click());
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      addFiles([...e.dataTransfer.files]);
    });
    fileIn.addEventListener('change', () => {
      addFiles([...fileIn.files]);
      fileIn.value = '';
    });

    function addFiles(files) {
      files.forEach(file => {
        if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) return;
        if (file.size > 100 * 1024 * 1024) {
          showToast(`⚠️ ${file.name} exceeds 100 MB`);
          return;
        }
        if (file.type.startsWith('video/') && file.size > 30 * 1024 * 1024) {
          showToast(`📹 Large video (${(file.size / 1024 / 1024).toFixed(0)} MB) — may take a moment`);
        }
        const entry = { file, filterKey: 'none' };
        pendingFiles.push(entry);
        renderThumb(entry);
      });
      updateBtn();
    }

    function compressImage(file, filterKey = 'none', maxPx = 1600, quality = 0.82) {
      return new Promise(resolve => {
        if (!file.type.startsWith('image/')) { resolve(file); return; }
        const filterCss = getFilterByKey(filterKey).css;
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(url);
          let { width, height } = img;
          const needsResize = width > maxPx || height > maxPx;
          if (needsResize) {
            const ratio = Math.min(maxPx / width, maxPx / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          if (!needsResize && filterKey === 'none') { resolve(file); return; }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (filterCss !== 'none') ctx.filter = filterCss;
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(blob => {
            resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: file.lastModified }));
          }, 'image/jpeg', quality);
        };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
        img.src = url;
      });
    }

    function renderThumb(entry) {
      const file = entry.file;
      const wrap = document.createElement('div');
      wrap.className = 'preview-thumb';
      const isVideo = file.type.startsWith('video/');

      const mediaWrap = document.createElement('div');
      mediaWrap.className = 'preview-media-wrap';
      const media = document.createElement(isVideo ? 'video' : 'img');
      media.src = URL.createObjectURL(file);
      if (isVideo) { media.muted = true; media.loop = true; media.play().catch(() => { }); }
      mediaWrap.appendChild(media);

      const rm = document.createElement('button');
      rm.className = 'remove-thumb';
      rm.textContent = '✕';
      rm.onclick = e => {
        e.stopPropagation();
        const idx = pendingFiles.indexOf(entry);
        if (idx > -1) pendingFiles.splice(idx, 1);
        wrap.remove();
        updateBtn();
      };
      mediaWrap.appendChild(rm);

      if (isVideo) {
        const badge = document.createElement('span');
        badge.className = 'vid-badge';
        badge.textContent = '▶ Video';
        mediaWrap.appendChild(badge);
      }

      wrap.appendChild(mediaWrap);

      // Filter swatches — images only (video filters aren't applied client-side)
      if (!isVideo) {
        const swatches = document.createElement('div');
        swatches.className = 'filter-swatches';
        PHOTO_FILTERS.forEach(f => {
          const sw = document.createElement('button');
          sw.type = 'button';
          sw.className = 'filter-swatch' + (f.key === entry.filterKey ? ' active' : '');
          sw.style.backgroundImage = `url(${media.src})`;
          sw.style.filter = f.css;
          sw.title = f.label;
          const lbl = document.createElement('span');
          lbl.className = 'filter-swatch-label';
          lbl.textContent = f.label;
          sw.appendChild(lbl);
          sw.addEventListener('click', () => {
            entry.filterKey = f.key;
            media.style.filter = f.css === 'none' ? '' : f.css;
            swatches.querySelectorAll('.filter-swatch').forEach(el => el.classList.remove('active'));
            sw.classList.add('active');
          });
          swatches.appendChild(sw);
        });
        wrap.appendChild(swatches);
      }

      strip.appendChild(wrap);
    }

    function updateBtn() {
      btn.disabled = pendingFiles.length === 0;
    }

    btn.addEventListener('click', async () => {
      if (pendingFiles.length === 0) return;

      const name = document.getElementById('guest-name').value.trim() || 'Anonymous Guest';
      const caption = document.getElementById('upload-caption').value.trim();

      btn.disabled = true;
      btnTxt.classList.add('hidden');
      spinner.classList.remove('hidden');
      showProgressBar(0);

      try {
        btnTxt.textContent = 'Applying filters…';
        btnTxt.classList.remove('hidden');
        spinner.classList.add('hidden');
        const processedFiles = await Promise.all(
          pendingFiles.map(entry => compressImage(entry.file, entry.filterKey))
        );
        btnTxt.classList.add('hidden');
        spinner.classList.remove('hidden');

        let completed = 0;
        const totalFiles = processedFiles.length;

        for (let i = 0; i < totalFiles; i++) {
          const file = processedFiles[i];
          const isVideo = file.type.startsWith('video/');

          await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/upload', true);
            xhr.setRequestHeader('x-filename', encodeURIComponent(file.name));
            xhr.setRequestHeader('x-guest-name', encodeURIComponent(name));
            xhr.setRequestHeader('x-caption', encodeURIComponent(caption));
            xhr.setRequestHeader('x-is-video', isVideo ? 'true' : 'false');
            xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');

            xhr.upload.onprogress = (e) => {
              if (e.lengthComputable) {
                const filePct = (e.loaded / e.total) * 100;
                const overallPct = ((completed + (filePct / 100)) / totalFiles) * 100;
                showProgressBar(overallPct);
              }
            };

            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) {
                completed++;
                showProgressBar((completed / totalFiles) * 100);
                resolve();
              } else {
                try {
                  const errData = JSON.parse(xhr.responseText);
                  reject(new Error(errData.error || 'Upload failed'));
                } catch (e) {
                  reject(new Error('Upload failed with status ' + xhr.status));
                }
              }
            };

            xhr.onerror = () => reject(new Error('Network error during upload'));
            xhr.send(file);
          });
        }

        pendingFiles.length = 0;
        strip.innerHTML = '';
        document.getElementById('guest-name').value = '';
        document.getElementById('upload-caption').value = '';

        showToast('✨ Your memory is live for everyone to see!');
        hideProgressBar();
        await fetchMedia();
        setTimeout(() => scrollToSection('gallery-section'), 500);

      } catch (err) {
        console.error('Vercel Blob Upload error:', err);
        showToast('❌ Upload failed: ' + (err.message || 'Please check Vercel Storage setup'));
        hideProgressBar();
      } finally {
        btn.disabled = false;
        btnTxt.textContent = 'Post to Gallery ✨';
        btnTxt.classList.remove('hidden');
        spinner.classList.add('hidden');
        updateBtn();
      }
    });
  }

  /* ════════════════════════════════════════
     GALLERY
  ════════════════════════════════════════ */
  function initGallery() {
    document.querySelectorAll('.filter-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        currentFilter = tab.dataset.filter;
        renderGallery();
      });
    });
  }

  function getFiltered() {
    if (currentFilter === 'all') return mediaItems;
    return mediaItems.filter(m => m.type === currentFilter);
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
      empty.innerHTML = '<div class="empty-icon">🌸</div><p>No memories yet — be the first to share!</p>';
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
    card.className = 'gallery-card';

    const isVideo = item.type === 'video';
    const isLiked = !!likedItems[item.id];
    const likesCount = item.likes || 0;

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
      wrap.addEventListener('mouseenter', () => vid.play().catch(() => { }));
      wrap.addEventListener('mouseleave', () => { vid.pause(); vid.currentTime = 0; });
      wrap.addEventListener('click', () => openLightbox(idx));
    } else {
      card.querySelector('.card-media-wrap').addEventListener('click', () => openLightbox(idx));
    }

    const likeBtn = card.querySelector('.like-btn');
    likeBtn.addEventListener('click', async e => {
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
        body: JSON.stringify({ id: item.id, action: liked ? 'unlike' : 'like' })
      }).catch(err => console.error('Like sync error:', err));
    });

    card.querySelector('.view-btn').addEventListener('click', e => {
      e.stopPropagation();
      openLightbox(parseInt(e.currentTarget.dataset.idx));
    });

    return card;
  }

  /* ════════════════════════════════════════
     LIGHTBOX
  ════════════════════════════════════════ */
  function initLightbox() {
    document.getElementById('lb-close').addEventListener('click', closeLightbox);
    document.getElementById('lb-backdrop').addEventListener('click', closeLightbox);
    document.getElementById('lb-prev').addEventListener('click', () => navigateLightbox(-1));
    document.getElementById('lb-next').addEventListener('click', () => navigateLightbox(1));
    document.addEventListener('keydown', e => {
      if (document.getElementById('lightbox').hidden) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') navigateLightbox(-1);
      if (e.key === 'ArrowRight') navigateLightbox(1);
    });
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
      <div class="lb-name">${escHtml(item.name)}</div>
      ${item.caption ? `<div class="lb-caption">"${escHtml(item.caption)}"</div>` : ''}
      <div class="lb-date">${fmtDate(item.ts)}</div>`;

    dl.href = item.storageUrl;
    dl.onclick = () => showToast('⬇️ Opening in new tab to download...');
    prev.disabled = filteredItems.length <= 1;
    next.disabled = filteredItems.length <= 1;
  }

  /* ════════════════════════════════════════
     MESSAGES
  ════════════════════════════════════════ */
  function initMessages() {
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
      if (!text) { showToast('Please write a message 💌'); return; }

      postBtn.disabled = true;
      postBtn.textContent = 'Sending...';

      try {
        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, relation, message: text })
        });
        if (!res.ok) throw new Error('Failed to post message');

        document.getElementById('msg-name').value = '';
        document.getElementById('msg-relation').value = '';
        textarea.value = '';
        charCount.textContent = '0 / 500';
        showToast('💌 Your wishes have been shared with everyone!');
        await fetchMessages();
      } catch (err) {
        console.error('Message error:', err);
        showToast('❌ Could not send. Please try again.');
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
    messages.forEach(msg => {
      const card = document.createElement('div');
      card.className = 'msg-card';
      card.innerHTML = `
        <div class="msg-header">
          <div class="msg-avatar">${initials(msg.name)}</div>
          <div>
            <div class="msg-name">${escHtml(msg.name)}</div>
            ${msg.relation ? `<span class="msg-relation">${escHtml(msg.relation)}</span>` : ''}
          </div>
        </div>
        <div class="msg-body"><span class="msg-quote-mark">&ldquo;</span>${escHtml(msg.message || msg.text)}</div>
        <div class="msg-footer">${fmtDate(msg.createdAt || msg.ts)}</div>`;
      wall.appendChild(card);
    });
  }

  /* ════════════════════════════════════════
     STORIES (IG-style camera capture + viewer)
  ════════════════════════════════════════ */
  const STORIES_LOCAL_KEY = 'weddingStoriesLocal';
  const STORY_EXPIRY_MS = 24 * 60 * 60 * 1000; // stories disappear after 24h, like IG
  const STORY_MAX_RECORD_MS = 15000;             // max clip length
  const STORY_PHOTO_DURATION_MS = 5000;          // how long a photo stays on screen

  function loadLocalStories() {
    try { return JSON.parse(localStorage.getItem(STORIES_LOCAL_KEY)) || []; }
    catch { return []; }
  }
  function saveLocalStories(list) {
    try { localStorage.setItem(STORIES_LOCAL_KEY, JSON.stringify(list)); } catch { }
  }

  async function fetchStories() {
    let remote = [];
    try {
      const res = await fetch('/api/stories');
      const data = await res.json();
      if (data && data.success) remote = data.stories || [];
    } catch (err) {
      // No backend endpoint yet — fall back to locally saved stories
    }
    const local = loadLocalStories();
    const byId = new Map();
    [...remote, ...local].forEach(s => byId.set(s.id, s));
    const now = Date.now();
    storiesList = [...byId.values()]
      .filter(s => now - (s.ts || 0) < STORY_EXPIRY_MS)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0)); // ascending, oldest first per author
    renderStoriesBar();
  }

  async function postStoryRecord(story) {
    try {
      const res = await fetch('/api/stories', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(story)
      });
      if (!res.ok) throw new Error('no backend');
    } catch (err) {
      // Fall back to local persistence so the feature still works without a backend
      const local = loadLocalStories();
      local.unshift(story);
      saveLocalStories(local);
    }
  }

  /* ── Stories bar (bubbles) ── */
  function renderStoriesBar() {
    const bar = document.getElementById('stories-bar');
    if (!bar) return;
    bar.querySelectorAll('.story-bubble:not(.add-story)').forEach(el => el.remove());

    // Group by author name, most recent story first per author, bubble shows latest thumb
    const byAuthor = new Map();
    storiesList.forEach(s => {
      const key = s.name || 'Guest';
      if (!byAuthor.has(key)) byAuthor.set(key, []);
      byAuthor.get(key).push(s);
    });

    [...byAuthor.entries()]
      .sort((a, b) => {
        const aLatest = a[1][a[1].length - 1].ts;
        const bLatest = b[1][b[1].length - 1].ts;
        return bLatest - aLatest;
      })
      .forEach(([author, items]) => {
        const latest = items[items.length - 1];
        const bubble = document.createElement('div');
        bubble.className = 'story-bubble';
        const thumbBg = latest.type === 'image' ? `background-image:url(${latest.mediaData})` : '';
        bubble.innerHTML = `
          <div class="story-ring">
            <div class="story-avatar-inner" style="${thumbBg}">${latest.type === 'video' ? '&#9658;' : (thumbBg ? '' : initials(author))}</div>
          </div>
          <span class="story-bubble-label">${escHtml(author)}</span>`;
        bubble.addEventListener('click', () => openStoryViewer(items, 0));
        bar.appendChild(bubble);
      });
  }

  /* ── Capture modal state ── */
  const storyCapture = {
    mode: 'photo',
    facingMode: 'user',
    stream: null,
    recorder: null,
    recordedChunks: [],
    recordTimer: null,
    recordStart: 0,
    captured: null // { type, dataUrl }
  };

  function initStories() {
    const addBtn = document.getElementById('add-story-btn');
    const modal = document.getElementById('story-capture-modal');
    const closeBtn = document.getElementById('story-capture-close');
    const backdrop = document.getElementById('story-capture-backdrop');
    const camPreview = document.getElementById('story-camera-preview');
    const photoPrev = document.getElementById('story-photo-preview');
    const videoPrev = document.getElementById('story-video-preview');
    const recTimerEl = document.getElementById('story-rec-timer');
    const camErrorEl = document.getElementById('story-cam-error');
    const fallbackIn = document.getElementById('story-file-fallback');
    const modeToggle = document.getElementById('story-mode-toggle');
    const shutterBtn = document.getElementById('story-shutter-btn');
    const flipBtn = document.getElementById('story-flip-cam-btn');
    const captureCtrl = document.getElementById('story-capture-controls');
    const reviewCtrl = document.getElementById('story-review-controls');
    const retakeBtn = document.getElementById('story-retake-btn');
    const postBtn = document.getElementById('story-post-btn');

    if (!addBtn || !modal) return;

    addBtn.addEventListener('click', openCaptureModal);
    closeBtn.addEventListener('click', closeCaptureModal);
    backdrop.addEventListener('click', closeCaptureModal);

    modeToggle.querySelectorAll('.story-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.classList.contains('active')) return;
        modeToggle.querySelectorAll('.story-mode-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        storyCapture.mode = btn.dataset.mode;
        startCameraStream();
      });
    });

    flipBtn.addEventListener('click', () => {
      storyCapture.facingMode = storyCapture.facingMode === 'user' ? 'environment' : 'user';
      startCameraStream();
    });

    // Photo: single click. Video: press-and-hold.
    shutterBtn.addEventListener('mousedown', onShutterDown);
    shutterBtn.addEventListener('touchstart', e => { e.preventDefault(); onShutterDown(); }, { passive: false });
    shutterBtn.addEventListener('mouseup', onShutterUp);
    shutterBtn.addEventListener('mouseleave', onShutterUp);
    shutterBtn.addEventListener('touchend', e => { e.preventDefault(); onShutterUp(); });
    shutterBtn.addEventListener('click', () => {
      if (storyCapture.mode === 'photo') capturePhoto();
    });

    retakeBtn.addEventListener('click', resetToCamera);
    document.getElementById('story-cam-retry-btn').addEventListener('click', () => startCameraStream());

    postBtn.addEventListener('click', async () => {
      if (!storyCapture.captured) return;
      const name = document.getElementById('story-author-name').value.trim() || 'Anonymous Guest';
      const caption = document.getElementById('story-caption-input').value.trim();

      postBtn.disabled = true;
      postBtn.textContent = 'Posting...';

      const story = {
        id: uid(),
        name,
        caption,
        type: storyCapture.captured.type,
        mediaData: storyCapture.captured.dataUrl,
        ts: Date.now()
      };

      try {
        await postStoryRecord(story);
        showToast('✨ Your story is live for 24 hours!');
        closeCaptureModal();
        await fetchStories();
      } catch (err) {
        console.error('Story post error:', err);
        showToast('❌ Could not post your story. Please try again.');
      } finally {
        postBtn.disabled = false;
        postBtn.innerHTML = 'Post Story &#10024;';
      }
    });

    fallbackIn.addEventListener('change', () => {
      const file = fallbackIn.files[0];
      if (!file) return;
      const isVideo = file.type.startsWith('video/');
      const reader = new FileReader();
      reader.onload = () => {
        storyCapture.captured = { type: isVideo ? 'video' : 'image', dataUrl: reader.result };
        showReviewFromCaptured();
      };
      reader.readAsDataURL(file);
      fallbackIn.value = '';
    });

    function onShutterDown() {
      if (storyCapture.mode !== 'video') return;
      startVideoRecording();
    }
    function onShutterUp() {
      if (storyCapture.mode !== 'video') return;
      stopVideoRecording();
    }

    async function startCameraStream() {
      stopCameraStream();
      camErrorEl.hidden = true;
      camPreview.hidden = false;

      if (!window.isSecureContext) {
        console.error('Camera blocked: page is not a secure context (needs https:// or localhost)');
        camPreview.hidden = true;
        camErrorEl.hidden = false;
        setCamErrorDetail('This page isn\'t running on HTTPS or localhost, so the browser is blocking camera access. Deploy it to an https:// URL, or upload a photo/video instead.');
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        console.error('Camera unsupported: getUserMedia not available in this browser/context');
        camPreview.hidden = true;
        camErrorEl.hidden = false;
        setCamErrorDetail('This browser (or embedded preview) doesn\'t allow camera access here. Try opening the page directly in a browser tab, or upload a photo/video instead.');
        return;
      }

      // Safety net: some sandboxed/embedded previews never resolve or reject
      // getUserMedia at all (silently blocked). Don't let the modal hang blank.
      let settled = false;
      const stallTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          camPreview.hidden = true;
          camErrorEl.hidden = false;
          setCamErrorDetail('The camera request timed out — this often happens inside embedded previews/iframes that silently block camera access. Try opening the page in its own browser tab, or upload a photo/video instead.');
        }
      }, 6000);

      try {
        const constraints = {
          video: { facingMode: storyCapture.facingMode },
          audio: storyCapture.mode === 'video'
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        clearTimeout(stallTimer);
        if (settled) { stream.getTracks().forEach(t => t.stop()); return; } // timed out already
        settled = true;
        storyCapture.stream = stream;
        camPreview.srcObject = stream;
      } catch (err) {
        clearTimeout(stallTimer);
        if (settled) return;
        settled = true;
        console.error('Camera error:', err);
        camPreview.hidden = true;
        camErrorEl.hidden = false;
        setCamErrorDetail(describeCameraError(err));
      }
    }

    function describeCameraError(err) {
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        return 'Camera permission was denied. Check your browser\'s site settings and allow camera access, then try again.';
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return 'No camera was found on this device. You can upload a photo/video instead.';
      }
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        return 'The camera is already in use by another app or tab. Close it and try again.';
      }
      if (name === 'OverconstrainedError') {
        return 'This device doesn\'t support the requested camera mode. Try flipping the camera, or upload instead.';
      }
      if (name === 'SecurityError') {
        return 'Camera access is blocked by this page\'s security settings (often happens in embedded previews). Try opening the page in its own tab.';
      }
      return `Camera error: ${name || (err && err.message) || 'unknown'}. You can upload a photo/video instead.`;
    }

    function setCamErrorDetail(text) {
      const detailEl = document.getElementById('story-cam-error-detail');
      if (detailEl) detailEl.textContent = text;
    }

    function stopCameraStream() {
      if (storyCapture.stream) {
        storyCapture.stream.getTracks().forEach(t => t.stop());
        storyCapture.stream = null;
      }
    }

    function capturePhoto() {
      if (!storyCapture.stream) return;
      const canvas = document.getElementById('story-capture-canvas');
      const w = camPreview.videoWidth, h = camPreview.videoHeight;
      if (!w || !h) return;
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      // Mirror to match the preview when using the front camera
      if (storyCapture.facingMode === 'user') {
        ctx.translate(w, 0); ctx.scale(-1, 1);
      }
      ctx.drawImage(camPreview, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      storyCapture.captured = { type: 'image', dataUrl };
      showReviewFromCaptured();
    }

    function startVideoRecording() {
      if (!storyCapture.stream) return;
      storyCapture.recordedChunks = [];
      let options = { mimeType: 'video/webm;codecs=vp9,opus' };
      try { storyCapture.recorder = new MediaRecorder(storyCapture.stream, options); }
      catch { storyCapture.recorder = new MediaRecorder(storyCapture.stream); }

      storyCapture.recorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) storyCapture.recordedChunks.push(e.data);
      };
      storyCapture.recorder.onstop = () => {
        const blob = new Blob(storyCapture.recordedChunks, { type: 'video/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          storyCapture.captured = { type: 'video', dataUrl: reader.result };
          showReviewFromCaptured();
        };
        reader.readAsDataURL(blob);
      };

      storyCapture.recorder.start();
      shutterBtn.classList.add('recording');
      storyCapture.recordStart = Date.now();
      recTimerEl.hidden = false;
      updateRecTimer();
      storyCapture.recordTimer = setInterval(updateRecTimer, 250);
    }

    function updateRecTimer() {
      const elapsed = Date.now() - storyCapture.recordStart;
      const secs = Math.min(99, Math.floor(elapsed / 1000));
      recTimerEl.textContent = `● 00:${String(secs).padStart(2, '0')}`;
      if (elapsed >= STORY_MAX_RECORD_MS) stopVideoRecording();
    }

    function stopVideoRecording() {
      clearInterval(storyCapture.recordTimer);
      recTimerEl.hidden = true;
      shutterBtn.classList.remove('recording');
      if (storyCapture.recorder && storyCapture.recorder.state !== 'inactive') {
        storyCapture.recorder.stop();
      }
    }

    function showReviewFromCaptured() {
      stopCameraStream();
      camPreview.hidden = true;
      modeToggle.hidden = true;
      captureCtrl.hidden = true;
      photoPrev.hidden = true;
      videoPrev.hidden = true;

      if (storyCapture.captured.type === 'image') {
        photoPrev.src = storyCapture.captured.dataUrl;
        photoPrev.hidden = false;
      } else {
        videoPrev.src = storyCapture.captured.dataUrl;
        videoPrev.hidden = false;
        videoPrev.play().catch(() => { });
      }
      reviewCtrl.hidden = false;
    }

    function resetToCamera() {
      storyCapture.captured = null;
      photoPrev.hidden = true;
      videoPrev.hidden = true;
      videoPrev.pause();
      reviewCtrl.hidden = true;
      modeToggle.hidden = false;
      captureCtrl.hidden = false;
      document.getElementById('story-author-name').value = '';
      document.getElementById('story-caption-input').value = '';
      startCameraStream();
    }

    function openCaptureModal() {
      modal.removeAttribute('hidden');
      document.body.style.overflow = 'hidden';
      resetToCamera();
    }

    window._closeCaptureModal = function closeCaptureModal() {
      stopCameraStream();
      clearInterval(storyCapture.recordTimer);
      modal.setAttribute('hidden', '');
      document.body.style.overflow = '';
    };
  }

  function closeCaptureModal() {
    if (window._closeCaptureModal) window._closeCaptureModal();
  }

  /* ── Story viewer (full-screen playback) ── */
  const storyViewerState = { items: [], index: 0, timer: null, videoEl: null };

  function initStoryViewer() {
    document.getElementById('story-viewer-close').addEventListener('click', closeStoryViewer);
    document.getElementById('story-viewer-backdrop').addEventListener('click', closeStoryViewer);
    document.getElementById('story-nav-prev').addEventListener('click', () => advanceStory(-1));
    document.getElementById('story-nav-next').addEventListener('click', () => advanceStory(1));
    document.addEventListener('keydown', e => {
      if (document.getElementById('story-viewer').hidden) return;
      if (e.key === 'Escape') closeStoryViewer();
      if (e.key === 'ArrowLeft') advanceStory(-1);
      if (e.key === 'ArrowRight') advanceStory(1);
    });
  }

  function openStoryViewer(items, startIndex) {
    storyViewerState.items = items;
    storyViewerState.index = startIndex || 0;
    const viewer = document.getElementById('story-viewer');
    viewer.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';
    buildProgressSegments();
    playCurrentStory();
  }

  function closeStoryViewer() {
    clearStoryTimer();
    if (storyViewerState.videoEl) storyViewerState.videoEl.pause();
    document.getElementById('story-viewer').setAttribute('hidden', '');
    document.body.style.overflow = '';
  }

  function buildProgressSegments() {
    const row = document.getElementById('story-progress-row');
    row.innerHTML = '';
    storyViewerState.items.forEach(() => {
      const seg = document.createElement('div');
      seg.className = 'story-progress-seg';
      seg.innerHTML = '<div class="story-progress-fill"></div>';
      row.appendChild(seg);
    });
  }

  function clearStoryTimer() {
    if (storyViewerState.timer) {
      clearTimeout(storyViewerState.timer);
      storyViewerState.timer = null;
    }
  }

  function playCurrentStory() {
    clearStoryTimer();
    const { items, index } = storyViewerState;
    const item = items[index];
    if (!item) { closeStoryViewer(); return; }

    // Reset progress segments: filled before current, empty after
    const segs = document.querySelectorAll('#story-progress-row .story-progress-fill');
    segs.forEach((fill, i) => {
      fill.style.transition = 'none';
      fill.style.width = i < index ? '100%' : '0%';
    });

    document.getElementById('story-viewer-name').textContent = item.name || 'Guest';
    document.getElementById('story-viewer-time').textContent = fmtDate(item.ts);
    const avatarEl = document.getElementById('story-viewer-avatar');
    avatarEl.textContent = item.type === 'image' ? '' : initials(item.name);
    avatarEl.style.backgroundImage = item.type === 'image' ? `url(${item.mediaData})` : '';
    document.getElementById('story-viewer-caption').textContent = item.caption || '';

    const mediaHost = document.getElementById('story-viewer-media');
    mediaHost.innerHTML = '';
    storyViewerState.videoEl = null;

    if (item.type === 'video') {
      const vid = document.createElement('video');
      vid.src = item.mediaData;
      vid.autoplay = true;
      vid.playsInline = true;
      mediaHost.appendChild(vid);
      storyViewerState.videoEl = vid;

      vid.addEventListener('loadedmetadata', () => animateSegment(index, (vid.duration || 8) * 1000));
      vid.addEventListener('ended', () => advanceStory(1));
    } else {
      const img = document.createElement('img');
      img.src = item.mediaData;
      mediaHost.appendChild(img);
      animateSegment(index, STORY_PHOTO_DURATION_MS);
      storyViewerState.timer = setTimeout(() => advanceStory(1), STORY_PHOTO_DURATION_MS);
    }
  }

  function animateSegment(index, durationMs) {
    const segs = document.querySelectorAll('#story-progress-row .story-progress-fill');
    const fill = segs[index];
    if (!fill) return;
    fill.style.transition = 'none';
    fill.style.width = '0%';
    // Force reflow so the transition below actually animates
    void fill.offsetWidth;
    fill.style.transition = `width ${durationMs}ms linear`;
    fill.style.width = '100%';
  }

  function advanceStory(dir) {
    clearStoryTimer();
    if (storyViewerState.videoEl) storyViewerState.videoEl.pause();
    const newIndex = storyViewerState.index + dir;
    if (newIndex < 0) { storyViewerState.index = 0; playCurrentStory(); return; }
    if (newIndex >= storyViewerState.items.length) { closeStoryViewer(); return; }
    storyViewerState.index = newIndex;
    playCurrentStory();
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
        correctLevel: QRCode.CorrectLevel.H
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
     INIT ALL
  ════════════════════════════════════════ */
  document.addEventListener('DOMContentLoaded', () => {
    loadLikes();
    createPetals();
    initNav();
    initUpload();
    initGallery();
    initLightbox();
    initMessages();
    initStories();
    initStoryViewer();
    initQr();
    startDataSync();
    fetchStories();
  });

})();