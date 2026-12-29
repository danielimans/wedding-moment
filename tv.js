// ─────────────────────────────────────────────
// WEDDING TV WALL MODE — tv.js
// Auto-advancing Banquet Hall Slideshow + Live Wishes + Instant New Arrivals
// ─────────────────────────────────────────────
(function () {
  'use strict';

  let allMedia = [];
  let playlist = [];
  let messages = [];
  let seenMediaIds = new Set();
  let newQueue = [];
  let initialLoadDone = false;

  let slideIndex = 0;
  let wishIndex = 0;
  let isPaused = false;
  let slideMs = 9000;
  let includeStories = true;
  let slideTimer = null;
  let wishTimer = null;
  let controlsHideTimer = null;
  let tvAmbientAudio = null;
  let tvAmbientUrl = 'https://archive.org/download/JhePlalist/A%20Thousand%20Years%20-%20Christina%20Perri.mp3';
  let tvMusicPlaying = false;

  function escHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function initials(name) {
    return (name || 'G').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'G';
  }

  function buildPlaylist() {
    const filtered = includeStories ? allMedia : allMedia.filter((m) => !m.isStory);
    playlist = filtered;
    document.getElementById('tv-stat-photos').textContent = String(allMedia.length);
  }

  async function fetchData() {
    try {
      const [mediaRes, msgRes, settingsRes] = await Promise.all([
        fetch('/api/media'),
        fetch('/api/messages'),
        fetch('/api/admin'),
      ]);
      const mediaJson = await mediaRes.json();
      const msgJson = await msgRes.json();
      const settingsJson = await settingsRes.json().catch(() => ({}));
      if (settingsJson && settingsJson.success && settingsJson.settings && settingsJson.settings.ambientMusicUrl) {
        tvAmbientUrl = settingsJson.settings.ambientMusicUrl;
      }

      if (mediaJson.success) {
        const incoming = mediaJson.items || [];

        if (initialLoadDone) {
          // Queue brand-new uploads so they appear immediately!
          incoming.forEach((item) => {
            if (!seenMediaIds.has(item.id)) {
              seenMediaIds.add(item.id);
              if (includeStories || !item.isStory) {
                newQueue.push(item);
              }
            }
          });
        } else {
          incoming.forEach((item) => seenMediaIds.add(item.id));
          initialLoadDone = true;
        }

        const wasEmpty = playlist.length === 0;
        allMedia = incoming;
        buildPlaylist();

        if (wasEmpty && playlist.length > 0) {
          slideIndex = 0;
          showCurrentSlide(false);
        }
      }

      if (msgJson.success) {
        const hadNoWishes = messages.length === 0;
        messages = msgJson.messages || [];
        document.getElementById('tv-stat-wishes').textContent = String(messages.length);
        if (hadNoWishes && messages.length > 0) {
          wishIndex = 0;
          renderWishSpotlight();
        }
      }
    } catch (err) {
      console.error('TV sync error:', err);
    }
  }

  function showCurrentSlide(isBrandNew = false, forcedItem = null) {
    clearTimeout(slideTimer);

    const frame = document.getElementById('tv-media-frame');
    const emptyState = document.getElementById('tv-empty-state');
    const captionBar = document.getElementById('tv-caption-bar');
    const counter = document.getElementById('tv-slide-counter');
    const backdrop = document.getElementById('tv-backdrop-blur');
    const newBanner = document.getElementById('tv-new-banner');
    const progressFill = document.getElementById('tv-progress-fill');

    if (!forcedItem && playlist.length === 0) {
      if (emptyState) emptyState.classList.remove('hidden');
      captionBar.classList.add('hidden');
      counter.textContent = 'Waiting for photos…';
      return;
    }

    const item = forcedItem || playlist[slideIndex % playlist.length];
    if (!item) return;

    if (emptyState) emptyState.classList.add('hidden');
    captionBar.classList.remove('hidden');
    newBanner.classList.toggle('hidden', !isBrandNew);

    const idxInList = playlist.findIndex((x) => x.id === item.id);
    counter.textContent =
      idxInList >= 0
        ? `${idxInList + 1} / ${playlist.length}${item.isStory ? ' · Story' : ''}`
        : `Live · ${playlist.length}`;

    // Clear previous media cleanly
    frame.querySelectorAll('img, video').forEach((el) => {
      if (el.tagName === 'VIDEO') el.pause();
      el.remove();
    });

    const filterCss = item.filter && item.filter !== 'none' ? item.filter : '';

    let duration = slideMs;

    if (item.type === 'video') {
      backdrop.style.backgroundImage = 'none';
      const vid = document.createElement('video');
      vid.src = item.storageUrl;
      vid.autoplay = true;
      vid.muted = true; // Autoplay reliably on TV browsers
      vid.playsInline = true;
      if (filterCss) vid.style.filter = filterCss;

      vid.onloadedmetadata = () => {
        const vidMs = Math.min(20000, Math.max(5000, (vid.duration || 8) * 1000));
        if (!isPaused) startProgressAndTimer(vidMs);
      };
      vid.onended = () => {
        if (!isPaused) nextSlide();
      };
      frame.appendChild(vid);
      vid.play().catch(() => {});
    } else {
      backdrop.style.backgroundImage = `url("${item.storageUrl}")`;
      const img = document.createElement('img');
      img.src = item.storageUrl;
      img.alt = item.caption || 'Wedding moment';
      if (filterCss) img.style.filter = filterCss;
      frame.appendChild(img);
    }

    // Update caption bar
    document.getElementById('tv-author-avatar').textContent = initials(item.name);
    document.getElementById('tv-author-name').textContent = item.name || 'Guest';
    document.getElementById('tv-caption-text').textContent = item.caption ? `"${item.caption}"` : '';
    document.getElementById('tv-likes-pill').textContent = `❤️ ${item.likes || 0}`;

    const tagBadge = document.getElementById('tv-tag-badge');
    if (item.tag) {
      tagBadge.textContent = item.tag;
      tagBadge.classList.remove('hidden');
    } else {
      tagBadge.classList.add('hidden');
    }

    const pinBadge = document.getElementById('tv-pin-badge');
    pinBadge.classList.toggle('hidden', !item.pinned);

    // Render Story stickers if present
    const stickersLayer = document.getElementById('tv-stickers-layer');
    if (stickersLayer) {
      stickersLayer.innerHTML = '';
      if (Array.isArray(item.stickers) && item.stickers.length) {
        item.stickers.forEach((st) => {
          const pill = document.createElement('div');
          pill.className = `tv-sticker-pill ${st.style === 'text' ? 'style-text' : ''}`;
          pill.textContent = st.text;
          pill.style.left = `${st.x}%`;
          pill.style.top = `${st.y}%`;
          stickersLayer.appendChild(pill);
        });
      }
    }

    if (item.type !== 'video') {
      if (!isPaused) {
        startProgressAndTimer(duration);
      } else {
        progressFill.style.transition = 'none';
        progressFill.style.width = '0%';
      }
    }
  }

  function startProgressAndTimer(ms) {
    clearTimeout(slideTimer);
    const fill = document.getElementById('tv-progress-fill');
    fill.style.transition = 'none';
    fill.style.width = '0%';
    fill.offsetWidth;
    fill.style.transition = `width ${ms}ms linear`;
    fill.style.width = '100%';

    slideTimer = setTimeout(nextSlide, ms);
  }

  function nextSlide() {
    if (newQueue.length > 0) {
      const fresh = newQueue.shift();
      showCurrentSlide(true, fresh);
      return;
    }
    if (!playlist.length) return;
    slideIndex = (slideIndex + 1) % playlist.length;
    showCurrentSlide(false);
  }

  function prevSlide() {
    if (!playlist.length) return;
    slideIndex = (slideIndex - 1 + playlist.length) % playlist.length;
    showCurrentSlide(false);
  }

  function togglePause() {
    isPaused = !isPaused;
    const btn = document.getElementById('tv-play-btn');
    btn.textContent = isPaused ? '▶ Play' : '⏸ Pause';
    if (isPaused) {
      clearTimeout(slideTimer);
      const fill = document.getElementById('tv-progress-fill');
      fill.style.width = window.getComputedStyle(fill).width;
      fill.style.transition = 'none';
    } else {
      showCurrentSlide(false);
    }
  }

  /* ── WISHES SPOTLIGHT ROTATOR ── */
  function renderWishSpotlight() {
    const box = document.getElementById('tv-wish-spotlight');
    const dots = document.getElementById('tv-wish-dots');
    if (!messages.length) {
      box.className = 'tv-wish-spotlight';
      box.innerHTML = '<p class="tv-wish-empty">Send your heartfelt wishes and see them appear here live!</p>';
      dots.innerHTML = '';
      return;
    }

    const msg = messages[wishIndex % messages.length];
    box.className = `tv-wish-spotlight ${msg.pinned ? 'is-pinned' : ''}`;
    const bodyText = msg.message || msg.text || '';

    box.innerHTML = `
      ${bodyText ? `<p class="tv-wish-text">&ldquo;${escHtml(bodyText)}&rdquo;</p>` : '<p class="tv-wish-text">Sent a heartfelt voice blessing! 🎙️</p>'}
      <div class="tv-wish-author">${escHtml(msg.name)} ${msg.pinned ? '📌' : ''}</div>
      <div class="tv-wish-rel">${escHtml(msg.relation || 'Wedding Guest')}</div>
      ${msg.audioUrl ? '<span class="tv-wish-voice-pill">🎙️ Voice Wish Recorded</span>' : ''}`;

    const dotCount = Math.min(messages.length, 6);
    const activeDot = wishIndex % dotCount;
    dots.innerHTML = Array.from({ length: dotCount }, (_, i) =>
      `<span class="${i === activeDot ? 'active' : ''}"></span>`
    ).join('');
  }

  function startWishRotation() {
    clearInterval(wishTimer);
    wishTimer = setInterval(() => {
      if (messages.length > 1) {
        wishIndex = (wishIndex + 1) % messages.length;
        renderWishSpotlight();
      }
    }, 7500);
  }

  /* ── QR CODE FOR MAIN SITE ── */
  function renderQr() {
    const el = document.getElementById('tv-qr-code');
    if (!el || typeof QRCode === 'undefined') return;
    const siteUrl = window.location.origin + '/';
    el.innerHTML = '';
    new QRCode(el, {
      text: siteUrl,
      width: 102,
      height: 102,
      colorDark: '#7c2d44',
      colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.M,
    });
  }

  /* ── CONTROLS & KEYBOARD SHORTCUTS ── */
  function revealControls() {
    const bar = document.getElementById('tv-controls');
    bar.classList.add('visible');
    clearTimeout(controlsHideTimer);
    controlsHideTimer = setTimeout(() => bar.classList.remove('visible'), 3500);
  }

  function initControls() {
    document.addEventListener('mousemove', revealControls);
    document.addEventListener('touchstart', revealControls, { passive: true });
    revealControls();

    document.getElementById('tv-prev-btn').addEventListener('click', prevSlide);
    document.getElementById('tv-next-btn').addEventListener('click', nextSlide);
    document.getElementById('tv-play-btn').addEventListener('click', togglePause);

    document.getElementById('tv-speed-select').addEventListener('change', (e) => {
      slideMs = Number(e.target.value) || 9000;
      if (!isPaused) showCurrentSlide(false);
    });

    document.getElementById('tv-include-stories').addEventListener('change', (e) => {
      includeStories = e.target.checked;
      buildPlaylist();
      slideIndex = 0;
      showCurrentSlide(false);
    });

    function toggleTvMusic() {
      const btn = document.getElementById('tv-music-btn');
      if (tvMusicPlaying && tvAmbientAudio) {
        tvAmbientAudio.pause();
        tvMusicPlaying = false;
        if (btn) btn.textContent = '🎵 Music: Off';
        return;
      }
      if (!tvAmbientAudio || tvAmbientAudio.src !== tvAmbientUrl) {
        if (tvAmbientAudio) tvAmbientAudio.pause();
        tvAmbientAudio = new Audio(tvAmbientUrl);
        tvAmbientAudio.loop = true;
        tvAmbientAudio.volume = 0.45;
      }
      tvAmbientAudio.play().then(() => {
        tvMusicPlaying = true;
        if (btn) btn.textContent = '🔊 Music: On';
      }).catch(() => {
        if (btn) btn.textContent = '🎵 Tap Again';
      });
    }

    const musicBtn = document.getElementById('tv-music-btn');
    if (musicBtn) musicBtn.addEventListener('click', toggleTvMusic);

    document.getElementById('tv-fullscreen-btn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });

    document.addEventListener('keydown', (e) => {
      revealControls();
      if (e.key === 'ArrowRight') nextSlide();
      if (e.key === 'ArrowLeft') prevSlide();
      if (e.key === ' ') { e.preventDefault(); togglePause(); }
      if (e.key === 'm' || e.key === 'M') toggleTvMusic();
      if (e.key === 'f' || e.key === 'F') {
        document.getElementById('tv-fullscreen-btn').click();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    renderQr();
    initControls();
    fetchData();
    startWishRotation();
    setInterval(fetchData, 6000);
  });
})();
