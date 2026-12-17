# After Hours 3v3 — Street Football

**Play now:** <https://b-em0ne.github.io/after-hours-3v3/> · **Source:** <https://github.com/b-em0ne/after-hours-3v3>

A no-build, browser-playable **3v3 arcade street football** game (three outfield players + a goalkeeper per side) rendered as **2.5D pixel art** from an elevated side camera. Two fictional neighbourhood teams — **CORNER KINGS** (orange / cream / navy) and **NIGHT OWLS** (cyan / purple) — meet on a compact, fenced asphalt pitch across **two selectable backdrops**:

- **DUSK · AFTER HOURS** — the original floodlit night cage under a purple-and-orange dusk sky.
- **MORNING · STREET SUNRISE** — a bright sunrise match with a street road behind the fence (cars and bicycles rolling both ways), pastel storefronts, bunting flags, and a watching crowd that includes boombox-toting DJs vibing with floating music notes.

Everything is original and generated at runtime:

- **Simulation** runs in a real 3D logic world (`x` along the pitch, `y` depth, `z` height) at a fixed **120 Hz** with render interpolation.
- **Art** is pixel art pre-rendered in code to offscreen canvases (sprites, freestyle-skill frames, crowd, buildings, fence, floodlights, traffic, boombox speakers, pitch markings, goals), drawn on a **640×360 logical canvas** and upscaled **2×** to 1280×720 with nearest-neighbour scaling.
- **UI** is a pixel-arcade DOM overlay (scoreboard, timer, power meters, menus, F3 debug panel) on the same 1280×720 stage — with a selectable **DESKTOP / MOBILE** input mode where mobile adds an on-screen joystick and action buttons for touch play.
- **Online 1v1** — a third mode next to 1P vs CPU and 2P local — connects two browsers **peer-to-peer with PeerJS 1.5.5 (pinned) over WebRTC**, with no game server: create a room, share the 5-character code, and play a host-authoritative match with live ping.
- **Installable PWA / Add to Home Screen** — a web app manifest with maskable pixel-art icons, an iOS touch icon, a service worker for offline local play, and an update pipeline that keeps players off stale cached builds. Everything is served with relative URLs, so a project subpath such as `https://<user>.github.io/<repository-name>/` works unchanged.

No frameworks, no build step, no image or font assets, no runtime dependencies (PeerJS is vendored, pinned and only loaded for online play). Full deployment and two-phone test steps live in [`DEPLOYMENT.md`](DEPLOYMENT.md).

---

## Run it

Requires Node.js (for the tiny static server) and a modern browser with ES modules and Canvas 2D.

```bash
npm start                # runs: node tools/serve.mjs 8080
# then open http://localhost:8080
```

Or directly:

```bash
node tools/serve.mjs 8080      # port is optional, defaults to 8080 (or $PORT)
```

> Open the game over HTTP (`http://localhost:8080`), not by double-clicking `index.html` — browsers block ES module imports from `file://`. Any static file server pointed at the project root works; `tools/serve.mjs` is a zero-dependency one with the right MIME types.

Tested in current Chrome/Edge. The renderer needs only Canvas 2D `setTransform`/`drawImage`/`fillRect` and `ImageData`.

> **Online play needs internet access** to reach the public PeerJS signalling broker (`0.peerjs.com`); the match itself then runs directly between the two browsers over WebRTC. Local modes (CPU / 2P) are fully offline once the page has been loaded. `vendor/peerjs-1.5.5.min.js` is the only third-party file (PeerJS 1.5.5, MIT — see `vendor/peerjs-LICENSE.txt`).

**Deploying:** the repo is a ready-to-serve static site with no build step. Push it to GitHub, enable Pages (`main` / root), and open `https://<user>.github.io/<repository-name>/`; every URL (manifest, service worker, icons, `version.json`, modules, PeerJS) is relative, so the project-subpath hosting GitHub Pages uses works unchanged. Click-by-click instructions, Add-to-Home-Screen steps and the two-phone test checklist are in [`DEPLOYMENT.md`](DEPLOYMENT.md). The service worker needs a secure context (HTTPS or `localhost`/`127.0.0.1`); over plain `http://<lan-ip>` the game still runs, but without offline/A2HS/auto-update.

Helper scripts:

```bash
npm run icons                                   # regenerate icons/ from tools/make-icons.mjs (pure Node)
npm run bump -- 3.0.0 2026-12-20.1              # bump version/build in package.json, version.json, config.js, sw.js
```

---

## Controls

Both players share one keyboard. Every key is read by physical `KeyboardEvent.code`, so layouts and simultaneous multi-key input work. In **online 1v1** the host plays Player 1 (CORNER KINGS, `WASD` + `F`/`G`/`H`/`Space`/`L-Shift`) and the guest plays Player 2 (NIGHT OWLS, arrows + `K`/`L`/`J`/`R-Ctrl`/`R-Shift`); in mobile input mode the touch pad controls whichever side is local to that device.

| Action | Player 1 — CORNER KINGS | Player 2 — NIGHT OWLS |
| --- | --- | --- |
| Move (8-way) | `W` `A` `S` `D` | `↑` `←` `↓` `→` |
| Shoot (hold to charge, release to strike) | `F` | `K` |
| Pass / switch player | `G` | `L` |
| Slide tackle | `H` | `J` |
| **Skill move** (freestyle trick) | `Space` | `Right Ctrl` |

There is **no sprint** and no stamina bar anymore: everyone moves at one slower, readable speed (200 world units/s ≈ 125 logical px/s); the freestyle Skill burst (≈ +17% for 0.42 s) is the only extra gear.

**Aiming:** shots and passes go in the direction you are holding while charging / before pressing pass. While charging `F`/`K` you move slower, a dotted aim guide and a charge bar appear in-world, and your power meter lights up. Tapping shoot gives a light pass-like strike; holding builds up to a full-power rocket.

**Skill move (freestyle):** there is **no jumping** in this game — the old jump button is now a purely stylish, useful freestyle skill with **basic tricks and three combo tricks**. Every trick uses its own pre-rendered animation frames (6 tricks × 4 frames = 24 frames per facing direction), a dust ring and a shower of gold sparkles.

- **Plain Skill press** cycles the basic tricks: **stepover → spin → heel/toe flick**. Each is a 0.42 s move with a 0.62 s cooldown, a burst of pace (about +17% over running, still slower than sprinting) and a quicker, further-ahead dribble touch when the ball is at your feet. If you are not holding a direction, the player glides along the skill direction so even a standing press carries some momentum. It cannot be started while charging a shot, and the feet never leave the pitch.
- **Combo tricks** — tap two directions quickly, then press your Skill button (all within about 0.65 s between the taps and 0.62 s from the last tap to Skill):

  | Combo (either player) | Trick | What happens |
  | --- | --- | --- |
  | `←` → `→` → Skill | **RAINBOW!** | Scoops the ball up and over in a rainbow arc in the direction of the second tap; the ball becomes loose so you (or a defender) can chase it down. |
  | `→` → `←` → Skill | **ELASTICO!** | Snakebite burst the other way with a whipped, close-controlled touch and a bigger speed surge (+32%). |
  | `↑` → `↓` → Skill (or `↓` → `↑` → Skill) | **HOCUS POCUS!** | Wraps a foot around the ball and flicks it onward along the second tap's direction with a little hop. |

  Combo tricks call out their name in-world, spark harder, get a bigger crowd reaction, work with or without the ball (the ball effects apply when it is at your feet), and leave the plain stepover/spin/flick cycle untouched. P1 uses `A`/`D`/`W`/`S` + `Space`; P2 uses the arrow keys + `Right Ctrl`.

**Menu / system keys**

| Key | Where | Effect |
| --- | --- | --- |
| `↑` `↓` (or `W` `S`) | Main menu | Select Mode / CPU level / Pitch / Input row |
| `←` `→` (or `A` `D`) | Main menu | Change mode, difficulty, backdrop (live preview) or input mode |
| `Enter` / `Space` | Menu, pause, end screen | Start / resume / play again |
| `Esc` | In a match | Pause / resume |
| `Esc` | End screen | Back to main menu |
| `F3` | Anywhere | Toggle the debug / performance overlay |

Mouse clicks work on every menu button too. Switching tabs auto-pauses a running match; losing window focus releases keys and cancels a charge so nobody runs off on their own.

**Pass / switch (`G` / `L`)**

- If you have the ball near your feet: pass to the best teammate in your held direction (open, forward, lane-aware scoring) and control jumps to the receiver. With no direction held, the best forward option is picked.
- If you are the goalkeeper holding the ball: throw it out with a lofted pass to the teammate you aim at (or the best outlet).
- Otherwise: manually cycle through your three outfield players. Auto-switching also picks the teammate nearest the ball, the receiver of a pass in flight, or your goalkeeper when they collect the ball; manual switching locks auto-switch for about a second.
- The default pass picker **never** passes to your own goalkeeper; only a human deliberately aiming back at the keeper can do that.

