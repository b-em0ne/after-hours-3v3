// ---------------------------------------------------------------------------
// tests/sim.test.mjs — zero-dependency simulation test suite for After Hours
// 3v3. Exercises the real MatchEngine (shorter 3D pitch, 3 outfield + keeper
// per team, freestyle skills instead of jumping, wide goals, diving keepers,
// passing, shooting, tackling, golden goal, camera and AI).
// Run with:  node tests/sim.test.mjs   (or: npm test)
// ---------------------------------------------------------------------------
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import CONFIG from '../src/config.js';
import { Effects } from '../src/effects.js';
import {
  projectX,
  projectGroundY,
  projectLift,
  groundDistScreen,
  dirToScreen,
} from '../src/math.js';
import { HeadlessMatch, DT, makeRaw } from './headless.mjs';
import { MatchEngine } from '../src/engine.js';
import {
  generateRoomCode,
  normalizeRoomCode,
  isValidRoomCode,
  peerIdForCode,
  buildSnapshot,
  applySnapshot,
  tapFx,
  replayFx,
  OnlineSession,
  onlineErrorMessage,
} from '../src/net.js';

const P = CONFIG.pitch;
const PL = CONFIG.player;
const PR = CONFIG.projection;
const SX = PR.scaleX;
const SY = PR.scaleY;
const DF = PR.depthFactor;
const R = P.ballRadius;
const M = CONFIG.match;
const L = P.length; // 1280 (2/3 of the old 1920)
const CX = L / 2; // 640
const CY = P.goalCenterY; // 450 (center of the wider 900 pitch)
const VISIBLE = CONFIG.view.logicalW / SX; // 1024 world units

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}`);
    console.error(
      String(err && err.stack ? err.stack : err)
        .split('\n')
        .slice(0, 4)
        .join('\n'),
    );
  }
}

const asyncTests = [];
function testAsync(name, fn) {
  asyncTests.push([name, fn]);
}

function section(title) {
  console.log(`\n${title}`);
}

const near = (a, b, eps, msg) => {
  assert.ok(Math.abs(a - b) <= eps, `${msg || 'value'}: expected ${a} ≈ ${b} (±${eps})`);
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function assertFiniteWorld(e, label = 'world') {
  const b = e.ball;
  assert.ok(Number.isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz), `${label}: non-finite ball state`);
  assert.ok(
    b.x >= -P.goalDepth + R - 0.5 && b.x <= P.length + P.goalDepth - R + 0.5,
    `${label}: ball x escaped (${b.x.toFixed(1)})`,
  );
  assert.ok(b.y >= -0.5 && b.y <= P.depth + 0.5, `${label}: ball y escaped (${b.y.toFixed(1)})`);
  assert.ok(b.z >= -0.5 && b.z <= 430, `${label}: ball z escaped (${b.z.toFixed(1)})`);
  for (const p of e.players) {
    assert.ok(Number.isFinite(p.x + p.y + p.z + p.vx + p.vy + p.vz), `${label}: non-finite player ${p.id}`);
    assert.ok(p.x >= 15 && p.x <= P.length - 15, `${label}: player ${p.id} x out (${p.x})`);
    assert.ok(p.y >= 15 && p.y <= P.depth - 15, `${label}: player ${p.id} y out (${p.y})`);
  }
}

function live2P(fx = null) {
  const m = new HeadlessMatch({ mode: '2p', fx });
  m.toPlay();
  m.clearRaw();
  return m;
}

/** P1 #3 attacking right from just left of centre; everyone else parked. */
function attackLab(fx = null) {
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 60, CY);
  m.place(7, L - 200, 180);
  m.placeBall(CX - 46, CY);
  m.step(0.08);
  assert.equal(e.ballController && e.ballController.id, 3, 'attack lab: P1 #3 has the ball');
  return m;
}

/** Issue a human pass in screen direction (ix, iy) with G/L and return after one tick. */
function doPass(m, team, ix, iy) {
  const r = m.raw[team];
  r.moveX = ix;
  r.moveY = iy;
  r.sprintHeld = false;
  r.shootHeld = false;
  r.passDown = true;
  m.step(DT);
  r.moveX = 0;
  r.moveY = 0;
  r.passDown = false;
}

function kickBallIntoGoal(e, side, team, playerId) {
  const b = e.ball;
  b.holder = null;
  b.x = side === 'right' ? P.length - 22 : 22;
  b.y = P.goalCenterY;
  b.z = 60;
  b.prevX = b.x;
  b.prevY = b.y;
  b.prevZ = b.z;
  b.vx = side === 'right' ? 900 : -900;
  b.vy = 0;
  b.vz = 0;
  b.onGround = false;
  b.shotActive = true;
  b.shotCharge = 0.9;
  b.shotFromX = side === 'right' ? P.length - 380 : 380;
  b.lastTouchId = playerId;
  b.lastTouchTeam = team;
  b.lastKickerId = playerId;
  b.lastKickType = 'shot';
  b.lastKickTime = e.time;
  b.noControlId = playerId;
  b.noControlUntil = e.time + 0.3;
  b.passTargetId = -1;
  b.passTeam = -1;
}

// ===========================================================================
section('Config, projection & world');
// ===========================================================================

test('config sanity: 1280 x 900 wide pitch, 400-wide goal mouth, slower no-sprint pace, 640x360 @2x', () => {
  assert.equal(CONFIG.view.logicalW, 640);
  assert.equal(CONFIG.view.logicalH, 360);
  assert.equal(CONFIG.view.pixelScale, 2);
  assert.equal(CONFIG.view.width, 1280);
  assert.equal(CONFIG.view.height, 720);
  assert.equal(P.length, 1280, 'goal-to-goal depth stays 1280');
  assert.equal(P.depth, 900, 'pitch widened up/down from 760 to 900');
  assert.equal(P.goalCenterY, 450);
  assert.equal(P.goalHalfWidth, 200, 'much wider goal mouth');
  assert.equal(P.goalHalfWidth * 2, 400);
  assert.ok(P.goalAreaHalfWidth > P.goalHalfWidth, 'goal area is wider than the goal mouth');
  assert.ok(P.penaltyBoxHalfWidth > P.goalAreaHalfWidth, 'penalty box is widest');
  assert.ok(P.penaltyBoxHalfWidth < P.depth / 2, 'penalty box fits inside the wider pitch');
  assert.ok(P.goalAreaHalfWidth < P.depth / 2 && P.centerCircleRadius < P.depth / 2);
  assert.equal(P.goalHeight, 140);
  assert.equal(P.goalDepth, 70);
  near(DF, SX / SY, 1e-9, 'depthFactor');
  assert.equal(VISIBLE, 1024);
  near(SY, 234 / 900, 1e-12, 'scaleY spans 234 logical px over the 900-deep pitch');
  assert.equal(PR.farY, 118);
  assert.equal(PR.nearY, 352);
  near(PR.farY + P.depth * SY, PR.nearY, 1e-9, 'near touchline projection');
  assert.ok(Math.abs(L / VISIBLE - 1.25) < 1e-9, 'playable pitch is 1.25 screens wide');
  assert.ok(L / VISIBLE < 1.6, 'much shorter than the old 1.875-screen pitch');
  assert.equal(PR.camMinX, -P.goalDepth);
  assert.equal(PR.camMaxX, L - VISIBLE + P.goalDepth);
  assert.equal(PR.camMaxX, 326);
  assert.equal(PR.kickoffCamX, CX - VISIBLE / 2);
  assert.equal(PR.kickoffCamX, 128);
  assert.equal(PR.menuCamX, PR.kickoffCamX - 8);
  assert.ok(PR.camMaxX - PR.camMinX < VISIBLE, 'camera travel is under one screen with the shorter pitch');
  // The pitch band is visibly taller too: far touchline moved up from 132 to 118.
  assert.ok(PR.farY < 132 && PR.nearY === 352, 'wider pitch band on screen');
  // Pitch geometry still fits inside the shorter length.
  assert.ok(P.penaltyBoxDepth < L / 2 && P.penaltySpotDepth < L / 2 && P.centerCircleRadius < L / 2);
  assert.ok(P.penaltyBoxDepth + P.centerCircleRadius < L / 2, 'penalty box and centre circle do not overlap');
  // AI x-ranges are pitch-scaled by 2/3; shot/pass ranges were retuned for the
  // shorter pitch; y offsets widened for the 900 pitch; local radii stayed put.
  assert.equal(CONFIG.ai.shotRange, 190);
  assert.equal(CONFIG.ai.longShotRange, 230);
  assert.equal(CONFIG.ai.closeShotRange, 100);
  assert.equal(CONFIG.ai.passMaxDistance, 177);
  assert.equal(CONFIG.ai.pressureRadius, 32);
  assert.equal(CONFIG.ai.formation.defMin, 123);
  assert.equal(CONFIG.ai.formation.fwdMax, 1033);
  assert.equal(CONFIG.ai.formation.spacingMin, 62);
  assert.ok(CONFIG.ai.formation.fwdYOffset > 92 && CONFIG.ai.formation.midYSwitch > 135, 'y formation offsets widened');
  assert.ok(CONFIG.ai.passMaxDistance < 265, 'max pass distance shortened for the 1280 pitch');
  // Slower single-speed characters, no sprint and no jump.
  assert.equal(PL.runSpeed, 200, 'run speed slowed from 280 to 200');
  assert.ok(PL.groundAccel < 2900 && PL.groundDecel < 3900, 'acceleration/deceleration calmer');
  assert.equal(PL.sprintMultiplier, undefined, 'sprint removed from config');
  assert.equal(PL.sprintDrain, undefined);
  assert.equal(PL.sprintRegen, undefined);
  assert.equal(PL.sprintMinStart, undefined);
  assert.equal(CONFIG.touch && CONFIG.touch.sprint, undefined, 'no touch sprint config');
  assert.ok(CONFIG.match && CONFIG.player.celebrationRunSpeed > 1 && CONFIG.player.celebrationZoom > 1, 'celebration run + camera zoom configured');
  assert.equal(PL.jumpVelocity, undefined, 'no jump velocity');
  assert.equal(PL.jumpBuffer, undefined, 'no jump buffer');
  assert.equal(PL.coyoteTime, undefined, 'no coyote time');
  assert.ok(PL.skill && PL.skill.duration > 0 && PL.skill.cooldown > 0, 'freestyle skill config present');
  // Smaller street ball + three combo freestyle moves.
  assert.equal(R, 8, 'ball radius reduced from 12 to 8');
  assert.ok(R < 10, 'ball is smaller than before');
  for (const id of ['rainbow', 'elastico', 'hocus']) {
    const c = PL.skill.combos[id];
    assert.ok(c && c.id === id && typeof c.label === 'string' && c.label.endsWith('!'), `combo ${id} configured`);
    assert.ok(c.duration > 0.2 && c.boost > 1, `combo ${id} has a duration and pace boost`);
  }
  assert.ok(PL.skill.comboWindow > 0.3 && PL.skill.comboPressWindow > 0.3, 'combo timing windows are human-friendly');
  // Two selectable backdrops: dusk (original) and the morning road map.
  assert.ok(CONFIG.theme.maps.dusk && CONFIG.theme.maps.morning, 'dusk and morning maps defined');
  assert.equal(CONFIG.theme.maps.morning.id, 'morning');
  assert.ok(CONFIG.theme.maps.morning.blurb.toLowerCase().includes('morning') || CONFIG.theme.maps.morning.blurb.toLowerCase().includes('sunrise'));
  assert.deepEqual(CONFIG.theme.maps.morning.emblem, ['MORNING CREW', 'STREET 3V3']);
  // Mobile touch gamepad tunables: drives P1 (team 0) with a deadzoned stick.
  assert.equal(CONFIG.touch.team, 0, 'touch pad drives CORNER KINGS / Player 1');
  assert.ok(CONFIG.touch.deadzone > 0 && CONFIG.touch.deadzone < 0.5, 'stick deadzone is a small non-zero ratio');
  assert.ok(CONFIG.touch.stickRadius > 20 && CONFIG.touch.zoneW >= CONFIG.touch.baseSize && CONFIG.touch.zoneH >= CONFIG.touch.baseSize, 'stick travel and touch zones are sane');
});

test('pwa: manifest, icons, version files and service worker stay in sync and subpath-safe', () => {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  const ver = JSON.parse(read('version.json'));
  const manifest = JSON.parse(read('manifest.webmanifest'));
  const sw = read('sw.js');
  const html = read('index.html');

  // ---- one version everywhere ---------------------------------------------
  assert.equal(ver.version, CONFIG.net.appVersion, 'version.json version === CONFIG.net.appVersion');
  assert.equal(ver.build, CONFIG.net.build, 'version.json build === CONFIG.net.build');
  assert.equal(pkg.version, CONFIG.net.appVersion, 'package.json version === app version');
  const swApp = /const APP_VERSION = '([^']+)';/.exec(sw);
  const swBuild = /const BUILD_ID = '([^']+)';/.exec(sw);
  assert.ok(swApp && swBuild, 'sw.js declares APP_VERSION and BUILD_ID');
  assert.equal(swApp[1], CONFIG.net.appVersion, 'sw.js APP_VERSION in sync');
  assert.equal(swBuild[1], CONFIG.net.build, 'sw.js BUILD_ID in sync');
  assert.ok(sw.includes('const CACHE_PREFIX = \'after-hours-3v3-\';'));
  assert.ok(sw.includes('const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}-${BUILD_ID}`;'), 'SW cache name embeds version + build');

  // ---- manifest ------------------------------------------------------------
  assert.equal(manifest.start_url, './', 'manifest start_url is relative (subpath-safe)');
  assert.equal(manifest.scope, './', 'manifest scope is relative (subpath-safe)');
  assert.equal(manifest.id, './');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.name.includes('After Hours') && manifest.short_name.length > 0);
  assert.ok(/^#[0-9a-f]{6}$/i.test(manifest.theme_color) && /^#[0-9a-f]{6}$/i.test(manifest.background_color));
  const byPurpose = { any: [], maskable: [] };
  for (const icon of manifest.icons) {
    assert.ok(!/^(\/|https?:)/.test(icon.src), `manifest icon src is relative: ${icon.src}`);
    assert.equal(icon.type, 'image/png');
    const file = path.join(ROOT, icon.src);
    assert.ok(fs.existsSync(file), `manifest icon exists: ${icon.src}`);
    const png = fs.readFileSync(file);
    // PNG signature + IHDR width/height
    assert.equal(png.readUInt32BE(0), 0x89504e47, 'valid PNG');
    const w = png.readUInt32BE(16);
    const h = png.readUInt32BE(20);
    assert.equal(icon.sizes, `${w}x${h}`, `declared size matches PNG for ${icon.src}`);
    assert.ok(w === h && w >= 144, 'square, reasonably large icon');
    for (const p of String(icon.purpose || 'any').split(/\s+/)) {
      if (byPurpose[p]) byPurpose[p].push(w);
    }
  }
  assert.ok(byPurpose.any.includes(192) && byPurpose.any.includes(512), 'any icons 192 + 512');
  assert.ok(byPurpose.maskable.includes(192) && byPurpose.maskable.includes(512), 'maskable icons 192 + 512');
  // Apple touch icon: 180x180 opaque PNG (colour type 6 RGBA or 2 RGB; corners fully opaque).
  const apple = fs.readFileSync(path.join(ROOT, 'icons/apple-touch-icon.png'));
  assert.equal(apple.readUInt32BE(16), 180);
  assert.equal(apple.readUInt32BE(20), 180);
  for (const icon of ['icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-192.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png']) {
    assert.ok(fs.existsSync(path.join(ROOT, icon)), `icon file exists: ${icon}`);
    assert.ok(read('sw.js').includes(`'./${icon}'`), `icon precached: ${icon}`);
  }

  // ---- index.html: PWA tags + only relative URLs ---------------------------
  assert.ok(html.includes('<link rel="manifest" href="manifest.webmanifest">'), 'manifest linked');
  assert.ok(html.includes('<link rel="apple-touch-icon" sizes="180x180" href="icons/apple-touch-icon.png">'), 'apple touch icon linked');
  assert.ok(html.includes('name="theme-color"'), 'theme-color meta');
  assert.ok(html.includes('name="apple-mobile-web-app-capable" content="yes"'));
  assert.ok(html.includes('id="update-banner"') && html.includes('id="update-text"') && html.includes('id="btn-update-reload"'), 'update banner markup');
  const urlAttrs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  const localRefs = urlAttrs.filter((u) => !u.startsWith('data:') && !u.startsWith('#'));
  assert.ok(localRefs.length >= 6);
  for (const u of localRefs) {
    assert.ok(!u.startsWith('/') && !/^[a-z]+:/i.test(u), `index.html reference is relative: ${u}`);
    assert.ok(fs.existsSync(path.join(ROOT, u)), `index.html reference exists: ${u}`);
  }
  for (const u of ['manifest.webmanifest', 'icons/favicon-32.png', 'icons/icon-192.png', 'styles.css', 'vendor/peerjs-1.5.5.min.js', 'src/main.js']) {
    assert.ok(localRefs.includes(u), `index.html references ${u}`);
  }
  // All ES module imports are relative too (no root-absolute "/src/..." specifiers).
  const srcFiles = fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.js'));
  for (const f of srcFiles) {
    const code = read(`src/${f}`);
    for (const m of code.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      assert.ok(spec.startsWith('./') || spec.startsWith('../'), `${f}: import is relative (${spec})`);
      assert.ok(fs.existsSync(path.resolve(ROOT, 'src', spec)), `${f}: import target exists (${spec})`);
    }
    assert.ok(!/url\(\s*['"]?\//.test(code), `${f}: no root-absolute CSS url()`);
  }
  // CSS has no absolute /... or http(s) url() references.
  const css = read('styles.css');
  const cssUrls = [...css.matchAll(/url\(\s*['"]?([^'")]+)/g)].map((m) => m[1]);
  for (const u of cssUrls) assert.ok(!u.startsWith('/') && !/^https?:/i.test(u), `styles.css url is relative: ${u}`);
  // update.js uses subpath-safe relative URLs and bypasses HTTP caches.
  const upd = read('src/update.js');
  assert.ok(upd.includes("register('./sw.js', { scope: './', updateViaCache: 'none' })"), 'SW registered relatively with updateViaCache none');
  assert.ok(upd.includes("new URL('./version.json', document.baseURI)"), 'version.json fetched relative to the page');
  assert.ok(upd.includes("cache: 'no-store'"), 'version.json bypasses the HTTP cache');
  assert.ok(upd.includes("window.location.reload()"), 'update reloads the page');

  // ---- sw.js: precache completeness + update-safety features ---------------
  const preBlock = /const PRECACHE = \[([\s\S]*?)\];/.exec(sw);
  assert.ok(preBlock, 'PRECACHE list found');
  const precache = [...preBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(precache.includes('./') && precache.includes('./index.html') && precache.includes('./styles.css'));
  assert.ok(precache.includes('./manifest.webmanifest') && precache.includes('./version.json'));
  for (const f of srcFiles) assert.ok(precache.includes(`./src/${f}`), `sw precaches src/${f}`);
  for (const p of precache) {
    if (p === './') continue;
    assert.ok(fs.existsSync(path.join(ROOT, p)), `precached file exists: ${p}`);
  }
  assert.ok(sw.includes('self.skipWaiting()'), 'new SW activates immediately');
  assert.ok(sw.includes('self.clients.claim()'), 'new SW takes control of open tabs/pages');
  assert.ok(sw.includes('caches.delete(key)'), 'old versioned caches are deleted on activate');
  assert.ok(sw.includes("fetch(req, { cache: 'no-cache' })"), 'SW is network-first with revalidation');
  assert.ok(sw.includes("new Request(url, { cache: 'reload' })"), 'precache bypasses the HTTP cache');
  assert.ok(sw.includes('url.origin !== self.location.origin'), 'cross-origin (PeerJS/WebRTC broker) requests are not intercepted');
  assert.ok(sw.includes('self.registration.scope'), 'SW URLs are resolved against its scope (subpath-safe)');
  // Every precache entry is relative.
  for (const p of precache) assert.ok(p.startsWith('./'), `precache entry relative: ${p}`);
  // tools/serve.mjs knows the manifest MIME type.
  assert.ok(read('tools/serve.mjs').includes("'.webmanifest': 'application/manifest+json; charset=utf-8'"));
});

test('projection: touchlines horizontal, depth along +y, height lifts up', () => {
  assert.equal(projectX(CONFIG, PR.menuCamX, PR.menuCamX), 0);
  assert.equal(projectX(CONFIG, PR.menuCamX + VISIBLE, PR.menuCamX), 640);
  assert.equal(projectX(CONFIG, CX, PR.kickoffCamX), 320);
  assert.equal(projectGroundY(CONFIG, 0), PR.farY);
  assert.equal(projectGroundY(CONFIG, P.depth), PR.nearY);
  assert.equal(projectGroundY(CONFIG, P.goalCenterY), 235);
  near(projectLift(CONFIG, P.goalHeight), 58.8, 1e-6, 'goal height lift');
  near(projectLift(CONFIG, 20), 8.4, 1e-6, 'generic lift');
  near(groundDistScreen(CONFIG, 0, 0, 100, 0), 62.5, 1e-9);
  near(groundDistScreen(CONFIG, 0, 0, 0, 100), 100 * SY, 1e-9);
  // Wider goal mouth in logical pixels: 400 world y * 0.26 = 104 px (was 81 px).
  near(P.goalHalfWidth * 2 * SY, 104, 0.01, 'goal mouth width in logical px');
  assert.ok(P.goalHalfWidth * 2 * SY > 81.05 * 1.2, 'goal mouth at least 20% wider on screen');
});

// ===========================================================================
section('MatchEngine setup, states & controls');
// ===========================================================================

test('engine boots in menu with 3 outfield players + goalkeeper per team', () => {
  const e = new HeadlessMatch({ autoStart: false }).engine;
  assert.equal(e.state, 'menu');
  assert.deepEqual(e.score, [0, 0]);
  assert.equal(e.players.length, 8);
  for (let t = 0; t < 2; t++) {
    const roles = e.players.slice(t * 4, t * 4 + 4).map((p) => p.role);
    assert.deepEqual(roles, ['GK', 'DEF', 'MID', 'FWD']);
    assert.equal(e.players[t * 4].isGK, true);
    assert.equal(e.players[t * 4 + 1].isGK, false);
    assert.equal(e.players[t * 4 + 2].isGK, false);
    assert.equal(e.players[t * 4 + 3].isGK, false);
    for (let i = 0; i < 4; i++) {
      const p = e.players[t * 4 + i];
      assert.equal(p.team, t);
      assert.equal(p.idx, i);
      assert.equal(p.id, t * 4 + i);
    }
  }
  assert.equal(e.players[0].palette.kit.primary, CONFIG.theme.teams[0].gk.primary);
  assert.equal(e.players[4].palette.kit.primary, CONFIG.theme.teams[1].gk.primary);
  assert.notEqual(e.players[0].palette.kit.primary, e.players[3].palette.kit.primary);
  assert.equal(e.camX, PR.menuCamX);
});

test('1P vs CPU: countdown then live play, human controls one outfield player', () => {
  const m = new HeadlessMatch({ autoStart: false });
  const e = m.engine;
  e.startMatch('cpu', 'hard');
  assert.equal(e.state, 'countdown');
  assert.equal(e.countdownMode, 'start');
  assert.equal(e.countdownTotal, M.startCountdown);
  assert.deepEqual(e.humanTeams, [true, false]);
  assert.deepEqual(e.controlled, [3, -1]);
  assert.equal(e.mode, 'cpu');
  assert.equal(e.difficulty, 'hard');
  m.step(M.startCountdown - 0.05);
  assert.equal(e.state, 'countdown');
  m.step(0.1);
  assert.equal(e.state, 'play');
  assert.ok(e.goFlashTimer > 0, 'GO! flash armed');
  assert.ok(e.timeLeft > M.duration - 0.2);
});

test('2P local: both teams are human controlled', () => {
  const m = new HeadlessMatch({ mode: '2p', difficulty: 'easy' });
  m.toPlay();
  const e = m.engine;
  assert.deepEqual(e.humanTeams, [true, true]);
  assert.deepEqual(e.controlled, [3, 3]);
  assert.equal(e.controlledPlayer(0).id, 3);
  assert.equal(e.controlledPlayer(1).id, 7);
  assert.equal(e.teamAIs[0]._skill(), CONFIG.ai.teammate);
  assert.equal(e.teamAIs[1]._skill(), CONFIG.ai.teammate);
});

test('kickoff formation: 3v3 shape on the shorter pitch, camera snapped to kickoff view', () => {
  const m = new HeadlessMatch({ mode: '2p' });
  const e = m.toPlay();
  assert.equal(e.ball.x, CX);
  assert.equal(e.ball.y, P.goalCenterY);
  assert.equal(e.ball.z, R);
  assert.ok(e.players[3].x < CX, 'KINGS FWD starts left of the ball');
  assert.ok(e.players[7].x > CX, 'OWLS FWD starts right of the ball');
  assert.equal(e.players[0].x, 38);
  assert.equal(e.players[4].x, L - 34);
  near(e.camX, PR.kickoffCamX, 0.01, 'kickoff camera');
  near(e.camX, CX - VISIBLE / 2, 0.01, 'kickoff camera is centred on the ball');
  assert.ok(e.players[1].x < e.players[2].x && e.players[2].x < e.players[3].x, 'KINGS 1-2-3 shape');
  assert.ok(e.players[5].x > e.players[6].x && e.players[6].x > e.players[7].x, 'OWLS mirrored shape');
  for (const p of e.players) {
    assert.ok(p.x > 20 && p.x < L - 20, 'everyone on the pitch');
    assert.ok(p.y > 200 && p.y < P.depth - 200, 'everyone starts infield');
    assert.equal(p.z, 0);
  }
});

// ===========================================================================
section('Movement (single speed, no sprint) & freestyle skills (no jumping)');
// ===========================================================================

test('8-direction human movement is screen-isotropic and snaps facing', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 80, CY);
  m.place(7, L - 200, CY);
  m.placeBall(CX + 300, CY);
  m.step(0.2);
  assert.equal(e.controlled[0], 3, 'control stays on #3 while the switch lock is active');
  const p = e.players[3];
  const x0 = p.x;
  const y0 = p.y;

  m.hold(0, { moveX: 1, moveY: 0 });
  m.step(0.5);
  near(p.vx, PL.runSpeed, 0.8, 'horizontal top speed');
  near(p.vy, 0, 1e-6);
  assert.ok(p.x - x0 > 55, 'moved right at the slower run speed');
  near(p.speedLogical, PL.runSpeed * SX, 0.6, 'horizontal logical speed');

  m.hold(0, { moveX: 0, moveY: -1 });
  m.step(0.4);
  near(p.vy, -PL.runSpeed * DF, 2, 'upward world y velocity');
  near(p.speedLogical, PL.runSpeed * SX, 0.8, 'vertical screen speed equals horizontal screen speed');
  assert.ok(p.y < y0 - 50, 'moved towards far touchline');
  assert.equal(p.faceDir, 4, 'facing north (N)');

  m.hold(0, { moveX: 1, moveY: -1 });
  m.step(0.35);
  const d = 0.70710678;
  near(p.vx, PL.runSpeed * d, 1.2, 'diagonal vx');
  near(p.vy, -PL.runSpeed * d * DF, 2.5, 'diagonal vy');
  near(p.speedLogical, PL.runSpeed * SX, 0.8, 'diagonal is not faster than straight');
  assert.equal(p.faceDir, 5, 'facing north-east (NE)');
  assert.equal(p.z, 0);
  assert.equal(p.onGround, true);

  m.clearRaw();
  m.step(0.35);
  near(p.speedLogical, 0, 0.5, 'stops when keys released');
});

test('slower single-speed characters: run speed matches tuning, sprint input ignored, margins clamp', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(7, L - 300, CY);
  const p = e.players[3];
  const clampLab = (x, y) => {
    m.place(3, x, y);
    m.placeBall(CX + 40, CY);
    m.step(0.05);
  };
  // "Sprint" is gone: holding the old sprint input changes nothing.
  clampLab(CX - 100, CY);
  m.hold(0, { moveX: 1, moveY: 0, sprintHeld: true });
  m.step(0.8);
  assert.equal(p.sprinting, false, 'never enters a sprint state');
  near(p.vx, PL.runSpeed, 0.8, 'sprint input does not exceed the slower run speed');
  assert.equal(p.stamina, PL.staminaMax, 'stamina no longer drains');
  // Walk into the bottom-right corner: clamps at the margins even with the wider field.
  clampLab(L - 70, P.depth - 70);
  m.hold(0, { moveX: 1, moveY: 1, sprintHeld: true });
  m.step(0.9);
  near(p.x, L - PL.marginX, 0.01, 'clamped at right margin');
  near(p.y, P.depth - PL.marginY, 0.01, 'clamped at near margin');
  // Walk into the top-left corner.
  clampLab(70, 70);
  m.hold(0, { moveX: -1, moveY: -1, sprintHeld: true });
  m.step(0.9);
  near(p.x, PL.marginX, 0.01, 'clamped at left margin');
  near(p.y, PL.marginY, 0.01, 'clamped at far margin');
});

test('no sprint: skill burst is the only extra gear (≈1.17x run speed)', () => {
  const m = live2P();
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 120, CY);
  m.place(7, L - 220, CY - 160);
  m.placeBall(CX + 260, CY);
  const p = m.engine.players[3];
  m.step(0.08);
  m.hold(0, { moveX: 1, moveY: 0 });
  m.step(0.6);
  near(p.vx, PL.runSpeed, 0.8, 'plain running at the single run speed');
  // Holding the old sprint input keeps the exact same speed and full stamina.
  m.hold(0, { moveX: 1, sprintHeld: true });
  m.step(0.5);
  near(p.vx, PL.runSpeed, 0.8, 'held sprint input ignored');
  assert.equal(p.sprinting, false);
  assert.equal(p.stamina, PL.staminaMax, 'no stamina drain');
  assert.equal(PL.sprintMultiplier, undefined, 'no sprint multiplier in config');
  assert.equal(PL.sprintDrain, undefined, 'no sprint drain in config');
  assert.equal(PL.sprintMinStart, undefined, 'no sprint gate in config');
  // The freestyle skill gives a short 17% burst above running.
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  m.step(0.12);
  near(p.vx, PL.runSpeed * PL.skill.speedBoost, 1.5, 'skill burst top speed');
  assert.ok(p.vx > PL.runSpeed * 1.1 && p.vx < PL.runSpeed * 1.25, 'skill is the only modest speed burst');
});

test('SKILL (Space): never jumps, cycles stepover → spin → flick, bursts and cools down', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 80, 420);
  m.place(7, L - 200, 200);
  m.placeBall(CX + 360, CY); // far from the ball: pure freestyle move
  m.step(0.08);
  const p = e.players[3];
  const S = PL.skill;
  const y0 = p.y;

  m.hold(0, { moveX: 1, moveY: 0 });
  m.raw[0].skillDown = true;
  m.step(DT);
  assert.equal(p.skillKind, 0, 'first skill is the stepover');
  assert.ok(p.skillTimer > 0);
  near(p.vx, PL.runSpeed * S.speedBoost, 6, 'skill starts with an immediate burst of pace');
  assert.equal(p.z, 0, 'no jump: feet stay on the ground');
  assert.equal(p.onGround, true);
  assert.equal(p.vy, 0);
  assert.equal(p.faceDir, 6, 'bursts along the input direction (east)');
  assert.ok(fx.activeCount > 0, 'sparkles/dust spawned');
  assert.ok(e.crowdExcite >= 0.3, 'crowd buzzes');
  m.raw[0].skillDown = false;

  // Keep moving: skill speed is a modest burst above the single run speed and
  // the player never leaves the ground.
  let maxZ = 0;
  m.step(0.25);
  maxZ = Math.max(maxZ, p.z);
  assert.ok(p.skillTimer > 0, 'still mid-skill');
  near(p.vx, PL.runSpeed * S.speedBoost, 1.5, 'boosted top speed during the skill');
  assert.ok(p.vx < PL.runSpeed * 1.25, 'skill burst is modest (no sprint tier anymore)');
  assert.ok(p.vx > PL.runSpeed, 'skill is faster than plain running');
  assert.equal(p.onGround, true);
  assert.ok(Math.abs(p.y - y0) < 0.01, 'burst stays on the chosen line');

  // Finish the skill, then try to press again during cooldown: ignored.
  m.step(0.2);
  assert.equal(p.skillTimer, 0, 'skill animation finished');
  assert.ok(p.skillCooldown > 0.05, 'cooldown still running');
  assert.ok(m.stepUntil((en) => en.players[3].skillCooldown <= 0.26, 0.5));
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  assert.equal(p.skillTimer, 0, 'skill ignored during cooldown');
  assert.equal(p.skillKind, 0, 'kind unchanged by ignored press');

  // After the cooldown: spin, then flick, then back to stepover.
  m.step(0.2);
  assert.equal(p.skillCooldown, 0);
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  assert.equal(p.skillKind, 1, 'second skill is the spin');
  assert.ok(p.skillTimer > 0);
  m.step(0.45);
  m.step(0.25);
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  assert.equal(p.skillKind, 2, 'third skill is the freestyle flick');
  assert.ok(p.skillTimer > 0);
  maxZ = Math.max(maxZ, p.z);
  assert.equal(maxZ, 0, 'player z stayed 0 for every skill frame');

  m.step(0.45);
  m.step(0.25);
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  assert.equal(p.skillKind, 0, 'skills cycle back to the stepover');
  assert.ok(p.skillTimer > 0);
});

test('skill gives an aesthetic pace burst with the ball and keeps close control', () => {
  // Compare 0.3s of movement with and without a skill press from the same spot.
  const run = (useSkill) => {
    const m = attackLab();
    m.hold(0, { moveX: 1, moveY: 0 });
    m.step(0.05);
    const p = m.engine.players[3];
    const x0 = p.x;
    let minDist = Infinity;
    let maxDist = 0;
    if (useSkill) {
      m.raw[0].skillDown = true;
      m.step(DT);
      m.raw[0].skillDown = false;
    }
    const steps = 31;
    for (let i = 0; i < steps; i++) {
      m.step(DT);
      const d = groundDistScreen(CONFIG, p.x, p.y, m.engine.ball.x, m.engine.ball.y);
      minDist = Math.min(minDist, d);
      maxDist = Math.max(maxDist, d);
    }
    return { dx: p.x - x0, minDist, maxDist, ctrl: m.engine.ballController === p, ballX: m.engine.ball.x, px: p.x };
  };
  const plain = run(false);
  const sk = run(true);
  assert.ok(sk.dx > plain.dx + 6, `skill burst covers more ground (${sk.dx.toFixed(1)} vs ${plain.dx.toFixed(1)})`);
  assert.equal(sk.ctrl, true, 'keeps close control through the skill');
  assert.ok(sk.maxDist < PL.controlRadius + 6, 'ball stays at the feet during the skill');
  assert.ok(sk.ballX > sk.px, 'ball is pushed ahead');
  assert.ok(plain.maxDist < PL.controlRadius + 6, 'plain dribble keeps the ball close');
});

test('skill is ignored while charging a shot; charging still works', () => {
  const m = attackLab();
  const p = m.engine.players[3];
  m.hold(0, { shootHeld: true });
  m.step(0.1);
  assert.equal(p.charging, true);
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  assert.equal(p.skillTimer, 0, 'cannot start a skill mid-charge');
  assert.equal(p.skillKind, -1);
  assert.equal(p.charging, true, 'charge continues');
  assert.equal(p.z, 0);
});

/** Small lab for combo skill tests: P1 #3 with the ball at their feet near centre. */
function skillLab(fx = null) {
  const m = live2P(fx);
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 70, 390, 1, 0);
  m.place(7, CX + 300, 240, -1, 0);
  m.placeBall(CX - 56, 390);
  m.step(0.17);
  assert.equal(m.engine.ballController && m.engine.ballController.id, 3, 'skill lab: ball at P1 feet');
  return m;
}

