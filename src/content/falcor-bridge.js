/**
 * MAIN-world read-only bridge to inspect Netflix's in-page Falcor cache
 * for accurate releaseYear, media type (movie vs show), and canonical title.
 *
 * Strictly read-only — never mutates Netflix page objects.
 */
(function () {
  if (window.__netflixImdbFalcorBridgeLoaded) return;
  window.__netflixImdbFalcorBridgeLoaded = true;

  const REQUEST_EVENT = 'netflix-imdb:meta-request';
  const RESPONSE_EVENT = 'netflix-imdb:meta-response';

  function unwrap(val) {
    if (val && typeof val === 'object' && 'value' in val) {
      return val.value;
    }
    return val;
  }

  function getFalcorVideos() {
    try {
      const live = window.netflix?.falcorCache?.videos;
      if (live && typeof live === 'object') return live;
    } catch {
      // Ignore access errors
    }
    try {
      const initial = window.netflix?.reactContext?.models?.falcorCache?.data?.videos;
      if (initial && typeof initial === 'object') return initial;
    } catch {
      // Ignore access errors
    }
    return null;
  }

  function readVideoMeta(videos, videoId) {
    if (!videos || !videoId) return null;
    const entry = videos[String(videoId)];
    if (!entry || typeof entry !== 'object') return null;

    const summary = unwrap(entry.summary);
    const title =
      unwrap(entry.title) ||
      (summary && typeof summary === 'object' ? unwrap(summary.title) : null) ||
      null;

    const rawYear =
      unwrap(entry.releaseYear) ||
      unwrap(entry.availability?.releaseYear) ||
      (summary && typeof summary === 'object' ? unwrap(summary.releaseYear) : null) ||
      null;

    const rawType =
      (summary && typeof summary === 'object' ? unwrap(summary.type) : null) ||
      unwrap(entry.type) ||
      null;

    const year = typeof rawYear === 'number' && rawYear >= 1880 && rawYear <= 2100 ? rawYear : null;
    const type = typeof rawType === 'string' ? rawType : null;
    const cleanTitle = typeof title === 'string' && title.trim() ? title.trim() : null;

    if (!cleanTitle && !year && !type) return null;
    return { title: cleanTitle, year, type };
  }

  window.addEventListener(REQUEST_EVENT, (event) => {
    const detail = event?.detail;
    if (!detail || !detail.requestId || !Array.isArray(detail.videoIds)) return;

    const results = {};
    try {
      const videos = getFalcorVideos();
      if (videos) {
        for (const id of detail.videoIds) {
          const meta = readVideoMeta(videos, id);
          if (meta) results[String(id)] = meta;
        }
      }
    } catch {
      // Graceful degradation to DOM-only extraction
    }

    window.dispatchEvent(
      new CustomEvent(RESPONSE_EVENT, {
        detail: {
          requestId: detail.requestId,
          results
        }
      })
    );
  });
})();
