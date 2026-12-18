/**
 * Two-tier TTL cache (in-memory Map + chrome.storage.local adapter).
 */

export const CACHE_PREFIX = 'rating:';
export const VIDEO_ALIAS_PREFIX = 'vid:';
export const TTL_FOUND_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const TTL_NOT_FOUND_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Create a simple in-memory storage adapter matching the subset of chrome.storage.local we use.
 * Useful for unit testing.
 */
export function createMemoryStorage() {
  const store = new Map();
  return {
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(store.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        store.set(k, v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
    }
  };
}

export class RatingCache {
  /**
   * @param {{
   *   storage: { get: Function, set: Function, remove: Function },
   *   now?: () => number,
   *   foundTtlMs?: number,
   *   notFoundTtlMs?: number
   * }} options
   */
  constructor({
    storage,
    now = () => Date.now(),
    foundTtlMs = TTL_FOUND_MS,
    notFoundTtlMs = TTL_NOT_FOUND_MS
  }) {
    this.storage = storage;
    this.now = now;
    this.foundTtlMs = foundTtlMs;
    this.notFoundTtlMs = notFoundTtlMs;
    this.mem = new Map();
    this.videoAliases = new Map();
  }

  /**
   * Look up cached rating by cacheKey or optional Netflix videoId.
   * @param {string} cacheKey
   * @param {string | null} [videoId]
   * @returns {Promise<{ hit: boolean, data?: object }>}
   */
  async get(cacheKey, videoId = null) {
    const now = this.now();

    // 1. Check in-memory primary key
    const memEntry = this.mem.get(cacheKey);
    if (memEntry) {
      if (memEntry.expiresAt > now) {
        return { hit: true, data: memEntry.data };
      }
      this.mem.delete(cacheKey);
    }

    // 2. Check in-memory videoId alias
    if (videoId) {
      const aliasedKey = this.videoAliases.get(String(videoId));
      if (aliasedKey && aliasedKey !== cacheKey) {
        const aliasEntry = this.mem.get(aliasedKey);
        if (aliasEntry && aliasEntry.expiresAt > now) {
          return { hit: true, data: aliasEntry.data };
        }
      }
    }

    // 3. Check persistent storage
    const storageKey = `${CACHE_PREFIX}${cacheKey}`;
    const keysToFetch = [storageKey];
    const aliasKey = videoId ? `${VIDEO_ALIAS_PREFIX}${videoId}` : null;
    if (aliasKey) keysToFetch.push(aliasKey);

    const stored = await this.storage.get(keysToFetch);
    const direct = stored[storageKey];
    if (direct && direct.expiresAt > now) {
      this.mem.set(cacheKey, direct);
      return { hit: true, data: direct.data };
    }

    if (aliasKey && typeof stored[aliasKey] === 'string') {
      const targetCacheKey = stored[aliasKey];
      const targetStorageKey = `${CACHE_PREFIX}${targetCacheKey}`;
      const aliasTarget = await this.storage.get([targetStorageKey]);
      const entry = aliasTarget[targetStorageKey];
      if (entry && entry.expiresAt > now) {
        this.videoAliases.set(String(videoId), targetCacheKey);
        this.mem.set(targetCacheKey, entry);
        return { hit: true, data: entry.data };
      }
    }

    return { hit: false };
  }

  /**
   * Persist rating entry in memory and storage.
   * @param {string} cacheKey
   * @param {object} data
   * @param {string | null} [videoId]
   */
  async set(cacheKey, data, videoId = null) {
    const ttl = data && data.found ? this.foundTtlMs : this.notFoundTtlMs;
    const entry = {
      data,
      cachedAt: this.now(),
      expiresAt: this.now() + ttl
    };
    this.mem.set(cacheKey, entry);

    const payload = {
      [`${CACHE_PREFIX}${cacheKey}`]: entry
    };
    if (videoId) {
      this.videoAliases.set(String(videoId), cacheKey);
      payload[`${VIDEO_ALIAS_PREFIX}${videoId}`] = cacheKey;
    }
    await this.storage.set(payload);
  }

  /**
   * Count non-expired cached rating entries.
   * @returns {Promise<{ total: number, found: number }>}
   */
  async stats() {
    const all = await this.storage.get(null);
    const now = this.now();
    let total = 0;
    let found = 0;
    for (const [key, val] of Object.entries(all)) {
      if (key.startsWith(CACHE_PREFIX) && val && val.expiresAt > now) {
        total += 1;
        if (val.data && val.data.found) found += 1;
      }
    }
    return { total, found };
  }

  /**
   * Remove only cached negative (not-found/unrated) entries so updated matchers can retry them
   * without discarding valid cached ratings.
   * @returns {Promise<number>}
   */
  async clearNotFound() {
    for (const [k, entry] of this.mem.entries()) {
      if (!entry?.data?.found) {
        this.mem.delete(k);
      }
    }
    const all = await this.storage.get(null);
    const keysToRemove = Object.entries(all)
      .filter(([k, val]) => k.startsWith(CACHE_PREFIX) && val && !val.data?.found)
      .map(([k]) => k);
    if (keysToRemove.length > 0) {
      await this.storage.remove(keysToRemove);
    }
    return keysToRemove.length;
  }

  /**
   * Clear all cached ratings and videoId aliases (preserves user settings).
   * @returns {Promise<number>} Number of deleted keys
   */
  async clear() {
    this.mem.clear();
    this.videoAliases.clear();
    const all = await this.storage.get(null);
    const keysToRemove = Object.keys(all).filter(
      (k) => k.startsWith(CACHE_PREFIX) || k.startsWith(VIDEO_ALIAS_PREFIX)
    );
    if (keysToRemove.length > 0) {
      await this.storage.remove(keysToRemove);
    }
    return keysToRemove.length;
  }
}
