# IMDb Ratings for Netflix

A lightweight, zero-build Chrome extension (Manifest V3) that displays **IMDb ratings and vote counts** directly on Netflix thumbnails, the Featured Content banner, hover previews, and More Info modals — **no hovering required** — plus a live **minimum rating filter**.

![IMDb Ratings for Netflix Preview](store-assets/screenshot-1280x800.png)

## Features

- **Ratings without hovering** — Compact yellow IMDb ribbons (`★ 8.3 (88K)`) appear at the top-right corner of every movie and TV show across Home, Shows, Movies, New & Popular, My List, Search, Featured Content banner, and modals.
- **Smooth vertical & horizontal scrolling** — Automatically detects new rows and horizontally scrolled carousels as you browse, eagerly loading ratings while prioritizing visible titles first.
- **Live Minimum Rating Filter** — Open the toolbar popup to dim lower-rated titles using the slider or quick presets (`6.5+`, `7.0+`, `7.5+`, `8.0+`) without breaking Netflix's carousel layout. Hover over any dimmed card to restore it clearly.
- **One-click IMDb links** — Click any yellow ribbon to open that title's IMDb page in a new tab without triggering Netflix playback.
- **Hybrid Lookup (Works Out of the Box)** — Works immediately via direct IMDb lookup (suggestion search + IMDb GraphQL), and optionally supports your free [OMDb API key](https://www.omdbapi.com/apikey.aspx) as primary with automatic IMDb fallback on rate limits or network errors.
- **Fast Local Cache** — Caches ratings locally in Chrome (`chrome.storage.local`, 14-day TTL) so scrolling and revisiting rows feels instant.
- **Privacy-First** — Zero analytics, zero tracking, no developer backend. See [PRIVACY.md](PRIVACY.md).

## Direct Install (from GitHub Releases)

1. Download **`imdb-ratings-for-netflix-v1.0.0.zip`** from the [Latest Release](https://github.com/mpraki/netflix-imdb-rating/releases/latest).
2. Unzip the downloaded archive to a folder on your computer.
3. Open **`chrome://extensions`** in Google Chrome.
4. Turn on **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the unzipped folder (the one containing `manifest.json`).
6. Open [Netflix](https://www.netflix.com/browse) — IMDb ratings appear automatically!
7. *(Optional)* Click the extension icon in Chrome's toolbar, paste your free [OMDb API key](https://www.omdbapi.com/apikey.aspx), and click **Test Key**.

## Install from Source

```bash
git clone https://github.com/mpraki/netflix-imdb-rating.git
```

Then load the cloned folder directly via `chrome://extensions` → **Load unpacked** (zero build step required).

## Development & Packaging

```bash
# Run unit tests (Node built-in test runner, zero npm dependencies)
npm test

# Build a clean Chrome Web Store ZIP in dist/
npm run package
```

For Chrome Web Store submission copy, permission justifications, and assets, see [STORE_LISTING.md](STORE_LISTING.md).

## Disclaimer

This is an independent, open-source project and is not affiliated with, endorsed by, or sponsored by Netflix or IMDb.
