/**
 * Direct IMDb lookup (no API key required):
 * 1. Search via IMDb's public suggestion JSON endpoint.
 * 2. Score and pick the best matching title (using releaseYear + movie/series type).
 * 3. Fetch IMDb title page HTML and parse rating + vote count from JSON-LD or __NEXT_DATA__.
 */

import {
  canonicalTitleKey,
  formatRating,
  normalizeMediaType,
  normalizeTitle,
  parseVoteCount,
  parseYear
} from './format.js';

const SUGGESTION_BASE = 'https://v3.sg.media-imdb.com/suggestion/x/';
const IMDB_GRAPHQL_URL = 'https://api.graphql.imdb.com/';
const IMDB_TITLE_BASE = 'https://www.imdb.com/title/';

const EXCLUDED_QIDS = new Set(['videoGame', 'podcastSeries', 'podcastEpisode', 'musicVideo']);

const RATING_GRAPHQL_QUERY = `
  query($id: ID!) {
    title(id: $id) {
      id
      titleText { text }
      releaseYear { year }
      ratingsSummary {
        aggregateRating
        voteCount
      }
    }
  }
`;

/**
 * Normalized Levenshtein string similarity (0..1) for catching spelling/transliteration
 * variations like "Idly Kadai" vs "Idli Kadai".
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function stringSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  if (maxLen === 0) return 1;

  let prev = new Array(lenB + 1);
  let curr = new Array(lenB + 1);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= lenB; j++) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }

  return 1 - prev[lenB] / maxLen;
}

/**
 * Compute token Jaccard similarity between two canonical strings.
 * @param {string} a
 * @param {string} b
 * @returns {number} 0..1
 */
function tokenOverlap(a, b) {
  if (!a || !b) return 0;
  const setA = new Set(a.split(' ').filter(Boolean));
  const setB = new Set(b.split(' ').filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersect = 0;
  for (const token of setA) {
    if (setB.has(token)) intersect += 1;
  }
  const union = setA.size + setB.size - intersect;
  return union > 0 ? intersect / union : 0;
}

/**
 * Choose the best candidate from IMDb suggestion results.
 * @param {Array<object>} candidates
 * @param {{ title: string, year?: number | null, type?: 'movie' | 'series' | null }} query
 * @returns {{ id: string, title: string, year: number | null, type: 'movie' | 'series' | null, score: number } | null}
 */
export function pickBestImdbCandidate(candidates, { title, year = null, type = null }) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const targetKey = canonicalTitleKey(title);
  if (!targetKey) return null;
  const targetYear = parseYear(year);
  const targetType = normalizeMediaType(type);

  let best = null;

  for (const item of candidates) {
    if (!item || typeof item.id !== 'string' || !/^tt\d+$/.test(item.id)) continue;
    if (item.qid && EXCLUDED_QIDS.has(item.qid)) continue;
    if (item.qid === 'tvEpisode') continue;

    const candTitle = typeof item.l === 'string' ? item.l : '';
    const candKey = canonicalTitleKey(candTitle);
    if (!candKey) continue;

    let score = 0;

    // 1. Title similarity (exact, prefix, token overlap, or edit-distance similarity for transliterations)
    if (candKey === targetKey) {
      score += 100;
    } else if (candKey.startsWith(targetKey) || targetKey.startsWith(candKey)) {
      const overlap = tokenOverlap(targetKey, candKey);
      score += 45 + Math.round(overlap * 40);
    } else {
      const overlap = tokenOverlap(targetKey, candKey);
      const charSim = stringSimilarity(targetKey, candKey);
      if (overlap < 0.4 && charSim < 0.72) {
        // Too dissimilar — skip to prevent unrelated matches
        continue;
      }
      score += Math.round(Math.max(overlap * 75, charSim * 92));
    }

    // 2. Year proximity
    const candYear = parseYear(item.y);
    if (targetYear && candYear) {
      const diff = Math.abs(candYear - targetYear);
      if (diff === 0) score += 45;
      else if (diff === 1) score += 30;
      else if (diff === 2) score += 15;
      else if (diff <= 4) score -= 5;
      else score -= 40;
    }

    // 3. Media type match
    const candType = normalizeMediaType(item.qid || item.q);
    if (targetType && candType) {
      if (candType === targetType) score += 25;
      else score -= 15;
    }

    // 4. Popularity tiebreaker from IMDb rank (lower rank = more popular)
    if (typeof item.rank === 'number' && item.rank > 0) {
      score += Math.max(0, 12 - Math.floor(Math.log10(item.rank) * 3));
    }

    if (!best || score > best.score) {
      best = {
        id: item.id,
        title: candTitle,
        year: candYear,
        type: candType,
        score
      };
    }
  }

  // Require a minimum confidence threshold so we don't attach unrelated ratings
  if (!best || best.score < 45) return null;
  return best;
}

/**
 * Parse IMDb rating & vote count from an IMDb title HTML page.
 * Supports both Schema.org JSON-LD and Next.js __NEXT_DATA__ payloads.
 * @param {string} html
 * @returns {{ rating: string, votes: number | null } | null}
 */
