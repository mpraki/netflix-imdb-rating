/**
 * OMDb API client and response parser.
 */

import {
  formatRating,
  normalizeMediaType,
  normalizeTitle,
  parseVoteCount,
  parseYear
} from './format.js';

const OMDB_BASE_URL = 'https://www.omdbapi.com/';

/**
 * Build OMDb API URL for a title query.
 * @param {{ apiKey: string, title: string, year?: number | null, type?: 'movie' | 'series' | null }} params
 * @returns {string}
 */
export function buildOmdbUrl({ apiKey, title, year = null, type = null }) {
  const url = new URL(OMDB_BASE_URL);
  url.searchParams.set('apikey', apiKey.trim());
  url.searchParams.set('t', title);
  if (year) url.searchParams.set('y', String(year));
  if (type === 'movie' || type === 'series') {
    url.searchParams.set('type', type);
  }
  return url.toString();
}

/**
 * Classify an OMDb HTTP status + JSON body into a normalized status object.
 * @param {number} httpStatus
 * @param {object | null} body
 */
export function parseOmdbResponse(httpStatus, body) {
  const errMsg = typeof body?.Error === 'string' ? body.Error : '';

  if (httpStatus === 429 || /request\s+limit\s+reached|limit\s+exceeded/i.test(errMsg)) {
    return { status: 'rate_limited', error: errMsg || `HTTP ${httpStatus}` };
  }

  if (httpStatus === 401 || /invalid\s+api\s+key|no\s+api\s+key/i.test(errMsg)) {
    return { status: 'invalid_key', error: errMsg || 'Invalid API key' };
  }

  if (httpStatus < 200 || httpStatus >= 300 || !body || typeof body !== 'object') {
    return { status: 'error', error: errMsg || `HTTP ${httpStatus}` };
  }

  if (body.Response === 'False') {
    if (/not\s+found/i.test(errMsg)) {
      return { status: 'not_found', error: errMsg };
    }
    return { status: 'error', error: errMsg || 'Unknown OMDb error' };
  }

  const rating = formatRating(body.imdbRating);
  const votes = parseVoteCount(body.imdbVotes);
  const imdbId = typeof body.imdbID === 'string' && /^tt\d+$/.test(body.imdbID) ? body.imdbID : null;
  const year = parseYear(body.Year);
  const type = normalizeMediaType(body.Type);

  if (!rating || !imdbId) {
    return {
      status: 'unrated',
      imdbId,
      title: body.Title || null,
      year,
      type
    };
  }

  return {
    status: 'ok',
    rating,
    votes,
    imdbId,
    title: body.Title || null,
    year,
    type,
    source: 'omdb'
  };
}

/**
 * Execute a single OMDb request with timeout protection.
 */
async function queryOmdbOnce(params, fetchImpl, timeoutMs) {
  const url = buildOmdbUrl(params);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return parseOmdbResponse(response.status, body);
  } catch (err) {
    return {
      status: 'error',
      error: err?.name === 'AbortError' ? 'OMDb request timed out' : String(err?.message || err)
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Look up a title via OMDb with smart fallback retries when year or type slightly differ.
 * Never triggers extra retries on rate_limited / invalid_key / network error.
 *
 * @param {{
 *   apiKey: string,
 *   title: string,
 *   year?: number | null,
 *   type?: 'movie' | 'series' | null,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number
 * }} options
 */
export async function fetchFromOmdb({
  apiKey,
  title,
  year = null,
  type = null,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000
}) {
  const cleanedTitle = normalizeTitle(title);
  if (!cleanedTitle) return { status: 'not_found' };
  if (!apiKey || !apiKey.trim()) return { status: 'invalid_key', error: 'Missing API key' };

  const normYear = parseYear(year);
  const normType = normalizeMediaType(type);

  // Attempt 1: most specific query (title + year + type)
  const first = await queryOmdbOnce(
    { apiKey, title: cleanedTitle, year: normYear, type: normType },
    fetchImpl,
    timeoutMs
  );

  if (first.status !== 'not_found') {
    return first;
  }

  // Attempt 2: if year was sent, retry without year (Netflix release year often differs by ±1 year
  // from theatrical/festival year). Guard against remakes by checking returned year proximity.
  if (normYear) {
    const withoutYear = await queryOmdbOnce(
      { apiKey, title: cleanedTitle, year: null, type: normType },
      fetchImpl,
      timeoutMs
    );
    if (withoutYear.status === 'ok' || withoutYear.status === 'unrated') {
      if (!withoutYear.year || Math.abs(withoutYear.year - normYear) <= 2) {
        return withoutYear;
      }
      // Year differs significantly (likely a remake/different film) -> let IMDb suggestion resolve it
      return { status: 'not_found' };
    }
    if (withoutYear.status !== 'not_found') {
      return withoutYear;
    }
  }

  // Attempt 3: if type was sent, retry without type (e.g., Netflix comedy specials/docs)
  if (normType) {
    const withoutType = await queryOmdbOnce(
      { apiKey, title: cleanedTitle, year: normYear, type: null },
      fetchImpl,
      timeoutMs
    );
    if (withoutType.status !== 'not_found') {
      return withoutType;
    }
  }

  return { status: 'not_found' };
}

/**
 * Validate an OMDb API key with a fast known-title probe.
 */
export async function testOmdbApiKey(apiKey, fetchImpl = globalThis.fetch) {
  if (!apiKey || !apiKey.trim()) {
    return { ok: false, status: 'invalid_key', error: 'Please enter an OMDb API key.' };
  }
  const url = `${OMDB_BASE_URL}?apikey=${encodeURIComponent(apiKey.trim())}&i=tt0111161`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    const parsed = parseOmdbResponse(response.status, body);
    if (parsed.status === 'ok') {
      return { ok: true, status: 'ok' };
    }
    return { ok: false, status: parsed.status, error: parsed.error || 'OMDb verification failed.' };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      error: err?.name === 'AbortError' ? 'Request timed out' : String(err?.message || err)
    };
  } finally {
    clearTimeout(timer);
  }
}
