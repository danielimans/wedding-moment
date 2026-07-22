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
  let currentFilter = 'all';
  let lightboxIndex = -1;
  let filteredItems = [];
  let likedItems = {};       // { mediaId: true } — session-based
  let galleryLoaded = false;
  let currentUploadMode = 'gallery'; // 'gallery' or 'story'
  let selectedFilter = 'none';
  let previewAudio = null;
  let storyAudio = null;

  /* ── Session ID (per browser tab) ── */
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

    const tabGallery = document.getElementById('tab-gallery');
    const tabStory = document.getElementById('tab-story');
    if (tabGallery && tabStory) {
      tabGallery.addEventListener('click', () => setUploadMode('gallery'));
      tabStory.addEventListener('click', () => setUploadMode('story'));
    }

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
        pendingFiles.push(file);
        renderThumb(file);
      });
      updateBtn();
    }

    function compressImage(file, maxPx = 1600, quality = 0.82) {
      return new Promise(resolve => {
        if (!file.type.startsWith('image/')) { resolve(file); return; }
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(url);
          let { width, height } = img;
          if (width <= maxPx && height <= maxPx) { resolve(file); return; }
          const ratio = Math.min(maxPx / width, maxPx / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          canvas.toBlob(blob => {
            resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: file.lastModified }));
          }, 'image/jpeg', quality);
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
      if (isVideo) { media.muted = true; media.loop = true; media.play().catch(() => { }); }

      const rm = document.createElement('button');
      rm.className = 'remove-thumb';
      rm.textContent = '✕';
      rm.onclick = e => {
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

    // Expose hook for camera uploads
    window.addCapturedFile = function (file) {
      pendingFiles.push(file);
      renderThumb(file);
      updateBtn();
    };

    btn.addEventListener('click', async () => {
      if (pendingFiles.length === 0) return;

      const name = document.getElementById('guest-name').value.trim() || 'Anonymous Guest';
      const caption = document.getElementById('upload-caption').value.trim();

      btn.disabled = true;
      btnTxt.classList.add('hidden');
      spinner.classList.remove('hidden');
      showProgressBar(0);

      try {
        btnTxt.textContent = 'Compressing…';
        btnTxt.classList.remove('hidden');
        spinner.classList.add('hidden');
        const processedFiles = await Promise.all(pendingFiles.map(f => compressImage(f)));
        btnTxt.classList.add('hidden');
        spinner.classList.remove('hidden');

        let completed = 0;
        const totalFiles = processedFiles.length;

        const sendToGallery = currentUploadMode === 'gallery';
        const sendToStories = currentUploadMode === 'story';

        const uploadQueue = [];
        for (let i = 0; i < totalFiles; i++) {
          const file = processedFiles[i];
          if (sendToGallery) {
            uploadQueue.push({ file, isStory: false });
          }
          if (sendToStories) {
            uploadQueue.push({ file, isStory: true });
          }
        }

        const totalUploads = uploadQueue.length;

        for (let i = 0; i < totalUploads; i++) {
          const item = uploadQueue[i];
          const file = item.file;
          const isStoryFlag = item.isStory;
          const isVideo = file.type.startsWith('video/');

          await new Promise((resolve, reject) => {
            const filterHeader = isStoryFlag ? selectedFilter : '';
            const musicSelect = document.getElementById('music-select');
            const selectedOption = musicSelect ? musicSelect.options[musicSelect.selectedIndex] : null;
            const songUrlHeader = (isStoryFlag && selectedOption) ? selectedOption.value : '';
            const songTitleHeader = (isStoryFlag && selectedOption) ? (selectedOption.getAttribute('data-title') || '') : '';

            const xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/upload', true);
            xhr.setRequestHeader('x-filename', encodeURIComponent(file.name));
            xhr.setRequestHeader('x-guest-name', encodeURIComponent(name));
            xhr.setRequestHeader('x-caption', encodeURIComponent(caption));
            xhr.setRequestHeader('x-is-video', isVideo ? 'true' : 'false');
            xhr.setRequestHeader('x-is-story', isStoryFlag ? 'true' : 'false');
            xhr.setRequestHeader('x-filter', encodeURIComponent(filterHeader));
            xhr.setRequestHeader('x-song-url', encodeURIComponent(songUrlHeader));
            xhr.setRequestHeader('x-song-title', encodeURIComponent(songTitleHeader));
            xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');

            xhr.upload.onprogress = (e) => {
              if (e.lengthComputable) {
                const filePct = (e.loaded / e.total) * 100;
                const overallPct = ((completed + (filePct / 100)) / totalUploads) * 100;
                showProgressBar(overallPct);
              }
            };

            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) {
                completed++;
                showProgressBar((completed / totalUploads) * 100);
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
        selectedFilter = 'none';
        const musicSelect = document.getElementById('music-select');
        if (musicSelect) musicSelect.value = '';
        stopPreviewAudio();
        document.querySelectorAll('.filter-option-btn').forEach((b, idx) => {
          if (idx === 0) b.classList.add('active');
          else b.classList.remove('active');
        });

        showToast(sendToStories ? '✨ Your story is live!' : '🖼️ Your memory is live on the gallery!');
        hideProgressBar();
        await fetchMedia();
        setTimeout(() => scrollToSection('gallery-section'), 500);

      } catch (err) {
        console.error('Vercel Blob Upload error:', err);
        showToast('❌ Upload failed: ' + (err.message || 'Please check Vercel Storage setup'));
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
    const nonStories = mediaItems.filter(m => !m.isStory);
    if (currentFilter === 'all') return nonStories;
    return nonStories.filter(m => m.type === currentFilter);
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

    trigger.addEventListener('click', async () => {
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
          audio: cameraMode === 'video'
        };
        cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
        video.srcObject = cameraStream;
        video.play().catch(() => { });
        video.hidden = false;
      } catch (err) {
        console.error('Camera access failed:', err);
        showToast('❌ Camera access failed: ' + (err.message || 'Check permissions'));
        stopCameraAndClose();
      }
    }

    function stopCamera() {
      if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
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
      } else {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          stopVideoRecording();
        } else {
          startVideoRecording();
        }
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
      canvas.toBlob(blob => {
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
      }, 'image/jpeg', 0.9);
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
        mediaRecorder = new MediaRecorder(cameraStream, options);
      } catch (e) {
        mediaRecorder = new MediaRecorder(cameraStream);
      }

      mediaRecorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) {
          recordedChunks.push(e.data);
        }
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'video/webm' });
        const ext = (mediaRecorder.mimeType && mediaRecorder.mimeType.includes('mp4')) ? 'mp4' : 'webm';
        capturedFile = new File([blob], `clip-${Date.now()}.${ext}`, { type: blob.type });

        previewVid.src = URL.createObjectURL(blob);
        previewVid.hidden = false;
        previewContainer.hidden = false;
        previewVid.play().catch(() => { });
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
        const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
        const secs = String(elapsed % 60).padStart(2, '0');
        timerLabel.textContent = `${mins}:${secs}`;

        if (elapsed >= 15) {
          stopVideoRecording();
        }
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
     STORIES LOGIC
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

    let pressStartTime = 0;

    function startPress(e) {
      if (e.target.closest('#story-viewer-close') || e.target.closest('.viewer-react-btn')) {
        return;
      }
      pressStartTime = Date.now();
      isHolding = false;

      clearTimeout(holdTimeout);
      holdTimeout = setTimeout(() => {
        isHolding = true;
        pauseStory();
      }, 250);
    }

    function endPress(e) {
      if (e.target.closest('#story-viewer-close') || e.target.closest('.viewer-react-btn')) {
        return;
      }
      clearTimeout(holdTimeout);

      if (isHolding) {
        isHolding = false;
        resumeStory();
      } else {
        const rect = container.getBoundingClientRect();
        const clientX = e.clientX || (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : 0);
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

    document.querySelectorAll('.viewer-react-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const reaction = e.currentTarget.dataset.reaction;
        spawnFloatingReaction(reaction);
      });
    });
  }

  function getStoryViewedState() {
    try {
      return JSON.parse(localStorage.getItem('viewedStories')) || {};
    } catch {
      return {};
    }
  }

  function setStoryViewed(id) {
    try {
      const viewed = getStoryViewedState();
      viewed[id] = true;
      localStorage.setItem('viewedStories', JSON.stringify(viewed));
    } catch (e) {
      console.error(e);
    }
  }

  function renderStoriesRow() {
    const scrollContainer = document.getElementById('stories-scroll');
    if (!scrollContainer) return;
    scrollContainer.innerHTML = '';

    groupedStories = {};
    const stories = mediaItems.filter(m => m.isStory);

    // Always show stories row container so guests see the option to post stories
    document.getElementById('stories-row-container').style.display = 'block';

    // Prepend the "Add Story" bubble at the beginning of the row
    const addBubble = document.createElement('div');
    addBubble.className = 'story-bubble add-story-bubble';
    addBubble.innerHTML = `
      <div class="story-avatar-wrap" style="background: linear-gradient(135deg, var(--rose-light), var(--rose));">
        <div class="story-avatar">
          <span style="font-size: 2.2rem; font-weight: 300; line-height: 1; color: var(--rose-deep); margin-top: -4px;">+</span>
        </div>
      </div>
      <div class="story-username">Add Story</div>
    `;
    addBubble.addEventListener('click', () => {
      selectUploadMode('story');
    });
    scrollContainer.appendChild(addBubble);

    stories.forEach(item => {
      const name = item.name || 'Anonymous Guest';
      if (!groupedStories[name]) {
        groupedStories[name] = [];
      }
      groupedStories[name].push(item);
    });

    Object.keys(groupedStories).forEach(name => {
      groupedStories[name].sort((a, b) => a.ts - b.ts);
    });

    const viewedMap = getStoryViewedState();

    Object.keys(groupedStories).forEach(name => {
      const group = groupedStories[name];
      const isGroupViewed = group.every(item => viewedMap[item.id]);

      const bubble = document.createElement('div');
      bubble.className = `story-bubble ${isGroupViewed ? 'viewed' : ''}`;

      const initialsText = initials(name);
      const latestStory = group[group.length - 1];

      bubble.innerHTML = `
        <div class="story-avatar-wrap">
          <div class="story-avatar">
            ${latestStory.type === 'image'
          ? `<img src="${escHtml(latestStory.storageUrl)}" style="width:100%;height:100%;object-fit:cover;" />`
          : initialsText}
          </div>
        </div>
        <div class="story-username">${escHtml(name)}</div>
      `;

      bubble.addEventListener('click', () => {
        openStoryViewer(name);
      });

      scrollContainer.appendChild(bubble);
    });
  }

  function openStoryViewer(name) {
    currentStoryGroupKey = name;
    const group = groupedStories[name];
    const viewedMap = getStoryViewedState();
    let startIndex = group.findIndex(item => !viewedMap[item.id]);
    if (startIndex === -1) startIndex = 0;

    currentStoryIndex = startIndex;

    const viewer = document.getElementById('story-viewer');
    viewer.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';

    playStory();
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

      if (storyAudio) {
        storyAudio.pause();
        storyAudio = null;
      }
      const oldSticker = document.querySelector('.story-music-sticker');
      if (oldSticker) oldSticker.remove();

      const viewer = document.getElementById('story-viewer');
      if (viewer) {
        viewer.setAttribute('hidden', '');
      }
      document.body.style.overflow = '';

      renderStoriesRow();
    } catch (err) {
      console.error('Error closing story viewer:', err);
    }
  }

  function playStory() {
    clearTimeout(storyPlayTimeout);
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

    if (item.type === 'image') {
      const img = document.createElement('img');
      img.src = item.storageUrl;
      mediaContainer.appendChild(img);
      startStoryTimer(storyDuration);
    } else {
      const vid = document.createElement('video');
      vid.src = item.storageUrl;
      vid.autoplay = true;
      vid.playsInline = true;
      vid.muted = false;

      vid.onloadedmetadata = () => {
        storyDuration = Math.min(15000, vid.duration * 1000) || 10000;
        startStoryTimer(storyDuration);
      };

      vid.onended = () => {
        navigateStory(1);
      };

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
    storyPlayTimeout = setTimeout(() => {
      navigateStory(1);
    }, duration);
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

    if (storyAudio) {
      storyAudio.pause();
    }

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

    if (storyAudio) {
      storyAudio.play().catch(() => {});
    }

    const progressFills = document.querySelectorAll('.story-progress-fill');
    const activeFill = progressFills[currentStoryIndex];
    const remaining = Math.max(0, storyDuration - storyElapsed);

    if (activeFill) {
      activeFill.offsetWidth;
      activeFill.style.transition = `width ${remaining}ms linear`;
      activeFill.style.width = '100%';
    }

    storyStartTime = Date.now();
    storyPlayTimeout = setTimeout(() => {
      navigateStory(1);
    }, remaining);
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
    { name: 'Vintage 🎞️', css: 'sepia(0.4) contrast(0.9) brightness(0.95)' }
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
        btn.style.filter = f.css;
        btn.addEventListener('click', () => {
          document.querySelectorAll('.filter-option-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          selectedFilter = f.css;
          
          const thumbs = document.querySelectorAll('.preview-strip img, .preview-strip video');
          thumbs.forEach(el => el.style.filter = f.css);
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
          }).catch(err => {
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

    div.addEventListener('animationend', () => {
      div.remove();
    });
  }

  /* ════════════════════════════════════════
     INIT ALL
  ════════════════════════════════════════ */
  document.addEventListener('DOMContentLoaded', () => {
    loadLikes();
    createPetals();
    initNav();
    initUpload();
    initStoryCustomizer();
    initCamera();
    initStories();
    initGallery();
    initLightbox();
    initMessages();
    initQr();
    startDataSync();
  });

})();