export function parseImdbTitleHtml(html) {
  if (typeof html !== 'string' || !html) return null;

  // Strategy 1: <script type="application/ld+json">...</script>
  const ldMatches = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const match of ldMatches) {
    try {
      const data = JSON.parse(match[1].trim());
      const nodes = Array.isArray(data) ? data : [data];
      for (const node of nodes) {
        const agg = node?.aggregateRating;
        if (agg) {
          const rating = formatRating(agg.ratingValue);
          if (rating) {
            const votes = parseVoteCount(agg.ratingCount ?? agg.reviewCount);
            return { rating, votes };
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD block and keep scanning
    }
  }

  // Strategy 2: <script id="__NEXT_DATA__" type="application/json">...</script>
  const nextDataMatch = html.match(
    /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (nextDataMatch) {
    try {
      const nextData = JSON.parse(nextDataMatch[1].trim());
      const summary = nextData?.props?.pageProps?.aboveTheFoldData?.ratingsSummary;
      if (summary) {
        const rating = formatRating(summary.aggregateRating);
        if (rating) {
          const votes = parseVoteCount(summary.voteCount);
          return { rating, votes };
        }
      }
    } catch {
      // Ignore parse failure
    }
  }

  return null;
}

/**
 * Execute a fetch with timeout.
 */
async function fetchWithTimeout(url, options, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch rating & vote count for a known IMDb ID using IMDb's public GraphQL endpoint.
 */
async function fetchRatingViaGraphql(imdbId, fetchImpl, timeoutMs) {
  try {
    const res = await fetchWithTimeout(
      IMDB_GRAPHQL_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-imdb-client-name': 'imdb-web-next-localized',
          'x-imdb-user-country': 'US'
        },
        body: JSON.stringify({
          query: RATING_GRAPHQL_QUERY,
          variables: { id: imdbId }
        })
      },
      fetchImpl,
      timeoutMs
    );
    if (!res.ok) {
      return { status: 'error', error: `IMDb GraphQL HTTP ${res.status}` };
    }
    const json = await res.json();
    const titleNode = json?.data?.title;
    if (!titleNode) {
      return { status: 'error', error: 'IMDb GraphQL missing title payload' };
    }
    const summary = titleNode.ratingsSummary;
    const rating = formatRating(summary?.aggregateRating);
    if (!rating) {
      return { status: 'unrated' };
    }
    return {
      status: 'ok',
      rating,
      votes: parseVoteCount(summary?.voteCount)
    };
  } catch (err) {
    return {
      status: 'error',
      error: err?.name === 'AbortError' ? 'IMDb GraphQL timed out' : String(err?.message || err)
    };
  }
}

/**
 * Fallback HTML fetch if GraphQL fails.
 */
async function fetchRatingViaHtml(imdbId, fetchImpl, timeoutMs) {
  const titleUrl = `${IMDB_TITLE_BASE}${imdbId}/`;
  try {
    const res = await fetchWithTimeout(
      titleUrl,
      {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      },
      fetchImpl,
      timeoutMs
    );
    if (res.status === 202 || res.status === 403 || res.status === 429) {
      return { status: 'error', error: `IMDb blocked/throttled (HTTP ${res.status})` };
    }
    if (!res.ok) {
      return { status: 'error', error: `IMDb title HTTP ${res.status}` };
    }
    const html = await res.text();
    const parsed = parseImdbTitleHtml(html);
    if (!parsed) {
      return { status: 'unrated' };
    }
    return { status: 'ok', rating: parsed.rating, votes: parsed.votes };
  } catch (err) {
    return {
      status: 'error',
      error: err?.name === 'AbortError' ? 'IMDb title request timed out' : String(err?.message || err)
    };
  }
}

/**
 * Look up a title directly from IMDb (suggestion API + GraphQL rating endpoint with HTML fallback).
 * @param {{
 *   title: string,
 *   year?: number | null,
 *   type?: 'movie' | 'series' | null,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number
 * }} options
 */
export async function fetchFromImdb({
  title,
  year = null,
  type = null,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000
}) {
  const cleanedTitle = normalizeTitle(title);
  if (!cleanedTitle) return { status: 'not_found' };

  const normYear = parseYear(year);
  const normType = normalizeMediaType(type);

  // Step 1: IMDb suggestion search
  const query = encodeURIComponent(cleanedTitle);
  const suggestionUrl = `${SUGGESTION_BASE}${query}.json`;

  let candidates = [];
  try {
    const res = await fetchWithTimeout(
      suggestionUrl,
      { headers: { Accept: 'application/json' } },
      fetchImpl,
      timeoutMs
    );
    if (!res.ok) {
      return { status: 'error', error: `IMDb suggestion HTTP ${res.status}` };
    }
    const json = await res.json();
    candidates = Array.isArray(json?.d) ? json.d : [];
  } catch (err) {
    return {
      status: 'error',
      error: err?.name === 'AbortError' ? 'IMDb suggestion timed out' : String(err?.message || err)
    };
  }

  const best = pickBestImdbCandidate(candidates, {
    title: cleanedTitle,
    year: normYear,
    type: normType
  });

  if (!best) {
    return { status: 'not_found' };
  }

  // Step 2: Fetch IMDb rating via GraphQL API (fast, structured JSON, avoids HTML WAF)
  let ratingRes = await fetchRatingViaGraphql(best.id, fetchImpl, timeoutMs);

  // Secondary fallback to HTML page only if GraphQL errored
  if (ratingRes.status === 'error') {
    ratingRes = await fetchRatingViaHtml(best.id, fetchImpl, timeoutMs);
  }

  if (ratingRes.status === 'ok') {
    return {
      status: 'ok',
      rating: ratingRes.rating,
      votes: ratingRes.votes,
      imdbId: best.id,
      title: best.title,
      year: best.year,
      type: best.type,
      source: 'imdb'
    };
  }

  if (ratingRes.status === 'unrated') {
    return {
      status: 'unrated',
      imdbId: best.id,
      title: best.title,
      year: best.year,
      type: best.type
    };
  }

  return ratingRes;
}