/** Hold a direction for 80 ms, then release for 50 ms (one quick direction tap). */
function tapDir(m, axis, sign) {
  m.hold(0, axis === 'x' ? { moveX: sign, moveY: 0 } : { moveX: 0, moveY: sign });
  m.step(0.08);
  m.hold(0, { moveX: 0, moveY: 0 });
  m.step(0.05);
}

/** Hold a direction and press Skill during the hold, then clear inputs. */
function holdAndSkill(m, axis, sign) {
  m.hold(0, axis === 'x' ? { moveX: sign, moveY: 0 } : { moveX: 0, moveY: sign });
  m.step(0.08);
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  m.clearRaw(0);
}

test('combo skills: quick direction taps + Skill fire Rainbow, Elastico and Hocus Pocus', () => {
  // LEFT → RIGHT → SKILL = RAINBOW DRIBBLE
  const fx1 = new Effects(CONFIG);
  const m1 = skillLab(fx1);
  tapDir(m1, 'x', -1);
  holdAndSkill(m1, 'x', 1);
  const p1 = m1.engine.players[3];
  const b1 = m1.engine.ball;
  assert.equal(p1.skillKind, 3, 'RAINBOW is skill kind 3');
  assert.equal(p1.lastCombo, 'rainbow');
  assert.ok(p1.skillTimer > 0);
  assert.ok(fx1.popups.some((p) => p.active && p.text === 'RAINBOW!'), 'RAINBOW! pop-up');
  assert.equal(b1.lastKickType, 'skill', 'rainbow flick launches the ball');
  assert.equal(b1.noControlId, 3);
  assert.ok(b1.vz > 300, 'ball is scooped up');
  assert.ok(b1.z > R, 'ball leaves the ground');
  assert.ok(b1.vx > 200, 'ball arcs forward in the last tapped direction');
  assert.equal(p1.z, 0, 'the player never jumps');
  m1.step(0.12);
  assert.ok(b1.z > R + 10, 'ball climbs in its rainbow arc');
  assert.equal(m1.engine.ballController, null, 'ball is loose during the rainbow arc');

  // RIGHT → LEFT → SKILL = ELASTICO
  const m2 = skillLab();
  tapDir(m2, 'x', 1);
  holdAndSkill(m2, 'x', -1);
  const p2 = m2.engine.players[3];
  const b2 = m2.engine.ball;
  assert.equal(p2.skillKind, 4);
  assert.equal(p2.lastCombo, 'elastico');
  near(p2.vx, -PL.runSpeed * PL.skill.combos.elastico.boost, 8, 'elastico bursts to the left');
  assert.equal(b2.lastKickType, 'skill');
  assert.ok(b2.vx < -300, 'ball is whipped to the left');
  m2.step(0.12);
  assert.ok(b2.x < CX - 20, 'ball travels left with the burst');
  assert.equal(m2.engine.ballController && m2.engine.ballController.id, 3, 'still close-controlled after the whip');

  // UP → DOWN → SKILL = HOCUS POCUS
  const m3 = skillLab();
  m3.place(3, CX - 70, 360, 1, 0);
  m3.placeBall(CX - 70, 374);
  m3.step(0.12);
  assert.equal(m3.engine.ballController && m3.engine.ballController.id, 3);
  tapDir(m3, 'y', -1);
  holdAndSkill(m3, 'y', 1);
  const p3 = m3.engine.players[3];
  const b3 = m3.engine.ball;
  assert.equal(p3.skillKind, 5);
  assert.equal(p3.lastCombo, 'hocus');
  assert.equal(b3.lastKickType, 'skill');
  assert.ok(b3.vy > 200, 'ball is flicked down the screen');
  assert.ok(b3.vz > 100, 'with a little hop');
  m3.step(0.1);
  assert.ok(p3.y > 390, 'player glides down the screen');
  assert.ok(b3.y > 420, 'ball travels down the screen');

  // DOWN → UP also counts as Hocus Pocus, moving up the screen.
  const m4 = skillLab();
  m4.place(3, CX - 70, 420, 1, 0);
  m4.placeBall(CX - 70, 406);
  m4.step(0.12);
  tapDir(m4, 'y', 1);
  holdAndSkill(m4, 'y', -1);
  const p4 = m4.engine.players[3];
  const b4 = m4.engine.ball;
  assert.equal(p4.skillKind, 5);
  assert.equal(p4.lastCombo, 'hocus');
  assert.ok(b4.vy < -150, 'reverse vertical order flicks the ball upward');
});

