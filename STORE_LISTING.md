# Chrome Web Store Submission Kit — IMDb Ratings for Netflix

Use this checklist and copy-pasteable text when uploading `dist/imdb-ratings-for-netflix-v1.0.0.zip` in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).

---

## 1. Files Ready to Upload

| Field in CWS Dashboard | Local File |
|---|---|
| **Extension Package (.zip)** | `dist/imdb-ratings-for-netflix-v1.0.0.zip` |
| **Store Icon (128×128 PNG)** | `icons/icon128.png` |
| **Screenshot 1 (1280×800, 24-bit RGB)** | `store-assets/screenshot-1280x800.png` |
| **Small Promo Tile (440×280, 24-bit RGB)** | `store-assets/promo-tile-440x280.png` |
| **Privacy Policy** | `https://github.com/mpraki/netflix-imdb-rating/blob/main/PRIVACY.md` |

---

## 2. Store Listing Tab

- **Title**: `IMDb Ratings for Netflix`
- **Summary (≤ 132 chars)**:
  > Show IMDb ratings & vote counts on Netflix thumbnails and banners, with a live minimum-rating filter and instant IMDb links.
- **Category**: `Entertainment` (or `Productivity` / `Fun`)
- **Language**: `English`
- **Detailed Description** (copy & paste):

```text
See IMDb ratings and vote counts directly on Netflix thumbnails — no hovering required.

IMDb Ratings for Netflix adds a compact, unobtrusive yellow IMDb ribbon to the top-right corner of every movie and TV show on Netflix, including the Featured Content banner, Home, Movies, Shows, New & Popular, My List, Search, hover previews, and More Info modals.

KEY FEATURES
• Instant ratings without hovering — scores and vote counts (e.g., ★ 8.3 (88K)) appear automatically as you browse and scroll vertically or horizontally.
• Live Minimum Rating Filter — use the popup slider or quick presets (6.5+, 7.0+, 7.5+, 8.0+) to dim lower-rated titles while keeping Netflix's carousels smooth and intact. Hover any dimmed title to peek at it clearly.
• One-click IMDb link — click any yellow ribbon to open that title's IMDb page in a new tab without triggering Netflix playback.
• Hybrid Lookup (Works Out of the Box) — works immediately with direct IMDb lookup, and optionally accepts your free OMDb API key in the popup with automatic IMDb fallback if OMDb hits rate limits or network errors.
• Fast Local Caching — caches ratings locally in Chrome for 14 days so repeat browsing and scrolling feel instant.
• Privacy-First — zero analytics, zero tracking, and no third-party developer servers.

Note: This is an independent extension and is not affiliated with, endorsed by, or sponsored by Netflix or IMDb.
```

---

## 3. Privacy Practices Tab (Copy-Paste Justifications)

### Single Purpose Description
```text
Displays public IMDb ratings and vote counts as an overlay on Netflix thumbnails, banners, and modals, and lets users visually dim Netflix thumbnails below a chosen minimum IMDb score.
```

### Permission Justifications

- **`storage`**:
  ```text
  Stores user preferences (enable/disable toggle, minimum rating filter threshold, optional user-provided OMDb API key) and a local TTL cache of IMDb ratings to avoid redundant network requests.
  ```

- **Host permissions (`https://www.netflix.com/*`, `https://www.omdbapi.com/*`, `https://v3.sg.media-imdb.com/*`, `https://api.graphql.imdb.com/*`, `https://www.imdb.com/*`)**:
  ```text
  - https://www.netflix.com/*: Required to inject the content script that reads visible movie/show titles on Netflix browse pages and renders the IMDb rating ribbon overlay and dimming filter.
  - https://www.omdbapi.com/*: Required for the background service worker to query OMDb API when the user provides their own OMDb API key.
  - https://v3.sg.media-imdb.com/*, https://api.graphql.imdb.com/*, https://www.imdb.com/*: Required for the background service worker to resolve IMDb title IDs and public ratings/vote counts directly when no OMDb key is configured or as an automatic fallback when OMDb is rate-limited or unreachable.
  ```

- **Are you using remote code?**
  - Select **No, I am not using Remote code** (all JavaScript and CSS are bundled inside the extension package).

- **Data Usage Disclosures**:
  - Check **None** of the personal/sensitive user data checkboxes (the extension does not collect, store on external servers, or transmit personally identifiable information, health, financial, authentication, communications, location, web history, or user activity).
  - Check the 3 certification checkboxes confirming compliance with Chrome Web Store Developer Program Policies.

---

## 4. Step-by-Step Submission Steps

1. Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) (if this is your first extension, pay the one-time $5 Google developer registration fee).
2. Click **+ New Item** and upload `dist/imdb-ratings-for-netflix-v1.0.0.zip`.
3. Fill in the **Store Listing** tab using Section 2 and upload `icons/icon128.png`, `store-assets/screenshot-1280x800.png`, and `store-assets/promo-tile-440x280.png`.
4. Fill in the **Privacy Practices** tab using Section 3 and link to your hosted `PRIVACY.md` (e.g., raw/rendered GitHub URL).
5. In the **Account** tab, ensure your developer contact email is verified.
6. Click **Save Draft**, review the **Why can't I submit?** panel (if anything is missing), and click **Submit for Review**.

*(Tip: To rebuild the ZIP after future version bumps in `manifest.json`, run `npm test && npm run package`.)*
