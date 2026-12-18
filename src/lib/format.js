/**
 * Formatting, title normalization, and cache key utilities.
 */

const STRIP_SUFFIX_RE =
  /\s*(?:\((?:official\s+trailer|teaser|trailer|limited\s+series)\)|:\s*(?:limited\s+series|miniseries))$/i;

/**
 * Clean up raw Netflix title strings for API queries.
 * @param {string} rawTitle
 * @returns {string}
 */
export function normalizeTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return '';
  return rawTitle
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(STRIP_SUFFIX_RE, '')
    .trim();
}

/**
 * Lowercase, accent-folded, punctuation-stripped title key for matching & caching.
 * @param {string} rawTitle
 * @returns {string}
 */
export function canonicalTitleKey(rawTitle) {
  const cleaned = normalizeTitle(rawTitle);
  if (!cleaned) return '';
  return cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize media type across Netflix, OMDb, and IMDb conventions.
 * @param {string | null | undefined} rawType
 * @returns {'movie' | 'series' | null}
 */
export function normalizeMediaType(rawType) {
  if (!rawType || typeof rawType !== 'string') return null;
  const t = rawType.trim().toLowerCase();
  if (
    t === 'movie' ||
    t === 'film' ||
    t === 'feature' ||
    t === 'tvmovie' ||
    t === 'short' ||
    t === 'tvspecial'
  ) {
    return 'movie';
  }
  if (
    t === 'show' ||
    t === 'series' ||
    t === 'tvseries' ||
    t === 'tvminiseries' ||
    t === 'miniseries' ||
    t === 'tv'
  ) {
    return 'series';
  }
  return null;
}

/**
 * Parse a 4-digit release year from strings like "2021", "2016–2025", or numbers.
 * @param {string | number | null | undefined} rawYear
 * @returns {number | null}
 */
export function parseYear(rawYear) {
  if (rawYear === null || rawYear === undefined) return null;
  if (typeof rawYear === 'number') {
    return Number.isInteger(rawYear) && rawYear >= 1880 && rawYear <= 2100 ? rawYear : null;
  }
  const match = String(rawYear).match(/\b(18\d{2}|19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Build a deterministic cache key from normalized title metadata.
 * @param {{ title: string, year?: number | string | null, type?: string | null }} params
 * @returns {string}
 */
export function buildCacheKey({ title, year = null, type = null }) {
  const key = canonicalTitleKey(title) || normalizeTitle(title).toLowerCase();
  const normYear = parseYear(year) ?? 'any';
  const normType = normalizeMediaType(type) ?? 'any';
  return `${key}|${normYear}|${normType}`;
}

/**
 * Parse vote count from OMDb ("1,420,500") or IMDb (1420500).
 * @param {string | number | null | undefined} rawVotes
 * @returns {number | null}
 */
export function parseVoteCount(rawVotes) {
  if (rawVotes === null || rawVotes === undefined) return null;
  if (typeof rawVotes === 'number') {
    return Number.isFinite(rawVotes) && rawVotes >= 0 ? Math.round(rawVotes) : null;
  }
  const cleaned = String(rawVotes).replace(/,/g, '').trim();
  if (!cleaned || cleaned.toUpperCase() === 'N/A') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
}

/**
 * Format numeric vote count into compact human-readable form (e.g., 420K, 1.4M).
 * @param {number | null | undefined} votes
 * @returns {string}
 */
export function formatVoteCount(votes) {
  const num = parseVoteCount(votes);
  if (num === null || num <= 0) return '';
  if (num >= 999_500) {
    const tenths = Math.round(num / 100_000);
    const m = tenths / 10;
    return `${m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (num >= 1_000) {
    const tenths = Math.round(num / 100);
    const k = tenths / 10;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(num);
}

/**
 * Normalize an IMDb score to a 1-decimal string (e.g., "8.2", "8.0"), or null if invalid.
 * @param {string | number | null | undefined} rawRating
 * @returns {string | null}
 */
export function formatRating(rawRating) {
  if (rawRating === null || rawRating === undefined) return null;
  const str = String(rawRating).trim();
  if (!str || str.toUpperCase() === 'N/A') return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0 || num > 10) return null;
  return num.toFixed(1);
}