test('combos need quick two-direction taps; plain Skill still cycles stepover → spin → flick', () => {
  // A single direction tap + Skill is not a combo.
  const m1 = skillLab();
  tapDir(m1, 'x', -1);
  m1.raw[0].skillDown = true;
  m1.step(DT);
  m1.raw[0].skillDown = false;
  assert.equal(m1.engine.players[3].skillKind, 0, 'single tap => plain stepover');
  assert.equal(m1.engine.players[3].lastCombo, null);

  // Taps too far apart (slower than comboWindow) are not a combo.
  const m2 = skillLab();
  tapDir(m2, 'x', -1);
  m2.step(0.9);
  holdAndSkill(m2, 'x', 1);
  assert.equal(m2.engine.players[3].skillKind, 0, 'slow taps => plain stepover');
  assert.equal(m2.engine.players[3].lastCombo, null);

  // Combos do not disturb the plain cycle: plain 0 → combo → plain 1 → plain 2 → plain 0.
  const m3 = skillLab();
  m3.placeBall(CX + 360, CY); // ball out of reach for these freestyle checks
  m3.raw[0].skillDown = true;
  m3.step(DT);
  m3.raw[0].skillDown = false;
  assert.equal(m3.engine.players[3].skillKind, 0, 'first plain press = stepover');
  m3.step(0.72);
  tapDir(m3, 'x', -1);
  holdAndSkill(m3, 'x', 1);
  assert.equal(m3.engine.players[3].skillKind, 3, 'combo rainbow in between');
  assert.equal(m3.engine.players[3].lastCombo, 'rainbow');
  m3.step(0.72);
  m3.clearRaw(0);
  m3.raw[0].skillDown = true;
  m3.step(DT);
  m3.raw[0].skillDown = false;
  assert.equal(m3.engine.players[3].skillKind, 1, 'next plain press continues with spin');
  assert.equal(m3.engine.players[3].lastCombo, null);
  m3.step(0.72);
  m3.raw[0].skillDown = true;
  m3.step(DT);
  m3.raw[0].skillDown = false;
  assert.equal(m3.engine.players[3].skillKind, 2, 'then the flick');
  m3.step(0.72);
  m3.raw[0].skillDown = true;
  m3.step(DT);
  m3.raw[0].skillDown = false;
  assert.equal(m3.engine.players[3].skillKind, 0, 'then back to stepover');
});

test('map selection: dusk and morning backdrops switch through setMap/startMatch', () => {
  const m = new HeadlessMatch({ autoStart: false });
  const e = m.engine;
  assert.equal(e.map, 'dusk', 'default backdrop is dusk');
  assert.equal(e.setMap('morning'), true);
  assert.equal(e.map, 'morning');
  assert.equal(e.setMap('volcano'), false, 'unknown ids are rejected');
  assert.equal(e.map, 'morning', 'rejected ids leave the map unchanged');
  e.startMatch('cpu', 'easy');
  assert.equal(e.map, 'morning', 'startMatch without a map keeps the current selection');
  e.startMatch('cpu', 'easy', 'dusk');
  assert.equal(e.map, 'dusk');
  m.toPlay();
  assert.equal(e.state, 'play');
  assert.equal(e.map, 'dusk');
  e.toMenu();
  assert.equal(e.map, 'dusk', 'toMenu keeps the last selected backdrop');
  e.startMatch('2p', 'medium', 'morning');
  assert.equal(e.map, 'morning');
  assert.equal(e.mode, '2p');
  assert.equal(e.state, 'countdown');
  e.startMatch('cpu', 'hard', 'atlantis');
  assert.equal(e.map, 'dusk', 'invalid map in startMatch falls back to dusk');
});

// ===========================================================================
section('Shooting: charge, aim, power, whiff, trail');
// ===========================================================================

test('hold shoot to charge, aim with movement, release to strike', () => {
  const fx = new Effects(CONFIG);
  const m = attackLab(fx);
  const e = m.engine;
  const p = e.players[3];
  m.hold(0, { moveX: 1, moveY: -1, shootHeld: true });
  m.step(0.45);
  assert.equal(p.charging, true);
  assert.ok(p.charge > 0.3 && p.charge < 0.65, `charge builds while held (${p.charge.toFixed(2)})`);
  near(p.aimX, Math.SQRT1_2, 0.001, 'aim x follows movement');
  near(p.aimY, -Math.SQRT1_2, 0.001, 'aim y follows movement');
  assert.equal(p.stats.shots, 0, 'no shot before release');
  assert.ok(p.speedLogical < PL.runSpeed * PL.chargeMoveMultiplier * SX + 1.5, 'slowed while charging');
  assert.equal(p.z, 0, 'shooting never involves jumping');
  // Change aim mid-charge.
  m.hold(0, { moveX: 0, moveY: 1, shootHeld: true });
  m.step(0.08);
  near(p.aimX, 0, 0.001);
  near(p.aimY, 1, 0.001);
  // Aim back up-right and release.
  m.hold(0, { moveX: 1, moveY: -1, shootHeld: true });
  m.step(0.1);
  const chargeAtRelease = p.charge;
  m.hold(0, { moveX: 0, moveY: 0, shootHeld: false });
  m.step(DT);
  assert.equal(p.charging, false);
  assert.equal(p.charge, 0);
  assert.equal(p.stats.shots, 1);
  const b = e.ball;
  assert.equal(b.lastKickType, 'shot');
  assert.equal(b.lastKickerId, 3);
  assert.equal(b.lastTouchTeam, 0);
  assert.equal(b.shotActive, true);
  assert.equal(b.emitTrail, true, 'charged shot emits a trail');
  assert.ok(b.vx > 0 && b.vy < 0, 'shot travels up-right on screen');
  const expectSpeed =
    (PL.shotMinSpeed + (PL.shotMaxSpeed - PL.shotMinSpeed) * Math.pow(chargeAtRelease, PL.shotPowerCurve)) * SX;
  const screenSpeed = Math.hypot(b.vx * SX, b.vy * SY);
  near(screenSpeed, expectSpeed, 12, 'shot speed matches power curve');
  near((b.vx * SX) / screenSpeed, Math.SQRT1_2, 0.02, 'shot direction x');
  near((b.vy * SY) / screenSpeed, -Math.SQRT1_2, 0.02, 'shot direction y');
  assert.ok(b.vz > 30, 'shot has loft');
  assert.ok(p.kickAnimTimer > 0);
  assert.ok(e.crowdExcite > 0.3, 'crowd excited by the shot');
  assert.ok(fx.shakeTime > 0 || chargeAtRelease < CONFIG.fx.shake.shotChargeThreshold, 'charge shake for strong shots');
  m.step(0.06);
  let trail = 0;
  for (let i = 0; i < b.trailCap; i++) if (b.trailLife[i] > 0) trail++;
  assert.ok(trail > 0, 'trail afterimage recorded');
});

test('longer charge produces a faster shot', () => {
  const speeds = [];
  for (const holdTime of [0.16, 0.62]) {
    const m = attackLab();
    m.hold(0, { moveX: 1, moveY: 0, shootHeld: true });
    m.step(holdTime);
    const charge = m.engine.players[3].charge;
    m.hold(0, { moveX: 0, moveY: 0, shootHeld: false });
    m.step(DT);
    const b = m.engine.ball;
    speeds.push({ holdTime, charge, speed: Math.hypot(b.vx * SX, b.vy * SY) });
  }
  assert.ok(speeds[1].charge > speeds[0].charge + 0.35, 'longer hold charges more');
  assert.ok(speeds[1].speed > speeds[0].speed + 70, 'longer hold shoots harder');
});

