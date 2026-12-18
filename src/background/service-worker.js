/**
 * Manifest V3 Background Service Worker.
 * Coordinates rating fetches, persistent cache, OMDb cooldown state, and popup/content messaging.
 */

import { RatingCache } from '../lib/cache.js';
import { RatingFetcher } from '../lib/fetcher.js';
import { formatVoteCount } from '../lib/format.js';
import { testOmdbApiKey } from '../lib/omdb.js';

const SETTINGS_KEY = 'settings';
const RUNTIME_STATE_KEY = 'omdb_runtime_state';

const DEFAULT_SETTINGS = {
  enabled: true,
  omdbApiKey: '',
  minRating: 0,
  dimUnrated: false
};

const cache = new RatingCache({
  storage: chrome.storage.local
});

let settingsCache = null;
let runtimeStateLoaded = false;

async function getSettings() {
  if (settingsCache) return settingsCache;
  const stored = await chrome.storage.local.get([SETTINGS_KEY]);
  settingsCache = {
    ...DEFAULT_SETTINGS,
    ...(stored[SETTINGS_KEY] || {})
  };
  return settingsCache;
}

async function saveSettings(partial) {
  const current = await getSettings();
  const updated = { ...current, ...partial };
  settingsCache = updated;
  await chrome.storage.local.set({ [SETTINGS_KEY]: updated });
  return updated;
}

async function ensureRuntimeStateLoaded() {
  if (runtimeStateLoaded) return;
  runtimeStateLoaded = true;
  const stored = await chrome.storage.local.get([RUNTIME_STATE_KEY]);
  const state = stored[RUNTIME_STATE_KEY];
  if (state && typeof state === 'object') {
    fetcher.omdbCooldownUntil = Number(state.omdbCooldownUntil) || 0;
    fetcher.omdbInvalidKey = Boolean(state.omdbInvalidKey);
    fetcher.lastFallbackReason = state.lastFallbackReason || null;
  }
}

async function persistRuntimeState() {
  await chrome.storage.local.set({
    [RUNTIME_STATE_KEY]: {
      omdbCooldownUntil: fetcher.omdbCooldownUntil,
      omdbInvalidKey: fetcher.omdbInvalidKey,
      lastFallbackReason: fetcher.lastFallbackReason
    }
  });
}

const fetcher = new RatingFetcher({
  cache,
  getApiKey: async () => {
    const settings = await getSettings();
    return settings.omdbApiKey || '';
  },
  maxConcurrent: 4
});

