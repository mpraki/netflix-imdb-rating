import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStorage, RatingCache } from '../src/lib/cache.js';

describe('RatingCache', () => {
  it('stores and retrieves ratings from memory and persistent storage', async () => {
    let clock = 1_000_000;
    const storage = createMemoryStorage();
    const cache = new RatingCache({ storage, now: () => clock });

    const data = { found: true, rating: '8.7', votes: 1400000, imdbId: 'tt4574334', source: 'omdb' };
    await cache.set('stranger things|2016|series', data, '80057281');

    // Memory hit
    const hit1 = await cache.get('stranger things|2016|series');
    assert.equal(hit1.hit, true);
    assert.equal(hit1.data.rating, '8.7');

    // Cold cache instance reading from storage + videoId alias
    const coldCache = new RatingCache({ storage, now: () => clock });
    const hit2 = await coldCache.get('other-key', '80057281');
    assert.equal(hit2.hit, true);
    assert.equal(hit2.data.imdbId, 'tt4574334');
  });

  it('expires found and not-found entries according to TTL', async () => {
    let clock = 1_000;
    const storage = createMemoryStorage();
    const cache = new RatingCache({
      storage,
      now: () => clock,
      foundTtlMs: 1000,
      notFoundTtlMs: 200
    });

    await cache.set('found-movie|2020|movie', { found: true, rating: '7.5' });
    await cache.set('missing-movie|2020|movie', { found: false });

    clock += 300;
    assert.equal((await cache.get('missing-movie|2020|movie')).hit, false);
    assert.equal((await cache.get('found-movie|2020|movie')).hit, true);

    clock += 800;
    assert.equal((await cache.get('found-movie|2020|movie')).hit, false);
  });

  it('counts stats and clears cache without deleting user settings', async () => {
    const storage = createMemoryStorage();
    await storage.set({ settings: { enabled: true, omdbApiKey: 'secret123' } });

    const cache = new RatingCache({ storage });
    await cache.set('a|2020|movie', { found: true, rating: '8.1' }, '111');
    await cache.set('b|2020|movie', { found: false }, '222');

    const stats = await cache.stats();
    assert.deepEqual(stats, { total: 2, found: 1 });

    await cache.clear();
    assert.deepEqual(await cache.stats(), { total: 0, found: 0 });

    const preserved = await storage.get(['settings']);
    assert.equal(preserved.settings.omdbApiKey, 'secret123');
  });
});