test('shot cannot start when far from the ball; whiff when the ball leaves mid-charge', () => {
  const m = attackLab();
  const e = m.engine;
  const p = e.players[3];
  m.hold(0, { shootHeld: true });
  m.step(0.1);
  assert.equal(p.charging, true);
  m.placeBall(CX + 260, 300);
  e.ball.vx = 0;
  e.ball.vy = 0;
  m.hold(0, { shootHeld: false });
  m.step(0.05);
  assert.equal(p.stats.shots, 0, 'no shot counted for a whiff');
  assert.equal(p.kickAnimType, 'whiff');
  assert.notEqual(e.ball.lastKickType, 'shot', 'ball was not struck');
  m.step(0.4);
  m.placeBall(CX + 350, 300);
  m.hold(0, { shootHeld: true });
  m.step(0.15);
  assert.equal(p.charging, false, 'cannot charge away from the ball');
  assert.equal(p.stats.shots, 0);
});

test('aiming up adds loft compared with drilling the ball low', () => {
  const m = attackLab();
  m.hold(0, { moveX: 1, moveY: -1, shootHeld: true });
  m.step(0.2);
  m.hold(0, { moveX: 0, moveY: 0, shootHeld: false });
  m.step(DT);
  const high = m.engine.ball.vz;
  const m2 = attackLab();
  m2.hold(0, { moveX: 1, moveY: 1, shootHeld: true });
  m2.step(0.2);
  m2.hold(0, { moveX: 0, moveY: 0, shootHeld: false });
  m2.step(DT);
  const low = m2.engine.ball.vz;
  assert.ok(high > low + 20, `upward-aimed shot lofts more (${high.toFixed(1)} vs ${low.toFixed(1)})`);
});

// ===========================================================================
section('Passing, switching & pass-chain pop-ups');
// ===========================================================================

test('G passes to the teammate matching the held direction and switches control', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  m.place(3, CX - 120, CY);
  m.place(2, CX + 40, 330);
  m.place(1, CX + 40, 440);
  m.placeBall(CX - 106, CY);
  m.step(0.1);
  doPass(m, 0, 1, -1);
  const b = e.ball;
  assert.equal(b.lastKickType, 'pass');
  assert.equal(b.lastPasserId, 3);
  assert.equal(b.passTargetId, 2, 'aiming up-right selects MID above');
  assert.equal(b.passTeam, 0);
  assert.equal(e.controlled[0], 2, 'control switches to the receiver');
  assert.ok(b.vx > 0 && b.vy < 0, 'ball travels up-right');
  assert.ok(b.vz > 0, 'ground pass has a small lift');
  assert.equal(e.players[3].stats.passes, 1);
  assert.equal(e.players[3].kickAnimType, 'pass');
  m.stepUntil((en) => en.passChain[0] >= 1, 1.2);
  assert.equal(e.passChain[0], 1, 'pass completed');
  assert.equal(e.lastCompletedPass.passerId, 3);
  assert.equal(e.lastCompletedPass.receiverId, 2);
  assert.equal(b.passTargetId, -1, 'pass target cleared after trap');
  assert.equal(e.ballController.id, 2, 'receiver has close control');
  assert.ok(groundDistScreen(CONFIG, e.players[2].x, e.players[2].y, b.x, b.y) < PL.controlRadius + 4);
});

test('pass direction picks the other teammate when aiming down-right', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  for (const ai of e.teamAIs) ai._moveToward = () => 0; // teammates hold their scripted spots
  m.place(3, CX - 120, CY);
  m.place(2, CX + 40, CY - 55);
  m.place(1, CX + 40, CY + 55);
  m.placeBall(CX - 106, CY);
  doPass(m, 0, 1, 1);
  assert.equal(e.ball.lastKickType, 'pass');
  assert.equal(e.ball.passTargetId, 1, 'aiming down-right selects DEF below');
  assert.equal(e.controlled[0], 1);
  assert.ok(e.ball.vy > 0, 'ball travels down-right');
});

test('passing without holding a direction uses the best open teammate ahead', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  for (const ai of e.teamAIs) ai._moveToward = () => 0;
  m.place(3, CX - 120, CY);
  m.place(2, CX + 175, CY - 60);
  m.place(1, CX - 160, CY + 60);
  m.placeBall(CX - 106, CY);
  doPass(m, 0, 0, 0);
  assert.equal(e.ball.lastKickType, 'pass');
  assert.equal(e.ball.passTargetId, 2, 'prefers the forward option');
});

test('AI pass selection ignores the goalkeeper unless explicitly aimed at', () => {
  const m = attackLab();
  const e = m.engine;
  // Keeper right behind the passer, one teammate ahead and one off to the side.
  m.place(0, CX - 165, CY);
  m.place(2, CX + 190, 330);
  m.place(1, CX - 60, 600);
  m.step(0.05);
  const passer = e.players[3];
  const nonExplicit = e.selectPassTarget(passer, 1, 0, false);
  assert.ok(nonExplicit, 'found a target');
  assert.equal(nonExplicit.idx, 2, 'never picks the keeper implicitly');
  const out = e.selectOutletTarget(passer);
  assert.ok(out && out.idx !== 0, 'outlet target is outfield');
  // Explicitly aiming backwards at the keeper selects him.
  const d2 = { x: 0, y: 0 };
  const dist = dirToScreen(CONFIG, e.ball.x, e.ball.y, e.players[0].x, e.players[0].y, d2);
  assert.ok(dist > 0);
  const explicit = e.selectPassTarget(passer, d2.x, d2.y, true);
  assert.equal(explicit.idx, 0, 'explicit back-pass can reach the keeper');
});

test('fresh pass cannot be poached by a teammate standing on the passer', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  for (const ai of e.teamAIs) ai._moveToward = () => 0;
  m.place(3, CX - 120, CY);
  m.place(2, CX + 100, CY - 45);
  m.place(1, CX - 78, CY); // right next to the ball, between passer and target
  m.place(7, L - 200, CY - 160); // opponent far away so the forward target is clearly the best option
  m.placeBall(CX - 106, CY);
  m.step(0.05);
  doPass(m, 0, 1, -1);
  assert.equal(e.ball.lastKickType, 'pass');
  assert.equal(e.ball.passTargetId, 2);
  m.step(0.12);
  assert.equal(e.ball.lastKickType, 'pass', 'teammate has not stolen the pass during the lockout window');
  assert.notEqual(e.ballController && e.ballController.id, 1, 'poacher is not credited with control');
  m.stepUntil((en) => en.passChain[0] >= 1, 1.2);
  assert.equal(e.passChain[0], 1);
  assert.equal(e.lastCompletedPass.receiverId, 2);
});

test('three completed passes in a row trigger the GREAT PASS! pop-up', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  for (const ai of e.teamAIs) ai._moveToward = () => 0; // receivers hold their spots for the scripted triangle
  m.place(3, CX - 120, CY);
  m.place(2, CX, CY - 85);
  m.place(1, CX, CY + 85);
  m.placeBall(CX - 106, CY);
  m.step(0.05);

  // Pass 1: FWD #3 -> MID #2 (aim up-right).
  doPass(m, 0, 1, -1);
  assert.equal(e.ball.passTargetId, 2);
  assert.ok(m.stepUntil((en) => en.passChain[0] >= 1, 1.2), 'pass 1 completed');
  assert.equal(e.controlled[0], 2);
  m.step(0.05);

  // Pass 2: MID #2 -> DEF #1 (aim straight down).
  doPass(m, 0, 0, 1);
  assert.equal(e.ball.lastKickType, 'pass');
  assert.equal(e.ball.passTargetId, 1, 'second pass goes to DEF');
  assert.ok(m.stepUntil((en) => en.passChain[0] >= 2, 1.2), 'pass 2 completed');
  assert.equal(e.controlled[0], 1);
  m.step(0.05);

  // Pass 3: DEF #1 -> either teammate (aim left). Teammates have been drifting
  // back to their formation spots, so just require a completed third pass.
  doPass(m, 0, -1, -0.2);
  assert.equal(e.ball.lastKickType, 'pass');
  const thirdTarget = e.ball.passTargetId >= 0 ? e.players[e.ball.passTargetId] : null;
  assert.ok(thirdTarget && thirdTarget.team === 0 && thirdTarget.idx !== 1, 'third pass goes to an outfield teammate');
  assert.ok(m.stepUntil((en) => en.passChain[0] >= 3, 1.2), 'pass 3 completed');
  assert.ok(
    fx.popups.some((p) => p.active && p.text === 'GREAT PASS!'),
    'GREAT PASS! pop-up fired on the third completion',
  );
  assert.ok(e.crowdExcite >= 0.7, 'crowd excited by the passing move');
  const totalPasses = e.players.slice(0, 4).reduce((s, p) => s + p.stats.passes, 0);
  assert.equal(totalPasses, 3, 'three passes recorded');
});

test('manual switch cycles outfield players with G and locks auto-switching', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 0);
  m.park([1, 2, 3, 7]);
  m.place(3, CX - 120, CY);
  m.place(2, CX + 180, 300);
  m.place(1, CX - 220, 520);
  m.place(7, L - 160, 280);
  m.placeBall(CX - 80, CY); // 40 world ≈ 25 logical px from #3: too far to pass, close enough to keep control
  m.step(0.05);
  assert.equal(e.controlled[0], 3);
  assert.equal(e.controlLock[0], 0);

  m.raw[0].passDown = true;
  m.step(DT);
  assert.equal(e.controlled[0], 1, '3 -> 1');
  assert.ok(e.controlLock[0] > 0.9, 'switch lock engaged');

  m.raw[0].passDown = true;
  m.step(DT);
  assert.equal(e.controlled[0], 2, '1 -> 2');

  m.raw[0].passDown = true;
  m.step(DT);
  assert.equal(e.controlled[0], 3, '2 -> 3');

  // Once the lock expires, auto-control picks the outfield player nearest the ball.
  m.placeBall(CX + 185, 303); // next to #2
  m.step(1.3);
  assert.equal(e.controlled[0], 2, 'auto-switch chooses nearest teammate');
});

test('auto-control follows a pass in flight to its receiver and back to nearest', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  for (const ai of e.teamAIs) ai._moveToward = () => 0;
  m.place(3, CX - 120, CY);
  m.place(2, CX + 140, CY - 40);
  m.place(1, CX - 220, CY + 60);
  m.placeBall(CX - 106, CY);
  doPass(m, 0, 1, 0);
  assert.equal(e.controlled[0], 2, 'control jumps to pass target immediately');
  // Loose ball near #1 after lock expiry switches control to #1 when he is nearest.
  m.lockControl(3, 3, 0);
  m.placeBall(CX - 214, 522);
  e.ball.vx = 0;
  e.ball.vy = 0;
  e.ball.passTargetId = -1;
  e.ball.passTeam = -1;
  m.step(0.05);
  assert.equal(e.controlled[0], 1, 'nearest outfield player selected');
});

// ===========================================================================
section('Tackling, blocks & contacts');
// ===========================================================================

test('slide tackle (H): slides, stuns the ball carrier, pokes the ball, shows TACKLE!', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 110, CY);
  m.place(7, CX - 62, CY);
  m.placeBall(CX - 76, CY); // nearest to P2 #7 so P2 has the ball
  m.step(0.08);
  assert.equal(e.ballController && e.ballController.id, 7, 'P2 #7 has close control');
  const p1 = e.players[3];
  const p2 = e.players[7];
  m.hold(0, { moveX: 1 });
  m.raw[0].tackleDown = true;
  m.step(DT);
  assert.equal(p1.state, 'slide');
  assert.ok(p1.slideTimer > 0 && p1.slideCooldown > 0);
  near(p1.vx, PL.slideSpeed, 20, 'slide launches at the slower slideSpeed');
  m.clearRaw(0);
  assert.ok(m.stepUntil((en) => en.players[3].stats.tackles >= 1, 0.4), 'slide connected');
  assert.equal(p2.state, 'stunned', 'victim stumbled');
  assert.ok(p2.stateTimer > 0.1, 'stun timer running');
  assert.ok(fx.popups.some((p) => p.active && p.text === 'TACKLE!'), 'TACKLE! pop-up');
  assert.equal(p1.slideHitDone, true);
  assert.ok(e.crowdExcite > 0.5, 'crowd excited by the tackle');
  // The stunned player cannot use inputs (move / sprint / shoot) while down.
  m.hold(1, { moveX: -1, sprintHeld: true, shootHeld: true });
  m.step(0.12);
  assert.equal(p2.state, 'stunned', 'still down');
  assert.equal(p2.charging, false, 'stunned player cannot charge a shot');
  assert.equal(p2.sprinting, false, 'stunned player cannot sprint');
  m.clearRaw(1);
  m.step(0.3);
  assert.equal(p2.state, 'stunned', 'stun lasts about slideStunTime');
  m.step(0.4);
  assert.equal(p2.state, 'normal', 'recovers after the stun');
});

test('slide cannot be spammed during cooldown (and there is no jump to dodge with)', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 110, CY);
  m.place(7, L - 220, CY);
  m.placeBall(CX + 160, CY);
  m.step(0.05);
  const p = e.players[3];
  m.hold(0, { moveX: 1 });
  m.raw[0].tackleDown = true;
  m.step(DT);
  assert.equal(p.state, 'slide');
  m.step(0.4); // slide (0.34s) finished, cooldown still running (0.82s)
  assert.equal(p.state, 'normal');
  assert.ok(p.slideCooldown > 0.2, 'cooldown still active');
  m.raw[0].tackleDown = true;
  m.step(DT);
  assert.equal(p.state, 'normal', 'cannot slide during cooldown');
  // Pressing the old jump/skill button does not lift the player off the floor.
  m.step(0.6);
  assert.equal(p.slideCooldown, 0);
  m.raw[0].skillDown = true;
  m.step(DT);
  m.raw[0].skillDown = false;
  assert.equal(p.z, 0, 'skill button does not jump');
  assert.equal(p.onGround, true);
  m.step(0.1);
  // Airborne tackles no longer exist because players never leave the ground.
  assert.equal(p.z, 0);
});

test('P2 slide tackle uses J and works symmetrically', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([3, 7]);
  m.place(3, CX - 110, CY);
  m.place(7, CX - 62, CY);
  m.placeBall(CX - 96, CY);
  m.step(0.08);
  assert.equal(e.ballController && e.ballController.id, 3, 'P1 #3 has the ball');
  m.hold(1, { moveX: -1 });
  m.raw[1].tackleDown = true;
  m.step(DT);
  m.clearRaw(1);
  assert.ok(m.stepUntil((en) => en.players[7].stats.tackles >= 1, 0.4), 'P2 tackle connected');
  assert.equal(e.players[3].state, 'stunned');
});

test('a shot can be blocked by an outfield defender in the lane', () => {
  const m = attackLab();
  const e = m.engine;
  m.place(7, CX + 230, CY); // standing in the shooting lane
  m.hold(0, { moveX: 1, moveY: 0, shootHeld: true });
  m.step(0.3);
  m.hold(0, { moveX: 0, moveY: 0, shootHeld: false });
  m.step(DT);
  assert.equal(e.ball.lastKickType, 'shot');
  const blocked = m.stepUntil((en) => en.ball.lastKickType === 'block', 0.8);
  assert.ok(blocked, 'ball struck the defender');
  assert.equal(e.ball.shotActive, false);
  assert.equal(e.ball.lastKickerId, 7);
  assert.ok(e.players[7].id === 7);
  assert.notEqual(e.players[3].stats.shots, 0);
});

// ===========================================================================
section('Goalkeepers: saves, dives, crease & distribution');
// ===========================================================================

test('keeper catches a shot, records a save, WHAT A SAVE! pop-up and control switches to GK', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park(); // every outfield player out of the shooting lane
  m.place(3, 520, 140); // P1's controlled FWD, well clear of the shot path
  m.place(0, 50, CY);
  m.place(7, 480, CY);
  m.placeBall(280, CY);
  const b = e.ball;
  b.vx = -700;
  b.vy = 0;
  b.vz = 0;
  b.z = R;
  b.onGround = false;
  b.shotActive = true;
  b.shotCharge = 0.82;
  b.shotFromX = 900;
  b.lastTouchId = 7;
  b.lastTouchTeam = 1;
  b.lastKickerId = 7;
  b.lastKickType = 'shot';
  b.lastKickTime = e.time;
  b.noControlId = 7;
  b.noControlUntil = e.time + 0.4;
  const caught = m.stepUntil((en) => en.ball.holder !== null, 1.2);
  assert.ok(caught, 'keeper caught the ball');
  const gk = e.players[0];
  assert.equal(b.holder, gk);
  assert.equal(gk.stats.saves, 1);
  assert.equal(b.shotActive, false);
  assert.equal(e.controlled[0], 0, 'human team now controls its keeper');
  assert.ok(fx.popups.some((p) => p.active && p.text === 'WHAT A SAVE!'), 'big save pop-up');
  assert.ok(gk.saveFlash > 0, 'save flash armed');
  assert.ok(e.crowdExcite >= 0.9);
  // Held ball is glued to the keeper's hands.
  m.step(0.2);
  assert.equal(b.holder, gk);
  assert.ok(groundDistScreen(CONFIG, b.x, b.y, gk.x, gk.y) < 22, 'held ball stays with the keeper');
});

