import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCacheKey,
  canonicalTitleKey,
  formatRating,
  formatVoteCount,
  normalizeMediaType,
  normalizeTitle,
  parseVoteCount,
  parseYear
} from '../src/lib/format.js';

describe('format utilities', () => {
  it('normalizes titles cleanly', () => {
    assert.equal(normalizeTitle('  Stranger\u200B Things  '), 'Stranger Things');
    assert.equal(normalizeTitle('Queen’s Gambit: Limited Series'), "Queen's Gambit");
    assert.equal(normalizeTitle('Inception (Official Trailer)'), 'Inception');
  });

  it('builds accent-folded canonical title keys', () => {
    assert.equal(canonicalTitleKey('Amélie'), 'amelie');
    assert.equal(canonicalTitleKey('Fast & Furious: Hobbs & Shaw'), 'fast and furious hobbs and shaw');
  });

  it('normalizes Netflix/OMDb/IMDb media types', () => {
    assert.equal(normalizeMediaType('show'), 'series');
    assert.equal(normalizeMediaType('tvMiniSeries'), 'series');
    assert.equal(normalizeMediaType('movie'), 'movie');
    assert.equal(normalizeMediaType('feature'), 'movie');
    assert.equal(normalizeMediaType('unknown'), null);
  });

  it('parses release years', () => {
    assert.equal(parseYear(2021), 2021);
    assert.equal(parseYear('2016–2025'), 2016);
    assert.equal(parseYear('N/A'), null);
    assert.equal(parseYear(1500), null);
  });

  it('formats vote counts compactly', () => {
    assert.equal(parseVoteCount('1,420,500'), 1420500);
    assert.equal(formatVoteCount(850), '850');
    assert.equal(formatVoteCount(1250), '1.3K');
    assert.equal(formatVoteCount(12400), '12K');
    assert.equal(formatVoteCount(420500), '421K');
    assert.equal(formatVoteCount(1450000), '1.5M');
    assert.equal(formatVoteCount(12300000), '12M');
    assert.equal(formatVoteCount('N/A'), '');
  });

  it('formats ratings to 1 decimal place', () => {
    assert.equal(formatRating('8'), '8.0');
    assert.equal(formatRating(8.24), '8.2');
    assert.equal(formatRating('N/A'), null);
    assert.equal(formatRating(0), null);
    assert.equal(formatRating(11), null);
  });

  it('builds deterministic cache keys', () => {
    assert.equal(
      buildCacheKey({ title: 'Dune', year: 2021, type: 'movie' }),
      'dune|2021|movie'
    );
    assert.equal(
      buildCacheKey({ title: 'The Office', year: null, type: 'show' }),
      'the office|any|series'
    );
  });
});
