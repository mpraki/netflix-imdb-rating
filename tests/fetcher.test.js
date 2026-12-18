import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStorage, RatingCache } from '../src/lib/cache.js';
import { RatingFetcher } from '../src/lib/fetcher.js';

describe('RatingFetcher hybrid orchestration', () => {
  it('uses OMDb primary and caches results', async () => {
    const cache = new RatingCache({ storage: createMemoryStorage() });
    let omdbCalls = 0;
    let imdbCalls = 0;

    const fetcher = new RatingFetcher({
      cache,
      getApiKey: async () => 'valid-key',
      omdbClient: async () => {
        omdbCalls += 1;
        return { status: 'ok', rating: '8.4', votes: 320000, imdbId: 'tt1111111', source: 'omdb' };
      },
      imdbClient: async () => {
        imdbCalls += 1;
        return { status: 'ok', rating: '8.4', votes: 320000, imdbId: 'tt1111111', source: 'imdb' };
      }
    });

    const first = await fetcher.getRating({ title: 'Movie A', year: 2022, type: 'movie' });
    const second = await fetcher.getRating({ title: 'Movie A', year: 2022, type: 'movie' });

    assert.equal(first.found, true);
    assert.equal(first.source, 'omdb');
    assert.equal(second.cached, true);
    assert.equal(omdbCalls, 1);
    assert.equal(imdbCalls, 0);
  });

  it('falls back to direct IMDb on OMDb rate limit and skips OMDb during cooldown', async () => {
    let clock = 10_000;
    const cache = new RatingCache({ storage: createMemoryStorage(), now: () => clock });
    let omdbCalls = 0;
    let imdbCalls = 0;

    const fetcher = new RatingFetcher({
      cache,
      now: () => clock,
      rateLimitCooldownMs: 60_000,
      getApiKey: async () => 'limited-key',
      omdbClient: async () => {
        omdbCalls += 1;
        return { status: 'rate_limited', error: 'Request limit reached!' };
      },
      imdbClient: async ({ title }) => {
        imdbCalls += 1;
        return {
          status: 'ok',
          rating: '7.8',
          votes: 55000,
          imdbId: title === 'Title 1' ? 'tt0000001' : 'tt0000002',
          source: 'imdb'
        };
      }
    });

    const r1 = await fetcher.getRating({ title: 'Title 1', year: 2021 });
    assert.equal(r1.found, true);
    assert.equal(r1.source, 'imdb');
    assert.equal(omdbCalls, 1);
    assert.equal(imdbCalls, 1);

    const status = await fetcher.getSourceStatus();
    assert.equal(status.mode, 'imdb_fallback');
    assert.equal(status.reason, 'rate_limited');
    assert.equal(status.cooldownRemainingMs, 60_000);

    // Second title during cooldown should bypass OMDb completely
    const r2 = await fetcher.getRating({ title: 'Title 2', year: 2022 });
    assert.equal(r2.found, true);
    assert.equal(r2.source, 'imdb');
    assert.equal(omdbCalls, 1);
    assert.equal(imdbCalls, 2);

    // After cooldown expires, OMDb is tried again
    clock += 61_000;
    const statusAfter = await fetcher.getSourceStatus();
    assert.equal(statusAfter.mode, 'omdb');
  });

  it('deduplicates concurrent in-flight requests for the same title', async () => {
    const cache = new RatingCache({ storage: createMemoryStorage() });
    let omdbCalls = 0;

    const fetcher = new RatingFetcher({
      cache,
      getApiKey: async () => 'key',
      omdbClient: async () => {
        omdbCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return { status: 'ok', rating: '9.0', votes: 999000, imdbId: 'tt0903747', source: 'omdb' };
      }
    });

    const [a, b, c] = await Promise.all([
      fetcher.getRating({ title: 'Breaking Bad', year: 2008, type: 'show' }),
      fetcher.getRating({ title: 'Breaking Bad', year: 2008, type: 'series', priority: 'high' }),
      fetcher.getRating({ title: 'Breaking Bad', year: 2008, type: 'show' })
    ]);

    assert.equal(omdbCalls, 1);
    assert.equal(a.rating, '9.0');
    assert.equal(b.rating, '9.0');
    assert.equal(c.rating, '9.0');
  });

  it('does not poison cache when both sources hit transient errors', async () => {
    const cache = new RatingCache({ storage: createMemoryStorage() });
    let attempts = 0;

    const fetcher = new RatingFetcher({
      cache,
      getApiKey: async () => '',
      imdbClient: async () => {
        attempts += 1;
        if (attempts === 1) return { status: 'error', error: 'Network down' };
        return { status: 'ok', rating: '8.1', votes: 12000, imdbId: 'tt2222222', source: 'imdb' };
      }
    });

    const first = await fetcher.getRating({ title: 'Flaky Title' });
    assert.equal(first.found, false);
    assert.equal(first.transientError, true);

    const second = await fetcher.getRating({ title: 'Flaky Title' });
    assert.equal(second.found, true);
    assert.equal(second.rating, '8.1');
    assert.equal(attempts, 2);
  });
});