test('keeper dives to hold a shot aimed away from the body (wide goal)', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  // OWLS keeper (team 1, AI) in the middle of the goal; everyone else far.
  const gk = e.players[4];
  m.place(4, L - 38, P.goalCenterY, -1, 0);
  m.place(5, L - 160, 640, -1, 0);
  m.place(6, L - 160, 120, -1, 0);
  m.place(7, 300, 640, -1, 0);
  e.teamAIs[1].reactionTimer = 0;
  e.teamAIs[1].keeperTargetX = L - 30;
  e.teamAIs[1].keeperTargetY = P.goalCenterY;
  // A low driven shot from the left of the box aimed 40 world units to the
  // right of the keeper (about 11.6 logical px — well outside standing reach).
  const b = m.placeBall(L - 280, 330);
  b.vx = 700;
  b.vy = 252;
  b.vz = 0;
  b.z = R;
  b.onGround = true;
  b.shotActive = true;
  b.shotCharge = 0.8;
  b.shotFromX = L - 300;
  b.lastTouchId = 3;
  b.lastTouchTeam = 0;
  b.lastKickerId = 3;
  b.lastKickType = 'shot';
  b.lastKickTime = e.time;
  b.noControlId = 3;
  b.noControlUntil = e.time + 0.4;
  let dived = false;
  let caughtWhileDiving = false;
  let prevHolder = null;
  const maxTicks = Math.ceil(1.2 / DT);
  for (let i = 0; i < maxTicks; i++) {
    m.step(DT);
    if (gk.state === 'dive') dived = true;
    if (b.holder === gk && prevHolder !== gk) {
      caughtWhileDiving = gk.state === 'dive' || dived;
    }
    prevHolder = b.holder;
    if (b.holder === gk) break;
  }
  assert.equal(dived, true, 'keeper launched a diving save');
  assert.equal(b.holder, gk, 'keeper held onto the diving save');
  assert.equal(caughtWhileDiving, true, 'the ball was caught during/after the dive');
  assert.equal(gk.stats.saves, 1);
  assert.equal(e.score[1], 0, 'no goal conceded');
  assert.ok(gk.holdTimer >= 0 && gk.state !== 'dive', 'keeper recovers to hold the ball');
  // Keeper holds briefly (human keeper: 1.6 s emergency hold) then distributes.
  const released = m.stepUntil((en) => en.ball.holder === null, 2.4);
  assert.ok(released, 'keeper distributed after holding');
  assert.equal(e.ball.lastKickType, 'pass');
  // The release tick already ran one physics step, so gravity has shaved a tick off vz.
  assert.ok(e.ball.vz >= CONFIG.pass.loftedLiftMin - CONFIG.ball.gravity * DT - 0.6, 'distribution is lofted');
});

test('keeper stays on his feet for a shot drilled straight at his body', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  const gk = e.players[4];
  m.place(4, L - 38, P.goalCenterY, -1, 0);
  m.place(5, L - 160, 640, -1, 0);
  m.place(6, L - 160, 120, -1, 0);
  m.place(7, 300, 640, -1, 0);
  e.teamAIs[1].reactionTimer = 0;
  e.teamAIs[1].keeperTargetY = P.goalCenterY;
  const b = m.placeBall(L - 280, P.goalCenterY);
  b.vx = 700;
  b.vy = 0;
  b.vz = 0;
  b.z = R;
  b.onGround = true;
  b.shotActive = true;
  b.shotCharge = 0.6;
  b.shotFromX = L - 300;
  b.lastTouchId = 3;
  b.lastTouchTeam = 0;
  b.lastKickerId = 3;
  b.lastKickType = 'shot';
  b.lastKickTime = e.time;
  b.noControlId = 3;
  b.noControlUntil = e.time + 0.4;
  let dived = false;
  for (let i = 0; i < Math.ceil(1.2 / DT); i++) {
    m.step(DT);
    if (gk.state === 'dive') dived = true;
    if (b.holder === gk) break;
  }
  assert.equal(b.holder, gk, 'keeper caught the central shot');
  assert.equal(dived, false, 'no need to dive for a ball straight at the keeper');
  assert.equal(gk.stats.saves, 1);
  assert.equal(e.score[1], 0);
});

test('crease protection pushes opponents away while the keeper holds the ball', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  const gk = e.players[0];
  m.placeBall(gk.x + 12, gk.y);
  e.ball.holder = gk;
  gk.holdTimer = 0;
  m.place(7, gk.x + 26, gk.y); // 26 world ≈ 16 logical px from the keeper
  m.step(0.05);
  const d = groundDistScreen(CONFIG, e.players[7].x, e.players[7].y, gk.x, gk.y);
  assert.ok(d >= PL.gkHoldProtectRadius - 0.5, `opponent pushed out of the crease (${d.toFixed(1)}px)`);
  assert.ok(e.players[7].x > gk.x + 20, 'pushed towards the field side');
});

test('human keeper distributes with G using a lofted pass to a teammate', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  m.place(0, 50, CY);
  m.place(2, 520, 300);
  m.place(1, 460, 520);
  const gk = e.players[0];
  m.placeBall(gk.x + 10, gk.y);
  e.ball.holder = gk;
  gk.holdTimer = 0;
  m.step(0.05);
  assert.equal(e.controlled[0], 0, 'keeper is controlled while holding');
  m.raw[0].moveX = 1;
  m.raw[0].moveY = -0.3;
  m.raw[0].passDown = true;
  m.step(DT);
  m.clearRaw(0);
  const b = e.ball;
  assert.equal(b.holder, null, 'keeper released the ball');
  assert.equal(b.lastKickType, 'pass');
  assert.equal(b.lastPasserId, 0);
  assert.ok(b.vz >= CONFIG.pass.loftedLiftMin - CONFIG.ball.gravity * DT - 0.6, 'keeper pass is lofted');
  assert.ok(b.vx > 0, 'thrown upfield');
  assert.ok([1, 2, 3].includes(b.passTargetId), 'aimed at an outfield teammate');
  assert.ok(b.passTargetId >= 0);
  assert.equal(e.controlled[0], e.players[b.passTargetId].idx, 'control follows the keeper pass');
  const target = e.players[b.passTargetId];
  const done = m.stepUntil((en) => en.ball.passTargetId === -1 || en.passChain[0] >= 1, 2.0);
  assert.ok(done, 'lofted distribution came down');
  assert.ok(e.players[0].stats.passes >= 1);
  assert.ok(target.team === 0);
});

test('AI keeper holds briefly then automatically distributes upfield', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([1, 2, 3, 7]);
  m.place(5, L - 300, 250);
  m.place(6, L - 380, 500);
  const gk = e.players[4];
  m.placeBall(gk.x - 10, gk.y);
  e.ball.holder = gk;
  gk.holdTimer = 0;
  m.step(0.3);
  assert.equal(e.ball.holder, gk, 'still holding after 0.3s');
  assert.ok(gk.holdTimer >= 0.3);
  const released = m.stepUntil((en) => en.ball.holder === null, 1.5);
  assert.ok(released, 'AI keeper distributed the ball');
  const b = e.ball;
  assert.equal(b.lastKickType, 'pass');
  assert.equal(b.lastPasserId, 4);
  assert.equal(b.passTeam, 1);
  assert.ok(b.vz >= CONFIG.pass.loftedLiftMin - CONFIG.ball.gravity * DT - 0.6, 'distribution is lofted');
  assert.ok(b.vx < 0, 'OWLS keeper throws towards the left (their attack)');
  assert.ok([5, 6, 7].includes(b.passTargetId), 'target is an outfield teammate, not itself');
});

// ===========================================================================
section('Goals, celebration, kickoff, own goals & match end');
// ===========================================================================

test('goal: score, celebration, scorer stats, skill pop-up, ball stays in net, kickoff resets', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([4, 5, 6]);
  m.place(4, L - 70, 120);
  kickBallIntoGoal(e, 'right', 0, 3);
  const scored = m.stepUntil((en) => en.state === 'celebrate', 1.0);
  assert.ok(scored, 'ball crossed the line');
  assert.deepEqual(e.score, [1, 0]);
  assert.equal(e.state, 'celebrate');
  assert.equal(e.goalInfo.side, 'right');
  assert.equal(e.goalInfo.scoringTeam, 0);
  assert.equal(e.goalInfo.concedingTeam, 1);
  assert.equal(e.goalInfo.scorerId, 3);
  assert.equal(e.goalInfo.ownGoal, false);
  assert.equal(e.goalInfo.golden, false);
  assert.equal(e.goalInfo.skill, 'COOL!');
  assert.equal(e.players[3].stats.goals, 1);
  assert.equal(e.ball.holder, null);
  assert.ok(fx.activeCount > 0, 'confetti spawned');
  assert.ok(fx.popups.some((p) => p.active && p.text === 'COOL!'), 'skill pop-up');
  assert.ok(fx.shakeTime > 0, 'goal shake armed');
  assert.ok(e.crowdExcite >= 2);
  for (const p of e.players) {
    assert.equal(p.charging, false);
    if (p.team === 1) assert.equal(p.emote, 'dejected', 'conceding team is dejected');
    else if (p.isGK) assert.equal(p.emote, 'celebrate', 'keeper celebrates from the goal');
    else assert.equal(p.emote, null, 'scoring outfielders start in run mode toward the fence');
  }
  // Celebration run: scoring outfielders sprint to the wire fence and the
  // camera zooms in on them; the ball stays in the net.
  assert.ok(e.celebration && e.celebration.members.length === 3, 'three scoring outfielders run to the fence');
  const startY = [e.players[1].y, e.players[2].y, e.players[3].y];
  m.step(0.5);
  assert.equal(e.state, 'celebrate');
  for (let i = 0; i < 3; i++) {
    const p = e.players[1 + i];
    assert.ok(p.y < startY[i] - 40, `scorer #${p.id} runs toward the far fence`);
  }
  assert.ok(e.camZoom > 1.03, 'celebration camera starts zooming in');
  assert.ok(e.camPanY > 1, 'celebration camera shifts up toward the fence');
  m.step(0.8);
  assert.equal(e.state, 'celebrate');
  for (let i = 0; i < 3; i++) {
    const p = e.players[1 + i];
    assert.equal(p.emote, 'celebrate', `scorer #${p.id} celebrates at the fence`);
    assert.ok(p.y < 60, `scorer #${p.id} reached the wire fence (y=${p.y.toFixed(1)})`);
    assert.ok(Math.abs(p.y - e.celebration.fenceY) < 12);
    assert.equal(p.z, 0, 'celebration run stays on the ground');
  }
  near(e.camZoom, PL.celebrationZoom, 0.06, 'celebration camera zoomed in');
  near(e.camPanY, PL.celebrationPanY, 3, 'celebration camera panned up');
  assert.ok(e.ball.x > L, `ball remains in the goal (${e.ball.x.toFixed(1)})`);
  assert.ok(e.ball.x <= L + P.goalDepth - R + 0.01);
  // After the celebration the conceding team kicks off; camera resets.
  assert.ok(m.stepUntil((en) => en.state === 'countdown', 2.5), 'kickoff countdown begins');
  assert.equal(e.countdownMode, 'kickoff');
  assert.equal(e.kickoffTeam, 1);
  assert.equal(e.countdownTotal, M.kickoffCountdown);
  assert.deepEqual(e.controlled, [3, 3]);
  near(e.camZoom, 1, 1e-9, 'camera zoom resets at kickoff');
  assert.equal(e.camPanY, 0, 'camera pan resets at kickoff');
  assert.equal(e.celebration, null, 'celebration state cleared');
  assert.ok(e.players[3].x < CX && e.players[7].x > CX, 'back to kickoff spots');
  assert.ok(e.ball.x === CX || Math.abs(e.ball.x - CX) < 1, 'ball recentred');
  assert.deepEqual(e.score, [1, 0], 'score is kept');
  m.step(M.kickoffCountdown + 0.05);
  assert.equal(e.state, 'play');
});

test('wide goal mouth: shots inside the old narrower posts now count as goals', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([4, 5, 6]);
  m.place(4, L - 70, 120);
  // Old goal mouth was ±108 world; fire the ball in at y = goalCenterY + 125.
  const b = e.ball;
  b.holder = null;
  b.x = L - 22;
  b.y = P.goalCenterY + 125;
  b.z = 60;
  b.prevX = b.x;
  b.prevY = b.y;
  b.prevZ = b.z;
  b.vx = 900;
  b.vy = 0;
  b.vz = 0;
  b.onGround = false;
  b.shotActive = true;
  b.shotCharge = 0.9;
  b.shotFromX = L - 380;
  b.lastTouchId = 3;
  b.lastTouchTeam = 0;
  b.lastKickerId = 3;
  b.lastKickType = 'shot';
  b.lastKickTime = e.time;
  b.noControlId = 3;
  b.noControlUntil = e.time + 0.3;
  b.passTargetId = -1;
  b.passTeam = -1;
  assert.ok(Math.abs(125) > 108 && Math.abs(125) < P.goalHalfWidth, 'inside the widened part of the mouth');
  const scored = m.stepUntil((en) => en.state === 'celebrate', 1.0);
  assert.ok(scored, 'goal scored inside the widened mouth');
  assert.deepEqual(e.score, [1, 0]);
});

test('own goal: conceding team’s last touch still credits the other team, without a scorer goal', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([4, 5, 6]);
  m.place(4, L - 70, 120);
  kickBallIntoGoal(e, 'right', 1, 5);
  e.ball.lastKickType = 'tackle';
  const scored = m.stepUntil((en) => en.state === 'celebrate', 1.0);
  assert.ok(scored);
  assert.deepEqual(e.score, [1, 0]);
  assert.equal(e.goalInfo.ownGoal, true);
  assert.equal(e.goalInfo.scoringTeam, 0);
  assert.equal(e.goalInfo.scorerId, 5);
  assert.equal(e.players[5].stats.goals, 0, 'own goal is not added to the scorer');
  assert.equal(e.players[3].stats.goals, 0);
  assert.equal(fx.popups.some((p) => p.active && p.text === 'COOL!'), false, 'no skill pop-up for own goals');
});

test('left goal: NIGHT OWLS can score too with attribution to the last attacker', () => {
  const fx = new Effects(CONFIG);
  const m = live2P(fx);
  const e = m.engine;
  m.lockControl(3, 3, 30);
  m.park([0, 1, 2, 5, 6]);
  m.place(0, 120, 140); // move the KINGS keeper out of the way
  m.place(5, L - 400, 300);
  m.place(6, L - 400, 500);
  kickBallIntoGoal(e, 'left', 1, 7);
  const scored = m.stepUntil((en) => en.state === 'celebrate', 1.0);
  assert.ok(scored, 'left goal scored');
  assert.equal(e.goalInfo.side, 'left');
  assert.equal(e.goalInfo.scoringTeam, 1);
  assert.equal(e.goalInfo.scorerId, 7);
  assert.equal(e.goalInfo.ownGoal, false);
  assert.equal(e.goalInfo.skill, 'COOL!', 'long-range shot is a COOL! goal');
  assert.deepEqual(e.score, [0, 1]);
  assert.equal(e.players[7].stats.goals, 1);
  assert.ok(fx.popups.some((p) => p.active && p.text === 'COOL!'));
});

