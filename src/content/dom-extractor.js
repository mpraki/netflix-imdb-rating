/**
 * Pure DOM extraction helpers for Netflix thumbnail cards and preview/detail modals.
 * Loaded as a classic content script before content.js; attaches helpers to globalThis.__netflixImdbDom.
 */
(function (root) {
  const VIDEO_ID_PATH_RE = /\/(?:watch|title)\/(\d+)/;
  const JBV_QUERY_RE = /[?&]jbv=(\d+)/;

  /**
   * Extract numeric Netflix video ID from a URL or href string.
   * @param {string | null | undefined} href
   * @returns {string | null}
   */
  function parseVideoIdFromHref(href) {
    if (!href || typeof href !== 'string') return null;
    const pathMatch = href.match(VIDEO_ID_PATH_RE);
    if (pathMatch) return pathMatch[1];
    const jbvMatch = href.match(JBV_QUERY_RE);
    if (jbvMatch) return jbvMatch[1];
    return null;
  }

  /**
   * Extract numeric Netflix video_id from a URL-encoded JSON data-ui-tracking-context attribute.
   * @param {string | null | undefined} rawAttr
   * @returns {string | null}
   */
  function parseVideoIdFromTrackingContext(rawAttr) {
    if (!rawAttr || typeof rawAttr !== 'string') return null;
    try {
      const decoded = decodeURIComponent(rawAttr);
      const parsed = JSON.parse(decoded);
      if (parsed && (typeof parsed.video_id === 'number' || typeof parsed.video_id === 'string')) {
        const str = String(parsed.video_id);
        return /^\d+$/.test(str) ? str : null;
      }
    } catch {
      // Fallback regex if JSON is partial or double-encoded
      const match = rawAttr.match(/video_id(?:%22|")?(?:%3A|:)(?:%22|")?(\d+)/i);
      if (match) return match[1];
    }
    return null;
  }

  /**
   * Extract videoId from a Netflix card or modal element.
   * @param {Element} el
   * @param {string} [locationHref]
   * @returns {string | null}
   */
  function extractVideoId(el, locationHref) {
    if (!el) return null;

    // 1. Direct or descendant link to ?jbv={id}, /watch/{id}, or /title/{id}
    const linkSelector = 'a[href*="jbv="], a[href*="/watch/"], a[href*="/title/"]';
    const link =
      el.matches?.(linkSelector)
        ? el
        : el.querySelector?.(linkSelector);
    if (link) {
      const fromHref = parseVideoIdFromHref(link.getAttribute('href'));
      if (fromHref) return fromHref;
    }

    // 2. data-ui-tracking-context on element, descendant, or immediate wrapper
    const trackingEl =
      (el.hasAttribute?.('data-ui-tracking-context') && el) ||
      el.querySelector?.('[data-ui-tracking-context]') ||
      el.closest?.('[data-ui-tracking-context]');
    if (trackingEl) {
      const fromTracking = parseVideoIdFromTrackingContext(
        trackingEl.getAttribute('data-ui-tracking-context')
      );
      if (fromTracking) return fromTracking;
    }

    // 3. Fallback for detail modals via URL (?jbv=12345 or /title/12345)
    if (
      locationHref &&
      el.classList &&
      (el.classList.contains('detail-modal') || el.closest?.('.detail-modal'))
    ) {
      return parseVideoIdFromHref(locationHref);
    }

    return null;
  }

  /**
   * Extract visible title text from a Netflix card or modal element.
   * @param {Element} el
   * @returns {string | null}
   */
  function extractTitleText(el) {
    if (!el) return null;

    const candidates = [
      () => el.getAttribute?.('aria-label'),
      () => el.querySelector?.('a.slider-refocus[aria-label]')?.getAttribute('aria-label'),
      () => el.querySelector?.('a[aria-label]')?.getAttribute('aria-label'),
      () => el.querySelector?.('.fallback-text')?.textContent,
      () => el.querySelector?.('.previewModal--player-titleTreatment-logo[alt]')?.getAttribute('alt'),
      () => el.querySelector?.('.previewModal--boxart[alt]')?.getAttribute('alt'),
      () => el.querySelector?.('img.boxart-image[alt]')?.getAttribute('alt'),
      () => el.querySelector?.('img[alt]')?.getAttribute('alt'),
      () => el.querySelector?.('.about-header strong')?.textContent
    ];

    for (const getter of candidates) {
      try {
        const val = getter();
        if (typeof val === 'string') {
          const trimmed = val.trim();
          if (trimmed && !/^play$/i.test(trimmed) && !/^more info$/i.test(trimmed)) {
            return trimmed;
          }
        }
      } catch {
        // Ignore DOM errors
      }
    }
    return null;
  }

  /**
   * Detect if a Netflix thumbnail displays a corner Top 10 badge in the top-right.
   * @param {Element} cardEl
   * @returns {boolean}
   */
  function hasTop10CornerBadge(cardEl) {
    if (!cardEl || !cardEl.querySelector) return false;
    return Boolean(
      cardEl.querySelector(
        '.top-10-badge, [class*="top-10-badge"], [class*="top10-badge"], [data-uia*="top10-badge"], svg.svg-icon-top-10-badge'
      )
    );
  }

  const FEATURED_PREFIX_RE = /^featured\s+content\s*:\s*/i;

  /**
   * Parse release year and media type from billboard attribute text
   * like "Film•Comedy•2026•2h 8m•U/A 16+" or "Series•Drama•2025•2 Seasons".
   * @param {string | null | undefined} text
   * @returns {{ year: number | null, type: 'movie' | 'series' | null }}
   */
  function parseBillboardAttributes(text) {
    if (!text || typeof text !== 'string') return { year: null, type: null };
    const yearMatch = text.match(/\b(19\d{2}|20\d{2})\b/);
    const year = yearMatch ? Number(yearMatch[1]) : null;
    let type = null;
    if (/\b(?:film|movie)\b/i.test(text)) {
      type = 'movie';
    } else if (/\b(?:series|show|season|seasons|limited\s+series|episodes?)\b/i.test(text)) {
      type = 'series';
    }
    return { year, type };
  }

  /**
   * Inspect a card, billboard, or modal root element and return structured metadata + badge anchor element.
   * @param {Element} el
   * @param {string} [locationHref]
   */
  function extractCardInfo(el, locationHref) {
    if (!el || !el.classList) return null;

    let variant = 'card';
    let anchorEl = null;
    let domYear = null;
    let domType = null;

    const uia = el.getAttribute?.('data-uia') || '';
    const isBillboard = uia === 'billboard' || el.classList.contains('billboard');

    if (isBillboard) {
      variant = 'billboard';
      anchorEl = el;
      const attrsText = el.querySelector?.('[data-uia="attributes-elements"]')?.textContent;
      const parsed = parseBillboardAttributes(attrsText);
      domYear = parsed.year;
      domType = parsed.type;
    } else if (el.classList.contains('detail-modal')) {
      variant = 'detail-modal';
      anchorEl =
        el.querySelector('.previewModal--player_container') ||
        el.querySelector('.previewModal--player-titleTreatmentWrapper') ||
        el;
    } else if (el.classList.contains('mini-modal')) {
      variant = 'mini-modal';
      anchorEl =
        el.querySelector('.previewModal--player_container') ||
        el.querySelector('.previewModal--boxart')?.parentElement ||
        el;
    } else {
      variant = 'card';
      const focusHost = el.querySelector?.('[data-uia="card-image-focus-host"]');
      const focusInner =
        focusHost && focusHost.firstElementChild && focusHost.firstElementChild.querySelector?.('img')
          ? focusHost.firstElementChild
          : focusHost;
      anchorEl = focusInner || el.querySelector?.('.boxart-container') || el;
    }

    const videoId = extractVideoId(el, locationHref);
    let title = extractTitleText(el);
    if (title && isBillboard) {
      title = title.replace(FEATURED_PREFIX_RE, '').trim();
    }

    if (!videoId && !title) return null;

    return {
      variant,
      anchorEl,
      videoId,
      title,
      year: domYear,
      type: domType,
      hasTop10Badge: variant === 'card' ? hasTop10CornerBadge(anchorEl) : false
    };
  }

  /**
   * Decide whether a thumbnail card should be dimmed based on the active rating filter.
   * Modals and billboards are never dimmed so focused/featured content stays readable.
   * @param {{
   *   enabled: boolean,
   *   minRating: number,
   *   dimUnrated: boolean,
   *   variant: string,
   *   result: { found?: boolean, rating?: string | number | null } | null | undefined
   * }} params
   * @returns {boolean}
   */
  function shouldDimCard({ enabled, minRating, dimUnrated, variant, result }) {
    if (!enabled || variant !== 'card') return false;
    const threshold = Number(minRating);
    if (!Number.isFinite(threshold) || threshold <= 0) return false;
    if (!result) return false; // Still loading
    if (result.found && result.rating !== null && result.rating !== undefined) {
      const score = Number(result.rating);
      if (Number.isFinite(score)) {
        return score < threshold;
      }
    }
    return Boolean(dimUnrated);
  }

  root.__netflixImdbDom = {
    parseVideoIdFromHref,
    parseVideoIdFromTrackingContext,
    parseBillboardAttributes,
    extractVideoId,
    extractTitleText,
    hasTop10CornerBadge,
    extractCardInfo,
    shouldDimCard
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
