import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOmdbUrl, fetchFromOmdb, parseOmdbResponse } from '../src/lib/omdb.js';

function mockResponse(status, json) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return json;
    }
  };
}

describe('OMDb client', () => {
  it('builds OMDb query URLs cleanly', () => {
    const url = buildOmdbUrl({ apiKey: 'abc', title: 'Dune', year: 2021, type: 'movie' });
    assert.equal(url, 'https://www.omdbapi.com/?apikey=abc&t=Dune&y=2021&type=movie');
  });

  it('classifies rate limits, invalid keys, and valid ratings', () => {
    assert.equal(
      parseOmdbResponse(401, { Response: 'False', Error: 'Request limit reached!' }).status,
      'rate_limited'
    );
    assert.equal(
      parseOmdbResponse(401, { Response: 'False', Error: 'Invalid API key!' }).status,
      'invalid_key'
    );
    assert.equal(
      parseOmdbResponse(200, { Response: 'False', Error: 'Movie not found!' }).status,
      'not_found'
    );

    const ok = parseOmdbResponse(200, {
      Response: 'True',
      Title: 'Inception',
      Year: '2010',
      Type: 'movie',
      imdbRating: '8.8',
      imdbVotes: '2,500,000',
      imdbID: 'tt1375666'
    });
    assert.equal(ok.status, 'ok');
    assert.equal(ok.rating, '8.8');
    assert.equal(ok.votes, 2500000);
    assert.equal(ok.imdbId, 'tt1375666');
  });

  it('retries without year if Netflix year is off by 1, but rejects distant remakes', async () => {
    const calls = [];
    const fetchMatch = async (url) => {
      calls.push(url);
      if (url.includes('y=2023')) {
        return mockResponse(200, { Response: 'False', Error: 'Movie not found!' });
      }
      return mockResponse(200, {
        Response: 'True',
        Title: 'Festival Film',
        Year: '2022',
        Type: 'movie',
        imdbRating: '7.9',
        imdbVotes: '12,000',
        imdbID: 'tt1234567'
      });
    };

    const res1 = await fetchFromOmdb({
      apiKey: 'key',
      title: 'Festival Film',
      year: 2023,
      type: 'movie',
      fetchImpl: fetchMatch
    });
    assert.equal(res1.status, 'ok');
    assert.equal(res1.rating, '7.9');
    assert.equal(calls.length, 2);

    // Distant remake year (1984 vs 2021) should NOT be accepted on yearless retry
    const fetchRemake = async (url) => {
      if (url.includes('y=2021')) {
        return mockResponse(200, { Response: 'False', Error: 'Movie not found!' });
      }
      return mockResponse(200, {
        Response: 'True',
        Title: 'Dune',
        Year: '1984',
        Type: 'movie',
        imdbRating: '6.3',
        imdbVotes: '170,000',
        imdbID: 'tt0087182'
      });
    };

    const res2 = await fetchFromOmdb({
      apiKey: 'key',
      title: 'Dune',
      year: 2021,
      type: 'movie',
      fetchImpl: fetchRemake
    });
    assert.equal(res2.status, 'not_found');
  });
});
