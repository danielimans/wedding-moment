// ─────────────────────────────────────────────
// WEDDING WEBSITE — app.js  (Firebase Edition)
// Real-time gallery · Firestore · Storage · QR
// ─────────────────────────────────────────────

(function () {
  'use strict';

  /* ════════════════════════════════════════
     FIREBASE INIT
  ════════════════════════════════════════ */
  let db, storage;
  let firebaseReady = false;

  try {
    if (
      typeof firebaseConfig !== 'undefined' &&
      firebaseConfig.projectId &&
      !firebaseConfig.projectId.startsWith('PASTE_')
    ) {
      firebase.initializeApp(firebaseConfig);
      db      = firebase.firestore();
      storage = firebase.storage();
      firebaseReady = true;
    }
  } catch (e) {
    console.error('Firebase init failed:', e);
  }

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
    const date = (ts && ts.toDate) ? ts.toDate() : new Date(ts);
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
     FIREBASE REAL-TIME LISTENERS
  ════════════════════════════════════════ */
  function startFirebaseListeners() {
    /* Media — ordered newest first */
    db.collection('media')
      .orderBy('ts', 'desc')
      .onSnapshot(
        snap => {
          mediaItems = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
          galleryLoaded = true;
          renderGallery();
          updateLiveBadge();
        },
        err => {
          console.error('Media listener:', err);
          galleryLoaded = true;
          renderGallery();
          if (err.code === 'permission-denied') {
            showToast('⚠️ Firestore rules: set to "test mode" in Firebase Console');
          }
        }
      );

    /* Messages — ordered newest first */
    db.collection('messages')
      .orderBy('ts', 'desc')
      .onSnapshot(
        snap => {
          messages = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
          renderMessages();
        },
        err => console.error('Messages listener:', err)
      );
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
     UPLOAD
  ════════════════════════════════════════ */
  function initUpload() {
    const zone    = document.getElementById('upload-zone');
    const fileIn  = document.getElementById('file-input');
    const strip   = document.getElementById('preview-strip');
    const btn     = document.getElementById('upload-btn');
    const btnTxt  = document.getElementById('upload-btn-text');
    const spinner = document.getElementById('upload-spinner');
    const pendingFiles = [];

    /* ── Zone interactions ── */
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

    /* ── Compress image via Canvas before upload ── */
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

    /* ── Post button ── */
    btn.addEventListener('click', async () => {
      if (!firebaseReady) {
        showToast('⚠️ Firebase not configured — fill in firebase-config.js');
        return;
      }
      if (pendingFiles.length === 0) return;

      const name    = document.getElementById('guest-name').value.trim() || 'Anonymous Guest';
      const caption = document.getElementById('upload-caption').value.trim();

      btn.disabled = true;
      btnTxt.classList.add('hidden');
      spinner.classList.remove('hidden');
      showProgressBar(0);

      try {
        /* ── Step 1: Compress all images first (fast, local) ── */
        btnTxt.textContent = 'Compressing…';
        btnTxt.classList.remove('hidden');
        spinner.classList.add('hidden');
        const processedFiles = await Promise.all(pendingFiles.map(f => compressImage(f)));
        btnTxt.classList.add('hidden');
        spinner.classList.remove('hidden');

        /* ── Step 2: Upload all files in parallel ── */
        const byteTotals   = processedFiles.map(f => f.size);
        const totalBytes   = byteTotals.reduce((a, b) => a + b, 0);
        const transferred  = new Array(processedFiles.length).fill(0);

        function onProgress(i, snap) {
          transferred[i] = snap.bytesTransferred;
          const pct = (transferred.reduce((a, b) => a + b, 0) / totalBytes) * 100;
          showProgressBar(pct);
        }

        const results = await Promise.all(processedFiles.map((file, i) => {
          const isVideo = file.type.startsWith('video/');
          const ext     = isVideo ? (file.name.split('.').pop() || 'mp4') : 'jpg';
          const path    = `wedding-media/${Date.now()}-${uid()}.${ext}`;
          const ref     = storage.ref(path);
          const task    = ref.put(file);

          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              task.cancel();
              reject(new Error('STORAGE_TIMEOUT'));
            }, 15000);

            task.on('state_changed',
              snap  => onProgress(i, snap),
              err => { clearTimeout(timer); reject(err); },
              () => {
                clearTimeout(timer);
                ref.getDownloadURL().then(url => resolve({ url, path, isVideo })).catch(reject);
              }
            );
          });
        }));

        /* ── Step 3: Write all Firestore docs in parallel ── */
        await Promise.all(results.map(({ url, path, isVideo }) =>
          db.collection('media').add({
            name,
            caption,
            type:        isVideo ? 'video' : 'image',
            storageUrl:  url,
            storagePath: path,
            ts:          firebase.firestore.FieldValue.serverTimestamp(),
            likes:       0
          })
        ));

        /* Reset form */
        pendingFiles.length = 0;
        strip.innerHTML     = '';
        document.getElementById('guest-name').value    = '';
        document.getElementById('upload-caption').value = '';

        showToast('✨ Your memory is live for everyone to see!');
        hideProgressBar();
        setTimeout(() => scrollToSection('gallery-section'), 500);

      } catch (err) {
        console.error('Upload error:', err);
        if (err.message === 'STORAGE_TIMEOUT' || err.code === 'storage/unauthorized' || err.code === 'storage/bucket-not-found') {
          showToast('❌ Upload timed out. Please activate Firebase Storage in Console!');
        } else {
          showToast('❌ Upload failed. Please try again.');
        }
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
    filteredItems = getFiltered();

    /* Show skeletons until first load */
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

    if (stats) stats.textContent = filteredItems.length + (filteredItems.length === 1 ? ' photo' : ' photos');
    filteredItems.forEach((item, idx) => grid.appendChild(buildGalleryCard(item, idx)));
  }

  function buildGalleryCard(item, idx) {
    const card    = document.createElement('div');
    card.className = 'gallery-item';
    card.dataset.id = item.id;

    const isLiked  = !!likedItems[item.id];
    const likeCnt  = item.likes || 0;

    /* ── Media ── */
    if (item.type === 'image') {
      const img   = document.createElement('img');
      img.src     = item.storageUrl;
      img.alt     = item.caption || 'Wedding memory';
      img.loading = 'lazy';
      img.onclick = () => openLightbox(idx);
      card.appendChild(img);
    } else {
      const vid         = document.createElement('video');
      vid.src           = item.storageUrl;
      vid.muted         = true;
      vid.loop          = true;
      vid.playsInline   = true;
      vid.onclick       = () => openLightbox(idx);
      vid.addEventListener('mouseenter', () => vid.play().catch(() => {}));
      vid.addEventListener('mouseleave', () => vid.pause());
      card.appendChild(vid);
    }

    /* ── Footer ── */
    const footer       = document.createElement('div');
    footer.className   = 'gallery-item-footer';
    footer.innerHTML   = `
      <div class="gallery-item-name">${escHtml(item.name)}</div>
      ${item.caption ? `<div class="gallery-item-caption">${escHtml(item.caption)}</div>` : ''}
      <div class="gallery-item-meta">${fmtDate(item.ts)}</div>
      <div class="gallery-item-actions">
        <button class="item-action-btn like-btn ${isLiked ? 'liked' : ''}"
                data-id="${item.id}">
          ${isLiked ? '❤️' : '🤍'} <span class="like-num">${likeCnt}</span>
        </button>
        <button class="item-action-btn view-btn" data-idx="${idx}">🔍 View</button>
        <a class="item-action-btn dl-btn"
           href="${escHtml(item.storageUrl)}"
           target="_blank" rel="noopener">⬇ Save</a>
      </div>`;
    card.appendChild(footer);

    /* ── Like handler ── */
    footer.querySelector('.like-btn').addEventListener('click', async e => {
      e.stopPropagation();
      if (!firebaseReady) return;
      const likeBtn = e.currentTarget;
      const liked   = !!likedItems[item.id];

      likeBtn.disabled = true;
      try {
        if (liked) {
          delete likedItems[item.id];
          saveLikes();
          await db.collection('media').doc(item.id).update({
            likes: firebase.firestore.FieldValue.increment(-1)
          });
        } else {
          likedItems[item.id] = true;
          saveLikes();
          await db.collection('media').doc(item.id).update({
            likes: firebase.firestore.FieldValue.increment(1)
          });
          likeBtn.classList.add('like-pop');
          setTimeout(() => likeBtn.classList.remove('like-pop'), 350);
        }
      } catch (err) {
        console.error('Like error:', err);
      }
      likeBtn.disabled = false;
    });

    /* ── View handler ── */
    footer.querySelector('.view-btn').addEventListener('click', e => {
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
      if (!firebaseReady) {
        showToast('⚠️ Firebase not configured — fill in firebase-config.js');
        return;
      }
      const name     = document.getElementById('msg-name').value.trim();
      const relation = document.getElementById('msg-relation').value;
      const text     = textarea.value.trim();

      if (!name) { showToast('Please enter your name 😊'); return; }
      if (!text) { showToast('Please write a message 💌'); return; }

      postBtn.disabled    = true;
      postBtn.textContent = 'Sending...';

      try {
        await db.collection('messages').add({
          name, relation, text,
          ts: firebase.firestore.FieldValue.serverTimestamp()
        });
        document.getElementById('msg-name').value    = '';
        document.getElementById('msg-relation').value = '';
        textarea.value        = '';
        charCount.textContent = '0 / 500';
        showToast('💌 Your wishes have been shared with everyone!');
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
        <div class="msg-body"><span class="msg-quote-mark">&ldquo;</span>${escHtml(msg.text)}</div>
        <div class="msg-footer">${fmtDate(msg.ts)}</div>`;
      wall.appendChild(card);
    });
  }

  /* ════════════════════════════════════════
     QR CODE MODAL
  ════════════════════════════════════════ */
  function initQrModal() {
    document.getElementById('qr-close').addEventListener('click',    closeQrModal);
    document.getElementById('qr-backdrop').addEventListener('click', closeQrModal);
    document.getElementById('copy-url-btn').addEventListener('click', () => {
      const url = window.location.href;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(url)
          .then(() => showToast('📋 Link copied to clipboard!'))
          .catch(() => fallbackCopy(url));
      } else {
        fallbackCopy(url);
      }
    });
    document.addEventListener('keydown', e => {
      if (!document.getElementById('qr-modal').hidden && e.key === 'Escape') closeQrModal();
    });
  }

  function fallbackCopy(url) {
    const inp = document.createElement('input');
    inp.value = url;
    document.body.appendChild(inp);
    inp.select();
    document.execCommand('copy');
    inp.remove();
    showToast('📋 Link copied!');
  }

  window.openQrModal = function () {
    const modal     = document.getElementById('qr-modal');
    const container = document.getElementById('qr-code-container');
    const urlEl     = document.getElementById('qr-url');
    const url       = window.location.href;

    container.innerHTML = '';
    urlEl.textContent   = url;

    /* Show warning if not deployed */
    if (url.startsWith('file://')) {
      container.innerHTML = `
        <div class="qr-not-deployed">
          <div style="font-size:2.6rem;margin-bottom:12px">⚠️</div>
          <p><strong>Deploy first to get a QR code!</strong></p>
          <p style="margin-top:8px;opacity:0.75">
            The QR code needs a public HTTPS URL.<br>
            Follow <strong>SETUP.md</strong> → Step 5: Firebase Hosting.
          </p>
        </div>`;
    } else {
      /* Generate real QR code */
      try {
        new QRCode(container, {
          text:         url,
          width:        220,
          height:       220,
          colorDark:    '#3a1528',
          colorLight:   '#fdf9f4',
          correctLevel: QRCode.CorrectLevel.H
        });
      } catch (e) {
        container.innerHTML = '<p style="color:var(--rose-deep)">QR library not loaded. Check your internet connection.</p>';
      }
    }

    modal.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';
  };

  window.closeQrModal = function () {
    document.getElementById('qr-modal').setAttribute('hidden', '');
    document.body.style.overflow = '';
  };

  /* ════════════════════════════════════════
     INIT
  ════════════════════════════════════════ */
  function init() {
    loadLikes();
    createPetals();
    initNav();
    initUpload();
    initGallery();
    initLightbox();
    initMessages();
    initQrModal();

    if (firebaseReady) {
      startFirebaseListeners();
    } else {
      /* Show unconfigured state */
      galleryLoaded = true;
      renderGallery();
      renderMessages();

      const banner = document.createElement('div');
      banner.className = 'config-banner';
      banner.innerHTML = `
        ⚙️ <strong>Firebase not configured yet.</strong>
        Open <code>firebase-config.js</code> and follow <code>SETUP.md</code> to go live.`;
      document.body.appendChild(banner);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
