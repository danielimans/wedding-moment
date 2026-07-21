// ─────────────────────────────────────────────
// WEDDING WEBSITE — app.js  (Vercel Serverless & Blob Edition)
// Native Vercel Storage · Vercel Blob · Vercel KV · QR
// ─────────────────────────────────────────────

(function () {
  'use strict';

  /* ════════════════════════════════════════
     STATE
  ════════════════════════════════════════ */
  let mediaItems    = [];
  let messages      = [];
  let currentFilter = 'all';
  let lightboxIndex = -1;
  let filteredItems = [];
  let likedItems    = {};       // { mediaId: true } — session-based
  let galleryLoaded = false;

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
      p.style.left              = Math.random() * 100 + 'vw';
      p.style.width             = (10 + Math.random() * 12) + 'px';
      p.style.height            = (10 + Math.random() * 12) + 'px';
      p.style.animationDuration = (8 + Math.random() * 14) + 's';
      p.style.animationDelay    = (Math.random() * 12) + 's';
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
      <div class="nav-brand">Liyana &amp; Daniel Iman</div>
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
    const wrap  = document.getElementById('upload-progress');
    const fill  = document.getElementById('upload-progress-fill');
    const label = document.getElementById('upload-progress-label');
    if (!wrap) return;
    wrap.style.display = 'flex';
    fill.style.width   = Math.min(100, pct) + '%';
    label.textContent  = Math.round(pct) + '%';
  }
  function hideProgressBar() {
    const wrap = document.getElementById('upload-progress');
    if (wrap) setTimeout(() => { wrap.style.display = 'none'; }, 700);
  }

  /* ════════════════════════════════════════
     UPLOAD LOGIC (VERCEL BLOB)
  ════════════════════════════════════════ */
  function initUpload() {
    const zone    = document.getElementById('upload-zone');
    const fileIn  = document.getElementById('file-input');
    const strip   = document.getElementById('preview-strip');
    const btn     = document.getElementById('upload-btn');
    const btnTxt  = document.getElementById('upload-btn-text');
    const spinner = document.getElementById('upload-spinner');
    const pendingFiles = [];

    zone.addEventListener('click',     () => fileIn.click());
    zone.addEventListener('dragover',  e  => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', ()  => zone.classList.remove('drag-over'));
    zone.addEventListener('drop',      e  => {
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
          showToast(`📹 Large video (${(file.size/1024/1024).toFixed(0)} MB) — may take a moment`);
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
          width  = Math.round(width  * ratio);
          height = Math.round(height * ratio);
          const canvas = document.createElement('canvas');
          canvas.width  = width;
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
      const wrap    = document.createElement('div');
      wrap.className = 'preview-thumb';
      const isVideo = file.type.startsWith('video/');
      const media   = document.createElement(isVideo ? 'video' : 'img');
      media.src     = URL.createObjectURL(file);
      if (isVideo) { media.muted = true; media.loop = true; media.play().catch(() => {}); }

      const rm = document.createElement('button');
      rm.className   = 'remove-thumb';
      rm.textContent = '✕';
      rm.onclick = e => {
        e.stopPropagation();
        const idx = pendingFiles.indexOf(file);
        if (idx > -1) pendingFiles.splice(idx, 1);
        wrap.remove();
        updateBtn();
      };

      if (isVideo) {
        const badge       = document.createElement('span');
        badge.className   = 'vid-badge';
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

    btn.addEventListener('click', async () => {
      if (pendingFiles.length === 0) return;

      const name    = document.getElementById('guest-name').value.trim() || 'Anonymous Guest';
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
        strip.innerHTML     = '';
        document.getElementById('guest-name').value    = '';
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
    const grid  = document.getElementById('gallery-grid');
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
    const card     = document.createElement('div');
    card.className = 'gallery-card';

    const isVideo  = item.type === 'video';
    const isLiked  = !!likedItems[item.id];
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
      const vid  = card.querySelector('video');
      const wrap = card.querySelector('.card-media-wrap');
      wrap.addEventListener('mouseenter', () => vid.play().catch(() => {}));
      wrap.addEventListener('mouseleave', () => { vid.pause(); vid.currentTime = 0; });
      wrap.addEventListener('click',      () => openLightbox(idx));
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
    document.getElementById('lb-close').addEventListener('click',    closeLightbox);
    document.getElementById('lb-backdrop').addEventListener('click', closeLightbox);
    document.getElementById('lb-prev').addEventListener('click',     () => navigateLightbox(-1));
    document.getElementById('lb-next').addEventListener('click',     () => navigateLightbox(1));
    document.addEventListener('keydown', e => {
      if (document.getElementById('lightbox').hidden) return;
      if (e.key === 'Escape')      closeLightbox();
      if (e.key === 'ArrowLeft')   navigateLightbox(-1);
      if (e.key === 'ArrowRight')  navigateLightbox(1);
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
    const info    = document.getElementById('lb-info');
    const dl      = document.getElementById('lb-download');
    const prev    = document.getElementById('lb-prev');
    const next    = document.getElementById('lb-next');

    const oldVid = content.querySelector('video');
    if (oldVid) oldVid.pause();
    content.innerHTML = '';

    if (item.type === 'image') {
      const img = document.createElement('img');
      img.src   = item.storageUrl;
      img.alt   = item.caption || 'Wedding memory';
      content.appendChild(img);
    } else {
      const vid       = document.createElement('video');
      vid.src         = item.storageUrl;
      vid.controls    = true;
      vid.autoplay    = true;
      vid.loop        = true;
      vid.playsInline = true;
      content.appendChild(vid);
    }

    info.innerHTML = `
      <div class="lb-name">${escHtml(item.name)}</div>
      ${item.caption ? `<div class="lb-caption">"${escHtml(item.caption)}"</div>` : ''}
      <div class="lb-date">${fmtDate(item.ts)}</div>`;

    dl.href   = item.storageUrl;
    dl.onclick = () => showToast('⬇️ Opening in new tab to download...');
    prev.disabled = filteredItems.length <= 1;
    next.disabled = filteredItems.length <= 1;
  }

  /* ════════════════════════════════════════
     MESSAGES
  ════════════════════════════════════════ */
  function initMessages() {
    const textarea  = document.getElementById('msg-text');
    const charCount = document.getElementById('char-count');
    const postBtn   = document.getElementById('post-msg-btn');

    textarea.addEventListener('input', () => {
      charCount.textContent = textarea.value.length + ' / 500';
    });

    postBtn.addEventListener('click', async () => {
      const name     = document.getElementById('msg-name').value.trim();
      const relation = document.getElementById('msg-relation').value;
      const text     = textarea.value.trim();

      if (!name) { showToast('Please enter your name 😊'); return; }
      if (!text) { showToast('Please write a message 💌'); return; }

      postBtn.disabled    = true;
      postBtn.textContent = 'Sending...';

      try {
        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, relation, message: text })
        });
        if (!res.ok) throw new Error('Failed to post message');

        document.getElementById('msg-name').value    = '';
        document.getElementById('msg-relation').value = '';
        textarea.value        = '';
        charCount.textContent = '0 / 500';
        showToast('💌 Your wishes have been shared with everyone!');
        await fetchMessages();
      } catch (err) {
        console.error('Message error:', err);
        showToast('❌ Could not send. Please try again.');
      } finally {
        postBtn.disabled  = false;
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
      const card       = document.createElement('div');
      card.className   = 'msg-card';
      card.innerHTML   = `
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
        text:         url,
        width:        200,
        height:       200,
        colorDark:    '#7c2d44',
        colorLight:   '#ffffff',
        correctLevel: QRCode.CorrectLevel.H
      });
      qrGenerated = true;
    }
  }
  window.openQrModal = openQrModal;

  function initQr() {
    document.getElementById('qr-close').addEventListener('click',    closeQrModal);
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
    initQr();
    startDataSync();
  });

})();