Other in-match indicators:

- An arrow marker with `P1` / `P2` follows the player you control.
- Edge arrows with role labels (`DEF`, `MID`, `FWD`) point to off-screen outfield teammates; arrows sharing an edge are stacked apart so their labels never overlap.
- The top HUD shows team names, score, timer and the controlled player's role (plus an "ONE SPEED · NO SPRINT" tag on desktop); bottom corners show each side's charge/power meter and a contextual hint.

### Mobile touch controls

The main menu's **INPUT** row switches between **DESKTOP** (keyboard) and **MOBILE** (on-screen touch pad). On phones/tablets with a coarse pointer (or a small touch screen) **MOBILE** is pre-selected automatically; on desktop it defaults to **DESKTOP**. Either can be picked anywhere — you can preview or play the touch layout in a desktop browser with a mouse, and the choice is remembered across restarts.

In mobile mode a touch gamepad overlays the bottom of the stage during play (hidden in menus, pause and end screens):

| Touch control | Position | Action |
| --- | --- | --- |
| **Joystick** | left thumb zone | Floating analog stick: touching anywhere in the zone drops the ring under your thumb; drag to move (8-way, normalized with a small deadzone) — also aims shots and passes, and quick flicks build skill combos. Recentres on release. |
| **SHOOT** | bottom-right (largest) | Hold to charge, release to strike — identical to `F`. |
| **PASS** | bottom, left of SHOOT | Pass to the teammate you face / switch player — identical to `G`. |
| **SKILL** | above SHOOT | Plain trick, or combos via quick joystick flicks: ←→, →←, ↑↓ then SKILL (`RAINBOW!`, `ELASTICO!`, `HOCUS POCUS!`). |
| **TACKLE** | left of SKILL | Slide tackle — identical to `H`. |
| **II PAUSE** | top-left | Pauses the match; the mobile pause card has large tap targets for RESUME / RESTART / MAIN MENU. |

- The touch pad always drives **Player 1 — CORNER KINGS** (team 0) and is combined with the keyboard, so in 2P mode Player 2 can keep using the arrow keys + `K`/`L`/`J`/`R-Ctrl`/`R-Shift` on a shared device with a keyboard.
- In mobile mode the DOM UI switches to a `mobile-mode` theme: the power meters and the desktop controls card are hidden, the scoreboard and menu/pause/end typography and buttons are enlarged for thumb-sized targets, and the pause screen shows the touch-pad help instead of the keyboard table.
- In portrait on a phone (narrow, tall viewport) a **ROTATE YOUR PHONE** overlay asks you to turn the device to landscape, where the 16:9 stage is much larger.
- All pointer input uses Pointer Events with pointer capture, so the joystick and several buttons can be held at once with multiple fingers.

---

## Modes, rules & flow

