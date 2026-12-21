# EPUB reader (offline, with OneDrive)

This repository holds two versions:

- **The installable app** (the files at the top level): works offline on phone, PC and iPad,
  opens books from OneDrive and syncs your place. Set up below.
- **`single-file/epub-reader.html`**: the original one-file reader (library, floating window).
  Double-click it to read in any browser. No OneDrive and no sync; everything stays in that browser.

An installable web app for reading EPUB books on phone, PC and iPad.

- Open books from this device or from your OneDrive.
- Contents you can search (or type a chapter number), a progress bar you can drag to jump anywhere,
  bookmarks, highlights with notes, and search inside the book.
- Tap the left/right side to turn pages (or use arrows, swipe, mouse wheel); tap the middle to hide the bars.
- Text size, typeface, line spacing, margins and six page colours.
- Every book you open is kept on the device, so it reads offline.
- Your place (book, chapter, page) is saved in your OneDrive, in the app's own folder
  (`Apps/<app name>/progress.json`). When a device is offline it keeps your place
  locally and sends it as soon as the internet is back. Other devices pick it up
  the next time they open or come back online.

## Setup (once, about 10 minutes)

### 1. Put the files on a website (GitHub Pages, free)

1. Unzip `epub-reader-app.zip`.
2. On github.com, click **+ → New repository**, name it `epub-reader`, choose **Public**
   (free GitHub Pages needs a public repository), and click **Create repository**.
3. On the new repository's page, click **uploading an existing file**, drag in **everything inside**
   the unzipped folder (including the `icons` and `vendor` folders), and click **Commit changes**.
4. Go to **Settings → Pages**, set **Source: Deploy from a branch**, branch **main**, folder **/ (root)**, and save.
5. After a minute the app is at `https://<your-github-name>.github.io/epub-reader/`.

### 2. Register the app with Microsoft (so it can sign in to OneDrive)

1. Open https://entra.microsoft.com (or https://portal.azure.com) and sign in with your Microsoft account.
   If it asks you to create a directory or a free Azure account, follow its steps.
2. Go to **App registrations → New registration**.
   - Name: `EPUB reader`
   - Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**
   - Redirect URI: platform **Single-page application (SPA)**, value = your app address from step 1,
     including the final `/`, for example `https://adop11.github.io/epub-reader/`
3. Click **Register** and copy the **Application (client) ID**.
4. Open `config.js` in the repository, paste the ID between the quotes, and commit:
   ```js
   window.EPUB_CONFIG = { clientId: '00000000-0000-0000-0000-000000000000' };
   ```
5. In `sw.js`, change `VERSION` (for example to `epub-reader-v2`) whenever you change files,
   so devices load the new version.

The app asks only for: reading your files (`Files.Read`), its own app folder for progress
(`Files.ReadWrite.AppFolder`) and your basic profile (`User.Read`).

### 3. Install it on each device (while online, once)

- **Windows / Mac (Edge or Chrome):** open the app address, then the install icon in the address bar
  (or menu → Apps → Install this site as an app).
- **iPhone / iPad (Safari):** Share button → **Add to Home Screen**.
- **Android (Chrome):** menu → **Install app** / **Add to Home screen**.

Then sign in to OneDrive in the app and open each book once while online. After that it reads offline.

## Limits

- Books must be DRM-free `.epub` files.
- A book is available offline on a device only after it has been opened there once.
- On iPhone and iPad, use the Home Screen app, not a Safari tab: Safari can clear data
  of websites you haven't visited for a while, but not of installed Home Screen apps.
- If two devices change the position while both are offline, the most recent page turn wins.