test('golden goal: tie at full time announces golden goal, next goal wins, then match ends', () => {
  const m = live2P();
  const e = m.engine;
  e.score[0] = 1;
  e.score[1] = 1;
  e.timeLeft = 0.05;
  m.step(0.1);
  assert.equal(e.state, 'play');
  assert.equal(e.goldenGoal, true);
  assert.equal(e.goldenSerial, 1);
  assert.equal(e.timeLeft, 0);
  assert.ok(e.goldenTime > 0.02);
  const g0 = e.goldenTime;
  m.step(0.2);
  assert.ok(e.goldenTime > g0 + 0.15, 'golden clock runs');
  // Next goal wins.
  m.lockControl(3, 3, 30);
  m.park([4, 5, 6]);
  m.place(4, L - 70, 120);
  kickBallIntoGoal(e, 'right', 0, 3);
  assert.ok(m.stepUntil((en) => en.state === 'celebrate', 1.0), 'golden goal scored');
  assert.equal(e.goalInfo.golden, true);
  assert.deepEqual(e.score, [2, 1]);
  assert.equal(e.matchOverAfterCelebrate, true);
  assert.ok(m.stepUntil((en) => en.state === 'ended', 3.5), 'match ends after the celebration');
  assert.equal(e.winner, 0);
  assert.equal(e.goldenGoal, true);
  // Ended state no longer simulates play.
  const x0 = e.ball.x;
  m.step(0.5);
  assert.equal(e.state, 'ended');
  assert.equal(e.ball.x, x0, 'ball frozen after full time');
  assert.ok(e.endedTime > 0.4);
});

test('full time with a winner ends immediately; toMenu + startMatch reset everything', () => {
  const m = live2P();
  const e = m.engine;
  e.score[0] = 1;
  e.score[1] = 3;
  e.timeLeft = 0.05;
  m.step(0.1);
  assert.equal(e.state, 'ended');
  assert.equal(e.winner, 1);
  assert.equal(e.goldenGoal, false);
  for (const p of e.players) {
    assert.equal(p.emote, p.team === 1 ? 'celebrate' : 'dejected');
  }
  e.toMenu();
  assert.equal(e.state, 'menu');
  assert.deepEqual(e.score, [0, 0]);
  assert.equal(e.winner, -1);
  assert.equal(e.goalInfo, null);
  e.startMatch('cpu', 'easy');
  assert.equal(e.state, 'countdown');
  assert.deepEqual(e.score, [0, 0]);
  assert.equal(e.goldenGoal, false);
  assert.equal(e.winner, -1);
  assert.equal(e.mode, 'cpu');
  assert.equal(e.difficulty, 'easy');
  for (const p of e.players) {
    assert.deepEqual(p.stats, { goals: 0, shots: 0, passes: 0, tackles: 0, saves: 0, assists: 0 });
  }
});

// ===========================================================================
section('Camera');
// ===========================================================================

test('camera snaps to kickoff, follows smoothly with look-ahead and clamps at both goals', () => {
  const m = live2P();
  const e = m.engine;
  m.lockControl(3, 3, 600);
  m.park();
  const b = e.ball;
  // Keep every other player out of the picture so only the ball drives the
  // camera (AI teammates/keepers would otherwise chase and dribble the ball).
  const stunOthers = () => {
    for (const p of e.players) {
      if (p.team === 0 && p.idx === 3) continue;
      p.state = 'stunned';
      p.stateTimer = 100;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.x = p.team === 0 ? 140 + p.idx * 26 : L - 140 - (p.idx - 4) * 26;
      p.y = 70 + p.idx * 90;
    }
  };
  const freezeBall = (x, vx) => {
    stunOthers();
    b.holder = null;
    b.x = x;
    b.y = P.goalCenterY;
    b.z = R;
    b.vx = vx;
    b.vy = 0;
    b.vz = 0;
    b.onGround = true;
  };
  const targetNow = () => {
    const look = clamp(b.vx * PR.lookAheadTime, -PR.lookAheadMax, PR.lookAheadMax);
    return clamp(b.x + look - VISIBLE / 2, PR.camMinX, PR.camMaxX);
  };
  // Target without look-ahead: 640 - 512 = 128 (kickoff camera target).
  for (let i = 0; i < 420; i++) {
    freezeBall(CX, 0);
    e.fixedUpdate(DT);
  }
  near(e.camX, 128, 0.6, 'camera settles on the ball');

  // Look-ahead: ball moving right → camera target sits ahead of the ball
  // (640 + 144 - 512 = 272, still inside the 326 right limit).
  let lookRight = 0;
  for (let i = 0; i < 360; i++) {
    freezeBall(CX, 600);
    e.fixedUpdate(DT);
  }
  lookRight = clamp(e.ball.vx * PR.lookAheadTime, -PR.lookAheadMax, PR.lookAheadMax);
  assert.ok(lookRight > 135, 'rightward look-ahead is close to vx * lookAheadTime');
  near(e.camX, targetNow(), 2.5, 'look-ahead leads to the right');
  assert.ok(targetNow() > 128 && targetNow() < PR.camMaxX, 'look-ahead target inside the camera range');

  // Look-ahead going left → 640 - 144 - 512 = -16, still above the -70 left limit.
  for (let i = 0; i < 360; i++) {
    freezeBall(CX, -600);
    e.fixedUpdate(DT);
  }
  const lookLeft = clamp(e.ball.vx * PR.lookAheadTime, -PR.lookAheadMax, PR.lookAheadMax);
  assert.ok(lookLeft < -135, 'leftward look-ahead is close to the cap');
  near(e.camX, targetNow(), 2.5, 'look-ahead leads to the left');
  assert.ok(targetNow() < 128 && targetNow() > PR.camMinX, 'left look-ahead target inside the camera range');

  // Extreme speed is clamped to lookAheadMax (640 + 150 - 512 = 278 < 326).
  for (let i = 0; i < 360; i++) {
    freezeBall(CX, 1100);
    e.fixedUpdate(DT);
  }
  near(e.camX, targetNow(), 2.5, 'look-ahead clamped to lookAheadMax');
  assert.ok(targetNow() < PR.camMaxX, 'this check stays inside the camera range');

  // Clamping at both ends.
  for (let i = 0; i < 420; i++) {
    freezeBall(L - 100, 0);
    e.fixedUpdate(DT);
  }
  near(e.camX, PR.camMaxX, 0.5, 'camera stops at right goal');
  for (let i = 0; i < 640; i++) {
    freezeBall(150, 0);
    e.fixedUpdate(DT);
  }
  near(e.camX, PR.camMinX, 0.5, 'camera stops at left goal');

  // Response to a far teleport is gradual, not instant.
  for (let i = 0; i < 460; i++) {
    freezeBall(CX, 0);
    e.fixedUpdate(DT);
  }
  near(e.camX, 128, 0.5, 'camera settled again before the teleport');
  freezeBall(L - 100, 0); // raw target 668 → clamped 326
  e.fixedUpdate(DT);
  assert.ok(e.camX < PR.camMaxX - 40, 'spring camera eases towards the new target instead of teleporting');
  assert.ok(e.camX > 128.1, 'camera begins moving immediately');
});

// ===========================================================================
section('AI fairness, CPU matches & stress');
// ===========================================================================

test('difficulty changes only reaction time and accuracy', () => {
  const A = CONFIG.ai;
  for (const d of ['easy', 'medium', 'hard']) {
    assert.deepEqual(Object.keys(A[d]).sort(), ['aimError', 'label', 'passError', 'reaction']);
  }
  assert.ok(A.easy.reaction > A.medium.reaction && A.medium.reaction > A.hard.reaction, 'reaction ordering');
  assert.ok(A.easy.aimError > A.medium.aimError && A.medium.aimError > A.hard.aimError, 'aim error ordering');
  assert.ok(A.easy.passError > A.medium.passError && A.medium.passError > A.hard.passError, 'pass error ordering');
  assert.equal(A.teammate.aimError, 0);
  assert.equal(A.teammate.passError, 0);
  // No difficulty multipliers anywhere else in config.
  assert.equal(JSON.stringify(CONFIG).includes('speedMultiplier'), false);
  // AI teammates always use the teammate profile regardless of CPU difficulty.
  const m = new HeadlessMatch({ autoStart: false });
  m.engine.startMatch('cpu', 'hard');
  assert.equal(m.engine.teamAIs[0]._skill(), A.teammate);
  assert.equal(m.engine.teamAIs[1]._skill(), A.hard);
});

test('CPU vs passive P1 plays a full match: shoots, scores, clock expires, world stays valid', () => {
  const m = new HeadlessMatch({ mode: 'cpu', difficulty: 'medium' });
  const e = m.toPlay();
  let guard = 0;
  // Celebrations + kickoff countdowns pause the match clock, so a high-scoring
  // match takes more than 120 s of wall-clock simulation.
  const maxTicks = Math.ceil(260 / DT);
  while (e.state !== 'ended' && guard < maxTicks) {
    m.step(DT);
    guard++;
    if (guard % 60 === 0) assertFiniteWorld(e, 'cpu match');
  }
  assertFiniteWorld(e, 'end');
  assert.equal(e.state, 'ended');
  assert.ok(e.timeLeft <= 0.001);
  const cpuShots = e.players.slice(4).reduce((s, p) => s + p.stats.shots, 0);
  const cpuPasses = e.players.slice(4).reduce((s, p) => s + p.stats.passes, 0);
  assert.ok(cpuShots >= 5, `CPU took shots (${cpuShots})`);
  assert.ok(e.score[1] >= 1, `CPU scored against a passive P1 (${e.score.join('-')})`);
  assert.ok(cpuPasses >= 5, `CPU moved the ball around (${cpuPasses} passes)`);
  assert.equal(e.score[0], 0);
  assert.equal(e.winner, 1);
  // Keeper kept busy against the CPU.
  assert.ok(e.players[0].stats.saves >= 1, 'P1 keeper made saves');
});

test('scripted human can dribble, shoot and score past the easy CPU', () => {
  const m = new HeadlessMatch({ mode: 'cpu', difficulty: 'easy' });
  const e = m.toPlay();
  const raw = m.raw[0];
  let plan = null;
  let shotCd = 0;
  let tackleCd = 0;
  const maxTicks = Math.ceil(65 / DT);
  for (let i = 0; i < maxTicks && e.state !== 'ended'; i++) {
    const p = e.controlledPlayer(0);
    const b = e.ball;
    raw.moveX = 0;
    raw.moveY = 0;
    raw.sprintHeld = false;
    raw.shootHeld = false;
    if (e.state === 'play' && p) {
      shotCd = Math.max(0, shotCd - DT);
      tackleCd = Math.max(0, tackleCd - DT);
      const hasBall = e.ballController === p && !b.shotActive;
      const gk = e.players[4];
      const aimY = gk.y > P.goalCenterY ? P.goalCenterY - 90 : P.goalCenterY + 90;
      const ax = (P.length - b.x) * SX;
      const ay = (aimY - b.y) * SY;
      const al = Math.hypot(ax, ay) || 1;
      const distGoal = al;
      if (plan && (plan.idx !== p.idx || !p.charging)) {
        if (!p.charging && plan.started) plan = null;
      }
      if (plan) {
        raw.moveX = ax / al;
        raw.moveY = ay / al;
        raw.shootHeld = true;
        if (p.charge >= plan.targetCharge) {
          raw.shootHeld = false;
          plan = null;
          shotCd = 0.35;
        }
      } else if (hasBall) {
        if (shotCd <= 0 && p.state === 'normal' && distGoal < 235) {
          plan = { targetCharge: Math.min(0.92, Math.max(0.45, 0.42 + distGoal * 0.0022)), idx: p.idx, started: false };
          raw.shootHeld = true;
          raw.moveX = ax / al;
          raw.moveY = ay / al;
        } else {
          // Dribble towards the goal, swerving around the nearest defender.
          let tx = P.length - 60;
          let ty = aimY;
          let nearOpp = null;
          let nd = 1e9;
          for (let j = 4; j < 8; j++) {
            const o = e.players[j];
            const dd = groundDistScreen(CONFIG, o.x, o.y, p.x, p.y);
            if (dd < nd) {
              nd = dd;
              nearOpp = o;
            }
          }
          if (nearOpp && nd < 60) ty = nearOpp.y > p.y ? Math.max(40, p.y - 160) : Math.min(720, p.y + 160);
          const dx = (tx - p.x) * SX;
          const dy = (ty - p.y) * SY;
          const dl = Math.hypot(dx, dy) || 1;
          raw.moveX = dx / dl;
          raw.moveY = dy / dl;
          raw.sprintHeld = p.stamina > 12;
        }
      } else {
        const ctrlOpp = e.ballController && e.ballController.team === 1 ? e.ballController : null;
        const tx = ctrlOpp ? ctrlOpp.x + ctrlOpp.vx * 0.1 : b.x + b.vx * 0.14;
        const ty = ctrlOpp ? ctrlOpp.y + ctrlOpp.vy * 0.1 : b.y + b.vy * 0.14;
        const dx = (tx - p.x) * SX;
        const dy = (ty - p.y) * SY;
        const dl = Math.hypot(dx, dy) || 1;
        raw.moveX = dx / dl;
        raw.moveY = dy / dl;
        raw.sprintHeld = p.stamina > 28 && dl > 30;
        if (ctrlOpp && tackleCd <= 0 && p.state === 'normal' && p.onGround) {
          const dOpp = groundDistScreen(CONFIG, ctrlOpp.x, ctrlOpp.y, p.x, p.y);
          if (dOpp < 16) {
            raw.tackleDown = true;
            tackleCd = 1.1;
          }
        }
      }
    }
    m.step(DT);
    if (plan && p && plan.idx === p.idx && p.charging) plan.started = true;
  }
  const p1Shots = e.players.slice(0, 4).reduce((s, p) => s + p.stats.shots, 0);
  assert.ok(p1Shots >= 2, `human attacked and shot (${p1Shots} shots)`);
  assert.ok(e.score[0] >= 1, `human scored past the easy CPU (${e.score.join('-')})`);
  assertFiniteWorld(e, 'bot match');
});

test('random-input stress (including skill spam): no NaNs, no escapes, engine responds', () => {
  const m = new HeadlessMatch({ mode: '2p' });
  const e = m.toPlay();
  let rng = 0xc0ffee;
  const rand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };
  const keys = ['skillDown', 'tackleDown', 'passDown'];
  let maxZ = 0;
  for (let i = 0; i < 4200; i++) {
    for (let t = 0; t < 2; t++) {
      const r = m.raw[t];
      if (i % 12 === 0) {
        const a = rand() * Math.PI * 2;
        const mvl = rand() < 0.2 ? 0 : 1;
        r.moveX = Math.cos(a) * mvl;
        r.moveY = Math.sin(a) * mvl;
        r.sprintHeld = rand() < 0.5;
        r.shootHeld = rand() < 0.3;
      }
      if (rand() < 0.06) r[keys[Math.floor(rand() * 3)]] = true;
    }
    m.step(DT);
    for (const p of e.players) if (p.state === 'normal' && p.z > maxZ) maxZ = p.z;
    if (i % 30 === 0) assertFiniteWorld(e, 'stress');
    if (e.state === 'ended') e.startMatch('2p', 'medium');
  }
  assertFiniteWorld(e, 'stress end');
  assert.equal(maxZ, 0, 'normal-state players never leave the ground (no jumps)');
  assert.ok(['play', 'celebrate', 'countdown', 'ended'].includes(e.state));
});

// ===========================================================================
// ONLINE 1v1 — room codes, snapshots, interpolation, FX relay, PeerJS-style
// handshake / errors / pause / rematch / disconnect flows (fake in-memory
// Peer implementation; no network needed).
// ===========================================================================
section('Online 1v1 (PeerJS / WebRTC protocol)');