- **1 PLAYER vs CPU** — you control CORNER KINGS, the AI controls NIGHT OWLS. Three CPU levels: `EASY`, `MEDIUM`, `HARD`.
- **2 PLAYERS local** — both teams are human; AI only runs the teammates you are not controlling and the goalkeepers.
- **Match length:** 2:00. Kickoff starts with a short countdown and a `GO!` flash; after a goal the conceding team kicks off again.
- **Draws:** if the score is level when the clock hits zero, the match goes to **golden goal** — the clock counts up, a banner announces "GOLDEN GOAL — NEXT GOAL WINS", and the next goal ends the game after the celebration.
- **Street cage:** there are no throw-ins, corners or offsides. The ball rebounds off the side boards and end fences, and is caught by the net, posts or crossbar when it reaches a goal.
- **Compact pitch, wide goals:** the pitch is **1280 long × 900 wide** world units. Length stays 2/3 of the old 1920 (**1.25 screens** of playable pitch) while the touchline-to-touchline width was widened **up and down the screen from 760 to 900** (+18%); the pitch band itself is taller too (far touchline moved up from logical y 132 to 118 while the near line stays at 352). The goal mouth grew with the field to a generous **400 world units wide (104 logical px on screen, was 280 / 81 px)** — +23% wider on screen — and the goal area (235) and penalty box (305 half-width) were widened to match. AI formation/kickoff y-offsets were scaled with the 900 width, and shooting/passing ranges were retuned for the short, wide pitch so the CPU still attacks from range instead of getting swept up by the keeper.
- **Smaller street ball:** the ball is a smaller street football now — physical radius **8** world units (was 12) and a pre-rendered **10×10** logical-pixel sprite (was 14×14, with a matching smaller shadow), so it sits better against the players and the goal.
- **Two selectable pitches:** the main menu's **PITCH** row switches between **DUSK · AFTER HOURS** (floodlit city cage) and **MORNING · STREET SUNRISE** (sunrise street pitch with a road of moving cars and bicycles behind the fence, pastel storefronts, bunting, and boombox DJs in the crowd). The choice previews live behind the menu (the time-of-day kicker/tagline changes with it) and is kept by restarts; rules and physics are identical on both.
- **Desktop or mobile input:** the **INPUT** row switches between the keyboard scheme above and the touch gamepad (left joystick, right action buttons and pause). Touch devices pick mobile automatically; see *Mobile touch controls* above. Rules, physics, AI and both game modes are identical in both input modes.
- **Slower, weightier pace — no sprint:** everyone moves at a single **200 world units/s (≈125 logical px/s on screen, was 280)** with calmer acceleration/deceleration (2300/3200), and the sprint key/touch button, stamina bar and stamina drain are gone. Shots (430–930 world/s), passes (360–760 world/s), slides (490) and goalkeepers (112 move / 250 dive) were calmed too, so the whole match reads slower while skills (+17–32%) stay the only burst of pace.
- **Bigger, more detailed characters:** player sprites grew from 28×44 to **40×60** logical px (slide/dive frames from 44×30 to **60×40**). The new native pixel art adds shaded two-tone skin, eyes with whites/pupils and brows, five hair styles with glossy highlights, collars, kit patterns (Kings sash/vertical stripe, Owls chest hoops, GK zig-zag), **jersey numbers** (4, 8, 12, 1), shorts stripes, sleeve cuffs/armbands, sock bands, boots with soles and accent stripes, and chunky keeper gloves. Control markers, stun stars, save sparks, shadows and pop-ups were shifted/enlarged to match.
- **Goal celebration run + camera:** when a goal goes in, the three scoring outfielders sprint (celebrate speed ×1.35) to the wire fence along the far touchline, stopping at spread spots by the fence before throwing their arms up (`celebrate` emote); the scoring keeper celebrates from the goal and the conceding team stands dejected. During the celebration the camera pans toward the group and **zooms in to 1.28×** with a 30 px upward shift, resetting cleanly at the kickoff countdown. The giant goal banner also fades a little sooner so the fence celebration is visible.
- **Team shape:** each team fields a `GK`, `DEF`, `MID` and `FWD`. Teammates hold a shifting formation, make attacking runs, offer passing outlets and chase/press when defending.
- **Goalkeepers:** keepers track the ball, narrow the angle and catch low balls that come within their standing reach (9 logical px). Anything heading for the mouth wider than the comfortable body zone triggers a **diving save**: the keeper launches a sideways dive whose speed is chosen so the dive stops on the predicted crossing point instead of flying past it, and holds anything caught in the dive's larger reach (18 logical px, 0.38 s dive). Straight shots at the keeper's body are caught standing; wide shots get the full horizontal dive animation. While a keeper holds the ball, opponents are pushed out of the crease. After a short hold (AI: 0.85 s, human keeper: 1.6 s emergency punt) or immediately on pass input, the keeper distributes with a lofted throw.
- **Tackling:** a slide tackle slides you forward for a moment, knocks a standing opponent down for about half a second (they can't move or shoot, and they are briefly lifted off their feet) and can poke the ball loose. There is a cooldown. (Since nobody jumps, there is no mid-air dodge — beat defenders with timing, skill bursts and passing instead.)
- **Scoring & attribution:** the goal is credited to the last player to make a *meaningful* touch (shot, pass, dribble, tackle poke, block). Own goals count for the other team but not as a player's goal; a goal within 6 s of a completed pass credits an assist.
- **In-world pop-ups:** `TACKLE!` after a slide tackle, `GREAT PASS!` after three completed passes in a row, `SAVE!` / `WHAT A SAVE!` after keeper saves, and `COOL!` (long-range or high-power shot) or `GREAT!` after goals. The crowd gets louder and jumps up as excitement rises (including for flashy skill moves).

### Install as an app (Add to Home Screen), offline & updates

- **Manifest (`manifest.webmanifest`):** `name`, `short_name` ("After Hours 3v3"), `display: standalone`, `orientation: any`, theme/background colours, and relative `id` / `start_url` / `scope` (`./`) so it installs correctly under `/<repository-name>/`. Icons: `any` 192/512 px, `maskable` 192/512 px (full-bleed art inside the safe zone) and a 180 px opaque `apple-touch-icon`, all generated as pixel art by `tools/make-icons.mjs` (pure Node, no dependencies) into `icons/`. `index.html` also carries `theme-color`, `apple-mobile-web-app-*` meta tags and PNG favicons.
- **Android (Chrome/Edge):** open the HTTPS URL → ⋮ → **Add to Home screen / Install app**. **iPhone (Safari):** Share → **Add to Home Screen**. The game then launches full-screen from the home screen; in portrait it shows the **ROTATE YOUR PHONE** hint.
- **Offline:** `sw.js` precaches the whole shell (HTML, CSS, manifest, version.json, PeerJS, every module, icons) in a versioned cache and serves network-first while online, falling back to the cache when offline. 1P vs CPU and 2P local work offline; online play of course needs the network.
- **Updates never leave players on an old cached build:**
  - The cache name embeds version + build (`after-hours-3v3-<version>-<build>`); activation deletes all older caches. The worker calls `skipWaiting()` + `clients.claim()`.
  - While online, every same-origin GET is **network-first with `cache: 'no-cache'`** (revalidates with the server; defeats GitHub Pages' `max-age=600` HTTP cache) — the cache is only an offline fallback. Precaching on install uses `cache: 'reload'`.
  - `src/update.js` registers `./sw.js` with `updateViaCache: 'none'`, listens for new workers / `controllerchange`, and polls `./version.json` (`cache: 'no-store'`) on startup, on focus/visibility and every 5 minutes. When a newer build exists it shows a banner: in the menu (idle) it auto-reloads after ~0.9 s; during a match it shows `NEW VERSION AVAILABLE … RELOAD` without interrupting play and auto-applies once back at the menu (or immediately if **RELOAD** is tapped).
  - The online handshake compares **protocol + app version + build id**, so an old cached client trying to join a new host is rejected with `VERSION MISMATCH` (both builds listed) instead of desyncing.
  - Releasing: `npm run bump -- <version> <build>`, `npm test`, commit, push. Tests fail if `package.json`, `version.json`, `CONFIG.net`, and `sw.js` ever disagree, or if the precache list misses a source file.

### CPU difficulty is only reaction time + accuracy

CPU players and human players use the **same** `Player` controller, the same max speeds, the same charge and skill mechanics, the same dive logic (reaction-gated) and the same shared decision rules (shot range, pass ranges, pressure radius, tackle range, formation limits, etc.). A difficulty profile changes three things only:

| Level | Reaction time | Shot aim error | Pass error |
| --- | --- | --- | --- |
| `EASY` | 340 ms | ±0.20 rad | ±0.10 rad |
| `MEDIUM` | 180 ms | ±0.095 rad | ±0.055 rad |
| `HARD` | 75 ms | ±0.035 rad | ±0.025 rad |
| Teammate AI | 180 ms | 0 | 0 |

There is no hidden speed or dive-reach bonus (and no sprint for anyone). AI shot plans hold the same shoot input for the same charge time a human would and use the intent aim override; AI carriers keep running along their shooting lane while winding up so they aren't sitting ducks.

---

## Online 1v1 (PeerJS / WebRTC, no game server)

The main menu's **MODE** row now has a third option: **ONLINE — 1v1 · P2P**.

1. **Host:** choose your pitch, input and `ONLINE`, then hit **CREATE ROOM** (mouse, tap or `Enter`). A **5-character room code** appears — drawn from an alphabet with no look-alike characters (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`: no `0`/`O`, no `1`/`I`/`L`). Share it with your opponent.
2. **Guest:** pick `ONLINE` → **JOIN ROOM**, type the code and hit **JOIN** (`Enter` works too).
3. The guest joins, both handshakes complete, and the match starts on the **host's pitch** — both sides play CORNER KINGS (host) vs NIGHT OWLS (guest). Each device uses its own menu input choice: desktop keyboard or mobile touch pad. On the guest, the scoreboard badges swap to `HOST` / `P2`, and the guest's touch pad or arrow keys drive NIGHT OWLS.

**What happens on the wire**

- **PeerJS 1.5.5 is pinned and vendored** (`vendor/peerjs-1.5.5.min.js`, MIT) and loaded by `index.html`. The PeerJS public broker is used **only for signalling/room discovery** (peer id = `ah3v3-` + room code); all match data flows over a direct, reliable, ordered WebRTC data channel (`serialization: 'json'`). There is no game server.
- **Host-authoritative:** only the host runs `MatchEngine` at the fixed 120 Hz. The guest never steps physics (`fixedUpdate` is not called on the guest — verified by tests); its engine object is just a display/UI replica fed from snapshots.
- **Guest → host inputs:** the guest streams its raw actions (analog move, shoot, skill/tackle/pass edges; the legacy `sprintHeld` field is kept in the packet shape but is always off now that sprint is removed) at up to **60 packets/s**. Edge presses bypass the rate cap. The host merges them into team 1 with the same `mergeRaw` contract the keyboard uses. If packets stop for `inputTimeout = 0.25 s`, held inputs are zeroed so a backgrounded guest can't leave a player running.
- **Host → guest snapshots:** the host broadcasts a compact snapshot **25 times per second** (20–30 required; paused: 5/s) with a monotonically increasing **sequence number**, covering state, score, clock, golden goal, countdown/celebration timers, camera, controlled players, all 8 players (position, z, facing, state/timers, skill/kick anims, charge, stamina, stats), ball (position/rotation/velocities/trail/holder), goal info and queued FX descriptors.
- **Stale snapshots are ignored:** any snapshot with `seq <= lastSnapshotSeq` (or from an older match serial) is dropped before touching the replica.
- **Interpolation:** the guest buffers the last snapshots and renders the state at `now − interpDelay` (75 ms, ≈1.9 snapshot intervals), blending position/rotation/camera/time between the two snapshots that bracket that moment — so 25 Hz snapshots render as smooth motion.
- **FX relay:** the host's `Effects` pool is wrapped (`tapFx`) so dust, sparks, confetti, pop-ups (`RAINBOW!`, `GOAL` popups, `TACKLE!`…) and screen shake ride along as tiny descriptors in the next snapshot and are replayed on the guest's own particle pool.
- **Version check on connect:** the guest's `hello` carries the wire protocol version (`CONFIG.net.protocol = 1`), app version (`3.2.0`) and release build (`CONFIG.net.build`); the host rejects any mismatch with `{t:'reject', reason:'version'}` (listing both builds) and stays in its room waiting for a compatible guest. The guest also validates the host's `welcome`. A device stuck on an old cached build therefore can never mix with a new one.
- **Room-code collisions:** if PeerJS reports `unavailable-id` while opening the host peer, the game allocates a fresh code and retries (up to 6 code attempts, every attempt a distinct code) before showing an error.
- **Ping:** both sides exchange `ping`/`pong` every second and show the smoothed RTT in the HUD (`ONLINE 1v1 · HOST / P1 · PING 12 ms`), in a ping chip under the scoreboard (visible on desktop **and** mobile mode) and in the F3 debug panel (`NET` line) and end-screen stat.
- **Pause, gracefully:** the **host is the only side that can pause/resume**. Host `Esc` / touch pause pauses the simulation and broadcasts an immediate `paused` snapshot; the guest shows a **HOST PAUSED** card with only **LEAVE MATCH** (it cannot resume). The guest can request a pause (`Esc` / touch pause) — its card first shows **PAUSE REQUESTED**, the host auto-pauses and the guest card switches to HOST PAUSED. While host-paused the guest suspends its snapshot timeout, so **a host who backgrounds the app (rAF/snapshots stop) pauses the game for both without disconnecting anyone**; when the host returns and resumes, the guest's interpolation buffer restarts cleanly.
- **Rematch needs both players:** on the end screen each side presses **REMATCH**. A single request shows `WAITING FOR OPPONENT…` and tells the other side that a rematch was requested; only when both flags are set does the host start a new match (new match serial, reset score/clock/rematch flags, FX cleared on both).
- **Clear messages** (menu panel error line and/or a centred dialog): `INVALID CODE`, `ROOM NOT FOUND`, `ROOM IS FULL`, `VERSION MISMATCH` (both versions spelled out), `CONNECTION TIMED OUT` (connect / handshake, with the room code), `OPPONENT LEFT THE MATCH`, `HOST CLOSED THE ROOM`, `HOST DISCONNECTED`, `OPPONENT DISCONNECTED`, `CONNECTION LOST — no data from the host for N s` / `OPPONENT DISCONNECTED — no data from the opponent for N s`, and network/broker errors. After a disconnect mid-match both sides return to the menu in ONLINE mode with the message shown.

### Online limits & things to know

- **Some networks need a TURN server.** PeerJS's public broker only introduces the two peers; WebRTC then tries to connect directly. On symmetric NATs, strict corporate/university firewalls or many **mobile carrier networks (CGNAT / UDP blocked)**, a direct route cannot be found and the connection will time out. There is no bundled TURN server. To support those networks, put your own TURN credentials in `CONFIG.net.peerOptions` (`src/config.js`):
  ```js
  net: {
    // …
    peerOptions: {
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'turn:your-turn.example.com:3478', username: 'user', credential: 'secret' },
        ],
      },
    },
  }
  ```
  `peerOptions` is passed straight to `new Peer(id, options)`.
- **Host backgrounds the app → game pauses.** The existing tab-visibility handler pauses the host; the pause flag reaches the guest and both freeze until the host returns and resumes. If the host closes the tab instead, the guest gets `HOST DISCONNECTED` / `HOST CLOSED THE ROOM`.
- **No reconnection into a running match:** if the data channel drops mid-match (timeout, network switch), the match is abandoned with a message; start a new room to play again.
- **Public broker is best-effort:** room creation needs `0.peerjs.com` to be reachable; transient broker hiccups do not kill an established data channel.
- **Host upstream:** snapshots are roughly 2 KB at 25 Hz (~50–60 KB/s upstream from the host) plus pings; gameplay is host-authoritative by design (no client-side prediction or rollback), so the guest's inputs feel the round-trip time (typically fine on home broadband; see ping in the HUD).
- **What was actually verified:** two separate headless Chrome browser contexts on this machine (and a desktop host + phone-emulated mobile guest) connected through the **real PeerJS cloud broker** and the real WebRTC data channel, and completed the full flow (create/join, wrong code, version mismatch, full room, 25 snapshots/s, movement, shooting, skills/combos, tackling, pause/resume, backgrounded host, goal, full time, rematch, disconnect/timeout). **A test between two physically different networks/devices was not possible from this single-machine environment** — direct loopback/LAN ICE candidates were used — so cross-NAT/TURN behaviour is untested here and is the one check to repeat on real devices (followed by adding TURN credentials above if the direct route fails).

---

## Technical overview

### Two layers: simulation + browser shell

| File | Responsibility |
| --- | --- |
| `src/config.js` | Single source of every tuning value: projection, pitch, ball, player, skill (basic tricks + three combo tricks & timing windows), passing, match, AI difficulty/decisions, FX, team/crowd themes, the selectable map metadata (`theme.maps`), the touch gamepad layout (`touch`) and online/version settings (`net`: pinned PeerJS version, protocol/app version/build, room-code alphabet, snapshot/input rates, timeouts, `peerOptions`). |
| `src/math.js` | Projection helpers (`projectX`, `projectGroundY`, `projectLift`, `groundDistScreen`, `dirToScreen`), 8-way compass facing, spring step. |
| `src/ball.js` | Ball state (`x, y, z`, velocities, possession metadata, rotation) and the pooled shot-trail ring buffer. |
| `src/effects.js` | Pooled ground dust, sparks, screen-space confetti, world-anchored pop-ups and screen shake. |
| `src/player.js` | One actor controller for all 8 players: 8-dir single-speed movement (no sprint; `intent.sprintHeld` ignored, stamina pinned at max), goal-celebration fence run (`intent.celebrateRun`), freestyle skills (plain cycle + combo detection via quick direction taps, no jump), slide, dive, stun, charging/aiming, `executeShot`, pass animation hook. |
| `src/physics.js` | Ball physics (gravity, drag, bounce, roll, side boards, end fences, nets, posts, crossbar), goal detection, player contacts/separation, slide hits, crease protection, keeper catches, shot blocks and close-control dribbling (with an extra-quick touch during skills). |
| `src/ai.js` | `TeamAI`: drives the CPU team and every non-human player (AI teammates, AI keepers). Reaction-gated formation/chase targets, carrier pass/shoot evaluation, keeper tracking/diving (aimed launch speed)/distribution. |
| `src/engine.js` | **Pure simulation core** (`MatchEngine`, no DOM): state machine (`menu → countdown → play → celebrate → ended`), modes `cpu` / `2p` / `online`, input merging, auto/manual control switching, pass target selection and pass execution, goal/golden-goal flow, camera spring, event callbacks and FX/pop-up triggers. |
| `src/sprites.js` | Procedural pixel art: `SpriteBank` (pre-rendered offscreen canvases for every player, **24 skill frames per direction** = 6 tricks × 4, crowd member, 10×10 ball frames, marker, arrow, shadow and star) and a 5×7 bitmap font. |
| `src/render.js` | `Renderer`: pre-renders **both map themes** (dusk and morning) and their parallax layers, road/traffic, boombox DJ sprites and note glyphs, animates the crowd + vehicles + speakers, depth-sorts actors, draws shadows, trails, aim guides, markers, edge arrows, particles, confetti and pop-ups. |
| `src/input.js` | Keyboard state with held/pressed/released sets, physical key codes for both players, per-frame edge clearing, blur handling, and ignoring key events while typing in form fields (room-code input). Emits `skillDown` (P1 Space / P2 Right Ctrl). |
| `src/touch.js` | `TouchControls`: mobile touch gamepad built on Pointer Events (touch + mouse). A floating analog joystick (deadzone, clamped knob, recentres on release) on the left, and `SHOOT` (hold/release), `PASS`, `SKILL`, `TACKLE` buttons on the right (the old SPRINT toggle was removed with sprint). Emits the same raw-action shape as `Input` for the local player (P1 locally/hosting, P2 when guesting online). |
| `src/net.js` | **Online 1v1** (DOM-free, unit-testable): room-code generation/normalisation/validation (5 chars, no look-alikes), `buildSnapshot` / `applySnapshot` (compact state serialisation + prev/cur interpolation pairs), `tapFx` / `replayFx` FX relay, and `OnlineSession` — the PeerJS transport + protocol state machine (host/guest handshake, version check, full-room rejection, code-collision retry, rejection/timeout/disconnect messages, input packets, snapshot relay, ping/pong, pause requests, two-sided rematch, leave/bye). |
| `src/ui.js` | DOM HUD, main menu (mode / difficulty / **pitch** / **input** rows with live backdrop preview and map-specific tagline, plus the **online panel**: create/join/code/waiting/error views), online-aware pause and end cards (host/guest messaging, rematch state), disconnect dialog, countdown/goal/golden banners, touch-device auto-detection and the `mobile-mode` theme classes, and the F3 debug panel (including an online `NET` line). |
| `src/game.js` | Browser wrapper: fixed 120 Hz accumulator, interpolation alpha, per-frame input merging (keyboard + touch pad in mobile mode), online glue (host runs the sim and sends snapshots; guest streams inputs and renders interpolated snapshots; pause/rematch/disconnect hooks), pause/menu/end key handling, timing stats. |
| `src/update.js` | Service-worker registration (`./sw.js`, scope `./`, `updateViaCache: 'none'`) and update manager: detects new workers / `controllerchange`, polls `./version.json` with `no-store`, shows the update banner, auto-reloads in the idle menu and never force-reloads mid-match (banner + RELOAD, auto-applies on return to menu). Exposes `window.__updates`. |
| `src/main.js` | Bootstraps `Game` + `UI` + `initUpdates`, wires tab-visibility pausing (which also pauses an online match for both sides), exposes `window.__game`, `window.__engine`, `window.__ui`, `window.__net`, `window.__updates`. |
| `sw.js` | Service worker: versioned cache (`after-hours-3v3-<version>-<build>`), complete-shell precache with `cache: 'reload'`, `skipWaiting()` + `clients.claim()`, old-cache cleanup, scope-relative URLs (subpath-safe), network-first `cache: 'no-cache'` fetch handler with offline fallback, cross-origin (PeerJS/WebRTC) bypass, `GET_META`/`SKIP_WAITING` messages. |
| `manifest.webmanifest`, `version.json`, `icons/*` | Web app manifest (relative `id`/`start_url`/`scope`, standalone, any + maskable icons), release version/build file used by the update check, and generated pixel-art PNG icons (192/512, maskable 192/512, Apple 180, favicon 32). |
| `vendor/peerjs-1.5.5.min.js`, `vendor/peerjs-LICENSE.txt` | Pinned PeerJS 1.5.5 browser build (MIT) — signalling/WebRTC wrapper for online play. |
| `index.html`, `styles.css` | Stage, canvas and pixel-arcade DOM UI (online panel, ping chip, online pause/end notes, disconnect dialog, update banner, PWA meta/manifest/icon links). |
| `tools/make-icons.mjs`, `tools/bump-version.mjs` | Dependency-free PNG icon generator (64×64 pixel art → all icon sizes) and release version/build bumper that keeps package.json, version.json, config.js and sw.js in sync. |
| `tests/headless.mjs`, `tests/sim.test.mjs` | Node test driver and the test suite (simulation + online protocol tests, see below). |

Because `MatchEngine` and everything below it is DOM-free, the entire game can be simulated tick-by-tick in Node.

### 3D world, elevated side camera

The camera is **elevated side-on**, not isometric: touchlines stay horizontal, the goals sit at the left and right edges, and depth runs down the screen.

```
logical screen x = (worldX - camX) * scaleX        scaleX = 0.625
logical screen y = farY + worldY * scaleY - worldZ * heightScale
                   farY = 118, scaleY = 234/900 = 0.26, heightScale = 0.42
```

- Pitch: **1280 long × 900 wide** world units — length stays 2/3 of the earlier 1920 (**1.25 screens** of playable length: `1280 / 1024`; 640 logical px / 0.625 = 1024 world units visible at once) while the width (world y, up/down the screen) grew from 760 to 900. The ground band is taller too: far touchline at logical y 118 (was 132), near touchline at 352 → 234 logical px of depth. Backdrop art (authored 132 px tall) is squashed vertically by `bgScale = groundY0 / 132`, and the 228-row ground layer is stretched to `H − groundY0 = 242` px while its internal markings use an art-space scale `SY * groundArtH / groundH` so lines still line up with `_screenGroundY(worldY)`. Kickoff shape: GK 38, DEF 212, MID 392, FWD 44/117 from the centre spot (the old 1920 offsets ×2/3; keeper stays on its line), y spread: DEF/GK on `goalCenterY`, MID ±135 world y, FWD ±34.
- Goals: **400-wide mouth** (`goalHalfWidth = 200`, spans world y 250…650 = **104 logical px on screen**, was 280 / 81 px), 140 high, 70 deep, at `goalCenterY = 450`. Penalty box: 250 deep / ±305 wide; goal area: 100 deep / ±235 wide; centre circle radius 155; penalty spots 180 from each line (all fit inside the 1280×900 pitch without overlapping). Ball radius: 8 world units. The goal sprite canvas height is computed from `goalHalfWidth * 2 * SY` so wider goals never clip.
- AI on the short, wide pitch: formation x-ranges and attacking/defending push-drop offsets are ×2/3 (`defMin 123 … fwdMax 1033`, push 20/50/80, drop 40/43/23); depth offsets grew with the 900 width (`fwdYOffset 109`, `midYSwitch 160`, clamp margins 115/108); hard-coded attacking-run/defensive-drop offsets in `ai.js` and `gkMaxRushX` (80) were scaled too; `passMaxDistance` is 177 logical px; and shooting/passing decision ranges were retuned (`shotRange 190`, `longShotRange 230`, `closeShotRange 100`, `chargePerLogical 0.0028`) after a plain 2/3 shot range made the CPU over-pass near the box and get swept up by the keeper. Local radii (pressure 32, spacing 62, tackle/lane/keeper reach) are unchanged.
- Camera range: `-70 … 326` (the nets at both ends are fully visible at the limits; camera travel is 396 world units = 247.5 logical px). Kickoff camera is `128`; menu camera is `120`. During a goal celebration the camera pans toward the celebrating outfielders at the fence, eases to `camZoom = 1.28` and shifts down by `camPanY = 30` logical px, snapping back to zoom 1 at the next kickoff. Both values ride in snapshots (`zm`, `py`) for online guests.
- Following: the camera chases `ball.x + look-ahead - 512`, where look-ahead = `clamp(vx * 0.24 s, ±150)`, using a damped spring (stiffness 13, damping 7.6). At kickoff/menu it snaps to its target.
- Ground is drawn from logical `y = 118` (far touchline) to `360`; the fence, animated crowd, buildings, skyline and sky (authored in a 132-px band, squashed by `bgScale = 118/132`) fill the band above with layered parallax. The 228-row ground layer is stretched to 242 px on draw; its floodlight pools, puddles, manhole, drain and foreground barrier strips are positioned proportionally to the pitch length, and background layers are sized from the actual camera travel, so pitch re-renders cleanly at any length/width. During a goal celebration the whole scene is zoomed/panned with a canvas transform around the screen centre (`camZoom`, `camPanY`).
- **Screen-isotropic movement:** input is a vector in screen space; after normalising, world velocities are `vx = dirX * speed`, `vy = dirY * speed * depthFactor` where `depthFactor = scaleX / scaleY ≈ 2.159`. Collisions, control radius, tackle reach, shot/pass aim, keeper dive distances and AI distances are all measured in projected logical-pixel space, so a step up the screen and a step across the screen cover the same number of pixels. Height (`z`) affects the ball, keepers and slide-stumble knock-ups — normal player movement always stays on the ground.

### Rendering pipeline

- **Backing store:** `<canvas width="1280" height="720">`; every frame starts with `ctx.setTransform(2, 0, 0, 2, 0, 0)` so all game drawing happens in 640×360 logical pixels with `imageSmoothingEnabled = false`. CSS sets `image-rendering: pixelated`; the DOM UI is a separate 1280×720 layer scaled with a CSS transform.
- **Two pre-rendered map themes:** the constructor builds both `dusk` and `morning` layer sets once and `render()` picks the one matching `engine.map`.
  - **Dusk:** dithered dusk sky with stars/moon/clouds/power lines, skyline, brick buildings with windows, signs, roof water tanks, AC units and posters, chain-link fence with floodlight towers (placed relative to the barrier layer), painted barrier wall with boards, full pitch layer (asphalt with pooled floodlight gradients, chalk markings, penalty boxes, arcs, "AFTER HOURS / STREET 3V3" emblem, cracks, puddles, manhole, paint specks, foreground ticker strip) and left/right goal sprites.
  - **Morning:** blue-to-peach sunrise gradient with a rising sun, rays, birds and pastel clouds; lighter skyline; short pastel storefronts with day-lit windows and morning signs (`CAFE`, `BAKERY`, `SMOOTHIE`, `FRESH`…); a **road layer** behind the fence (far sidewalk with railing and planters, two asphalt lanes, dashed centre line, zebra crossings, near curb + tiled sidewalk); **moving traffic** rendered from pre-drawn sprites (hatchback, sedan, taxi, van, mini + two bicycles with pedalling riders, mirrored per lane direction); fence with painted steel posts, **bunting flags** strung across the top and no floodlights; lighter painted barrier wall with `MORNING / CAFE / STREET CUP` boards; sunlit asphalt ground (warm pools, lighter chalk, sky-coloured puddles, "MORNING CREW / STREET 3V3" emblem) and the same goal sprites.
- **Crowd & boombox DJs:** 24 pre-rendered spectator variants (16 mixed fans + 4 Kings + 4 Owls supporters), 18×30 px, 4 frames each (idle bounce, cheer arms up). The renderer picks frames from a per-fan phase and the engine's `crowdExcite` value; during celebrations home fans cheer harder. Spectators are drawn between the road/buildings and the barrier so the wall hides their legs. On the **morning** map three special 24×36 px **boombox speakers** (pre-rendered in 4 vibe frames: bobbing, pumping arm, tilted speaker box) are mixed into the crowd; they dance continuously to the beat, go harder as `crowdExcite` rises, and emit floating pixel **music notes** (two glyph types, drifting up with sway and fade, drawn in front of the barrier).
- **Traffic animation:** 12 vehicles (6 cars + 2 bikes in the far lane driving right, 6 cars + 2 bikes in the near lane driving left) are scheduled deterministically along the road span, wrapped modulo the layer width, scaled to their lane and animated from the shared clock (bikes alternate pedal frames). They scroll with the road layer's 0.85 parallax factor.
- **Actors:** 8 players, 8 directions × (idle 2, run 4, kick 3, **skill 24**, stun 1, celebrate 2) frames at **40×60 px** (was 28×44), plus **60×40** slide and keeper-dive frames (mirrored left/right; were 44×30). The bigger native art adds faces (eyes/brows/mouth), hair-style detail, kit patterns, jersey numbers, sock bands, boot accents and keeper gloves; shadows use the larger ellipse (26×10 logical px). The 24 skill frames are six freestyle moves × four phases each: stepover, spin, toe flick (plain presses) and **rainbow, elastico, hocus pocus** (combos) — with lean/sway, limb targets, raised feet, arm flourishes, twisting narrower torso on the spin, and a head turn over the shoulder. The frame is chosen from the live player state (`faceDir`, `state`, `skillKind`, `skillTimer` / `skillDuration`, `kickAnimTimer`, `emote`, `runPhase`, `charging`, `speedLogical`).
- **Depth sorting & shadows:** players and a loose ball are insertion-sorted by projected ground `y` each frame. Soft dithered shadows stay on the ground; the ball has a matching **10×10** rolling sprite (8 frames), a 10×4 shadow and an afterimage trail for powerful shots.
- **Effects:** dust, sparks and screen-space confetti from pooled particle arrays; world-anchored pop-ups drawn with the bitmap font at 2× scale with an outline; subtle screen shake on hard shots, tackles, posts and goals. Skill moves emit a dust ring and sparks, and raise crowd excitement slightly.
- **Interpolation:** physics runs at 120 Hz; the renderer blends each actor's `prev*` state with its current state using the accumulator's alpha so motion is smooth on any refresh rate (60 Hz, 120 Hz, 144 Hz…).

### Fixed-step loop

- `loop.fixedStep = 1/120 s`; `requestAnimationFrame` accumulates real time (capped at 0.1 s per frame) and runs at most 8 simulation steps per frame. `renderAlpha = accumulator / step`.
- In `Game._frame`: handle frame-level keys → merge held keys and edge presses for every human team via `engine.mergeRaw(team, input.getTeamActions(team))` → step the engine → render → update UI → clear input edges → update FPS/work stats.
- Edge presses (`skillDown`, `tackleDown`, `passDown`) latch inside the engine's raw-action state until a simulation tick consumes them, so quick taps are never lost between frames.
- Pausing freezes simulation time (animation/crowd time stops too); resuming resets the accumulator so no catch-up burst happens.

### Passing & the interception solver

`MatchEngine.performPass` works in logical screen space. For ground passes it solves `|D + V·t| = s·t` for the earliest positive interception time `t` given the receiver's current screen velocity `V`, so passes meet running receivers instead of flying past them:

- **Passes involving a human** (a human passer, or an AI passing to the human-controlled player) use a short, tight lead (≤ 20 logical px for ground passes; ≤ 8 px and a 0.98× speed factor for lofted passes), because the receiver takes over control and may stop the instant the pass is released. The intended receiver also gets a slightly larger first-touch reach.
- **AI-to-AI passes** (CPU attacks, AI teammates, CPU keeper distribution) are played into space with the full solver lead and a receiver who runs onto the ball.
- A fresh pass cannot be poached by a teammate other than its target for 0.24 s, and the keeper-crease protection keeps opponents off a keeper holding the ball.
- Keeper passes are always lofted and never targeted back at the keeper.

### Freestyle skill mechanic (plain tricks + combo tricks)

- Raw input `skillDown` is an edge triggered by P1 `Space` / P2 `Right Ctrl`.
- **Input memory:** every normal tick, `Player._trackDirectionTaps` watches the intent's `moveX`/`moveY` and records each new strong direction press (|axis| > 0.45) as a timestamped token (`L`, `R`, `U`, `D`), pruning tokens older than 0.95 s. Holding a direction only records one token; releasing to neutral resets that axis so the next press records a fresh token. Non-normal states and shot-charging clear the history (aiming taps never build combos).
- **Plain press:** if the last two tokens do not form a combo (or are missing / too far apart), `startSkill(engine, dir, moving)` advances `nextBasicSkill` (`0 stepover → 1 spin → 2 flick`), using `skillBoostMul = speedBoost` (1.17), duration 0.42 s and cooldown 0.62 s.
- **Combo press:** on the `skillDown` tick, `_matchCombo` checks the last two tokens: their gap must be ≤ `comboWindow` (0.65 s) and the second token's age ≤ `comboPressWindow` (0.62 s). Matching patterns: `LR` → kind 3 **rainbow**, `RL` → kind 4 **elastico**, `UD`/`DU` → kind 5 **hocus pocus**; the trick is executed toward the *second* tapped direction (a clean cardinal), using that combo's `duration` and `boost` (rainbow ×1.14 / 0.46 s, elastico ×1.32 / 0.38 s, hocus ×1.20 / 0.42 s). History is cleared afterwards; `nextBasicSkill` is untouched by combos.
- **Ball effects (`_applyComboBall`):** when the ball is at the player's feet (not held by a keeper, not a live shot, within the control reach and below chest height — checked by distance because the engine clears `ballController` for the tick before `Player.update`), the combo tags the ball with `lastKickType = 'skill'`, a short no-control lock and special motion:
  - *Rainbow*: `vx = ±330`, `vz = 400` → the ball arcs up and forward and becomes loose (rainbow dribble over an opponent; run onto it).
  - *Elastico*: `vx = ±430`, `vz = 30`, lock 0.07 s → a whipped, close-controlled touch that the player catches up with.
  - *Hocus pocus*: `vy = ±350 · depthFactor`, `vz = 200`, lock 0.06 s → a vertical-axis flick with a little hop that stays close to the player.
- **Movement:** an immediate velocity burst `speed × boost` is applied along the skill direction. While `skillTimer > 0`: max speed is multiplied by `skillBoostMul`, acceleration by `accelBoost` (2.2), sprinting pauses, and if no direction key is held the player **glides** along `skillDir` (so combos keep momentum after the quick taps, and even a standing plain press does a short trick burst). `resolveBallControl` uses `dribblePush × 1.55` and `dribbleLead × 1.45` for a quicker, further-ahead touch.
- **Feedback:** `SpriteBank.getPlayerFrame` picks the 4 frames of `skillKind` from the timer progress (`skillKind * 4 + phase`, kinds 0..5); `MatchEngine.onSkill` spawns dust, sparks and a crowd-excitement bump (0.4); combos add extra particles, a `RAINBOW!` / `ELASTICO!` / `HOCUS POCUS!` pop-up in the player's colour and a bigger crowd bump (0.85).
- There is no jump: `Player` has no jump fields or vertical integration in the normal state, and `z` stays 0 at all times for normal players (only slide-stumble knock-ups use `z`/`vz` and gravity).

### Goalkeeper dives

- Each tick the keeper AI predicts where an incoming ball (shot, driven ball or cross with `incoming vx > 120` toward its own goal) will cross its line within 0.46 s.
- If the predicted crossing is within (or just outside) the mouth and further than `gkCatchRadius × 0.45` (≈ 4 logical px) from the keeper's current y, the keeper starts a dive toward that side with a small forward lean.
- The dive launch speed is solved from the predicted error: `v = min(gkDiveSpeed, sqrt(2 · a · want))`, where `a = gkAccel · gkDiveDecelFactor` and `want = error × 1.1 + 3` logical px. The keeper's decelerating slide therefore stops just past the ball's crossing point — a proper dive that still arrives on the ball instead of overshooting it.
- During `dive` (`gkDiveDuration = 0.38 s`) the catch radius grows to 18 logical px (`gkDiveCatchRadius`); catching resets the keeper to `normal`, records the save, shows `SAVE!` / `WHAT A SAVE!`, and the keeper holds the ball (then distributes). Shots aimed straight at the keeper's body are caught standing without a dive.
- Dive decisions are gated by the same reaction timer as every other AI decision, so `EASY / MEDIUM / HARD` keepers react slower / balanced / sharply, with no other difference.

### Online 1v1 netcode (`src/net.js`)

- **Wire messages** (`t` = type): guest → host `hello` (version), `in` (input: moveX/moveY/shoot + `sp` legacy sprint field always 0 + `sk`/`tk`/`ps` edge flags), `ping`, `pause` (request), `rematch`, `bye`; host → guest `welcome` (version, match serial, map), `reject` (`full` | `version` | `timeout`), `s` (snapshot), `pong`, `bye`. All payloads are small JSON objects on a reliable ordered `serialization: 'json'` data connection.
- **Snapshot layout:** `q` sequence, `m` match serial, `k` host tick, `tm` sim time, `st` state, `sc` score, `tl` clock, `gg`/`gt`/`gn` golden goal, `gsl` goal serial, `win`, `kt` kickoff team, `cd` countdown [remaining,total], `cm` countdown mode, `gf`/`ct` go-flash & celebration timers, `ce` crowd, `cx`/`zm`/`py` camera x, celebration zoom & pan, `ctrl` controlled indices, `map`, `diff`, `pc` pass chain, `gi` goal info, `ps` 8 player tuples (29 rounded numbers each: x/y/z, vx/vy, facing, state + timers, emote, skill/kick anims, run phase, charge/aim, save flash, stamina, sprint, hold timer), `b` ball object (x/y/z, rotation, velocities, holder id, shot/pass/trail metadata), `sts` per-player stats, `pz` paused flag, `rm` rematch flags, optional `fx` descriptors.
- **Guest replica:** `applySnapshot(engine, b, a, alpha)` writes discrete fields from the newest snapshot and sets each player's/ball's `prevX/Y/Z` from snapshot `a` and `x/y/z` from snapshot `b`, so the existing renderer's `lerp(prev, cur, alpha)` produces the blend; `camX` and `time` are interpolated directly. `OnlineSession.sample(now)` returns the `{a, b, alpha}` triple for `now − interpDelay` (clamped at both ends), resetting cleanly when the host resumes from pause or starts a rematch.
- **Timing & liveness:** guest connect/handshake deadline (`connectTimeout` 10 s, then `handshakeTimeout` 6 s); host handshake timeout drops a silent connection and reopens the room; guest snapshot timeout (`hostTimeout` 6 s) is suspended while the host has paused; host guest-message timeout (`guestTimeout` 6 s) covers both inputs and 1 Hz pings; a new connection while the room already has a guest is rejected as `full`; after the host accepts a guest, any newcomer is rejected as `full` too.
- **Testability:** `OnlineSession` takes injectable `{ getPeerCtor, now, rng, setTimeout }` and talks to PeerJS only through its event API (`on('open' | 'connection' | 'error' | 'data' | 'close')`, `connect`, `send`, `close`, `destroy`), so the Node suite runs the full host/guest protocol against an in-memory fake peer hub (collisions, timeouts, disconnects) without any network.

### Project layout

```
index.html            stage, canvas, DOM UI, PWA meta/manifest/icon links, update banner
styles.css            pixel-arcade UI styling (fixed 1280×720 design canvas)
sw.js                 service worker (versioned cache, network-first, offline fallback)
manifest.webmanifest  Add to Home Screen manifest (relative start_url/scope, icons)
version.json          release version + build checked by the update manager
DEPLOYMENT.md         click-by-click GitHub Pages deploy + two-phone test checklist
icons/
  icon-192.png        any 192          icon-512.png          any 512
  icon-maskable-192.png / icon-maskable-512.png  maskable (safe-zone art)
  apple-touch-icon.png (180, opaque)   favicon-32.png
vendor/
  peerjs-1.5.5.min.js pinned PeerJS 1.5.5 browser build (MIT)
  peerjs-LICENSE.txt  PeerJS license
src/
  config.js           all tuning values & palettes (+ CONFIG.net online/version settings)
  math.js             projection, directions, spring helpers
  ball.js             ball state + trail
  effects.js          pooled particles, pop-ups, shake
  player.js           actor controller, shooting & freestyle skills
  physics.js          3D ball physics, contacts, keepers, control
  ai.js               TeamAI (CPU team, AI teammates, keepers)
  engine.js           MatchEngine pure simulation
  sprites.js          procedural pixel-art SpriteBank + bitmap font
  render.js           640×360 pixel renderer
  input.js            two-player keyboard input (ignores form fields)
  touch.js            mobile touch gamepad (floating joystick + action buttons)
  net.js              online 1v1: PeerJS session, snapshots, interpolation, FX relay
  update.js           service-worker registration + version watcher + auto-update banner
  ui.js               HUD, menus, online panel, overlays, mobile-mode theming, F3 debug
  game.js             120 Hz loop + browser glue (local / host / guest)
  main.js             bootstrap
tools/
  serve.mjs           zero-dependency static server (npm start; manifest MIME, no-store)
  make-icons.mjs      dependency-free pixel-art PNG icon generator (npm run icons)
  bump-version.mjs    bumps version/build in package.json, version.json, config.js, sw.js
tests/
  headless.mjs        DOM-free MatchEngine driver for Node
  sim.test.mjs        simulation + online protocol + PWA sync test suite (npm test)
```

---

## Tests

```bash
npm test                 # node tests/sim.test.mjs
```

The suite runs entirely in Node against the real `MatchEngine` (no browser, no mocks of gameplay) and covers:

- **Config & projection:** short **1280** length (2/3 of 1920, 1.25 screens, geometry still fits) × **900** width (widened from 760), 400-wide goal mouth (104 logical px on screen), smaller ball radius (8), logical resolution, far touchline at 118 / near at 352 with `scaleY = 234/900`, camera range `-70…326` (travel under one screen), kickoff camera `128`, menu camera `120`, retuned AI ranges, widened formation y-offsets, slower single-speed run config (200), absence of sprint/stamina/jump config, celebration run + camera zoom config, skill config, three combo tricks + timing windows, dusk/morning map metadata, touch gamepad tunables (team 0, deadzone, stick travel), projection formulas.
- **Engine setup & flow:** 8 actors (3 outfield + GK per team), role order, 1P/2P modes, countdown → play, kickoff formation and camera snap.
- **Movement (no sprint):** 8-way screen-isotropic movement and facing at the slower 200 run speed, margin clamping, old sprint input ignored (no faster speed, no stamina drain, full stamina), skill burst as the only extra gear, and no jump state.
- **Freestyle skill (replaces jumping):** skill never changes `z` or `onGround`, cycles stepover → spin → flick, immediate burst and boosted top speed (~1.17× the single run speed), dust/spark/crowd triggers, cooldown blocking, burst with the ball keeps close control and pushes the ball further ahead, and skills are ignored mid-charge. **Combo tests** verify `← → Skill` = RAINBOW (lofted loose ball, popup, +X arc), `→ ← Skill` = ELASTICO (leftward whip + close control), `↑ ↓ Skill` and `↓ ↑ Skill` = HOCUS POCUS (vertical flick + hop), single taps / slow taps falling back to plain stepover, and combos leaving the plain trick cycle intact.
- **Maps:** `setMap('morning')` / invalid-id rejection, `startMatch` keeping or changing the backdrop, invalid map fallback to dusk, and `toMenu` preserving the selection.
- **Shooting:** charge growth, aim following movement (including mid-charge changes), release direction/speed matching the power curve, aim-dependent loft, trail afterimages, whiff handling and the range check.
- **Passing & switching:** directional target selection, pass completion and control hand-off, no-poaching window, keeper-avoidance unless explicitly aimed at, manual switch cycle + lock, auto-switch to receiver/nearest, three-pass chain firing `GREAT PASS!`.
- **Tackling & blocks:** slide launch/speed, stun, ball poke, pop-up, input lockout while stunned, cooldown (and no jump to escape with), P2 tackle, shot blocks.
- **Goalkeepers:** catch + save pop-up + save stats + control switch; **diving save** for an off-centre shot that ends with the keeper holding the ball, then distributing; no dive for a central shot; crease protection push; human keeper lofted distribution via pass input; AI keeper timed auto-distribution.
- **Goals & endings:** right/left goals, wide-mouth goal inside the old narrow post line, celebration phase — scoring outfielders run to the far fence and switch to the celebrate emote there, camera zooms to 1.28× with upward pan and resets at kickoff — ball staying in the net, kickoff reset with score kept, own goals (no scorer credit, no skill pop-up), golden goal flow, full-time win, `toMenu`/`startMatch` reset.
- **Camera:** spring follow, look-ahead (including speed cap), clamping at both goals on the shorter pitch, gradual response to teleports.
- **AI fairness & full matches:** difficulty profiles only differ in reaction/accuracy; a CPU-vs-passive full match (CPU shoots, passes, scores, keeper saves, valid world); a scripted human bot that dribbles, tackles and scores past the easy CPU; and a 35-second random-input stress test (including skill spam) with NaN/escape checks and a "normal players never leave the ground" assertion.
- **Online 1v1 (6 tests):**
  - *Room codes:* 5 characters, alphabet excludes `O/0/I/1/L`, normalisation, validation and peer-id prefix.
  - *Snapshots:* full state round-trip from host engine → guest replica (players, ball, holder, stats, goal info, map), render interpolation metadata (`prev`/`cur`, camX/time blends), paused/rematch flags.
  - *FX relay:* `tapFx` captures dust/sparks/popup/shake/confetti descriptors and `replayFx` rebuilds them on the guest pool.
  - *Session flow (fake PeerJS hub):* host/guest handshake + welcome map/match serial, guest input packets (held fields, latched edges cleared once, rate cap with edge bypass, stuck-input timeout), ping RTT, snapshots delivered, old/duplicate/stale-match snapshots ignored, interpolation sampling, guest pause request → host pause → guest `HOST PAUSED`, no guest timeout while host-paused (backgrounded host), host resume buffer reset, two-sided rematch (host alone cannot restart; both flags → `onBothRematch` → new serial/reset flags/`onMatchReset`), guest leave → `opponent-left` notice.
  - *Rejections:* full room → `ROOM IS FULL` without disturbing host or existing guest; app-version and protocol-version mismatch rejected in both directions with the versions spelled out, host keeps waiting for a compatible guest who joins afterwards.
  - *Errors & timeouts:* invalid code, wrong code (`ROOM NOT FOUND`), room-code collisions retried with fresh codes (and `COULD NOT ALLOCATE A ROOM CODE` after the budget), host handshake timeout returns to waiting, guest handshake/connect timeout, guest-message timeout → host `guest-timeout`, missing snapshots → guest `host-timeout`, host closing room → guest `host-left`. Version rejection is checked for app-version, protocol-version and **stale-build** mismatches.
- **PWA / subpath / update sync (1 test):** `package.json`, `version.json`, `CONFIG.net` and `sw.js` (APP_VERSION, BUILD_ID, cache name) all agree; the manifest has relative `id`/`start_url`/`scope`, standalone display and valid `any` + `maskable` 192/512 PNG icons whose real dimensions match; Apple touch icon is 180×180; every `href`/`src` in `index.html`, every ES import, and every CSS `url()` is relative and exists; `update.js` registers `./sw.js` with `updateViaCache: 'none'` and fetches `./version.json` with `no-store`; `sw.js` is network-first (`cache: 'no-cache'`), precaches with `cache: 'reload'`, skips waiting/claims clients, deletes old caches, ignores cross-origin traffic, and its precache list covers **every** `src/*.js` file, icon, manifest and vendor file.

The current suite has **55 tests, all passing**.

Browser end-to-end scripts were also run with headless Chrome (zero console errors) covering: menu mouse + keyboard navigation (mode, difficulty, the **PITCH** row and the **INPUT** row), live morning-map preview with map-specific mood text, countdown, 1P/2P start, simultaneous P1/P2 movement, slower tuned run speed (≈200), no-sprint behaviour (Shift ignored, full stamina, no stamina HUD/sprint button), plain P1 and P2 skill moves (cycling, no jump), **all three combo skills for P1 (A/D/W/S + Space) and P2 (arrows + Right Ctrl)** with ball effects and popups, slow taps falling back to plain tricks, charge/aim/shoot HUD, pass and control hand-off, slide tackle + pop-up, a keeper diving save and hold, keeper distribution, goal + celebration + kickoff on both maps, pause/resume/restart/menu, golden goal announcement and end screens, a 1P CPU hard session, F3 overlay (showing the active map and input mode), a morning-map check that 12 vehicles move along the road and three boombox speakers + note glyphs animate, a 10×10 ball sprite check, and a scaled 1024×576 stage.

Mobile E2E (headless Chrome with a phone touch context, 844×390 landscape, `hasTouch`/`isMobile`, plus a desktop window switched to MOBILE) verifies: coarse-pointer auto-selection of MOBILE, the 4-row setup card fitting the menu on desktop and phone, keyboard/mouse/tap switching between DESKTOP and MOBILE with the `mobile-mode` classes, the touch gamepad appearing only during countdown/play/celebrate (hidden in menu/pause), the floating joystick (base follows the thumb, clamped knob, deadzone, recentre on release, 8-way movement and aim), SHOOT hold-charge/release strike, PASS tap with joystick aiming and control hand-off, TACKLE slide, SKILL plain trick and a joystick-flick RAINBOW combo, absence of the old SPRINT button/stamina HUD with the joystick capped at the single 200 run speed, the touch pause button + tap RESUME / MAIN MENU, mobile HUD/pause-card fit on the phone viewport, and the portrait ROTATE hint that hides when DESKTOP is selected.

Online 1v1 E2E (two/three separate headless Chrome browser contexts connected through the **real PeerJS cloud broker and a real WebRTC data channel**, plus a desktop host with an emulated phone touch guest; 0 console/page errors) verifies:
- menu → ONLINE → CREATE ROOM: 5-char look-alike-free code shown in the waiting view; desktop and phone menu cards fit (including error states); JOIN ROOM input uppercases, rejects invalid codes (`INVALID CODE`), and shows `ROOM NOT FOUND` for an unknown code; a modified old-version guest is rejected with `VERSION MISMATCH` while the host stays waiting with the same room code; the real guest then joins and both enter the match on the host's pitch (morning) with host = P1 and guest = P2;
- HUD: role badges (`P1`/`GUEST` on host, `HOST`/`P2` on guest), swapped power labels/hints, live ping chip + HUD mode text on both sides;
- **~25 snapshots/s** host → guest with rising sequence numbers, guest ignores injected old/duplicate/stale-match snapshots, blend factor sweeps 0→1 between snapshots, buffer capped, and the guest's `fixedUpdate` is never called;
- guest input drives the host simulation: `ArrowRight`/`ArrowLeft` movement, `K` hold-charge/release shot (host + guest HUD show charging; host records the shot), `Right Ctrl` plain trick, `← → Right Ctrl` RAINBOW combo (host `skillKind 3` + `RAINBOW!` popup/particles relayed to the guest), and `J` slide tackle;
- pause: host `Esc` freezes both sims, shows host online card and guest `HOST PAUSED` card (guest cannot resume with `Enter`, no resume/restart buttons), paused snapshots at ~5/s, **6.5 s with snapshots completely stopped still does not disconnect the guest**, host `Enter` resumes both; guest `Esc` shows `PAUSE REQUESTED`, host auto-pauses, guest card becomes `HOST PAUSED`;
- goal → guest gets the goal banner, score, popups and confetti via FX descriptors; full time → end screens with online labels/ping stat; host pressing REMATCH alone waits and tells the guest (match stays ended); guest accepting starts a fresh match on both (match serial 2, 0–0, clock reset, flags cleared, guest controls work again);
- third player trying the occupied room gets `ROOM IS FULL` with host/guest unaffected; guest leaving → host `OPPONENT LEFT THE MATCH` dialog + error line; host closing the room → guest `HOST CLOSED THE ROOM`; host snapshot stall → guest `CONNECTION LOST / HOST STOPPED RESPONDING` timeout, host sees `OPPONENT DISCONNECTED`;
- mobile online guest (844×390 touch context): auto MOBILE input, menu fits, touch gamepad over the online match, ping chip visible in the mobile HUD, joystick drag drives the guest's P2 player on the host, and the touch SHOOT button charges & shoots on the host.

PWA / subpath / update E2E (a copy of the project served at `http://127.0.0.1:8091/after-hours-3v3/` with GitHub-Pages-style `Cache-Control: public, max-age=600`; non-incognito Chrome profile; 0 console/page errors) verifies:
- page, base URL, manifest URL and service-worker scope all live under `/after-hours-3v3/`; **every one of the 230+ server requests stays under the subpath (0 outside, 0 4xx/5xx)**; manifest parses as `application/manifest+json` with relative `start_url`/`scope` resolving inside the subpath; all 4 manifest icons + apple-touch + favicon return `image/png` and decode to their declared sizes (192/512/maskable/180/32);
- Chrome DevTools `Page.getAppManifest` + `Page.getInstallabilityErrors` report **zero manifest errors and zero installability errors** (Add-to-Home-Screen ready);
- the versioned cache (`after-hours-3v3-<version>-<build>`) contains the complete shell (29 entries, all inside the subpath); SW `GET_META` reports version/build/cache;
- **server stopped completely** → reload still boots the game from the SW cache and a 1P vs CPU match runs offline;
- deploy build `.2` while on the menu → banner `UPDATING TO …`, automatic reload, fresh HTML title + new JS despite `max-age=600`, old cache deleted, new SW active;
- deploy build `.3` mid-match → banner `NEW VERSION AVAILABLE … RELOAD`, page **not** reloaded and the match keeps running; leaving to the menu auto-applies `.3`;
- deploy build `.4` mid-match and tap **RELOAD** → immediate reload to `.4`; only the latest cache remains each time.

---

## Performance notes

- Per-frame simulation + render work is well under 1 ms on a desktop (the F3 overlay consistently reports roughly 0.3–0.6 ms average at 60 fps in headless Chrome; the 120 Hz fixed-step budget is 8.33 ms).
- No per-frame allocations in the render hot path (depth-sort order/key scratch arrays; particles, pop-ups and trail are pooled). All heavy artwork is rendered once at startup into offscreen canvases; the runtime only composites sprites and small rects.
- The bitmap font (`FONT` in `sprites.js`) is a 5×7 pixel font used for in-world signs, banners, HUD-ish labels, edge-arrow roles and pop-ups.

## Art & content

All teams, names, characters, logos, signage, sprites and pixel art are original and generated procedurally in `src/sprites.js` and `src/render.js`; there are no external assets, fonts, images or third-party libraries. Both street-pitch moods — dusk (fence, floodlights, brick blocks, animated crowd, painted asphalt) and morning (sunrise sky, pastel storefronts, bunting, a road with cars and bicycles, animated crowd with boombox DJs and floating notes) — are built from code.

## License / usage

Personal project — free to run, modify and learn from. Have fun under the lights.
