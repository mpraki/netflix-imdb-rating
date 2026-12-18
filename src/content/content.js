/**
 * Netflix Content Script (ISOLATED world).
 *
 * - Scans Home, TV Shows, Movies, New & Popular, My List, Search, Genres,
 *   hover preview mini-modals, and expanded detail modals.
 * - Watches vertical scroll (new rows), horizontal carousel scroll/pagination
 *   (new or recycled cards), modal opens, and SPA navigation via MutationObserver.
 * - Eagerly queues all cards rendered in the DOM while prioritizing viewport-visible
 *   cards first via IntersectionObserver.
 * - Queries MAIN-world falcor-bridge.js in batches for releaseYear & movie/show type.
 */
(function () {
  if (window.__netflixImdbContentLoaded) return;
  window.__netflixImdbContentLoaded = true;

  const DOM = globalThis.__netflixImdbDom;
  if (!DOM) return;

  const CARD_SELECTOR = [
    '[data-uia="billboard"]',
    '.billboard-row .billboard',
    '[data-uia="standard-card"]',
    'a[data-uia$="-card"]:has([data-uia="card-image-focus-host"])',
    'a[href*="jbv="]:has([data-uia="card-image-focus-host"])',
    'a[href*="/watch/"]:has([data-uia="card-image-focus-host"])',
    '.title-card',
    '.previewModal--wrapper.mini-modal',
    '.previewModal--wrapper.detail-modal'
  ].join(', ');

  const FALCOR_REQ_EVENT = 'netflix-imdb:meta-request';
  const FALCOR_RES_EVENT = 'netflix-imdb:meta-response';

  let enabled = true;
  let minRating = 0;
  let dimUnrated = false;
  let scanScheduled = false;
  let requestCounter = 0;

  // Tab-local result cache so hover modals & horizontally looped cards paint in 0ms
  const tabResultCache = new Map();
  // Falcor metadata cache keyed by Netflix videoId
  const falcorMetaCache = new Map();
  // Track currently visible elements for high-priority scheduling
  const visibleElements = new WeakSet();
  // Track pending elements already registered with IntersectionObserver
  const observedElements = new WeakSet();
  // Pending Falcor promise resolvers keyed by requestId
  const pendingFalcorRequests = new Map();

  // Receive batch metadata responses from MAIN-world falcor-bridge.js
  window.addEventListener(FALCOR_RES_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail || !detail.requestId) return;
    const resolve = pendingFalcorRequests.get(detail.requestId);
    if (resolve) {
      pendingFalcorRequests.delete(detail.requestId);
      resolve(detail.results || {});
    }
  });

  function queryFalcorBatch(videoIds) {
    const missing = videoIds.filter((id) => id && !falcorMetaCache.has(id));
    if (missing.length === 0) {
      return Promise.resolve({});
    }

    return new Promise((resolve) => {
      const requestId = `req_${++requestCounter}_${Date.now()}`;
      const timer = setTimeout(() => {
        if (pendingFalcorRequests.has(requestId)) {
          pendingFalcorRequests.delete(requestId);
          resolve({});
        }
      }, 150);

      pendingFalcorRequests.set(requestId, (results) => {
        clearTimeout(timer);
        for (const [vid, meta] of Object.entries(results)) {
          falcorMetaCache.set(vid, meta);
        }
        resolve(results);
      });

      window.dispatchEvent(
        new CustomEvent(FALCOR_REQ_EVENT, {
          detail: { requestId, videoIds: missing }
        })
      );
    });
  }

  function buildElementKey({ videoId, title, year, type }) {
    if (videoId) return `vid:${videoId}`;
    return `title:${(title || '').toLowerCase()}|${year || ''}|${type || ''}`;
  }

  function applyDimState(el, variant, result) {
    if (!el || !el.classList) return;
    const dim = DOM.shouldDimCard({
      enabled,
      minRating,
      dimUnrated,
      variant,
      result
    });
    el.classList.toggle('nimdb-dimmed', dim);
  }

  function refreshAllDimStates() {
    const elements = document.querySelectorAll('[data-nimdb-key]');
    for (const el of elements) {
      const key = el.dataset.nimdbKey;
      const variant = el.dataset.nimdbVariant || 'card';
      const result = key ? tabResultCache.get(key) : null;
      applyDimState(el, variant, result);
    }
  }

  function removeRibbon(anchorEl) {
    if (!anchorEl) return;
    const existing = anchorEl.querySelector(':scope > .nimdb-ribbon');
    if (existing) existing.remove();
  }

  function renderRibbon(anchorEl, variant, hasTop10Badge, data) {
    if (!anchorEl || !anchorEl.isConnected) return;
    if (!data || !data.found || !data.rating || !data.imdbId) {
      removeRibbon(anchorEl);
      return;
    }

    // Ensure anchor has positioning context without overriding non-static Netflix positioning
    const computedPos = window.getComputedStyle(anchorEl).position;
    if (computedPos === 'static') {
      anchorEl.classList.add('nimdb-host');
    }

    let ribbon = anchorEl.querySelector(':scope > .nimdb-ribbon');
    if (!ribbon) {
      // Use a <span role="link"> rather than <a> so it is never an invalid nested <a>
      // inside Netflix's <a data-uia="standard-card"> thumbnail links.
      ribbon = document.createElement('span');
      ribbon.className = 'nimdb-ribbon';
      ribbon.setAttribute('role', 'link');
      ribbon.tabIndex = 0;

      const openImdb = (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const url = ribbon.dataset.imdbUrl;
        if (url) {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
      };

      const stopOnly = (e) => {
        e.stopPropagation();
      };

      ribbon.addEventListener('click', openImdb, true);
      ribbon.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          openImdb(e);
        }
      });
      ribbon.addEventListener('mousedown', stopOnly, true);
      ribbon.addEventListener('pointerdown', stopOnly, true);

      anchorEl.appendChild(ribbon);
    }

    ribbon.className = 'nimdb-ribbon';
    if (variant === 'billboard') {
      ribbon.classList.add('nimdb-ribbon--billboard');
    } else if (variant === 'mini-modal') {
      ribbon.classList.add('nimdb-ribbon--mini-modal');
    } else if (variant === 'detail-modal') {
      ribbon.classList.add('nimdb-ribbon--detail-modal');
    } else if (hasTop10Badge) {
      ribbon.classList.add('nimdb-ribbon--top10-offset');
    }

    ribbon.dataset.imdbUrl = `https://www.imdb.com/title/${encodeURIComponent(data.imdbId)}/`;
    const votesLabel = data.formattedVotes ? ` (${data.formattedVotes})` : '';
    const fullVotesText =
      typeof data.votes === 'number' && data.votes > 0
        ? ` (${data.votes.toLocaleString()} votes)`
        : '';
    ribbon.title = `IMDb ${data.rating}/10${fullVotesText} — Click to open on IMDb`;
    ribbon.setAttribute('aria-label', `IMDb rating ${data.rating} out of 10${votesLabel}`);

    // Build inner DOM safely (no innerHTML)
    ribbon.textContent = '';

    const star = document.createElement('span');
    star.className = 'nimdb-ribbon__star';
    star.setAttribute('aria-hidden', 'true');
    star.textContent = '★';
    ribbon.appendChild(star);

    const score = document.createElement('span');
    score.className = 'nimdb-ribbon__score';
    score.textContent = data.rating;
    ribbon.appendChild(score);

    if (data.formattedVotes) {
      const votes = document.createElement('span');
      votes.className = 'nimdb-ribbon__votes';
      votes.textContent = `(${data.formattedVotes})`;
      ribbon.appendChild(votes);
    }

    // Trigger smooth fade-in on next frame
    requestAnimationFrame(() => {
      if (ribbon.isConnected) {
        ribbon.classList.add('nimdb-ribbon--visible');
      }
    });
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  function isElementNearViewport(el) {
    if (visibleElements.has(el)) return true;
    try {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const margin = 80;
      return (
        r.bottom >= -margin &&
        r.top <= window.innerHeight + margin &&
        r.right >= -margin &&
        r.left <= window.innerWidth + margin
      );
    } catch {
      return false;
    }
  }

  async function processElement(el, info) {
    if (!enabled || !el.isConnected) return;

    const falcorMeta = info.videoId ? falcorMetaCache.get(info.videoId) : null;
    const title = falcorMeta?.title || info.title;
    const year = falcorMeta?.year ?? info.year ?? null;
    const type = falcorMeta?.type ?? info.type ?? null;

    if (!title) return;

    const key = buildElementKey({ videoId: info.videoId, title, year, type });

    // Skip if this exact element is already processed or in-flight for the same title
    if (el.dataset.nimdbKey === key && el.dataset.nimdbState === 'done') {
      const cached = tabResultCache.get(key);
      if (cached && cached.found && !info.anchorEl.querySelector(':scope > .nimdb-ribbon')) {
        renderRibbon(info.anchorEl, info.variant, info.hasTop10Badge, cached);
      }
      applyDimState(el, info.variant, cached);
      return;
    }

    const priority =
      info.variant !== 'card' || isElementNearViewport(el) ? 'high' : 'normal';

    if (el.dataset.nimdbKey === key && el.dataset.nimdbState === 'loading') {
      // Promote already-queued off-screen request to high priority when scrolled into view
      if (priority === 'high' && el.dataset.nimdbPriority !== 'high') {
        el.dataset.nimdbPriority = 'high';
        sendRuntimeMessage({
          type: 'GET_RATING',
          payload: { title, year, type, videoId: info.videoId, priority: 'high' }
        });
      }
      return;
    }

    // If React recycled this card DOM node for a different title, clear old ribbon & dim state immediately
    if (el.dataset.nimdbKey && el.dataset.nimdbKey !== key) {
      removeRibbon(info.anchorEl);
      el.classList.remove('nimdb-dimmed');
    }

    el.dataset.nimdbKey = key;
    el.dataset.nimdbVariant = info.variant;

    // 0ms fast path if already fetched during this tab session
    if (tabResultCache.has(key)) {
      const cached = tabResultCache.get(key);
      el.dataset.nimdbState = 'done';
      renderRibbon(info.anchorEl, info.variant, info.hasTop10Badge, cached);
      applyDimState(el, info.variant, cached);
      return;
    }

    el.dataset.nimdbState = 'loading';
    el.dataset.nimdbPriority = priority;

    const response = await sendRuntimeMessage({
      type: 'GET_RATING',
      payload: {
        title,
        year,
        type,
        videoId: info.videoId,
        priority
      }
    });

    if (!el.isConnected || el.dataset.nimdbKey !== key) {
      return;
    }

    if (!response || response.disabled) {
      delete el.dataset.nimdbState;
      return;
    }

    if (response.transientError) {
      // Don't freeze transient failure forever; allow retry on next scroll/scan
      delete el.dataset.nimdbState;
      return;
    }

    tabResultCache.set(key, response);
    el.dataset.nimdbState = 'done';

    if (enabled) {
      renderRibbon(info.anchorEl, info.variant, info.hasTop10Badge, response);
      applyDimState(el, info.variant, response);
    }
  }

  // IntersectionObserver marks visible elements so they jump ahead of off-screen eager prefetches
  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      let newlyVisible = false;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          visibleElements.add(entry.target);
          newlyVisible = true;
        } else {
          visibleElements.delete(entry.target);
        }
      }
      if (newlyVisible && enabled) {
        scheduleScan();
      }
    },
    {
      root: null,
      rootMargin: '80px',
      threshold: 0.01
    }
  );

  async function scanPage() {
    scanScheduled = false;
    if (!enabled) return;

    const nodes = document.querySelectorAll(CARD_SELECTOR);
    if (nodes.length === 0) return;

    const extracted = [];
    const videoIds = [];

    for (const el of nodes) {
      if (!observedElements.has(el)) {
        observedElements.add(el);
        intersectionObserver.observe(el);
      }

      const info = DOM.extractCardInfo(el, window.location.href);
      if (!info) continue;

      extracted.push({ el, info });
      if (info.videoId && !falcorMetaCache.has(info.videoId)) {
        videoIds.push(info.videoId);
      }
    }

    if (videoIds.length > 0) {
      await queryFalcorBatch([...new Set(videoIds)]);
    }

    // Schedule visible cards & modals first, then off-screen eager cards
    const highPriority = [];
    const normalPriority = [];

    for (const item of extracted) {
      if (item.info.variant !== 'card' || isElementNearViewport(item.el)) {
        highPriority.push(item);
      } else {
        normalPriority.push(item);
      }
    }

    for (const item of highPriority) {
      processElement(item.el, item.info);
    }
    for (const item of normalPriority) {
      processElement(item.el, item.info);
    }
  }

  function scheduleScan() {
    if (scanScheduled || !enabled) return;
    scanScheduled = true;
    setTimeout(() => {
      requestAnimationFrame(scanPage);
    }, 60);
  }

  function applySettings(settings) {
    if (!settings) return;
    if (typeof settings.enabled === 'boolean') {
      enabled = settings.enabled;
    }
    if (typeof settings.minRating === 'number') {
      minRating = settings.minRating;
    }
    if (typeof settings.dimUnrated === 'boolean') {
      dimUnrated = settings.dimUnrated;
    }
    document.documentElement.classList.toggle('nimdb-disabled', !enabled);
    refreshAllDimStates();
    if (enabled) {
      scheduleScan();
    }
  }

  function clearAndRescan() {
    tabResultCache.clear();
    document.querySelectorAll('.nimdb-ribbon').forEach((el) => el.remove());
    document.querySelectorAll('.nimdb-dimmed').forEach((el) => el.classList.remove('nimdb-dimmed'));
    document.querySelectorAll('[data-nimdb-key]').forEach((el) => {
      delete el.dataset.nimdbKey;
      delete el.dataset.nimdbState;
      delete el.dataset.nimdbVariant;
    });
    if (enabled) {
      scheduleScan();
    }
  }

  // Listen for live popup controls (toggle on/off, rating filter, clear cache)
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'SETTINGS_UPDATED') {
      applySettings(message);
    } else if (message.type === 'CACHE_CLEARED') {
      clearAndRescan();
    }
  });

  // Watch dynamic Netflix DOM mutations (vertical rows, horizontal carousels, modals, SPA navigation)
  const mutationObserver = new MutationObserver((mutations) => {
    if (!enabled) return;
    for (const m of mutations) {
      // Ignore our own ribbon insertions/updates
      if (m.target && m.target.classList?.contains('nimdb-ribbon')) continue;
      if (
        m.type === 'childList' &&
        m.addedNodes.length === 1 &&
        m.addedNodes[0]?.classList?.contains('nimdb-ribbon')
      ) {
        continue;
      }
      scheduleScan();
      return;
    }
  });

  // Also catch horizontal scroll / carousel clicks and SPA URL changes
  let lastHref = window.location.href;
  setInterval(() => {
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      scheduleScan();
    }
  }, 500);

  async function init() {
    const settings = await sendRuntimeMessage({ type: 'GET_SETTINGS' });
    applySettings(settings || { enabled: true, minRating: 0, dimUnrated: false });

    if (document.body) {
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-label', 'href', 'data-ui-tracking-context']
      });
    }

    scheduleScan();
  }

  init();
})();