test('online: room codes are 5 chars, look-alike-free, normalised & validated', () => {
  const N = CONFIG.net;
  assert.equal(N.peerjsVersion, '1.5.5', 'PeerJS version pinned');
  assert.equal(N.codeLength, 5);
  for (const ch of ['O', '0', 'I', '1', 'L']) {
    assert.ok(!N.codeAlphabet.includes(ch), `alphabet excludes look-alike ${ch}`);
  }
  for (const ch of 'ABCDEFGHJKMNPQRSTUVWXYZ23456789') {
    assert.ok(N.codeAlphabet.includes(ch), `alphabet includes ${ch}`);
  }
  // Deterministic extremes map to the first / last alphabet characters.
  assert.equal(generateRoomCode(() => 0, CONFIG), N.codeAlphabet[0].repeat(5));
  assert.equal(generateRoomCode(() => 0.999999, CONFIG), N.codeAlphabet[N.codeAlphabet.length - 1].repeat(5));
  for (let i = 0; i < 500; i++) {
    const c = generateRoomCode(Math.random, CONFIG);
    assert.equal(c.length, 5);
    assert.ok(isValidRoomCode(c, CONFIG), `generated code valid: ${c}`);
  }
  assert.equal(normalizeRoomCode(' ab-cd9 ', CONFIG), 'ABCD9');
  assert.equal(normalizeRoomCode('ab0o1', CONFIG), 'AB0O1');
  assert.equal(normalizeRoomCode('abcdefgh', CONFIG), 'ABCDE');
  assert.ok(!isValidRoomCode('AB0O1', CONFIG), '0/O/1 are rejected');
  assert.ok(!isValidRoomCode('ABCI1', CONFIG), 'I/1 are rejected');
  assert.ok(!isValidRoomCode('ABCIL', CONFIG), 'I/L are rejected');
  assert.ok(!isValidRoomCode('ABCD', CONFIG));
  assert.ok(!isValidRoomCode('ABCDEF', CONFIG));
  assert.ok(!isValidRoomCode('', CONFIG));
  assert.equal(peerIdForCode('K7M2Q', CONFIG), 'ah3v3-K7M2Q');
});

test('online: snapshots round-trip the renderable state and interpolate', () => {
  const host = new HeadlessMatch({ mode: 'online', difficulty: 'medium' });
  host.engine.startMatch('online', 'medium', 'morning');
  host.step(2.0); // countdown → play
  assert.equal(host.engine.state, 'play');
  host.raw[0].moveX = 1;
  host.raw[0].sprintHeld = true;
  host.raw[1].moveY = -1;
  host.raw[1].shootHeld = true;
  host.step(0.45);
  host.raw[0].moveX = 0;
  host.raw[0].sprintHeld = false;
  host.raw[1].moveY = 0;
  host.step(0.2);
  const he = host.engine;
  he.ball.holder = he.players[0]; // exercise the keeper-holds-ball path
  he.ball.x = he.players[0].x + 4;
  he.controlled[1] = 2;
  he.goalInfo = { side: 'right', scoringTeam: 0, scorerId: 7, ownGoal: false, golden: false, skill: 'GREAT!' };
  he.goalSerial = 4;

  const snapA = buildSnapshot(he, { seq: 10, matchSerial: 3, paused: false, rematch: [true, false] });
  assert.equal(snapA.t, 's');
  assert.equal(snapA.q, 10);
  assert.equal(snapA.m, 3);
  assert.equal(snapA.map, 'morning');
  assert.deepEqual(snapA.rm, [1, 0]);
  assert.equal(snapA.pz, 0);
  assert.equal(snapA.ps.length, 8);
  assert.equal(snapA.b.h, 0, 'holder id encoded');

  const gFx = new Effects(CONFIG);
  const guest = new MatchEngine(CONFIG, gFx);
  applySnapshot(guest, snapA);
  assert.equal(guest.state, he.state);
  assert.equal(guest.mode, 'online');
  assert.deepEqual(guest.humanTeams, [true, true]);
  assert.equal(guest.map, 'morning');
  assert.deepEqual(guest.score, [...he.score]);
  assert.equal(guest.timeLeft, snapA.tl);
  assert.deepEqual(guest.controlled, [he.controlled[0], 2]);
  assert.equal(guest.activePlayer(1).id, 6, 'guest active player follows controlled[1]');
  assert.equal(guest.ball.holder, guest.players[0], 'keeper holds the ball on the guest');
  assert.equal(guest.goalInfo.skill, 'GREAT!');
  assert.equal(guest.goalSerial, 4);
  for (let i = 0; i < 8; i++) {
    const hp = he.players[i];
    const gp = guest.players[i];
    near(gp.x, hp.x, 0.11, `p${i}.x`);
    near(gp.y, hp.y, 0.11, `p${i}.y`);
    near(gp.z, hp.z, 0.11, `p${i}.z`);
    assert.equal(gp.faceDir, hp.faceDir, `p${i}.faceDir`);
    assert.equal(gp.state, hp.state, `p${i}.state`);
    assert.equal(gp.charging, hp.charging, `p${i}.charging`);
    near(gp.charge, hp.charge, 0.011, `p${i}.charge`);
    near(gp.stamina, hp.stamina, 0.11, `p${i}.stamina`);
    near(gp.prevX, gp.x, 1e-9, 'prev = current without a previous snapshot');
    assert.ok(Number.isFinite(gp.speedLogical), 'speedLogical getter works on guest');
    assert.equal(gp.stats.shots, hp.stats.shots);
  }
  near(guest.ball.x, he.ball.x, 0.11, 'ball.x');
  near(guest.ball.prevX, guest.ball.x, 1e-9, 'ball prev reset');

  // Second snapshot after more simulation: interpolation metadata.
  he.ball.holder = null;
  he.ball.reset(CX, CY);
  host.raw[0].moveX = 1;
  host.step(0.3);
  he.camVel = 80;
  const snapB = buildSnapshot(he, { seq: 11, matchSerial: 3, paused: false, rematch: [true, true] });
  assert.ok(snapB.b.x !== snapA.b.x || snapB.ps[3][0] !== snapA.ps[3][0], 'state actually changed between snapshots');
  applySnapshot(guest, snapB, snapA, 0.25);
  const p3a = snapA.ps[3][0];
  const p3b = snapB.ps[3][0];
  const gp3 = guest.players[3];
  assert.equal(gp3.prevX, p3a);
  assert.equal(gp3.x, p3b);
  near(gp3.prevX + (gp3.x - gp3.prevX) * 0.25, p3a + (p3b - p3a) * 0.25, 1e-9, 'renderer alpha lerps prev→cur');
  near(guest.camX, snapA.cx + (snapB.cx - snapA.cx) * 0.25, 1e-9, 'camX interpolated');
  near(guest.time, snapA.tm + (snapB.tm - snapA.tm) * 0.25, 1e-6, 'time interpolated');
  assert.equal(guest.ball.holder, null);

  // Paused snapshot carries the pause flag.
  const snapP = buildSnapshot(he, { seq: 12, matchSerial: 3, paused: true, rematch: [false, false] });
  assert.equal(snapP.pz, 1);
  assert.deepEqual(snapP.rm, [0, 0]);
});

test('online: host FX calls are captured as descriptors and replayed on the guest pool', () => {
  const hostFx = new Effects(CONFIG);
  const tap = tapFx(hostFx);
  hostFx.dust(900, 380, 4, 1, 0.8);
  hostFx.sparks(901, 381, 40, 12, -1, 1.1);
  hostFx.popup('RAINBOW!', 900, 380, 48, 4);
  hostFx.shake(2.5, 0.2);
  hostFx.confetti();
  const events = tap.drain();
  assert.equal(events.length, 5);
  assert.deepEqual(events.map((e) => e[0]), ['d', 'k', 'p', 's', 'c']);
  assert.equal(tap.drain().length, 0, 'drain empties the queue');
  assert.ok(hostFx.activeCount > 0, 'host still spawned its own particles');

  const guestFx = new Effects(CONFIG);
  replayFx(guestFx, events);
  const pop = guestFx.popups.find((p) => p.active);
  assert.ok(pop && pop.text === 'RAINBOW!' && pop.colorIdx === 4, 'popup replayed');
  assert.ok(guestFx.activeCount >= 100, 'dust + sparks + confetti replayed');
  assert.ok(guestFx.shakeMag === 2.5 && guestFx.shakeDuration === 0.2, 'shake replayed');
});

// ---- Fake PeerJS transport (in-memory) for protocol / session tests --------
class FakeEmitter {
  constructor() {
    this._handlers = new Map();
  }
  on(ev, fn) {
    if (!this._handlers.has(ev)) this._handlers.set(ev, []);
    this._handlers.get(ev).push(fn);
    return this;
  }
  emit(ev, ...args) {
    const arr = this._handlers.get(ev);
    if (!arr) return;
    for (const fn of arr.slice()) fn(...args);
  }
}

