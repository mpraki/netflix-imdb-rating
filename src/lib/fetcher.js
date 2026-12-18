/**
 * Hybrid rating fetcher:
 * - Cache lookup (memory + persistent storage)
 * - In-flight request deduplication
 * - Priority concurrency queue (visible cards first, eager off-screen cards queued behind)
 * - OMDb primary -> automatic Direct IMDb fallback with smart OMDb cooldown on rate-limit/errors
 */

import { buildCacheKey, normalizeMediaType, normalizeTitle, parseYear } from './format.js';
import { fetchFromOmdb } from './omdb.js';
import { fetchFromImdb } from './imdb.js';

export const RATE_LIMIT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
export const NETWORK_ERROR_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes

export class RatingFetcher {
  /**
   * @param {{
   *   cache: import('./cache.js').RatingCache,
   *   getApiKey: () => Promise<string>,
   *   omdbClient?: typeof fetchFromOmdb,
   *   imdbClient?: typeof fetchFromImdb,
   *   maxConcurrent?: number,
   *   now?: () => number,
   *   rateLimitCooldownMs?: number,
   *   networkCooldownMs?: number
   * }} options
   */
  constructor({
    cache,
    getApiKey,
    omdbClient = fetchFromOmdb,
    imdbClient = fetchFromImdb,
    maxConcurrent = 4,
    now = () => Date.now(),
    rateLimitCooldownMs = RATE_LIMIT_COOLDOWN_MS,
    networkCooldownMs = NETWORK_ERROR_COOLDOWN_MS
  }) {
    this.cache = cache;
    this.getApiKey = getApiKey;
    this.omdbClient = omdbClient;
    this.imdbClient = imdbClient;
    this.maxConcurrent = maxConcurrent;
    this.now = now;
    this.rateLimitCooldownMs = rateLimitCooldownMs;
    this.networkCooldownMs = networkCooldownMs;

    this.inFlight = new Map();
    this.highQueue = [];
    this.normalQueue = [];
    this.activeCount = 0;

    // Live source health state (surfaced in toolbar popup)
    this.omdbCooldownUntil = 0;
    this.omdbInvalidKey = false;
    this.lastFallbackReason = null;
    this.lastActiveSource = null;
  }

  /**
   * Clear any OMDb cooldown/invalid-key state (e.g., when user saves a new key or clicks retry).
   */
  resetOmdbState() {
    this.omdbCooldownUntil = 0;
    this.omdbInvalidKey = false;
    this.lastFallbackReason = null;
  }

  /**
   * Return current source health for the toolbar popup.
   */
  async getSourceStatus() {
    const apiKey = (await this.getApiKey())?.trim() || '';
    const now = this.now();

    if (!apiKey) {
      return {
        mode: 'imdb_fallback',
        reason: 'no_api_key',
        label: 'Direct IMDb (no OMDb key set)',
        cooldownRemainingMs: 0
      };
    }
    if (this.omdbInvalidKey) {
      return {
        mode: 'imdb_fallback',
        reason: 'invalid_key',
        label: 'Direct IMDb fallback (OMDb key invalid)',
        cooldownRemainingMs: 0
      };
    }
    if (this.omdbCooldownUntil > now) {
      const remaining = this.omdbCooldownUntil - now;
      const reason = this.lastFallbackReason || 'rate_limited';
      const label =
        reason === 'rate_limited'
          ? 'Direct IMDb fallback (OMDb rate-limited)'
          : 'Direct IMDb fallback (OMDb network issue)';
      return {
        mode: 'imdb_fallback',
        reason,
        label,
        cooldownRemainingMs: remaining
      };
    }
    return {
      mode: 'omdb',
      reason: 'healthy',
      label: 'OMDb API active (IMDb fallback ready)',
      cooldownRemainingMs: 0
    };
  }

  /**
   * Fetch IMDb rating for a Netflix title.
   * @param {{
   *   title: string,
   *   year?: number | string | null,
   *   type?: string | null,
   *   videoId?: string | null,
   *   priority?: 'high' | 'normal'
   * }} request
   */
  async getRating({ title, year = null, type = null, videoId = null, priority = 'normal' }) {
    const cleanedTitle = normalizeTitle(title);
    if (!cleanedTitle) {
      return { found: false };
    }

    const normYear = parseYear(year);
    const normType = normalizeMediaType(type);
    const cacheKey = buildCacheKey({ title: cleanedTitle, year: normYear, type: normType });

    // 1. Check cache first (zero queue wait!)
    const cached = await this.cache.get(cacheKey, videoId);
    if (cached.hit) {
      return { ...cached.data, cached: true };
    }

    // 2. Deduplicate concurrent requests for the same title
    if (this.inFlight.has(cacheKey)) {
      const existing = this.inFlight.get(cacheKey);
      // Promote priority if an off-screen queued item just scrolled into view
      if (priority === 'high') {
        this._promoteQueuedTask(cacheKey);
      }
      return existing;
    }

    // 3. Enqueue network lookup with bounded concurrency
    const promise = this._enqueue(cacheKey, priority, async () => {
      const result = await this._resolveFromSources({
        title: cleanedTitle,
        year: normYear,
        type: normType
      });

      // Only cache definitive results (found, unrated, not_found) — don't cache transient failures
      if (result._cacheable) {
        const cleanResult = {
          found: result.found,
          rating: result.rating ?? null,
          votes: result.votes ?? null,
          imdbId: result.imdbId ?? null,
          source: result.source ?? null
        };
        await this.cache.set(cacheKey, cleanResult, videoId);
        return cleanResult;
      }

      return { found: false, transientError: true };
    }).finally(() => {
      this.inFlight.delete(cacheKey);
    });

    this.inFlight.set(cacheKey, promise);
    return promise;
  }

