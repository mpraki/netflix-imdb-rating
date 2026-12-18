import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fetchFromImdb, parseImdbTitleHtml, pickBestImdbCandidate } from '../src/lib/imdb.js';

describe('Direct IMDb lookup', () => {
  it('picks the right remake using year and media type', () => {
    const candidates = [
      { id: 'tt0087182', l: 'Dune', qid: 'movie', y: 1984, rank: 800 },
      { id: 'tt1160419', l: 'Dune', qid: 'movie', y: 2021, rank: 50 },
      { id: 'tt0142032', l: 'Dune', qid: 'tvMiniSeries', y: 2000, rank: 2000 },
      { id: 'tt9999999', l: 'Dune', qid: 'videoGame', y: 2021, rank: 10 }
    ];

    const pick2021 = pickBestImdbCandidate(candidates, {
      title: 'Dune',
      year: 2021,
      type: 'movie'
    });
    assert.equal(pick2021?.id, 'tt1160419');

    const pick1984 = pickBestImdbCandidate(candidates, {
      title: 'Dune',
      year: 1984,
      type: 'movie'
    });
    assert.equal(pick1984?.id, 'tt0087182');

    const pickMini = pickBestImdbCandidate(candidates, {
      title: 'Dune',
      year: 2000,
      type: 'series'
    });
    assert.equal(pickMini?.id, 'tt0142032');
  });

  it('rejects unrelated candidates', () => {
    const candidates = [
      { id: 'tt0111161', l: 'The Shawshank Redemption', qid: 'movie', y: 1994, rank: 1 }
    ];
    assert.equal(pickBestImdbCandidate(candidates, { title: 'Random Obscure Title' }), null);
  });

  it('parses rating and votes from JSON-LD HTML', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@type":"TVSeries","name":"Dark","aggregateRating":{"ratingCount":462100,"ratingValue":8.7}}
        </script>
      </head><body></body></html>
    `;
    assert.deepEqual(parseImdbTitleHtml(html), { rating: '8.7', votes: 462100 });
  });

  it('falls back to __NEXT_DATA__ HTML parsing when JSON-LD is absent', () => {
    const html = `
      <html><body>
        <script id="__NEXT_DATA__" type="application/json">
          {"props":{"pageProps":{"aboveTheFoldData":{"ratingsSummary":{"aggregateRating":8.1,"voteCount":98500}}}}}
        </script>
      </body></html>
    `;
    assert.deepEqual(parseImdbTitleHtml(html), { rating: '8.1', votes: 98500 });
  });

  it('matches spelling/transliteration variants like Idly Kadai and Vishwanath & Sons', () => {
    const idli = pickBestImdbCandidate(
      [{ id: 'tt33029024', l: 'Idli Kadai', qid: 'movie', y: 2025, rank: 32212 }],
      { title: 'Idly Kadai' }
    );
    assert.equal(idli?.id, 'tt33029024');

    const vishwanath = pickBestImdbCandidate(
      [{ id: 'tt35836025', l: 'Vishwanath and Sons', qid: 'movie', y: 2026, rank: 4316 }],
      { title: 'Vishwanath & Sons' }
    );
    assert.equal(vishwanath?.id, 'tt35836025');
  });

  it('fetches suggestion + GraphQL rating end-to-end', async () => {
    const mockFetch = async (url) => {
      if (url.includes('v3.sg.media-imdb.com')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              d: [{ id: 'tt5753856', l: 'Dark', qid: 'tvSeries', y: 2017, rank: 90 }]
            };
          }
        };
      }
      if (url.includes('api.graphql.imdb.com')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              data: {
                title: {
                  id: 'tt5753856',
                  ratingsSummary: { aggregateRating: 8.7, voteCount: 460000 }
                }
              }
            };
          }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await fetchFromImdb({
      title: 'Dark',
      year: 2017,
      type: 'show',
      fetchImpl: mockFetch
    });

    assert.equal(res.status, 'ok');
    assert.equal(res.rating, '8.7');
    assert.equal(res.votes, 460000);
    assert.equal(res.imdbId, 'tt5753856');
    assert.equal(res.source, 'imdb');
  });

  it('falls back to title page HTML if GraphQL errors', async () => {
    const mockFetch = async (url) => {
      if (url.includes('v3.sg.media-imdb.com')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              d: [{ id: 'tt5753856', l: 'Dark', qid: 'tvSeries', y: 2017, rank: 90 }]
            };
          }
        };
      }
      if (url.includes('api.graphql.imdb.com')) {
        return { ok: false, status: 503 };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return `<script type="application/ld+json">{"aggregateRating":{"ratingValue":8.7,"ratingCount":460000}}</script>`;
        }
      };
    };

    const res = await fetchFromImdb({
      title: 'Dark',
      year: 2017,
      type: 'show',
      fetchImpl: mockFetch
    });

    assert.equal(res.status, 'ok');
    assert.equal(res.rating, '8.7');
    assert.equal(res.votes, 460000);
  });
});
