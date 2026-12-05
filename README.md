# Aurora

**A Jellyfin client for the TV, made to feel like Apple TV.**
One codebase for **Android TV / Google TV** and **LG webOS**.

![Home](docs/screenshots/home.jpg)

Aurora is not a skin of the official app: it is written from scratch around the remote control
(and the LG Magic Remote), with a big-picture home, depth cards, and a player designed to stay out of the way.

> Unofficial. Not affiliated with the Jellyfin project. Needs a Jellyfin server (10.10 or newer).

## Screenshots

| ![Player](docs/screenshots/player.jpg) | ![Chapters](docs/screenshots/chapters.jpg) |
|:--:|:--:|
| Player: one bar segment per chapter | ▼ opens the chapters |
| ![Audio and subtitles](docs/screenshots/tracks.jpg) | ![Next episode](docs/screenshots/next-episode.jpg) |
| Audio and subtitles, remembered per series | Next-episode card during the credits |
| ![Skip recap](docs/screenshots/skip.jpg) | ![Details](docs/screenshots/details.jpg) |
| Skip intro / recap | Details |
| ![Home rows](docs/screenshots/home-rows.jpg) | ![Sidebar](docs/screenshots/sidebar.jpg) |
| Rows with depth cards | Sidebar menu |
| ![Settings](docs/screenshots/settings.jpg) | |
| Settings, with the language | |

Titles, artwork and descriptions come from your own Jellyfin server (here partly in Italian).
On LG the video is drawn on a separate plane that screenshots cannot capture, so the player shots show the episode artwork in its place.

## What makes it different

**Home**
- Full-screen "top shelf" carousel of new titles with their logo and Ken Burns artwork, on any screen shape, with a small chevron
  hinting at the rows below.
- A sidebar menu (Home, libraries, Search, Profile) that opens with ◀ when there is nothing more on the left, and closes
  with ▶ or Back, returning exactly where you were.
- Depth cards that tilt toward the direction you move and sway gently while selected.
- **Continue watching** merges what you are watching with the next episodes. Remove a title and it stays hidden
  until you play it again, from any device: the list lives on your Jellyfin server, not in the app.

**Player**
- The progress bar is split into **one segment per chapter**; the current one is thicker.
- Scrubbing shows **trickplay** thumbnails; ▼ opens the chapters as a strip of frames.
- **Skip intro / recap** and a **next-episode card** (with picture, countdown and *Hide*) appear on their own and are
  selected when they are the only thing on screen: one OK and you are done.
- **Back undoes one step at a time** (panel → controls → clean picture → next-episode card) before leaving.
- Pausing shows a pause symbol; resuming hides everything at once; menus close by themselves after a few idle seconds.
- **Audio and subtitle choices are remembered for the whole series**, on every TV: pick English audio with Japanese
  subtitles once and the next episodes start that way, even when their tracks are in a different order.
- "Ends at 23:02" on every movie and episode.

**LG Magic Remote**
- Pointing only highlights (the page never jumps), the wheel moves row by row, holding the click opens the context menu.
- A hand that is not perfectly still does not keep the controls on screen; prompts never move under the pointer.
- On LG, changing the audio track happens **on the TV**, instantly and without server transcoding (falls back to the
  server when a file does not allow it).

**Android TV**
- Native ExoPlayer (Media3) for direct play of 4K HDR / Dolby Vision and passthrough audio; the interface around it
  is the same web app, so both platforms behave alike.
- Finds Jellyfin servers on the local network by itself; sign in with Quick Connect or user and password; several profiles.

**Languages**: English and Italian. Adding one is a single file (see [Translations](#translations)).

## Install

Download the files from the [latest release](../../releases/latest).

- **Android TV / Google TV** — `Aurora-<version>.apk`. Sideload it (e.g. with the *Downloader* app, or
  `adb install Aurora-<version>.apk`).
- **LG webOS** — `tv.aurora.app_<version>_all.ipk`. Install it with webOS Developer Mode, see [webos/README.md](webos/README.md).

## Build from source

```sh
# web app (shared by both platforms)
cd web && npm install && npm run build

# Android TV: JDK 17+ and the Android SDK; the web build is copied into the APK
cd android && ./gradlew assembleRelease        # app/build/outputs/apk/release/

# LG webOS
cd webos && npm install && node make-app.mjs && npx ares-package app -o out
```

For development, `cd web && npm run dev` serves the interface in a browser (arrow keys and Enter act as the remote).

## Project layout

```
web/       Preact + TypeScript interface, built to one classic script for old TV browsers
  src/api/       Jellyfin API, device profile
  src/i18n/      on-screen texts, one file per language
  src/nav/       spatial navigation for the remote and the Magic Remote
  src/screens/   home, library, details, search, player…
android/   Android TV shell: WebView for the interface, native ExoPlayer activity for playback
webos/     packaging for LG webOS (appinfo, icons)
```

## Translations

All on-screen text lives in [`web/src/i18n`](web/src/i18n), one file per language; English (`en.ts`) is the reference.

1. Copy `en.ts` to a new file, e.g. `de.ts`, and translate the values (keep the `{placeholders}`).
2. Add it to `LANGUAGES` in [`web/src/i18n/index.ts`](web/src/i18n/index.ts).

The language is chosen in **Settings → Language**. The Android TV player gets its texts from the same files.

## License

[MIT](LICENSE)
