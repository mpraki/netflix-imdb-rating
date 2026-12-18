import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  new URL('../src/content/dom-extractor.js', import.meta.url),
  'utf8'
);
const sandbox = { globalThis: {} };
sandbox.window = sandbox.globalThis;
vm.runInNewContext(source, sandbox);
const DOM = sandbox.globalThis.__netflixImdbDom;

describe('DOM extractor helpers', () => {
  it('parses Netflix videoId from hrefs and jbv query params', () => {
    assert.equal(DOM.parseVideoIdFromHref('/watch/80057281?trackId=123'), '80057281');
    assert.equal(DOM.parseVideoIdFromHref('/title/70143836'), '70143836');
    assert.equal(DOM.parseVideoIdFromHref('https://www.netflix.com/browse?jbv=81040344'), '81040344');
    assert.equal(DOM.parseVideoIdFromHref('/browse/my-list'), null);
  });

  it('parses video_id from URL-encoded data-ui-tracking-context', () => {
    const raw = encodeURIComponent(JSON.stringify({ list_id: 'abc', video_id: 80100172, rank: 2 }));
    assert.equal(DOM.parseVideoIdFromTrackingContext(raw), '80100172');
    assert.equal(DOM.parseVideoIdFromTrackingContext('not-valid-json'), null);
  });

  it('extracts card info for standard thumbnail cards and detects Top 10 badge', () => {
    const boxart = {
      querySelector(sel) {
        if (sel.includes('top-10-badge')) return { tagName: 'svg' };
        return null;
      }
    };
    const fakeCard = {
      classList: { contains: () => false },
      hasAttribute: () => false,
      querySelector(sel) {
        if (sel === '.boxart-container') return boxart;
        if (sel.includes('/watch/')) {
          return { getAttribute: () => '/watch/81040344?trackId=14170286' };
        }
        if (sel.includes('aria-label')) {
          return { getAttribute: () => 'Squid Game' };
        }
        return null;
      }
    };

    const info = DOM.extractCardInfo(fakeCard);
    assert.equal(info.variant, 'card');
    assert.equal(info.videoId, '81040344');
    assert.equal(info.title, 'Squid Game');
    assert.equal(info.anchorEl, boxart);
    assert.equal(info.hasTop10Badge, true);
  });

  it('extracts card info for Netflix 2026 standard-card (jbv link + card-image-focus-host)', () => {
    const innerImageBox = {
      querySelector(sel) {
        if (sel === 'img') return { tagName: 'IMG' };
        return null;
      }
    };
    const focusHost = {
      firstElementChild: innerImageBox,
      querySelector: () => null
    };
    const standardCard = {
      classList: { contains: () => false },
      matches: (sel) => sel.includes('jbv='),
      hasAttribute: () => false,
      getAttribute(attr) {
        if (attr === 'href') return '/browse?jbv=80994082';
        if (attr === 'aria-label') return 'Lupin';
        return null;
      },
      querySelector(sel) {
        if (sel === '[data-uia="card-image-focus-host"]') return focusHost;
        return null;
      }
    };

    const info = DOM.extractCardInfo(standardCard);
    assert.equal(info.variant, 'card');
    assert.equal(info.videoId, '80994082');
    assert.equal(info.title, 'Lupin');
    assert.equal(info.anchorEl, innerImageBox);
    assert.equal(info.hasTop10Badge, false);
  });

  it('extracts billboard featured content title, year, and type', () => {
    const billboard = {
      classList: { contains: () => false },
      hasAttribute: () => false,
      getAttribute(attr) {
        if (attr === 'data-uia') return 'billboard';
        if (attr === 'aria-label') return 'Featured Content: DNK';
        return null;
      },
      querySelector(sel) {
        if (sel === '[data-uia="attributes-elements"]') {
          return { textContent: 'Film•Comedy•2026•2h 8m•U/A 16+' };
        }
        return null;
      }
    };

    const info = DOM.extractCardInfo(billboard);
    assert.equal(info.variant, 'billboard');
    assert.equal(info.title, 'DNK');
    assert.equal(info.year, 2026);
    assert.equal(info.type, 'movie');
    assert.equal(info.anchorEl, billboard);
  });

  it('extracts detail modal info using URL jbv fallback', () => {
    const playerContainer = { id: 'player' };
    const fakeModal = {
      classList: { contains: (c) => c === 'detail-modal' },
      hasAttribute: () => false,
      querySelector(sel) {
        if (sel === '.previewModal--player_container') return playerContainer;
        if (sel.includes('titleTreatment-logo')) {
          return { getAttribute: () => 'Dark' };
        }
        return null;
      }
    };

    const info = DOM.extractCardInfo(fakeModal, 'https://www.netflix.com/browse?jbv=80100172');
    assert.equal(info.variant, 'detail-modal');
    assert.equal(info.videoId, '80100172');
    assert.equal(info.title, 'Dark');
    assert.equal(info.anchorEl, playerContainer);
    assert.equal(info.hasTop10Badge, false);
  });

  it('decides dimming accurately based on minRating, dimUnrated, and element variant', () => {
    // Filter off -> never dim
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 0, dimUnrated: true, variant: 'card', result: { found: true, rating: '4.2' } }),
      false
    );

    // Below threshold -> dim; at or above threshold -> keep bright
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 7.0, dimUnrated: false, variant: 'card', result: { found: true, rating: '6.9' } }),
      true
    );
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 7.0, dimUnrated: false, variant: 'card', result: { found: true, rating: '7.0' } }),
      false
    );
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 7.0, dimUnrated: false, variant: 'card', result: { found: true, rating: '8.3' } }),
      false
    );

    // Loading (result null) -> never dim
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 7.0, dimUnrated: true, variant: 'card', result: null }),
      false
    );

    // Unrated titles follow dimUnrated toggle
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 7.0, dimUnrated: false, variant: 'card', result: { found: false } }),
      false
    );
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 7.0, dimUnrated: true, variant: 'card', result: { found: false } }),
      true
    );

    // Modals & billboards never dim; disabled extension never dims
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 8.0, dimUnrated: true, variant: 'detail-modal', result: { found: true, rating: '5.0' } }),
      false
    );
    assert.equal(
      DOM.shouldDimCard({ enabled: true, minRating: 8.0, dimUnrated: true, variant: 'billboard', result: { found: true, rating: '5.0' } }),
      false
    );
    assert.equal(
      DOM.shouldDimCard({ enabled: false, minRating: 8.0, dimUnrated: true, variant: 'card', result: { found: true, rating: '5.0' } }),
      false
    );
  });
});