class FakeConn extends FakeEmitter {
  constructor() {
    super();
    this.open = false;
    this.closed = false;
    this._other = null;
  }
  send(data) {
    if (this.closed || !this.open || !this._other || this._other.closed) throw new Error('fake connection closed');
    const copy = JSON.parse(JSON.stringify(data));
    const other = this._other;
    queueMicrotask(() => {
      if (!other.closed) other.emit('data', copy);
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    const other = this._other;
    queueMicrotask(() => {
      this.emit('close');
      if (other && !other.closed) {
        other.closed = true;
        other.emit('close');
      }
    });
  }
}

class FakeHub {
  constructor() {
    this.peers = new Map();
    this.auto = 0;
    this.collideNext = 0; // next N named host ids fail with unavailable-id
    this.silent = new Set(); // peer ids that accept connections but never open them
  }
  ctor() {
    const hub = this;
    return class FakePeer extends FakeEmitter {
      constructor(id, opts) {
        super();
        this.opts = opts;
        this.destroyed = false;
        this.id = id;
        queueMicrotask(() => {
          if (this.destroyed) return;
          let pid = id;
          if (pid === undefined) {
            do {
              pid = `auto-${++hub.auto}`;
            } while (hub.peers.has(pid));
          } else if (hub.collideNext > 0) {
            hub.collideNext--;
            this.emit('error', Object.assign(new Error('ID taken'), { type: 'unavailable-id' }));
            return;
          }
          if (hub.peers.has(pid)) {
            this.emit('error', Object.assign(new Error('ID taken'), { type: 'unavailable-id' }));
            return;
          }
          this.id = pid;
          this.open = true;
          hub.peers.set(pid, this);
          this.emit('open', pid);
        });
      }
      connect(targetId) {
        return hub._connect(this, targetId);
      }
      destroy() {
        this.destroyed = true;
        if (this.id) hub.peers.delete(this.id);
        this.emit('close');
      }
      reconnect() {}
    };
  }
  _connect(fromPeer, targetId) {
    const hub = this;
    const client = new FakeConn();
    const server = new FakeConn();
    client._other = server;
    server._other = client;
    queueMicrotask(() => {
      if (fromPeer.destroyed) return;
      const target = hub.peers.get(targetId);
      if (!target || target.destroyed) {
        const err = Object.assign(new Error(`Could not connect to peer ${targetId}`), { type: 'peer-unavailable' });
        fromPeer.emit('error', err);
        client.closed = true;
        server.closed = true;
        client.emit('close');
        return;
      }
      target.emit('connection', server);
      if (hub.silent.has(targetId)) return; // ICE never completes
      queueMicrotask(() => {
        if (client.closed || server.closed) return;
        client.open = true;
        server.open = true;
        server.emit('open');
        client.emit('open');
      });
    });
    return client;
  }
}

const flush = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

function makeHooks() {
  const log = { hostMatch: [], guestMatch: [], reset: [], hostPause: [], guestPauseReq: 0, rematch: [], both: 0, fx: [], closed: [] };
  return {
    log,
    hooks: {
      onHostMatch: (i) => log.hostMatch.push(i),
      onGuestMatch: (i) => log.guestMatch.push(i),
      onMatchReset: (i) => log.reset.push(i),
      onHostPause: (p) => log.hostPause.push(p),
      onGuestPauseRequest: () => {
        log.guestPauseReq++;
      },
      onRematch: (f) => log.rematch.push([...f]),
      onBothRematch: () => {
        log.both++;
      },
      onFxEvents: (e) => log.fx.push(...e),
      onClosed: (i) => log.closed.push(i),
    },
  };
}

async function makePair(hub, clock, opts = {}) {
  const hh = makeHooks();
  const gh = makeHooks();
  const host = new OnlineSession(opts.hostCfg || CONFIG, hh.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  const guest = new OnlineSession(opts.guestCfg || CONFIG, gh.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  host.host({ map: opts.map || 'dusk' });
  await flush();
  if (host.phase !== 'host-waiting') return { host, guest, hh, gh };
  guest.join(host.code);
  await flush(6);
  return { host, guest, hh, gh };
}

testAsync('online: handshake, version check, guest inputs, snapshots, ping, pause, rematch, bye', async () => {
  const hub = new FakeHub();
  const clock = { t: 0 };
  const { host, guest, hh, gh } = await makePair(hub, clock, { map: 'morning' });
  assert.equal(host.phase, 'connected', JSON.stringify({ h: [host.phase, host.errorCode, host.errorText, host.code], g: [guest.phase, guest.errorCode, guest.errorText] }));
  assert.equal(guest.phase, 'connected', JSON.stringify({ h: [host.phase, host.errorCode, host.errorText, host.code], g: [guest.phase, guest.errorCode, guest.errorText] }));
  assert.equal(hh.log.hostMatch.length, 1);
  assert.deepEqual(hh.log.hostMatch[0], { map: 'morning', matchSerial: 1 });
  assert.equal(gh.log.guestMatch.length, 1);
  assert.equal(gh.log.guestMatch[0].map, 'morning');
  assert.equal(gh.log.guestMatch[0].hostApp, CONFIG.net.appVersion);
  assert.equal(host.matchSerial, 1);
  assert.equal(guest.matchSerial, 1);
  assert.ok(isValidRoomCode(host.code));

  // ---- guest → host inputs: held fields + latched edges --------------------
  const input = { moveX: 0.5, moveY: -0.25, sprintHeld: true, shootHeld: true, skillDown: true, tackleDown: false, passDown: false };
  assert.equal(guest.sendInput(input, clock.t), true);
  await flush();
  assert.equal(host.guestInput.moveX, 0.5);
  assert.equal(host.guestInput.moveY, -0.25);
  const out1 = makeRaw();
  host.takeGuestInput(out1);
  assert.ok(out1.moveX === 0.5 && out1.sprintHeld && out1.shootHeld && out1.skillDown && !out1.tackleDown, 'first take sees the edge');
  const out2 = makeRaw();
  host.takeGuestInput(out2);
  assert.ok(!out2.skillDown && out2.shootHeld && out2.moveX === 0.5, 'edge cleared after take, held state kept');

  // Rate limit: a held change right after another packet waits its turn…
  clock.t = 0.002;
  assert.equal(guest.sendInput({ ...input, moveX: 1, shootHeld: false, skillDown: false, sprintHeld: false }, clock.t), false);
  // …but edge presses bypass the cap.
  assert.equal(guest.sendInput({ ...input, moveX: 0, shootHeld: false, sprintHeld: false, skillDown: false, tackleDown: false, passDown: true }, clock.t), true);
  await flush();
  const out3 = makeRaw();
  host.takeGuestInput(out3);
  assert.ok(out3.passDown, 'pass edge delivered immediately');
  const out3b = makeRaw();
  host.takeGuestInput(out3b);
  assert.ok(!out3b.passDown, 'pass edge latched only once');

  // Stuck held input is zeroed when packets stop (guest backgrounded / network stall).
  clock.t = 0.5;
  host.poll(clock.t);
  assert.equal(host.guestInput.shootHeld, false, 'held shoot released after inputTimeout');
  assert.equal(host.guestInput.moveX, 0, 'held move zeroed after inputTimeout');

  // ---- ping (RTT measured via echoed timestamp) ----------------------------
  await flush(3); // let the ping sent by the poll above finish its round-trip
  host.ping = 0;
  guest.ping = 0;
  host._lastPingSentAt = -Infinity;
  guest._lastPingSentAt = -Infinity;
  clock.t = 1.0;
  guest.poll(clock.t);
  host.poll(clock.t);
  clock.t = 1.014; // pong handlers see this time
  await flush();
  guest.poll(clock.t);
  host.poll(clock.t);
  await flush();
  assert.equal(guest.ping, 14, 'guest RTT');
  assert.equal(host.ping, 14, 'host RTT');
  assert.ok(hostHudPingText(guest.ping).includes('14'));

  // ---- host → guest snapshots ----------------------------------------------
  const hm = new HeadlessMatch({ mode: 'online' });
  hm.engine.startMatch('online', 'medium', 'morning');
  hm.step(2.0);
  const snap1 = buildSnapshot(hm.engine, { seq: 1, matchSerial: host.matchSerial, paused: false, rematch: host.rematch });
  assert.equal(host.sendSnapshot(snap1), true);
  await flush();
  assert.equal(guest.lastSnapshotSeq, 1);
  assert.equal(guest.snapBuf.length, 1);
  const t1 = guest.snapBuf[0].t;

  clock.t += 0.04;
  hm.raw[0].moveX = 1;
  hm.step(0.1);
  const snap2 = buildSnapshot(hm.engine, { seq: 2, matchSerial: host.matchSerial, paused: false, rematch: host.rematch, fxEvents: [['p', 'GREAT PASS!', 900, 380, 44, 4]] });
  host.sendSnapshot(snap2);
  await flush();
  assert.equal(guest.lastSnapshotSeq, 2);
  assert.equal(guest.snapBuf.length, 2);
  const t2 = guest.snapBuf[1].t;
  assert.equal(gh.log.fx.length, 1, 'FX descriptors delivered with the snapshot');
  assert.equal(gh.log.fx[0][1], 'GREAT PASS!');

  // Old / duplicate snapshot is ignored; stale match numbers are ignored too.
  const countBefore = guest.snapBuf.length;
  guest._onSnapshot({ ...snap1, q: 1, st: 'ended', sc: [9, 9] }, clock.t);
  guest._onSnapshot({ ...snap2, q: 2 }, clock.t);
  guest._onSnapshot({ ...snap2, q: 99, m: host.matchSerial - 1, st: 'ended' }, clock.t);
  assert.equal(guest.lastSnapshotSeq, 2, 'old / duplicate / stale-match snapshots ignored');
  assert.equal(guest.snapBuf.length, countBefore);
  assert.equal(gh.log.fx.length, 1, 'ignored snapshots do not replay FX');

  // Interpolation: sample at the midpoint between the two receive times.
  const midNow = (t1 + t2) / 2 + CONFIG.net.interpDelay;
  const s = guest.sample(midNow);
  assert.equal(s.a.q, 1);
  assert.equal(s.b.q, 2);
  near(s.alpha, 0.5, 0.02, 'interpolation alpha at midpoint');
  assert.equal(s.paused, false);
  const latest = guest.sample(t2 + 5);
  assert.equal(latest.a.q, 2);
  assert.equal(latest.b.q, 2);
  assert.equal(latest.alpha, 1, 'clamped to newest snapshot');

  // ---- guest pause request → host pauses → guest notified ------------------
  clock.t = 1.1;
  assert.equal(guest.requestPause(), true);
  assert.equal(guest.requestPause(), false, 'duplicate pause request ignored');
  await flush();
  assert.equal(hh.log.guestPauseReq, 1);
  assert.equal(guest.pauseRequested, true);

  host.setHostPaused(true);
  clock.t = 1.14;
  host.sendSnapshot(buildSnapshot(hm.engine, { seq: 3, matchSerial: host.matchSerial, paused: true, rematch: host.rematch }));
  await flush();
  assert.equal(guest.hostPaused, true);
  assert.equal(guest.pauseRequested, false);
  assert.deepEqual(gh.log.hostPause, [true]);

  // A backgrounded host stops sending snapshots entirely. While host-paused the
  // guest must NOT treat that as a disconnect — it just keeps showing the pause.
  clock.t += CONFIG.net.hostTimeout + 15;
  guest.poll(clock.t);
  assert.equal(guest.phase, 'connected', 'no timeout while the host has paused');
  assert.equal(gh.log.closed.length, 0);
  // The host also does not time the silent guest out while it is paused.
  host.poll(clock.t);
  assert.equal(host.phase, 'connected');

  // Host resumes: immediate unpaused snapshot; guest buffer restarts cleanly.
  clock.t += 0.2;
  host.setHostPaused(false);
  clock.t += 0.01;
  host.sendSnapshot(buildSnapshot(hm.engine, { seq: 4, matchSerial: host.matchSerial, paused: false, rematch: host.rematch }));
  await flush();
  assert.equal(guest.hostPaused, false);
  assert.deepEqual(gh.log.hostPause, [true, false]);
  assert.equal(guest.snapBuf.length, 1, 'buffer reset across the pause gap');

  // ---- rematch needs BOTH players ------------------------------------------
  assert.equal(host.requestHostRematch(), true);
  assert.equal(host.requestHostRematch(), false, 'duplicate host request ignored');
  assert.equal(hh.log.both, 0, 'host alone cannot start a rematch');
  clock.t += 0.04;
  host.sendSnapshot(buildSnapshot(hm.engine, { seq: 5, matchSerial: host.matchSerial, paused: false, rematch: host.rematch }));
  await flush();
  assert.deepEqual(guest.rematch, [true, false], 'guest sees the host wants a rematch');
  assert.equal(hh.log.both, 0);

  assert.equal(guest.requestGuestRematch(), true);
  assert.equal(gh.log.rematch.at(-1)[1], true, 'guest optimistically marks its own request');
  await flush();
  assert.deepEqual(host.rematch, [true, true]);
  assert.equal(hh.log.both, 1, 'both requests → host restarts');
  assert.equal(guest.requestGuestRematch(), false);

  // Host starts the new match; fresh serial + reset rematch flags reach the guest.
  const serial = host.beginHostNewMatch();
  assert.equal(serial, 2);
  assert.deepEqual(host.rematch, [false, false]);
  const hm2 = new HeadlessMatch({ mode: 'online' });
  hm2.engine.startMatch('online', 'medium', 'morning');
  host.sendSnapshot(buildSnapshot(hm2.engine, { seq: 6, matchSerial: host.matchSerial, paused: false, rematch: host.rematch }));
  await flush();
  assert.equal(guest.matchSerial, 2);
  assert.equal(gh.log.reset.length, 1, 'guest notified of the new match');
  assert.deepEqual(guest.rematch, [false, false]);
  assert.equal(guest.lastSnapshotSeq, 6);

  // ---- guest leaves → host gets a clean "opponent left" notice -------------
  guest.leave(true);
  await flush(5);
  assert.equal(host.phase, 'failed');
  assert.equal(host.errorCode, 'opponent-left');
  assert.equal(hh.log.closed.length, 1);
  assert.ok(hh.log.closed[0].message.includes('OPPONENT LEFT THE MATCH'));
  assert.equal(guest.phase, 'idle');
});

function hostHudPingText(ms) {
  return `ONLINE 1v1 · HOST / P1 · PING ${Math.round(ms)} ms`;
}

testAsync('online: full room & version mismatch are rejected without breaking the host room', async () => {
  const hub = new FakeHub();
  const clock = { t: 0 };
  const hh = makeHooks();
  const host = new OnlineSession(CONFIG, hh.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  host.host({ map: 'dusk' });
  await flush();
  assert.equal(host.phase, 'host-waiting');

  // Guest with a different app version → "VERSION MISMATCH"; the room stays open.
  const oldCfg = { ...CONFIG, net: { ...CONFIG.net, appVersion: '0.0.1' } };
  const h4 = makeHooks();
  const oldGuest = new OnlineSession(oldCfg, h4.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  oldGuest.join(host.code);
  await flush(8);
  assert.equal(oldGuest.phase, 'failed');
  assert.equal(oldGuest.errorCode, 'version');
  assert.ok(oldGuest.errorText.includes('VERSION MISMATCH'), oldGuest.errorText);
  assert.ok(oldGuest.errorText.includes(`host (protocol v1, app ${CONFIG.net.appVersion}, build ${CONFIG.net.build})`), oldGuest.errorText);
  assert.ok(oldGuest.errorText.includes(`yours (protocol v1, app 0.0.1, build ${CONFIG.net.build})`), oldGuest.errorText);
  assert.equal(host.phase, 'host-waiting', 'host stays in the room after rejecting an incompatible guest');
  assert.equal(host.errorCode, 'version');
  assert.ok(host.errorText.includes(`opponent (protocol v1, app 0.0.1, build ${CONFIG.net.build})`), host.errorText);
  assert.equal(hh.log.hostMatch.length, 0, 'no match started for the incompatible guest');

  // A protocol-version mismatch is rejected the same way.
  const protoCfg = { ...CONFIG, net: { ...CONFIG.net, protocol: 0 } };
  const protoGuest = new OnlineSession(protoCfg, makeHooks().hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  protoGuest.join(host.code);
  await flush(8);
  assert.equal(protoGuest.phase, 'failed');
  assert.equal(protoGuest.errorCode, 'version');
  assert.ok(protoGuest.errorText.includes('VERSION MISMATCH'));
  assert.equal(host.phase, 'host-waiting');

  // A stale cached build (same protocol + app version, older build id) is rejected too.
  const buildCfg = { ...CONFIG, net: { ...CONFIG.net, build: '2020-01-01.0' } };
  const buildGuest = new OnlineSession(buildCfg, makeHooks().hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  buildGuest.join(host.code);
  await flush(8);
  assert.equal(buildGuest.phase, 'failed');
  assert.equal(buildGuest.errorCode, 'version');
  assert.ok(buildGuest.errorText.includes(`host (protocol v1, app ${CONFIG.net.appVersion}, build ${CONFIG.net.build})`), buildGuest.errorText);
  assert.ok(buildGuest.errorText.includes(`yours (protocol v1, app ${CONFIG.net.appVersion}, build 2020-01-01.0)`), buildGuest.errorText);
  assert.equal(host.phase, 'host-waiting');
  assert.ok(host.errorText.includes(`opponent (protocol v1, app ${CONFIG.net.appVersion}, build 2020-01-01.0)`), host.errorText);

  // A compatible guest joins the same room afterwards.
  const gh = makeHooks();
  const guest = new OnlineSession(CONFIG, gh.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  guest.join(host.code);
  await flush(8);
  assert.equal(guest.phase, 'connected');
  assert.equal(host.phase, 'connected');
  assert.equal(host.errorCode, null, 'host error cleared when a compatible guest is accepted');
  assert.equal(hh.log.hostMatch.length, 1);
  assert.equal(gh.log.guestMatch.length, 1);

  // A second guest tries the same occupied room → "ROOM IS FULL".
  const h3 = makeHooks();
  const extra = new OnlineSession(CONFIG, h3.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  extra.join(host.code);
  await flush(8);
  assert.equal(extra.phase, 'failed');
  assert.equal(extra.errorCode, 'full');
  assert.ok(extra.errorText.includes('ROOM IS FULL'));
  assert.equal(host.phase, 'connected', 'host room survives the full-room rejection');
  assert.equal(guest.phase, 'connected', 'existing guest is not replaced');
  assert.equal(hh.log.closed.length, 0);
  assert.equal(hh.log.hostMatch.length, 1);
});

testAsync('online: wrong code, invalid code, collisions, timeouts and disconnects give clear messages', async () => {
  const hub = new FakeHub();
  const clock = { t: 0 };

  // Invalid code never touches the network.
  const h0 = makeHooks();
  const bad = new OnlineSession(CONFIG, h0.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  bad.join('AB0O1');
  await flush();
  assert.equal(bad.phase, 'failed');
  assert.equal(bad.errorCode, 'invalid-code');
  assert.ok(bad.errorText.includes('INVALID CODE'));

  // Valid-looking code with no room → ROOM NOT FOUND.
  bad.join('ZZZZZ');
  await flush(5);
  assert.equal(bad.phase, 'failed');
  assert.equal(bad.errorCode, 'wrong-code');
  assert.ok(bad.errorText.includes('ROOM NOT FOUND'));
  assert.ok(bad.errorText.includes('ZZZZZ'));

  // ---- host room-code collision: first two ids are busy → retries ----------
  hub.collideNext = 2;
  const hh = makeHooks();
  const host = new OnlineSession(CONFIG, hh.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  host.host({ map: 'dusk' });
  await flush(8);
  assert.equal(host.phase, 'host-waiting');
  assert.equal(host._codeAttempts, 3, 'two collisions retried');
  assert.equal(host._usedCodes.size, 3, 'every attempt used a fresh code');
  assert.ok(isValidRoomCode(host.code));

  // Exhausting the retry budget gives a clear error.
  hub.collideNext = 50;
  const hh2 = makeHooks();
  const unlucky = new OnlineSession(CONFIG, hh2.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  unlucky.host({});
  await flush(40);
  assert.equal(unlucky.phase, 'failed');
  assert.equal(unlucky.errorCode, 'code-collision');
  assert.ok(unlucky.errorText.includes('COULD NOT ALLOCATE A ROOM CODE'));
  hub.collideNext = 0;

  // ---- host handshake timeout: a silent connection does not block the room --
  const rawPeer = new (hub.ctor())();
  await flush();
  const rawConn = rawPeer.connect(peerIdForCode(host.code));
  await flush();
  assert.equal(host.phase, 'host-handshaking');
  clock.t += CONFIG.net.handshakeTimeout + 1;
  host.poll(clock.t);
  await flush(3);
  assert.equal(host.phase, 'host-waiting', 'host returns to waiting after a silent guest');
  assert.ok(rawConn.closed || rawConn.closed === false, 'pending conn dropped');
  // A real guest can still join afterwards (create a fresh pair on this host).
  const gh = makeHooks();
  const guest = new OnlineSession(CONFIG, gh.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  guest.join(host.code);
  await flush(8);
  assert.equal(guest.phase, 'connected');
  assert.equal(host.phase, 'connected');

  // ---- guest → host input timeout (opponent stopped responding) -------------
  const host2 = host;
  const guest2 = guest;
  const hClosedBefore = hh.log.closed.length;
  clock.t += CONFIG.net.guestTimeout + 1; // neither side polled/pinged since connect
  host2.poll(clock.t);
  await flush(3);
  assert.equal(host2.phase, 'failed');
  assert.equal(host2.errorCode, 'guest-timeout');
  assert.equal(hh.log.closed.length, hClosedBefore + 1);
  assert.ok(hh.log.closed.at(-1).message.includes('OPPONENT DISCONNECTED'));
  assert.ok(hh.log.closed.at(-1).message.includes(`${Math.round(CONFIG.net.guestTimeout)} s`));

  // ---- guest connection timeout (dead host behind a firewall) ---------------
  const deadId = peerIdForCode('HSTXQ');
  hub.peers.set(deadId, { silent: true, emit() {} }); // target exists but ICE never completes
  hub.silent.add(deadId);
  const hc = makeHooks();
  const stuck = new OnlineSession(CONFIG, hc.hooks, { getPeerCtor: () => hub.ctor(), now: () => clock.t });
  stuck.join('HSTXQ');
  await flush(6);
  assert.equal(stuck.phase, 'guest-handshaking');
  clock.t += CONFIG.net.connectTimeout + 2;
  stuck.poll(clock.t);
  await flush(3);
  assert.equal(stuck.phase, 'failed');
  assert.equal(stuck.errorCode, 'handshake-timeout');
  assert.ok(stuck.errorText.includes('CONNECTION TIMED OUT'));
  assert.ok(stuck.errorText.includes('HSTXQ'));

  // ---- host timeout on the guest side, and host-closed-room -----------------
  clock.t = 1000;
  const p2 = await makePair(hub, clock, { map: 'dusk' });
  assert.equal(p2.guest.phase, 'connected');
  clock.t += CONFIG.net.hostTimeout + 1;
  p2.guest.poll(clock.t); // host never sent anything for too long
  await flush(3);
  assert.equal(p2.guest.phase, 'failed');
  assert.equal(p2.guest.errorCode, 'host-timeout');
  assert.equal(p2.gh.log.closed.length, 1);
  assert.ok(p2.gh.log.closed[0].message.includes('CONNECTION LOST'));
  assert.ok(p2.gh.log.closed[0].message.includes('host'));

  clock.t = 2000;
  const p3 = await makePair(hub, clock, { map: 'dusk' });
  assert.equal(p3.host.phase, 'connected');
  p3.host.leave(true); // host closes the room from the menu / after a match
  await flush(5);
  assert.equal(p3.guest.phase, 'failed');
  assert.equal(p3.guest.errorCode, 'host-left');
  assert.equal(p3.gh.log.closed.length, 1);
  assert.ok(p3.gh.log.closed[0].message.includes('HOST CLOSED THE ROOM'));
  assert.equal(onlineErrorMessage('full').includes('ROOM IS FULL'), true);
});

// ===========================================================================
for (const [name, fn] of asyncTests) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}`);
    console.error(
      String(err && err.stack ? err.stack : err)
        .split('\n')
        .slice(0, 10)
        .join('\n'),
    );
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