async function broadcastToNetflixTabs(message) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.netflix.com/*' });
    await Promise.allSettled(
      tabs.map((tab) => {
        if (typeof tab.id !== 'number') return Promise.resolve();
        return chrome.tabs.sendMessage(tab.id, message).catch(() => {});
      })
    );
  } catch {
    // Ignore tab query errors when no Netflix tabs are open
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await getSettings();
  if (details?.reason === 'update') {
    await cache.clearNotFound();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  handleMessage(message)
    .then((result) => sendResponse(result))
    .catch((err) => {
      sendResponse({ ok: false, error: String(err?.message || err) });
    });

  return true; // Keep message channel open for async response
});

async function handleMessage(message) {
  await ensureRuntimeStateLoaded();

  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await getSettings();
      return {
        ok: true,
        enabled: settings.enabled,
        minRating: Number(settings.minRating) || 0,
        dimUnrated: Boolean(settings.dimUnrated)
      };
    }

    case 'GET_RATING': {
      const settings = await getSettings();
      if (!settings.enabled) {
        return { ok: true, disabled: true, found: false };
      }

      const prevCooldown = fetcher.omdbCooldownUntil;
      const prevInvalid = fetcher.omdbInvalidKey;
      const prevReason = fetcher.lastFallbackReason;

      const payload = message.payload || {};
      const result = await fetcher.getRating({
        title: payload.title,
        year: payload.year,
        type: payload.type,
        videoId: payload.videoId,
        priority: payload.priority === 'high' ? 'high' : 'normal'
      });

      if (
        fetcher.omdbCooldownUntil !== prevCooldown ||
        fetcher.omdbInvalidKey !== prevInvalid ||
        fetcher.lastFallbackReason !== prevReason
      ) {
        await persistRuntimeState();
      }

      return {
        ok: true,
        ...result,
        formattedVotes: result.found ? formatVoteCount(result.votes) : ''
      };
    }

    case 'GET_POPUP_STATE': {
      const [settings, sourceStatus, cacheStats] = await Promise.all([
        getSettings(),
        fetcher.getSourceStatus(),
        cache.stats()
      ]);
      return {
        ok: true,
        enabled: settings.enabled,
        omdbApiKey: settings.omdbApiKey,
        minRating: Number(settings.minRating) || 0,
        dimUnrated: Boolean(settings.dimUnrated),
        sourceStatus,
        cacheStats
      };
    }

    case 'SET_ENABLED': {
      const enabled = Boolean(message.enabled);
      const updated = await saveSettings({ enabled });
      await broadcastToNetflixTabs({
        type: 'SETTINGS_UPDATED',
        enabled: updated.enabled,
        minRating: Number(updated.minRating) || 0,
        dimUnrated: Boolean(updated.dimUnrated)
      });
      return { ok: true, enabled: updated.enabled };
    }

    case 'SET_FILTER': {
      const rawMin = Number(message.minRating);
      const minRating = Number.isFinite(rawMin)
        ? Math.max(0, Math.min(9.5, Math.round(rawMin * 10) / 10))
        : 0;
      const patch = { minRating };
      if (typeof message.dimUnrated === 'boolean') {
        patch.dimUnrated = message.dimUnrated;
      }
      const updated = await saveSettings(patch);
      await broadcastToNetflixTabs({
        type: 'SETTINGS_UPDATED',
        enabled: updated.enabled,
        minRating: Number(updated.minRating) || 0,
        dimUnrated: Boolean(updated.dimUnrated)
      });
      return {
        ok: true,
        minRating: Number(updated.minRating) || 0,
        dimUnrated: Boolean(updated.dimUnrated)
      };
    }

    case 'SAVE_OMDB_KEY': {
      const apiKey = typeof message.apiKey === 'string' ? message.apiKey.trim() : '';
      await saveSettings({ omdbApiKey: apiKey });
      fetcher.resetOmdbState();
      await persistRuntimeState();
      const sourceStatus = await fetcher.getSourceStatus();
      return { ok: true, omdbApiKey: apiKey, sourceStatus };
    }

    case 'TEST_OMDB_KEY': {
      const apiKey = typeof message.apiKey === 'string' ? message.apiKey.trim() : '';
      const testResult = await testOmdbApiKey(apiKey);
      if (testResult.ok) {
        await saveSettings({ omdbApiKey: apiKey });
        fetcher.resetOmdbState();
        await persistRuntimeState();
      } else if (testResult.status === 'invalid_key') {
        fetcher.omdbInvalidKey = true;
        fetcher.lastFallbackReason = 'invalid_key';
        await persistRuntimeState();
      } else if (testResult.status === 'rate_limited') {
        fetcher.omdbCooldownUntil = Date.now() + fetcher.rateLimitCooldownMs;
        fetcher.lastFallbackReason = 'rate_limited';
        await persistRuntimeState();
      }
      const sourceStatus = await fetcher.getSourceStatus();
      return { ...testResult, sourceStatus };
    }

    case 'RESET_OMDB_COOLDOWN': {
      fetcher.resetOmdbState();
      await persistRuntimeState();
      const sourceStatus = await fetcher.getSourceStatus();
      return { ok: true, sourceStatus };
    }

    case 'CLEAR_CACHE': {
      const removedKeys = await cache.clear();
      const cacheStats = await cache.stats();
      await broadcastToNetflixTabs({ type: 'CACHE_CLEARED' });
      return { ok: true, removedKeys, cacheStats };
    }

    default:
      return { ok: false, error: `Unknown message type: ${message.type}` };
  }
}
