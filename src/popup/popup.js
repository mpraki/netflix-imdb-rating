/**
 * Extension toolbar popup controller.
 */

const enabledToggle = document.getElementById('enabledToggle');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const statusMeta = document.getElementById('statusMeta');
const cooldownText = document.getElementById('cooldownText');
const retryOmdbBtn = document.getElementById('retryOmdbBtn');
const minRatingSlider = document.getElementById('minRatingSlider');
const minRatingValue = document.getElementById('minRatingValue');
const presetRow = document.getElementById('presetRow');
const dimUnratedToggle = document.getElementById('dimUnratedToggle');
const apiKeyInput = document.getElementById('apiKeyInput');
const toggleRevealBtn = document.getElementById('toggleRevealBtn');
const saveKeyBtn = document.getElementById('saveKeyBtn');
const testKeyBtn = document.getElementById('testKeyBtn');
const keyFeedback = document.getElementById('keyFeedback');
const cacheCount = document.getElementById('cacheCount');
const clearCacheBtn = document.getElementById('clearCacheBtn');

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false });
    });
  });
}

function setFeedback(text, kind = '') {
  keyFeedback.textContent = text;
  keyFeedback.className = 'feedback';
  if (kind === 'ok') keyFeedback.classList.add('is-ok');
  if (kind === 'err') keyFeedback.classList.add('is-err');
}

function formatDuration(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.ceil(totalSec / 60);
  return `${mins} min`;
}

function renderSourceStatus(sourceStatus) {
  if (!sourceStatus) return;

  statusDot.className = 'status-dot';
  if (sourceStatus.mode === 'omdb') {
    statusDot.classList.add('is-omdb');
  } else {
    statusDot.classList.add('is-fallback');
  }
  statusText.textContent = sourceStatus.label || 'Ready';

  if (sourceStatus.cooldownRemainingMs > 0) {
    cooldownText.textContent = `OMDb cooldown: ${formatDuration(sourceStatus.cooldownRemainingMs)}`;
    statusMeta.hidden = false;
  } else {
    statusMeta.hidden = true;
  }
}

function renderCacheStats(cacheStats) {
  if (!cacheStats) return;
  const total = cacheStats.total || 0;
  const found = cacheStats.found || 0;
  cacheCount.textContent =
    total === 0 ? '0 titles cached' : `${total} titles cached (${found} rated)`;
}

function renderFilter(minRating, dimUnrated) {
  const val = Number(minRating) || 0;
  minRatingSlider.value = String(val);
  dimUnratedToggle.checked = Boolean(dimUnrated);

  if (val > 0) {
    minRatingValue.textContent = `★ ${val.toFixed(1)}+`;
    minRatingValue.classList.add('is-active');
  } else {
    minRatingValue.textContent = 'Off';
    minRatingValue.classList.remove('is-active');
  }

  presetRow.querySelectorAll('.preset-btn').forEach((btn) => {
    const presetVal = Number(btn.dataset.rating);
    btn.classList.toggle('is-selected', presetVal === val);
  });
}

async function applyFilterUpdate(minRating, dimUnrated) {
  renderFilter(minRating, dimUnrated);
  await sendMessage({
    type: 'SET_FILTER',
    minRating,
    dimUnrated
  });
}

async function loadState() {
  const res = await sendMessage({ type: 'GET_POPUP_STATE' });
  if (!res || !res.ok) {
    statusText.textContent = 'Could not reach background worker';
    return;
  }
  enabledToggle.checked = Boolean(res.enabled);
  apiKeyInput.value = res.omdbApiKey || '';
  renderFilter(res.minRating, res.dimUnrated);
  renderSourceStatus(res.sourceStatus);
  renderCacheStats(res.cacheStats);
}

enabledToggle.addEventListener('change', async () => {
  await sendMessage({ type: 'SET_ENABLED', enabled: enabledToggle.checked });
});

minRatingSlider.addEventListener('input', () => {
  applyFilterUpdate(Number(minRatingSlider.value), dimUnratedToggle.checked);
});

presetRow.addEventListener('click', (event) => {
  const btn = event.target.closest('.preset-btn');
  if (!btn) return;
  applyFilterUpdate(Number(btn.dataset.rating), dimUnratedToggle.checked);
});

dimUnratedToggle.addEventListener('change', () => {
  applyFilterUpdate(Number(minRatingSlider.value), dimUnratedToggle.checked);
});

toggleRevealBtn.addEventListener('click', () => {
  const isHidden = apiKeyInput.type === 'password';
  apiKeyInput.type = isHidden ? 'text' : 'password';
  toggleRevealBtn.textContent = isHidden ? 'Hide' : 'Show';
});

saveKeyBtn.addEventListener('click', async () => {
  saveKeyBtn.disabled = true;
  setFeedback('Saving…');
  const res = await sendMessage({
    type: 'SAVE_OMDB_KEY',
    apiKey: apiKeyInput.value.trim()
  });
  saveKeyBtn.disabled = false;

  if (res && res.ok) {
    renderSourceStatus(res.sourceStatus);
    setFeedback(
      res.omdbApiKey
        ? 'API key saved. OMDb set as primary.'
        : 'Key cleared. Using direct IMDb lookup.',
      'ok'
    );
  } else {
    setFeedback(res?.error || 'Failed to save API key.', 'err');
  }
});

testKeyBtn.addEventListener('click', async () => {
  const key = apiKeyInput.value.trim();
  if (!key) {
    setFeedback('Enter an OMDb API key first.', 'err');
    return;
  }

  testKeyBtn.disabled = true;
  saveKeyBtn.disabled = true;
  setFeedback('Testing OMDb key…');

  const res = await sendMessage({ type: 'TEST_OMDB_KEY', apiKey: key });
  testKeyBtn.disabled = false;
  saveKeyBtn.disabled = false;

  if (res?.sourceStatus) {
    renderSourceStatus(res.sourceStatus);
  }

  if (res && res.ok) {
    setFeedback('OMDb key verified & saved!', 'ok');
  } else {
    setFeedback(res?.error || 'OMDb key test failed.', 'err');
  }
});

retryOmdbBtn.addEventListener('click', async () => {
  const res = await sendMessage({ type: 'RESET_OMDB_COOLDOWN' });
  if (res && res.ok) {
    renderSourceStatus(res.sourceStatus);
    setFeedback('OMDb cooldown reset.', 'ok');
  }
});

clearCacheBtn.addEventListener('click', async () => {
  clearCacheBtn.disabled = true;
  clearCacheBtn.textContent = 'Clearing…';
  const res = await sendMessage({ type: 'CLEAR_CACHE' });
  clearCacheBtn.disabled = false;
  clearCacheBtn.textContent = 'Clear Cache';

  if (res && res.ok) {
    renderCacheStats(res.cacheStats);
    setFeedback('Cache cleared. Open Netflix tabs will refresh.', 'ok');
  }
});

loadState();