  /**
   * Decide OMDb vs Direct IMDb fallback and resolve rating.
   */
  async _resolveFromSources({ title, year, type }) {
    const apiKey = (await this.getApiKey())?.trim() || '';
    const now = this.now();
    const canUseOmdb = Boolean(apiKey) && !this.omdbInvalidKey && this.omdbCooldownUntil <= now;

    if (canUseOmdb) {
      const omdbResult = await this.omdbClient({ apiKey, title, year, type });

      if (omdbResult.status === 'ok') {
        this.lastActiveSource = 'omdb';
        this.lastFallbackReason = null;
        return {
          found: true,
          rating: omdbResult.rating,
          votes: omdbResult.votes,
          imdbId: omdbResult.imdbId,
          source: 'omdb',
          _cacheable: true
        };
      }

      if (omdbResult.status === 'rate_limited') {
        this.omdbCooldownUntil = this.now() + this.rateLimitCooldownMs;
        this.lastFallbackReason = 'rate_limited';
        // Fall through to direct IMDb
      } else if (omdbResult.status === 'invalid_key') {
        this.omdbInvalidKey = true;
        this.lastFallbackReason = 'invalid_key';
        // Fall through to direct IMDb
      } else if (omdbResult.status === 'error') {
        this.omdbCooldownUntil = this.now() + this.networkCooldownMs;
        this.lastFallbackReason = 'network_error';
        // Fall through to direct IMDb
      } else if (omdbResult.status === 'not_found' || omdbResult.status === 'unrated') {
        // OMDb is healthy, but either couldn't match a localized/new title or lags IMDb on ratings.
        // Try direct IMDb lookup as a secondary check without penalizing OMDb health.
        const imdbSecondary = await this.imdbClient({ title, year, type });
        if (imdbSecondary.status === 'ok') {
          return {
            found: true,
            rating: imdbSecondary.rating,
            votes: imdbSecondary.votes,
            imdbId: imdbSecondary.imdbId,
            source: 'imdb',
            _cacheable: true
          };
        }
        return {
          found: false,
          _cacheable: imdbSecondary.status === 'not_found' || imdbSecondary.status === 'unrated'
        };
      }
    }

    // Direct IMDb lookup (no key, cooldown active, invalid key, or OMDb failed above)
    const imdbResult = await this.imdbClient({ title, year, type });
    if (imdbResult.status === 'ok') {
      this.lastActiveSource = 'imdb';
      return {
        found: true,
        rating: imdbResult.rating,
        votes: imdbResult.votes,
        imdbId: imdbResult.imdbId,
        source: 'imdb',
        _cacheable: true
      };
    }

    if (imdbResult.status === 'not_found' || imdbResult.status === 'unrated') {
      return { found: false, _cacheable: true };
    }

    // Both sources suffered transient errors -> do not poison cache
    return { found: false, _cacheable: false };
  }

  _enqueue(cacheKey, priority, taskFn) {
    return new Promise((resolve, reject) => {
      const item = { cacheKey, taskFn, resolve, reject };
      if (priority === 'high') {
        this.highQueue.push(item);
      } else {
        this.normalQueue.push(item);
      }
      this._drain();
    });
  }

  _promoteQueuedTask(cacheKey) {
    const idx = this.normalQueue.findIndex((item) => item.cacheKey === cacheKey);
    if (idx !== -1) {
      const [item] = this.normalQueue.splice(idx, 1);
      this.highQueue.push(item);
    }
  }

  _drain() {
    while (this.activeCount < this.maxConcurrent) {
      const next = this.highQueue.shift() || this.normalQueue.shift();
      if (!next) return;
      this.activeCount += 1;
      Promise.resolve()
        .then(next.taskFn)
        .then(next.resolve, next.reject)
        .finally(() => {
          this.activeCount -= 1;
          this._drain();
        });
    }
  }
}
