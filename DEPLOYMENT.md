# Deploying After Hours 3v3 to GitHub Pages (and testing on two phones)

> **Already deployed:** <https://b-em0ne.github.io/after-hours-3v3/> — repo <https://github.com/b-em0ne/after-hours-3v3>, Pages source `main` / `/ (root)`, custom 404 not used. The steps below document how it was set up and how to repeat it for a fresh repo or rename.

The game is a static, no-build site. GitHub Pages serves it over HTTPS at a **project subpath**:

```
https://<your-github-username>.github.io/<repository-name>/
```

Every URL in the app (`index.html`, `manifest.webmanifest`, service worker, icons, `version.json`, JS imports) is relative, so it works unchanged under `/<repository-name>/` — there is nothing to configure for the subpath. HTTPS also enables the service worker, offline play and **Add to Home Screen**.

---

## 1. Create the empty GitHub repository (browser, click by click)

1. Sign in at <https://github.com>.
2. Click the **+** button (top-right) → **New repository**.
3. **Repository name**: e.g. `after-hours-3v3` (remember it — it becomes the URL path, including capitalisation).
4. Choose **Public**.
5. Do **not** tick "Add a README", ".gitignore" or "license" — this folder already has files and a first commit.
6. Click **Create repository**.

## 2. Push this folder to GitHub (one-time)

In PowerShell in `E:\football-1` (replace `<you>` and `<repository-name>`):

```powershell
git remote add origin https://github.com/<you>/<repository-name>.git
git branch -M main
git push -u origin main
```

If Git asks you to sign in, use **Git Credential Manager** (the browser window that pops up) or a GitHub personal access token as the password. Refresh the repository page — the files should be there.

> Prefer a GUI? GitHub Desktop → **File → Add local repository** → pick `E:\football-1` → **Publish repository** → untick "Keep this code private" if you want Pages on a free account.

## 3. Turn on GitHub Pages (click by click)

1. Open the repository on GitHub.
2. Click **Settings** (top tab).
3. In the left sidebar click **Pages**.
4. Under **Build and deployment → Source**, choose **Deploy from a branch**.
5. Under **Branch**, select **`main`** and folder **`/ (root)`** → click **Save**.
6. Wait 1–3 minutes. Refresh the **Pages** settings page until it shows *"Your site is live at https://<you>.github.io/<repository-name>/"*.
7. Click **Visit site** (or open `https://<you>.github.io/<repository-name>/` — keep the trailing slash).

> If you use a custom domain or a user site (`<you>.github.io`), the same files work at the root too — all paths are relative.

## 4. Verify the deployment on a desktop browser

1. Open the Pages URL. The menu should appear and the game should start with **START MATCH**.
2. Open DevTools → **Application**:
   - **Manifest**: name "After Hours 3v3 — Street Football", 4 icons, installability shows no errors.
   - **Service Workers**: `sw.js` is *activated and running* with scope `https://<you>.github.io/<repository-name>/`.
   - **Cache Storage**: one cache named `after-hours-3v3-3.2.0-2026-12-18.2` (version + build).
   - **Network → Offline**, then reload: the game still boots and 1P vs CPU still plays.
3. Check `https://<you>.github.io/<repository-name>/version.json` shows the current `version` and `build`.
4. Press `F3` in-game: the STATE line shows the build.

## 5. Add to Home Screen (install as an app)

The first visit must be over **HTTPS** (GitHub Pages is) and you should play/load it once while online so the service worker can cache the game.

**Android (Chrome / Edge)**
1. Open the Pages URL in Chrome.
2. Tap the **⋮** menu (top-right) → **Add to Home screen** (on some versions: **Install app**).
3. Confirm the name **After Hours 3v3** and the football icon → **Install / Add**.
4. Launch it from the home screen / app drawer: it opens full-screen (standalone), landscape is recommended (a **ROTATE YOUR PHONE** hint appears in portrait).

