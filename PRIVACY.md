# Privacy Policy — IMDb Ratings for Netflix

*Last updated: December 18, 2026*

**IMDb Ratings for Netflix** is designed with privacy first. It does not collect, store, sell, or transmit any personal user data to developer-owned servers.

## What Data the Extension Accesses

1. **Movie and TV show titles displayed on Netflix (`https://www.netflix.com/*`)**
   - While you browse Netflix, the extension reads the title name (and, when present in the page, release year and movie/series type) of thumbnails, Featured Content banners, and detail modals visible on your screen.
   - This metadata is used **solely** to look up public IMDb scores and vote counts.
   - The extension does **not** read your Netflix credentials, payment details, watch history outside the page you are viewing, or account email.

2. **User Preferences & Local Cache (`chrome.storage.local`)**
   - Your settings (enable/disable toggle, minimum rating filter, optional OMDb API key) and a local cache of IMDb ratings are stored exclusively in Chrome's local storage on your device.
   - You can clear the local cache at any time from the extension popup.

## Third-Party Requests

To retrieve public IMDb scores and vote counts, the extension sends only the movie/show title (and optional year/type) to:
- **OMDb API (`https://www.omdbapi.com`)** — only when you have entered your own OMDb API key in the popup.
- **IMDb (`https://v3.sg.media-imdb.com`, `https://api.graphql.imdb.com`, `https://www.imdb.com`)** — used by default when no OMDb key is configured, or as an automatic fallback if OMDb is rate-limited or unreachable.

No analytics, telemetry, advertising SDKs, or tracking beacons are included in this extension.

## Data Retention & Control

- All settings and cached ratings remain strictly on your device in `chrome.storage.local`.
- Uninstalling the extension removes all locally stored data.

## Contact

For questions or support regarding this privacy policy, please open an issue on the project repository or contact the developer via the Chrome Web Store support tab.