**iPhone (Safari)**
1. Open the Pages URL in **Safari** (not Chrome/Instagram's in-app browser).
2. Tap the **Share** button (square with arrow) → **Add to Home Screen**.
3. Confirm the name and icon → **Add**.
4. Launch from the home screen: it opens standalone with the football icon.

Both phones need to be online the first time; after that the shell is cached for offline local play.

---

## 6. Two-phone test checklist

Use two real phones (or one phone + one computer for a first pass). Install/visit the **same latest build** on both (if the update banner shows, let it reload first). In the menu pick `MODE → ONLINE`; `INPUT` auto-selects **MOBILE** on phones.

### Checklist A — same Wi-Fi (the happy path)

| # | Phone A (host) | Phone B (guest) | Expected |
| --- | --- | --- | --- |
| 1 | Open the app (installed or in browser) → tap **ONLINE** → pick a pitch → tap **CREATE ROOM** | — | A shows a 5-character **ROOM CODE** (no `0/O/1/I/L`) and "Waiting for an opponent…" |
| 2 | — | Tap **ONLINE** → **JOIN ROOM** → type A's code → **JOIN** | Both go to the countdown, then **GO!** |
| 3 | | | A's badges: `P1` / `GUEST`; B's badges: `HOST` / `P2`; both show **PING nn ms** under the scoreboard and in the top chip |
| 4 | Drag the left joystick, tap SHOOT (hold), PASS, SKILL, TACKLE | Do the same | Each phone controls its own team at the single slower run speed (there is no sprint button); actions appear on both phones; charging a shot shows on both |
| 5 | Score a goal (or let B score) | | Goal banner/confetti on **both**; conceding side kicks off |
| 6 | Tap **II PAUSE** (or press Esc on desktop) | — | B sees **HOST PAUSED** and only **LEAVE MATCH**; A sees the host pause card |
| 7 | Tap **RESUME** | — | Both resume; B's card closes |
| 8 | — | Tap **II PAUSE** | B briefly shows **PAUSE REQUESTED**, A pauses automatically, B changes to **HOST PAUSED**; A resumes |
| 9 | Put phone A in the background / lock screen for ~10 s, then return and resume | Watch B's screen | B shows **HOST PAUSED** the whole time (no disconnect notice); resumes when A resumes |
| 10 | Let the 2:00 clock run out (or tap PAUSE → MAIN MENU on the guest) | | Full time → both see the end screen with `ONLINE 1v1 · HOST` / `GUEST` and ping |
| 11 | Tap **REMATCH** | — | A shows **WAITING FOR OPPONENT…**; B sees "HOST WANTS A REMATCH — hit REMATCH to accept"; match stays on the end screen |
| 12 | — | Tap **REMATCH** | New match starts on both: 0–0, 2:00, controls work again |
| 13 | While in a match, tap **II PAUSE → MAIN MENU**, or close the tab | | The other phone returns to the menu and shows **OPPONENT LEFT THE MATCH** or **HOST DISCONNECTED / HOST CLOSED THE ROOM** with a **BACK TO MENU** button |
| 14 | Back in the ONLINE menu, try a wrong code (e.g. `ZZZZZ`) on B | — | `ROOM NOT FOUND — no open room with code ZZZZZ.` |

### Checklist B — different networks (Wi-Fi vs cellular)

1. Put the phone *not* hosting on **mobile data only** (disable Wi-Fi, turn off any Wi-Fi calling assist). Keep the host on Wi-Fi (or also on a different network).
2. Repeat steps 1–4 of Checklist A.
3. **Expected:** on many home/mobile combinations this connects directly and shows a working ping (often 30–150 ms). Gameplay is host-authoritative, so the guest's inputs feel the round-trip time shown in the HUD.
4. **If it fails:** both sides show `CONNECTION TIMED OUT` (the host's screen keeps waiting and shows the error line; the guest returns to the join view with the message). That means no direct WebRTC route could be found — typical for symmetric NAT / carrier-grade NAT / restrictive mobile networks. **Add a TURN server:**
   - Get TURN credentials (your own `coturn`, or a hosted TURN provider).
   - Edit `src/config.js` → `net.peerOptions`:
     ```js
     peerOptions: {
       config: {
         iceServers: [
           { urls: 'stun:stun.l.google.com:19302' },
           { urls: 'turn:YOUR_TURN_HOST:3478', username: 'USER', credential: 'PASS' },
           { urls: 'turns:YOUR_TURN_HOST:5349', username: 'USER', credential: 'PASS' },
         ],
       },
     },
     ```
   - Bump the build and redeploy (section 7), then retry Checklist B.
5. **Record the result** (network pair, ping, direct success or TURN required) — that is the real confirmation of "finish a match from two different networks".

### Checklist C — wrong / full room, version mismatch, timeouts

| Test | Steps | Expected message |
| --- | --- | --- |
| Wrong code | Guest joins `ZZZZZ` | `ROOM NOT FOUND — no open room with code ZZZZZ.` |
| Invalid code | Type `ab0o1` and join | `INVALID CODE — enter the 5-character room code (no 0/O or 1/I/L).` |
| Full room | A hosts + B joins; phone C tries the same code | C gets `ROOM IS FULL — this room already has a host and a guest.`; A and B keep playing |
| Version mismatch | Leave one device on an old cached build (or temporarily edit `version.json` only), try to join | `VERSION MISMATCH — host (protocol v1, app 3.2.0, build …), yours (…). Both players need the same game version.` Host stays in the room |
| Timeout / disconnect | Turn off Wi-Fi on the guest mid-match, or close the host tab | Within ~6 s the other side returns to the menu with `CONNECTION LOST — no data from the host for 6 s.` / `OPPONENT DISCONNECTED …` (or `HOST CLOSED THE ROOM` on a clean close) |
| Offline | Turn on airplane mode, open the installed app | Menu, 1P vs CPU and 2P local still work from cache; ONLINE shows a network/timeout message |

### Checklist D — update behaviour on phones (two devices or phone + desktop)

1. Deploy a new build (section 7). Keep one phone on the **menu** and the other **mid-match**.
2. Within ~a few seconds (or when the app returns to the foreground), the menu phone shows **`UPDATING TO v… · build…`** and reloads into the new build by itself (`version.json` and the F3 STATE line show the new build).
3. The mid-match phone shows a **bottom banner `NEW VERSION AVAILABLE (…) · RELOAD`** and keeps playing without interruption. As soon as it returns to the main menu it reloads automatically; tapping **RELOAD** applies it immediately.
4. Reopening the app later never serves the old build: the service worker is network-first and deletes the previous cache (`caches` shows only the new `after-hours-3v3-<version>-<build>`).
5. Try to join across builds (old page → new host): rejected with **VERSION MISMATCH**.
6. Offline after updating: the app still opens from the new cache.

---

## 7. Shipping an update (click by click)

1. Edit the game.
2. Bump the build everywhere in one command:
   ```powershell
   npm run bump -- 3.2.0 2026-12-20.1
   ```
   (First argument = app version — change it for feature releases; second = unique build id — **must change on every deploy**. The script updates `package.json`, `version.json`, `src/config.js` and `sw.js` cache name together. Without npm: `node tools/bump-version.mjs 3.2.0 2026-12-20.1`.)
3. Run the tests: `npm test` (a sync check fails if any version file is out of step).
4. Commit and push:
   ```powershell
   git add -A
   git commit -m "Release build 2026-12-20.1"
   git push
   ```
5. Watch the repository's **Actions** tab: the `pages-build-deployment` workflow turns green (1–2 min).
6. Open `https://<you>.github.io/<repository-name>/version.json` — it should show the new build (GitHub Pages can take another minute to invalidate its CDN; version.json is fetched with `no-store`).
7. Verify on a phone that already had the old build open: it detects the update, reloads in the menu, and can join another updated device.

### How stale versions are prevented

- **Service worker (`sw.js`)**: same-origin requests are **network-first** with `fetch(..., { cache: 'no-cache' })` while online, so even with GitHub Pages' `max-age=600` HTTP cache the browser revalidates and gets new HTML/CSS/JS. The cache is only an offline fallback, and its name includes version + build; activation deletes old `after-hours-3v3-*` caches. The worker calls `skipWaiting()` and `clients.claim()`.
- **Update manager (`src/update.js`)**: registers `./sw.js` with `updateViaCache: 'none'`, checks `sw.js` on load and when the app regains focus, and polls `./version.json` (`cache: 'no-store'`, with a timestamp-free URL).
  - Menu + idle → banner **UPDATING TO …** and automatic reload after ~0.9 s.
  - In a match / hosting / typing a room code → banner **NEW VERSION AVAILABLE · RELOAD**, no forced interruption; auto-reloads once back at the menu, or immediately via **RELOAD**.
- **Online handshake**: hello/welcome carry protocol **and** app version **and** build id. A device on an old cached build can never play against a new one — it gets `VERSION MISMATCH` instead of desyncing.
- **Tests**: `npm test` asserts package.json, `version.json`, `CONFIG.net`, and `sw.js` agree, that the precache list covers every source file, and that all paths/URLs are relative.

### Troubleshooting

| Symptom | Fix |
| --- | --- |
| Pages URL shows 404 | Settings → Pages: branch `main`, folder `/ (root)`; open the URL with the exact repository name and trailing slash |
| Blank page / 404 for `src/main.js` | You are opening a copied `index.html` or a server that maps the app at a different path with absolute links — use the Pages URL as-is; all app paths are relative and tested under `/after-hours-3v3/` |
| No "Install app" on Android | Must be HTTPS, visit the site once online, then Chrome ⋮ → Add to Home screen / Install app (needs a few seconds after load for the service worker + manifest) |
| No "Add to Home Screen" on iPhone | Use Safari; Private Browsing tabs don't offer it |
| Online connect times out between networks | TURN server required — see Checklist B / `CONFIG.net.peerOptions` |
| `VERSION MISMATCH` | One device is on an old cached build: reload it / let the update banner apply, then retry |
| Update banner never goes away while in a match | Expected while playing; finish or leave the match (auto-applies in the menu) or tap **RELOAD** |
