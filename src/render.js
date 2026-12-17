// ---------------------------------------------------------------------------
// render.js — 640x360 logical pixel-art renderer scaled 2x (nearest neighbour).
// Pre-renders parallax backdrops (sky, skyline, buildings, barrier, fence,
// pitch ground, goals), animates a pre-rendered crowd, depth-sorts actors on
// the 3D pitch and draws HUD-in-world guides (control marker, edge arrows,
// pop-ups, aim dots, ball trail, shadows, particles).
// ---------------------------------------------------------------------------

import {
  clamp,
  lerp,
  makeRng,
  projectX,
  projectGroundY,
} from './math.js';
import { SpriteBank, drawPixelText, measurePixelText, OUTLINE, shade } from './sprites.js';

const FONT_POPUP = ['#ffd23f', '#6ff1ff', '#ff7aa8', '#fff3d6', '#ffb03a'];

function mkLayer(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = false;
  return { c, x };
}

function rect(c, x, y, w, h, col) {
  if (w <= 0 || h <= 0) return;
  c.fillStyle = col;
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function px(c, x, y, col) {
  c.fillStyle = col;
  c.fillRect(Math.round(x), Math.round(y), 1, 1);
}

function plotLine(c, x0, y0, x1, y1, col, thick = 1) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  c.fillStyle = col;
  for (let guard = 0; guard < 4000; guard++) {
    c.fillRect(x0, y0, thick, thick);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
  }
}

function plotEllipse(c, cx, cy, rx, ry, col, thick = 1, a0 = 0, a1 = Math.PI * 2) {
  const steps = Math.ceil(Math.max(rx, ry) * Math.abs(a1 - a0) * 1.6) + 12;
  c.fillStyle = col;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    c.fillRect(Math.round(cx + Math.cos(a) * rx), Math.round(cy + Math.sin(a) * ry), thick, thick);
  }
}

function hash2(x, y) {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// Morning-road traffic sprites: cars and bicycles (drawn facing right, then
// mirrored for the opposite lane). Kept as plain pixel-art helpers so the
// morning map can pre-render them once and animate them along the road.
// ---------------------------------------------------------------------------
function mirrorSprite(src) {
  const m = mkLayer(src.width, src.height);
  m.x.translate(src.width, 0);
  m.x.scale(-1, 1);
  m.x.drawImage(src, 0, 0);
  return m.c;
}

function makeCarSprite(spec, mirror = false) {
  const w = spec.w;
  const h = spec.h;
  const { c, x } = mkLayer(w, h);
  const body = spec.body;
  const bodyLight = shade(body, 0.32);
  const bodyDark = shade(body, -0.26);
  // soft shadow
  rect(x, 2, h - 2, w - 4, 2, 'rgba(18, 20, 42, 0.32)');
  // lower body
  const bx0 = 1;
  const bx1 = w - 2;
  rect(x, bx0, h - 8, bx1 - bx0 + 1, 6, body);
  rect(x, bx0, h - 8, bx1 - bx0 + 1, 1, OUTLINE);
  rect(x, bx0, h - 3, bx1 - bx0 + 1, 1, OUTLINE);
  rect(x, bx0, h - 8, 1, 6, OUTLINE);
  rect(x, bx1, h - 8, 1, 6, OUTLINE);
  rect(x, bx0 + 1, h - 7, bx1 - bx0 - 1, 1, bodyLight);
  rect(x, bx0 + 1, h - 4, bx1 - bx0 - 1, 1, bodyDark);
  // cabin / roof
  const cab = spec.cabin;
  rect(x, cab.x, cab.y, cab.w, cab.h + 1, body);
  rect(x, cab.x, cab.y, cab.w, 1, OUTLINE);
  rect(x, cab.x - 1, cab.y + 1, 1, cab.h, OUTLINE);
  rect(x, cab.x + cab.w, cab.y + 1, 1, cab.h, OUTLINE);
  rect(x, cab.x + 1, cab.y + 1, 2, 1, bodyLight);
  // windows
  const wy = cab.y + 2;
  const wh = Math.max(3, cab.h - 4);
  if (spec.van) {
    rect(x, cab.x + 2, wy, cab.w - 12, wh, '#bfe6f7');
    rect(x, cab.x + 2, wy, cab.w - 12, 1, '#e8f7ff');
    rect(x, cab.x + cab.w - 8, wy, 5, wh, '#8a6c8f');
    rect(x, Math.round(cab.x + cab.w * 0.5), wy, 1, wh, OUTLINE);
  } else {
    const winW = Math.max(4, Math.floor(cab.w / 2) - 2);
    rect(x, cab.x + 2, wy, winW, wh, '#bfe6f7');
    rect(x, cab.x + 2, wy, winW, 1, '#e8f7ff');
    rect(x, cab.x + 3 + winW, wy, winW, wh, '#a8d6ee');
    rect(x, cab.x + 3 + winW, wy, winW, 1, '#d8f2ff');
    rect(x, cab.x + 2 + winW, wy, 1, wh, OUTLINE);
  }
  // headlight (front = right) & taillight (rear = left)
  rect(x, bx1 - 1, h - 7, 2, 2, '#fff3b0');
  px(x, bx1, h - 7, '#fffbe6');
  rect(x, bx0, h - 7, 2, 2, '#ff5f6f');
  rect(x, bx1 - 2, h - 4, 2, 1, '#e8edf8');
  rect(x, bx0, h - 4, 2, 1, '#2a2f55');
  // wheels
  for (const wx of [Math.round(w * 0.19), Math.round(w * 0.68)]) {
    const wy0 = h - 5;
    rect(x, wx, wy0, 7, 5, OUTLINE);
    rect(x, wx + 1, wy0 + 1, 5, 3, '#434a6e');
    px(x, wx + 3, wy0 + 2, '#a9b4d8');
    px(x, wx + 2, wy0 + 3, '#23284a');
    px(x, wx + 4, wy0 + 3, '#23284a');
  }
  if (spec.taxi) {
    rect(x, Math.round(w * 0.42), 0, 7, 3, OUTLINE);
    rect(x, Math.round(w * 0.42) + 1, 1, 5, 1, '#fff3b0');
    // checker stripe
    for (let k = 0; k < 4; k++) px(x, bx0 + 5 + k * 4, h - 6, '#1a2146');
  }
  if (spec.stripe) {
    rect(x, bx0 + 2, h - 6, bx1 - bx0 - 3, 1, spec.stripe);
  }
  return mirror ? mirrorSprite(c) : c;
}

function makeBikeSprite(spec, frame, mirror = false) {
  const { c, x } = mkLayer(22, 16);
  const OUT = OUTLINE;
  const bob = frame === 1 ? 1 : 0;
  // ground shadow
  rect(x, 2, 14, 18, 2, 'rgba(18, 20, 42, 0.28)');
  // wheels (5x5 pixel rings)
  const wheel = (cx, cy) => {
    rect(x, cx - 2, cy - 2, 5, 1, OUT);
    rect(x, cx - 2, cy + 2, 5, 1, OUT);
    rect(x, cx - 2, cy - 1, 1, 3, OUT);
    rect(x, cx + 2, cy - 1, 1, 3, OUT);
    px(x, cx, cy, '#c9d2ee');
    px(x, cx, cy - 1, '#8e99bd');
    px(x, cx, cy + 1, '#8e99bd');
  };
  wheel(5, 12);
  wheel(16, 12);
  // frame
  const fc = spec.frame;
  plotLine(x, 5, 12, 10, 8, fc, 1);
  plotLine(x, 10, 8, 14, 12, fc, 1);
  plotLine(x, 14, 12, 16, 12, fc, 1);
  plotLine(x, 10, 8, 15, 7, fc, 1);
  plotLine(x, 15, 7, 16, 12, fc, 1);
  // handlebar
  rect(x, 14, 5, 4, 1, OUT);
  rect(x, 17, 5, 1, 3, OUT);
  // pedaling legs
  const pA = frame === 0 ? [11, 10] : [12, 12];
  const pB = frame === 0 ? [12, 12] : [11, 10];
  plotLine(x, 11, 9, pA[0], pA[1], '#2c3159', 2);
  plotLine(x, 11, 9, pB[0], pB[1], '#3c4370', 2);
  // torso leaning to the bars
  rect(x, 8, 3 + bob, 5, 5, spec.shirt);
  rect(x, 8, 3 + bob, 5, 1, OUT);
  rect(x, 8, 3 + bob, 1, 5, OUT);
  rect(x, 12, 3 + bob, 1, 5, OUT);
  rect(x, 9, 4 + bob, 2, 1, shade(spec.shirt, 0.35));
  // arm to handlebar
  plotLine(x, 12, 5 + bob, 16, 5, spec.skin, 2);
  px(x, 17, 5, spec.skin);
  // head + helmet / cap
  rect(x, 10, bob, 4, 4, spec.skin);
  rect(x, 10, bob, 4, 2, spec.helmet);
  rect(x, 9, 1 + bob, 1, 1, spec.helmet);
  px(x, 13, 2 + bob, OUT);
  px(x, 10, 3 + bob, shade(spec.skin, -0.2));
  if (spec.pack) rect(x, 7, 4 + bob, 2, 3, spec.pack);
  return mirror ? mirrorSprite(c) : c;
}

/** Boombox street DJ for the morning crowd: 4 vibe frames on a 24x36 canvas. */
function drawSpeakerFrame(frame) {
  const { c, x } = mkLayer(24, 36);
  const bob = [0, -1, 0, 1][frame];
  const top = 10 + bob;
  const skin = '#d99a6c';
  const skinLo = '#b97a52';
  const jacket = '#ff8a2a';
  const jacketHi = '#ffc45c';
  const jacketLo = '#b34812';
  const pants = '#2b2f5e';
  const pantsHi = '#444b8a';
  // legs + sneakers (grounded; knees dip slightly with the beat)
  const stride = [0, 1, 0, -1][frame];
  rect(x, 4, 25, 4, 8 - Math.max(0, stride), pants);
  rect(x, 8, 25, 4, 8 + Math.min(0, stride), pants);
  rect(x, 4, 25, 4, 1, pantsHi);
  rect(x, 8, 25, 4, 1, pantsHi);
  rect(x, 3, 33 - Math.max(0, stride), 6, 2, '#fff3d6');
  rect(x, 3, 34 - Math.max(0, stride), 6, 1, OUTLINE);
  rect(x, 8, 33 + Math.min(0, stride), 6, 2, '#fff3d6');
  rect(x, 8, 34 + Math.min(0, stride), 6, 1, OUTLINE);
  px(x, 8, 34 - Math.max(0, stride), '#ff8a2a');
  // torso (bright orange jacket over a cyan tee)
  rect(x, 4, top + 1, 10, 12, jacket);
  rect(x, 4, top + 1, 10, 1, OUTLINE);
  rect(x, 3, top + 2, 1, 11, OUTLINE);
  rect(x, 13, top + 2, 1, 11, OUTLINE);
  rect(x, 5, top + 2, 2, 9, jacketHi);
  rect(x, 8, top + 3, 4, 9, '#27d3e6');
  rect(x, 8, top + 12, 4, 1, OUTLINE);
  rect(x, 4, top + 12, 10, 1, jacketLo);
  // gold chain
  px(x, 7, top + 4, '#ffe08a');
  px(x, 8, top + 5, '#ffe08a');
  px(x, 9, top + 5, '#ffe08a');
  px(x, 10, top + 4, '#ffe08a');
  // head + cap (cap brim points left, towards the action)
  rect(x, 6, top - 5, 6, 6, skin);
  rect(x, 6, top - 5, 6, 1, OUTLINE);
  rect(x, 5, top - 4, 1, 5, OUTLINE);
  rect(x, 12, top - 4, 1, 5, OUTLINE);
  rect(x, 6, top - 7, 6, 2, '#27d3e6');
  rect(x, 4, top - 6, 3, 1, '#27d3e6');
  rect(x, 4, top - 7, 3, 1, OUTLINE);
  px(x, 11, top - 2, OUTLINE);
  px(x, 10, top, skinLo);
  px(x, 9, top - 1, shade(skin, 0.25));
  // pumping arm (screen-left) — frames: down, mid, up, mid
  const armPts = [
    [1, top + 8],
    [0, top + 3],
    [2, top - 5],
    [0, top + 2],
  ];
  const [hx, hy] = armPts[frame];
  plotLine(x, 4, top + 3, hx, hy, skin, 2);
  rect(x, hx - 1, hy - 1, 2, 2, shade(skin, 0.2));
  // boombox held on the other side (screen-right), tilting with the beat
  const bt = top + 6 + [0, -1, 0, 1][frame];
  plotLine(x, 12, top + 4, 13, bt + 2, '#d99a6c', 2);
  rect(x, 12, bt, 11, 9, OUTLINE);
  rect(x, 13, bt + 1, 9, 7, '#2f3560');
  rect(x, 13, bt + 1, 9, 1, '#8f9bd0');
  rect(x, 14, bt - 1, 6, 1, '#8f9bd0'); // handle
  px(x, 14, bt - 1, OUTLINE);
  px(x, 19, bt - 1, OUTLINE);
  // speakers
  rect(x, 14, bt + 2, 3, 5, '#c7d2ee');
  px(x, 15, bt + 4, '#4b5488');
  px(x, 15, bt + 3, '#ff8a2a');
  rect(x, 18, bt + 2, 3, 5, '#c7d2ee');
  px(x, 19, bt + 4, '#4b5488');
  px(x, 19, bt + 3, '#ff8a2a');
  // LED + EQ lights
  px(x, 17, bt + 1, '#ff5f6f');
  px(x, 20, bt + 1, '#6ff1ff');
  px(x, 15, bt + 7, '#ffe08a');
  px(x, 19, bt + 7, '#ffe08a');
  return c;
}

// ---------------------------------------------------------------------------
// Speaker note glyphs (tiny 5x7 musical notes drawn in-world).
// ---------------------------------------------------------------------------
function drawNoteGlyph(c, x, y, kind, col, outline = '#14102a') {
  x = Math.round(x);
  y = Math.round(y);
  const put = (dx, dy, cc) => px(c, x + dx, y + dy, cc);
  if (kind === 0) {
    // single eighth note
    for (let i = 0; i < 6; i++) {
      put(2, i, outline);
      put(3, i, col);
    }
    for (let i = 1; i < 6; i++) put(4, i, outline);
    put(3, 0, outline);
    put(4, 0, col);
    put(4, 1, col);
    put(5, 1, outline);
    put(5, 2, outline);
    put(0, 5, outline);
    put(1, 4, outline);
    put(2, 4, outline);
    put(1, 5, col);
    put(2, 5, col);
    put(0, 6, outline);
    put(1, 6, col);
    put(2, 6, col);
    put(3, 6, outline);
    put(2, 7, outline);
  } else {
    // beamed pair
    for (let i = 0; i < 6; i++) {
      put(1, i, outline);
      put(2, i, col);
    }
    for (let i = 0; i < 6; i++) {
      put(5, i, outline);
      put(6, i, col);
    }
    for (let i = 0; i < 8; i++) {
      put(1 + i, 0, i === 1 || i === 6 ? col : outline);
      put(1 + i, -1, i === 0 || i === 7 ? outline : col);
      put(1 + i, 1, i === 0 || i === 7 ? outline : col);
    }
    // note heads
    put(-1, 5, outline);
    put(0, 4, outline);
    put(1, 4, outline);
    put(0, 5, col);
    put(1, 5, col);
    put(-1, 6, outline);
    put(0, 6, col);
    put(1, 6, col);
    put(2, 6, outline);
    put(3, 5, outline);
    put(4, 4, outline);
    put(5, 4, outline);
    put(4, 5, col);
    put(5, 5, col);
    put(3, 6, outline);
    put(4, 6, col);
    put(5, 6, col);
    put(6, 6, outline);
  }
}

export class Renderer {
  constructor(canvas, engine, fx) {
    this.canvas = canvas;
    this.engine = engine;
    this.cfg = engine.cfg;
    this.fx = fx;
    this.L = this.cfg.view.logicalW; // 640
    this.H = this.cfg.view.logicalH; // 360
    this.PXS = this.cfg.view.pixelScale; // 2
    this.P = this.cfg.pitch;
    this.proj = this.cfg.projection;
    this.SX = this.proj.scaleX;
    this.SY = this.proj.scaleY;
    this.PZ = this.proj.heightScale;
    this.groundY0 = this.proj.farY; // 118 (far touchline)

    canvas.width = this.cfg.view.width;
    canvas.height = this.cfg.view.height;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.ctx.imageSmoothingEnabled = false;

    this.bank = new SpriteBank(this.cfg, engine.players.map((p) => p.palette));

    // Parallax layer widths cover the full camera travel.
    const camRange = this.proj.camMaxX - this.proj.camMinX;
    const travel = camRange * this.SX;
    this.travel = travel;
    this.skylineW = Math.ceil(this.L + travel * 0.12) + 8;
    this.buildingsW = Math.ceil(this.L + travel * 0.3) + 12;
    this.barrierW = Math.ceil(this.L + travel * 0.92) + 16;
    this.roadW = Math.ceil(this.L + travel * 0.85) + 80;
    this.groundW = Math.ceil(travel) + this.L + 4;
    // Backdrop art is authored in a 132px-tall band; it is squashed to fit the
    // space above the far touchline (bgScale = groundY0 / 132). The ground layer
    // art keeps its 228px authoring height and is stretched from groundY0 to the
    // bottom of the screen so the pitch band gets taller too.
    this.groundArtH = 228; // authored ground layer height (pitch rows 0..220 + foreground strip)
    this.groundH = this.H - this.groundY0; // 242 destination height on the logical canvas
    this.bgScale = this.groundY0 / 132;
    this.mapMeta = this.cfg.theme.maps || {
      dusk: { id: 'dusk', name: 'DUSK', emblem: ['AFTER HOURS', 'STREET 3V3'] },
    };

    // Shared art sprites (ball shadow, traffic vehicles, boombox speakers).
    this._buildMiscSprites();
    this.trafficSprites = this._buildTrafficSprites();
    this.speakerFrames = this._buildSpeakerSprites();

    // Pre-render every selectable map/backdrop once (see cfg.theme.maps).
    const ids = Object.keys(this.mapMeta);
    this.themes = {};
    for (const id of ids) {
      const theme = {
        id,
        sky: this._buildSky(id),
        skyline: this._buildSkyline(id),
        buildings: this._buildBuildings(id),
        road: id === 'morning' ? this._buildRoad() : null,
        barrier: this._buildBarrier(id),
        ground: this._buildGround(id),
        goalSprites: {
          left: this._buildGoalSprite(this.cfg.theme.teams[0].primary, false),
          right: this._buildGoalSprite(this.cfg.theme.teams[1].primary, true),
        },
        crowd: [],
        traffic: [],
      };
      this._buildCrowdFor(theme);
      if (id === 'morning') this._buildTrafficFor(theme);
      this.themes[id] = theme;
    }
    this.mapId = this.themes.dusk ? 'dusk' : ids[0];
    this.theme = this.themes[this.mapId];

    // Depth-sort scratch buffers
    this.sortOrder = new Int8Array(9);
    this.sortKeys = new Float32Array(9);
  }

  // ======================================================================
  // SKY
  // ======================================================================
  _buildSky(mapId = 'dusk') {
    if (mapId === 'morning') return this._buildSkyMorning();
    return this._buildSkyDusk();
  }

  _buildSkyDusk() {
    const { c, x } = mkLayer(this.L, 132);
    const colors = this.cfg.theme.sky.map((h) => {
      const s = h.replace('#', '');
      return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
    });
    const img = x.createImageData(this.L, 132);
    const data = img.data;
    const n = colors.length - 1;
    const bayer = [
      [0.0, 0.5],
      [0.75, 0.25],
    ];
    for (let yy = 0; yy < 132; yy++) {
      const t = Math.pow(yy / 131, 0.92);
      for (let xx = 0; xx < this.L; xx++) {
        const f = t * n;
        let i = Math.floor(f);
        let frac = f - i;
        if (i >= n) {
          i = n - 1;
          frac = 1;
        }
        const th = bayer[yy & 1][xx & 1];
        const col = frac > th + 0.05 ? colors[i + 1] : colors[i];
        // slight horizontal warmth toward the centre horizon
        const add = yy > 70 ? Math.round(6 * (1 - Math.abs(xx - 320) / 400)) : 0;
        const o = (yy * this.L + xx) * 4;
        data[o] = Math.min(255, col[0] + add);
        data[o + 1] = Math.min(255, col[1] + Math.round(add * 0.6));
        data[o + 2] = Math.min(255, col[2] + Math.round(add * 0.2));
        data[o + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);

    // Stars
    const rng = makeRng(123);
    for (let i = 0; i < 80; i++) {
      const sx = Math.floor(rng() * this.L);
      const sy = Math.floor(rng() * 76);
      const a = 1 - sy / 95;
      x.globalAlpha = 0.25 + rng() * 0.65 * a;
      px(x, sx, sy, rng() < 0.25 ? '#bfe8ff' : '#fff4dc');
      if (rng() < 0.1) {
        px(x, sx - 1, sy, '#fff4dc');
        px(x, sx + 1, sy, '#fff4dc');
        px(x, sx, sy - 1, '#fff4dc');
        px(x, sx, sy + 1, '#fff4dc');
      }
    }
    x.globalAlpha = 1;

    // Moon with pixel halo
    const mx = 528;
    const my = 25;
    for (let y = -22; y <= 22; y++) {
      for (let xx = -22; xx <= 22; xx++) {
        const d = Math.hypot(xx, y);
        if (d < 23 && ((xx + y + 50) % 2 === 0) && d > 12) {
          x.globalAlpha = 0.07 * (1 - d / 23);
          px(x, mx + xx, my + y, '#ffe6b0');
        }
      }
    }
    x.globalAlpha = 1;
    for (let y = -11; y <= 11; y++) {
      for (let xx = -11; xx <= 11; xx++) {
        const d = Math.hypot(xx, y);
        if (d <= 10.4) {
          const lit = (xx + 1.5) * (xx + 1.5) + (y + 1) * (y + 1) > 52;
          px(x, mx + xx, my + y, lit ? '#ffe3a3' : '#e6bb7e');
        }
      }
    }
    px(x, mx - 4, my - 4, '#fffbe8');
    px(x, mx - 3, my - 5, '#fffbe8');
    // tiny crescent cloud slice across the moon
    rect(x, mx - 18, my + 3, 30, 2, 'rgba(70,50,110,0.55)');
    rect(x, mx - 8, my + 5, 24, 1, 'rgba(70,50,110,0.4)');

    // Pixel clouds
    this._pixelCloud(x, 70, 66, 46, 8, '#6d3a70', '#c25a67');
    this._pixelCloud(x, 250, 52, 58, 9, '#4e316f', '#b4547a');
    this._pixelCloud(x, 420, 76, 66, 10, '#8a4477', '#f28f5c');
    this._pixelCloud(x, 588, 60, 54, 8, '#58356f', '#c25a67');
    this._pixelCloud(x, 160, 92, 80, 9, '#b4547a', '#ffcf85');
    this._pixelCloud(x, 500, 96, 90, 8, '#a34d78', '#f6a065');

    // Power lines sagging across the sky
    const wire = (x0, y0, x1, y1, sag) => {
      for (let i = 0; i <= 80; i++) {
        const t = i / 80;
        const wx = lerp(x0, x1, t);
        const wy = lerp(y0, y1, t) + Math.sin(t * Math.PI) * sag;
        px(x, wx, wy, 'rgba(18,16,44,0.75)');
      }
    };
    wire(-5, 38, 240, 46, 14);
    wire(240, 46, 470, 30, 10);
    wire(470, 30, 650, 44, 12);
    return c;
  }

  /** Morning match sky: bright blue-to-peach gradient, rising sun, soft clouds, birds. */
  _buildSkyMorning() {
    const { c, x } = mkLayer(this.L, 132);
    const skyCols = ['#3b5c9a', '#4f77b8', '#7ba2d6', '#b3c7e6', '#f3c9ac', '#ffd79c', '#ffecba'];
    const colors = skyCols.map((h) => {
      const s = h.replace('#', '');
      return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
    });
    const img = x.createImageData(this.L, 132);
    const data = img.data;
    const n = colors.length - 1;
    const bayer = [
      [0.0, 0.5],
      [0.75, 0.25],
    ];
    for (let yy = 0; yy < 132; yy++) {
      const t = Math.pow(yy / 131, 0.86);
      for (let xx = 0; xx < this.L; xx++) {
        const f = t * n;
        let i = Math.floor(f);
        let frac = f - i;
        if (i >= n) {
          i = n - 1;
          frac = 1;
        }
        const th = bayer[yy & 1][xx & 1];
        const col = frac > th + 0.05 ? colors[i + 1] : colors[i];
        // warm glow spreading from the sunrise along the horizon
        const warm = yy > 52 ? Math.round(18 * Math.max(0, 1 - Math.abs(xx - 400) / 520) * Math.min(1, (yy - 52) / 34)) : 0;
        const o = (yy * this.L + xx) * 4;
        data[o] = Math.min(255, col[0] + warm);
        data[o + 1] = Math.min(255, col[1] + Math.round(warm * 0.62));
        data[o + 2] = Math.min(255, col[2] + Math.round(warm * 0.12));
        data[o + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);

    // Rising sun with a warm dithered halo and peek-a-boo rays.
    const mx = 520;
    const my = 23;
    for (let y = -27; y <= 27; y++) {
      for (let xx = -27; xx <= 27; xx++) {
        const d = Math.hypot(xx, y);
        if (d < 27 && d > 12 && (xx + y + 60) % 2 === 0) {
          x.globalAlpha = 0.11 * (1 - d / 27);
          px(x, mx + xx, my + y, '#fff0b8');
        }
      }
    }
    x.globalAlpha = 1;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.39;
      for (let rr = 16; rr <= 24; rr += 4) {
        px(x, mx + Math.round(Math.cos(a) * rr), my + Math.round(Math.sin(a) * rr), 'rgba(255,244,200,0.55)');
      }
    }
    for (let y = -11; y <= 11; y++) {
      for (let xx = -11; xx <= 11; xx++) {
        const d = Math.hypot(xx, y);
        if (d <= 10.3) {
          let col = '#fff8da';
          if (d > 9.1) col = '#ffd98a';
          else if (xx > 1 && y > 1 && (xx + y) % 2 === 0) col = '#ffe6a6';
          px(x, mx + xx, my + y, col);
        }
      }
    }

    // Soft pastel morning clouds.
    this._pixelCloud(x, 72, 56, 52, 8, '#efd8d3', '#fff8ee');
    this._pixelCloud(x, 252, 46, 64, 9, '#dfd1dd', '#fff4e2');
    this._pixelCloud(x, 392, 66, 70, 9, '#f5d7c8', '#ffe8c4');
    this._pixelCloud(x, 588, 56, 58, 9, '#ecd5d3', '#fff8ea');
    this._pixelCloud(x, 150, 82, 86, 8, '#ffdcc6', '#fff1d6');
    this._pixelCloud(x, 498, 90, 94, 8, '#ffe1c4', '#ffedcf');
    this._pixelCloud(x, 330, 96, 120, 7, '#ffe6cc', '#fff4dc');

    // Power lines across the morning sky.
    const wire = (x0, y0, x1, y1, sag) => {
      for (let i = 0; i <= 80; i++) {
        const t = i / 80;
        const wx = lerp(x0, x1, t);
        const wy = lerp(y0, y1, t) + Math.sin(t * Math.PI) * sag;
        px(x, wx, wy, 'rgba(34,44,84,0.55)');
      }
    };
    wire(-5, 34, 240, 42, 12);
    wire(240, 42, 470, 28, 9);
    wire(470, 28, 650, 40, 11);

    // Little morning birds.
    for (const [bx, by] of [[92, 42], [106, 36], [132, 47], [452, 40], [468, 34], [182, 30]]) {
      px(x, bx, by, 'rgba(30,42,80,0.75)');
      px(x, bx - 1, by, 'rgba(30,42,80,0.75)');
      px(x, bx - 2, by - 1, 'rgba(30,42,80,0.75)');
      px(x, bx + 1, by, 'rgba(30,42,80,0.75)');
      px(x, bx + 2, by - 1, 'rgba(30,42,80,0.75)');
    }
    return c;
  }

  _pixelCloud(c, cx, cy, w, h, colDark, colLight) {
    const rng = makeRng(Math.floor(cx * 13 + cy));
    for (let k = 0; k < 4; k++) {
      const bw = Math.floor(w * (0.45 + rng() * 0.35));
      const bh = Math.max(2, Math.floor(h * (0.45 + rng() * 0.35)));
      const bx = Math.round(cx - w / 2 + rng() * (w - bw));
      const by = Math.round(cy - h / 2 + rng() * (h - bh));
      rect(c, bx, by, bw, bh, colDark);
      rect(c, bx + 3, by - 1, bw - 8, 1, colDark);
      rect(c, bx + 2, by + bh - 2, bw - 6, 2, colLight);
    }
  }

  // ================================================================ SKYLINE
  _buildSkyline(mapId = 'dusk') {
    if (mapId === 'morning') return this._buildSkylineMorning();
    return this._buildSkylineDusk();
  }

  _buildSkylineDusk() {
    const { c, x } = mkLayer(this.skylineW, 132);
    const rng = makeRng(71);
    let sx = -4;
    let k = 0;
    const cols = ['#3c2c69', '#443272', '#35285f', '#4a3678'];
    while (sx < this.skylineW + 10) {
      const bw = 30 + Math.floor(rng() * 42);
      const bh = 26 + Math.floor(rng() * 46);
      const top = 106 - bh;
      rect(x, sx, top, bw, 132 - top, cols[k % cols.length]);
      // rooftop shapes
      if (rng() < 0.45) rect(x, sx + 5, top - 6, 5, 6, cols[k % cols.length]);
      if (rng() < 0.35) rect(x, sx + bw - 5, top - 12, 2, 12, '#2b2352');
      if (rng() < 0.2) rect(x, sx + bw - 12, top - 9, 5, 5, '#2b2352');
      // lit windows
      const colsN = Math.max(2, Math.floor(bw / 8));
      const rowsN = Math.max(2, Math.floor(bh / 8));
      for (let r = 0; r < rowsN; r++) {
        for (let q = 0; q < colsN; q++) {
          if (rng() < 0.2) {
            rect(x, sx + 4 + q * ((bw - 8) / colsN), top + 5 + r * ((bh - 8) / rowsN), 2, 2, rng() < 0.7 ? '#ffc677' : '#ffdf9e');
          }
        }
      }
      // haze fade at the base
      x.globalAlpha = 0.28;
      rect(x, sx, 92, bw, 40, '#6d3a70');
      x.globalAlpha = 1;
      sx += bw + 2 + Math.floor(rng() * 6);
      k++;
    }
    return c;
  }

  _buildSkylineMorning() {
    const { c, x } = mkLayer(this.skylineW, 132);
    const rng = makeRng(73);
    let sx = -4;
    let k = 0;
    const cols = ['#7a8fc0', '#8aa0cf', '#6f84b5', '#93a8d4'];
    while (sx < this.skylineW + 10) {
      const bw = 28 + Math.floor(rng() * 38);
      const bh = 22 + Math.floor(rng() * 40);
      const top = 96 - bh;
      rect(x, sx, top, bw, 132 - top, cols[k % cols.length]);
      if (rng() < 0.45) rect(x, sx + 5, top - 5, 5, 5, cols[k % cols.length]);
      if (rng() < 0.3) rect(x, sx + bw - 6, top - 10, 2, 10, '#66799f');
      if (rng() < 0.2) rect(x, sx + bw - 12, top - 7, 5, 4, '#66799f');
      const colsN = Math.max(2, Math.floor(bw / 8));
      const rowsN = Math.max(2, Math.floor(bh / 8));
      for (let r = 0; r < rowsN; r++) {
        for (let q = 0; q < colsN; q++) {
          const roll = rng();
          if (roll < 0.34) {
            rect(
              x,
              sx + 4 + q * ((bw - 8) / colsN),
              top + 5 + r * ((bh - 8) / rowsN),
              2,
              2,
              roll < 0.11 ? '#fff1c4' : '#c9dcf4',
            );
          }
        }
      }
      // morning haze near the base
      x.globalAlpha = 0.24;
      rect(x, sx, 62, bw, 50, '#ffe2c2');
      x.globalAlpha = 1;
      sx += bw + 2 + Math.floor(rng() * 6);
      k++;
    }
    return c;
  }

  // ============================================================== BUILDINGS
  _buildBuildings(mapId = 'dusk') {
    if (mapId === 'morning') return this._buildBuildingsMorning();
    return this._buildBuildingsDusk();
  }

  _buildBuildingsMorning() {
    // Short pastel storefront row behind the road; the road layer hides the
    // bottom 18 px, so these are drawn with baseY = 74.
    const { c, x } = mkLayer(this.buildingsW, 132);
    const rng = makeRng(41577);
    const signs = ['MORNING CUP', 'STREET 3V3', 'CAFE', 'OPEN', 'BAKERY', 'FRESH', 'SMOOTHIE', 'RUN CLUB'];
    const palettes = [
      ['#c97b6b', '#e39a86', '#8f5150'],
      ['#6f8fb0', '#8fb0cc', '#4a6788'],
      ['#b58f6d', '#d4ad86', '#7d5f47'],
      ['#9c7aa8', '#bd9bc7', '#6a4f78'],
      ['#6fa39a', '#8fc4b8', '#48736e'],
    ];
    let bx = -10;
    let k = 0;
    while (bx < this.buildingsW + 6) {
      const bw = 84 + Math.floor(rng() * 50);
      const bh = 24 + Math.floor(rng() * 24);
      const top = 74 - bh;
      const pal = palettes[(k + Math.floor(rng() * 2)) % palettes.length];
      this._drawBuilding(x, bx, top, bw, pal, rng, k, signs, { morning: true, baseY: 74 });
      bx += bw + (rng() < 0.3 ? 6 + Math.floor(rng() * 8) : 0);
      k++;
    }
    return c;
  }

  _buildBuildingsDusk() {
    const { c, x } = mkLayer(this.buildingsW, 132);
    const rng = makeRng(90210);
    const signs = ['DUSK CUP', 'STREET 3V3', 'KICK', 'OPEN', '24H', 'NOODLES', 'AFTER HOURS', 'NO DIVING'];
    const palettes = [
      ['#583a67', '#6f4871', '#2a2048'],
      ['#6b4058', '#8b5570', '#3b2342'],
      ['#3d3d73', '#55528f', '#24264f'],
      ['#59436b', '#775687', '#332647'],
      ['#6a4a5b', '#8b6270', '#3a273d'],
    ];
    let bx = -10;
    let k = 0;
    while (bx < this.buildingsW + 6) {
      const bw = 88 + Math.floor(rng() * 52);
      const bh = 54 + Math.floor(rng() * 46);
      const top = 131 - bh;
      const pal = palettes[(k + Math.floor(rng() * 2)) % palettes.length];
      this._drawBuilding(x, bx, top, bw, pal, rng, k, signs);
      bx += bw + (rng() < 0.3 ? 7 + Math.floor(rng() * 8) : 0);
      k++;
    }
    return c;
  }

  _drawBuilding(c, bx, top, bw, pal, rng, k, signs, opts = null) {
    const morning = !!(opts && opts.morning);
    const baseY = opts && opts.baseY ? opts.baseY : 132;
    const [wall, wallLight, wallDark] = pal;
    // Body
    rect(c, bx, top, bw, baseY - top, wall);
    // Brick texture hints
    for (let yy = top + 4; yy < baseY; yy += 5) {
      c.globalAlpha = 0.14;
      rect(c, bx, yy, bw, 1, wallDark);
      c.globalAlpha = 1;
      for (let xx = bx + ((yy / 5) % 2 === 0 ? 2 : 7); xx < bx + bw - 2; xx += 11) {
        px(c, xx, yy - 1, wallDark);
      }
    }
    // Left lit edge / right shaded edge
    rect(c, bx, top, 2, baseY - top, wallLight);
    rect(c, bx + bw - 3, top, 3, baseY - top, 'rgba(14,12,36,0.35)');
    // Roof parapet
    rect(c, bx - 2, top - 4, bw + 4, 5, wallDark);
    rect(c, bx - 2, top - 4, bw + 4, 1, wallLight);
    for (let xx = bx + 4; xx < bx + bw; xx += 9) px(c, xx, top - 2, shade(wall, 0.25));

    // Rooftop furniture
    const style = k % 5;
    if (style === 0 || style === 2) {
      // water tank
      const tx = bx + bw - 28;
      rect(c, tx + 4, top - 15, 2, 11, wallDark);
      rect(c, tx + 18, top - 15, 2, 11, wallDark);
      rect(c, tx, top - 27, 24, 13, '#3a315f');
      rect(c, tx + 1, top - 27, 2, 13, '#6b5a93');
      rect(c, tx, top - 27, 24, 2, '#242047');
      rect(c, tx, top - 16, 24, 2, '#242047');
    }
    if (style === 1 || style === 4) {
      // antenna mast
      const ax = bx + 16 + Math.floor(rng() * (bw - 32));
      rect(c, ax, top - 26, 1, 22, '#1e1b3f');
      rect(c, ax - 5, top - 20, 11, 1, '#1e1b3f');
      rect(c, ax - 3, top - 23, 7, 1, '#1e1b3f');
      px(c, ax, top - 27, '#ff5d73');
      px(c, ax - 1, top - 27, '#ff8a9a');
    }
    // AC boxes
    for (let i = 0; i < 2; i++) {
      if (rng() < 0.6) {
        const ax = bx + 8 + Math.floor(rng() * (bw - 26));
        const ay = top + 16 + Math.floor(rng() * 34);
        rect(c, ax, ay, 11, 7, '#1d1c42');
        rect(c, ax + 1, ay + 1, 9, 2, '#4c4a7c');
        px(c, ax + 8, ay + 5, '#ffd27a');
      }
    }

    // Facade billboard / sign high on the wall
    if (top < 70 && bw > 78 && (k % 2 === 0 || style === 3)) {
      const text = signs[k % signs.length];
      const tw = measurePixelText(text, 1);
      const sw = Math.max(38, tw + 10);
      const sx = bx + Math.floor((bw - sw) / 2);
      const sy = Math.max(3, top - 19);
      if (sy + 14 < top + 6) {
        rect(c, sx - 1, sy - 1, sw + 2, 14, '#14112c');
        rect(c, sx, sy, sw, 12, k % 3 === 0 ? (morning ? '#3a2c5e' : '#2a1f4f') : k % 3 === 1 ? (morning ? '#27426a' : '#1d2c4c') : '#1d2c4c');
        const col = k % 3 === 0 ? '#ffcf5c' : k % 3 === 1 ? '#6ff1ff' : '#ff8fb0';
        drawPixelText(c, text, sx + 5, sy + 3, col, 1, '#14112c');
        // supports
        rect(c, sx + 4, sy + 12, 1, 5, '#14112c');
        rect(c, sx + sw - 5, sy + 12, 1, 5, '#14112c');
      }
    } else if (k % 3 === 1 && top > 24) {
      // wall sign
      const text = signs[(k + 2) % signs.length];
      if (!morning || top + 11 < 54) {
        const col = k % 2 === 0 ? (morning ? '#ffe08a' : '#6ff1ff') : '#ff6f9f';
        drawPixelText(c, text, bx + 7, morning ? top + 3 : top + 7, col, 1, '#14112c');
      }
    }

    // Windows
    const cols = Math.max(2, Math.floor((bw - 14) / 21));
    const winW = 9;
    const winH = morning ? 8 : 10;
    const gapX = Math.floor((bw - 12 - cols * winW) / Math.max(1, cols - 1));
    const startX = bx + 7;
    const rowsTop = top + (morning ? 8 : 18);
    const rowStep = morning ? 15 : 21;
    const facadeBottom = morning ? 56 : baseY - 46;
    const rows = Math.max(1, Math.floor((facadeBottom - rowsTop - (morning ? 2 : 0)) / rowStep));
    for (let r = 0; r < rows; r++) {
      for (let q = 0; q < cols; q++) {
        const wx = startX + q * (winW + gapX);
        const wy = rowsTop + r * rowStep;
        // frame
        rect(c, wx - 1, wy - 1, winW + 2, winH + 2, morning ? '#27305a' : '#1c1938');
        rect(c, wx - 2, wy + winH + 1, winW + 4, 1, wallLight);
        const roll = rng();
        if (roll < (morning ? 0.22 : 0.42)) {
          const warm = rng() < 0.8;
          const glass = warm ? (rng() < 0.5 ? '#ffd27a' : '#ffb45c') : '#6fe0f0';
          rect(c, wx, wy, winW, winH, glass);
          rect(c, wx, wy, winW, 2, shade(glass, 0.25));
          // curtain / blind
          rect(c, wx + (rng() < 0.5 ? 0 : winW - 3), wy + 1, 3, winH - 1, warm ? '#8f4e4e' : '#2e5a78');
          rect(c, wx + 4, wy, 1, winH, 'rgba(20,16,44,0.55)');
          if (!morning) {
            rect(c, wx, wy + 4, winW, 1, 'rgba(20,16,44,0.4)');
            // glow pixels outside
            c.globalAlpha = 0.14;
            rect(c, wx - 3, wy - 3, winW + 6, winH + 6, glass);
            c.globalAlpha = 1;
          }
        } else if (morning) {
          // bright daytime glass reflecting the morning sky
          rect(c, wx, wy, winW, winH, roll < 0.7 ? '#b7dcf2' : '#9cc8e8');
          rect(c, wx, wy, winW, 2, '#e3f4ff');
          rect(c, wx + 1, wy + 3, 2, 3, 'rgba(255,255,255,0.55)');
          rect(c, wx + 4, wy, 1, winH, 'rgba(36,52,92,0.45)');
        } else {
          rect(c, wx, wy, winW, winH, roll < 0.75 ? '#2e2b58' : '#262651');
          rect(c, wx + 1, wy + 1, 2, 2, '#43427a');
          rect(c, wx + 4, wy, 1, winH, 'rgba(14,12,36,0.5)');
        }
      }
      // Balcony rail on some floors (dusk apartment blocks only)
      if (!morning && r % 2 === 1 && rng() < 0.55) {
        const by = rowsTop + r * rowStep + winH + 2;
        rect(c, bx + 4, by, bw - 8, 1, '#1e1b3c');
        for (let xx = bx + 6; xx < bx + bw - 4; xx += 5) rect(c, xx, by, 1, 4, '#1e1b3c');
        rect(c, bx + 4, by + 4, bw - 8, 1, '#2d2a52');
      }
    }
    // Drain pipe
    rect(c, bx + bw - 8, top + 4, 2, baseY - top - 4, morning ? '#33406e' : '#1c1a3c');
    px(c, bx + bw - 8, top + 10, morning ? '#aeb9e0' : '#4d4b7e');
    if (!morning) {
      // Ground floor awning strip peeking above the crowd
      if (k % 2 === 0) {
        const ay = 100 + (k % 3);
        for (let xx = bx + 4; xx < bx + bw - 4; xx += 8) {
          rect(c, xx, ay, 4, 4, k % 4 === 0 ? '#ff8a2a' : '#27d3e6');
          rect(c, xx + 4, ay, 4, 4, '#f4ead6');
        }
        rect(c, bx + 4, ay - 1, bw - 8, 1, '#1c1938');
      }
      // Occasional wall murals / posters
      if (rng() < 0.45) {
        const px0 = bx + 8 + Math.floor(rng() * (bw - 30));
        const py0 = top + 28 + Math.floor(rng() * 20);
        rect(c, px0, py0, 12, 15, '#f0e2c4');
        rect(c, px0 + 2, py0 + 2, 8, 4, '#ff8a2a');
        rect(c, px0 + 2, py0 + 8, 6, 1, '#2a2348');
        rect(c, px0 + 2, py0 + 10, 8, 1, '#2a2348');
        px(c, px0 + 1, py0 - 1, '#f0e2c4');
        px(c, px0 + 10, py0 - 1, '#f0e2c4');
      }
    }
  }

  // ================================================================ BARRIER
  _buildBarrier(mapId = 'dusk') {
    if (mapId === 'morning') return this._buildBarrierMorning();
    return this._buildBarrierDusk();
  }

  _buildBarrierDusk() {
    const w = this.barrierW;
    const { c, x } = mkLayer(w, 132);
    const rng = makeRng(8181);
    const fenceTop = 28;
    const fenceBottom = 118;

    // ---- chain-link fence (dots along diagonal lattice) ----
    x.fillStyle = 'rgba(190, 214, 248, 0.16)';
    for (let d = -132; d < w + 132; d += 8) {
      for (let yy = fenceTop; yy <= fenceBottom; yy++) {
        const x1 = d + (yy - fenceTop);
        const x2 = d - (yy - fenceTop);
        if (x1 >= 0 && x1 < w) x.fillRect(Math.round(x1), yy, 1, 1);
        if (x2 >= 0 && x2 < w) x.fillRect(Math.round(x2), yy, 1, 1);
      }
    }
    // Fence posts + rails
    for (let fx0 = -10; fx0 < w + 20; fx0 += 118) {
      rect(x, fx0 - 2, fenceTop - 5, 4, fenceBottom - fenceTop + 8, '#12162f');
      rect(x, fx0 - 1, fenceTop - 3, 1, fenceBottom - fenceTop + 4, '#44507c');
      rect(x, fx0 - 3, fenceTop - 3, 6, 2, '#ffe0a3');
      rect(x, fx0 - 3, 70, 6, 2, '#2b3158');
    }
    rect(x, 0, fenceTop - 2, w, 3, '#141833');
    rect(x, 0, fenceTop - 2, w, 1, '#566393');
    rect(x, 0, 72, w, 2, '#1b2044');

    // ---- floodlight towers (spread across the parallax barrier layer) ----
    const towers = [Math.round(w * 0.17), Math.round(w * 0.5), Math.round(w * 0.83)];
    for (const tx of towers) {
      // pole
      rect(x, tx - 2, 9, 4, 126, '#12152f');
      rect(x, tx - 1, 11, 1, 122, '#4a5684');
      for (let yy = 24; yy < 126; yy += 26) rect(x, tx - 3, yy, 6, 2, '#262c52');
      // head frame
      rect(x, tx - 17, 5, 34, 10, '#10132b');
      rect(x, tx - 15, 6, 30, 2, '#4c5786');
      // lamps
      for (let i = 0; i < 4; i++) {
        const lx = tx - 13 + i * 7;
        rect(x, lx, 8, 5, 4, '#20264a');
        rect(x, lx, 8, 5, 2, '#fff6cf');
        rect(x, lx + 1, 10, 3, 2, '#ffe08c');
      }
      // dithered glow halo
      for (let yy = -20; yy <= 30; yy++) {
        for (let xx = -34; xx <= 34; xx++) {
          const d = Math.hypot(xx, yy);
          if (d < 34 && d > 8 && (xx + yy + 80) % 2 === 0) {
            x.globalAlpha = 0.12 * (1 - d / 34);
            px(x, tx + xx, 10 + yy, '#ffe6a6');
          }
        }
      }
      x.globalAlpha = 1;
    }

    // ---- barrier wall + painted panels ----
    const wallTop = 114;
    // top rail / coping
    rect(x, 0, wallTop, w, 4, '#0e1129');
    rect(x, 0, wallTop, w, 1, '#6b79a8');
    rect(x, 0, wallTop + 1, w, 1, '#39426f');
    for (let bx = 6; bx < w; bx += 24) px(x, bx, wallTop + 2, '#8d9ac4');
    // wall body
    rect(x, 0, wallTop + 4, w, 132 - wallTop - 4, '#262a50');
    rect(x, 0, wallTop + 4, w, 2, '#3a4170');
    rect(x, 0, 127, w, 5, '#151831');
    rect(x, 0, 127, w, 1, '#2d3560');

    // Painted boards along the wall
    const words = ['KINGS', '3V3', 'OWLS', 'DUSK', 'AFTER HOURS', 'STREET CUP', 'KINGS', 'OWLS'];
    const boardCols = [
      ['#3b1d52', '#ff9a3c', '#ffe6b0'],
      ['#14335a', '#4fe6f2', '#fff3d6'],
      ['#3a1c4e', '#ff5f8f', '#ffe6b0'],
      ['#1b2f5a', '#ffd166', '#fff3d6'],
    ];
    let bi = 0;
    for (let bx = 8; bx < w - 70; bx += 142) {
      const bw = 126 + (bi % 2) * 10;
      const col = boardCols[bi % boardCols.length];
      rect(x, bx, 118, bw, 9, col[0]);
      rect(x, bx, 118, bw, 1, shade(col[0], 0.3));
      rect(x, bx, 126, bw, 1, '#11132c');
      const word = words[bi % words.length];
      const tw = measurePixelText(word, 1);
      drawPixelText(x, word, bx + Math.round((bw - tw) / 2), 119, col[1], 1, '#11132c');
      px(x, bx + 4, 120, col[2]);
      px(x, bx + bw - 5, 120, col[2]);
      // scuffs
      for (let s = 0; s < 7; s++) {
        px(x, bx + Math.floor(rng() * bw), 118 + Math.floor(rng() * 9), 'rgba(16,16,40,0.45)');
      }
      bi++;
    }
    return c;
  }

  _buildBarrierMorning() {
    const w = this.barrierW;
    const { c, x } = mkLayer(w, 132);
    const rng = makeRng(8231);
    const fenceTop = 40;
    const fenceBottom = 118;

    // ---- chain-link lattice (darker steel against the bright morning backdrop) ----
    x.fillStyle = 'rgba(38, 50, 92, 0.2)';
    for (let d = -132; d < w + 132; d += 8) {
      for (let yy = fenceTop; yy <= fenceBottom; yy++) {
        const x1 = d + (yy - fenceTop);
        const x2 = d - (yy - fenceTop);
        if (x1 >= 0 && x1 < w) x.fillRect(Math.round(x1), yy, 1, 1);
        if (x2 >= 0 && x2 < w) x.fillRect(Math.round(x2), yy, 1, 1);
      }
    }
    // Fence posts + rails (painted steel)
    for (let fx0 = -10; fx0 < w + 20; fx0 += 118) {
      rect(x, fx0 - 2, fenceTop - 5, 4, fenceBottom - fenceTop + 8, '#2a3157');
      rect(x, fx0 - 1, fenceTop - 3, 1, fenceBottom - fenceTop + 4, '#9aa7d2');
      rect(x, fx0 - 3, fenceTop - 5, 6, 3, '#ffd166');
      rect(x, fx0 - 3, 78, 6, 2, '#3d4775');
    }
    rect(x, 0, fenceTop - 2, w, 3, '#2c335c');
    rect(x, 0, fenceTop - 2, w, 1, '#aab6df');
    rect(x, 0, 78, w, 2, '#3a436f');

    // ---- bunting flags strung along the top of the fence (street morning vibe) ----
    for (let xx = 0; xx < w; xx++) {
      const yy = 22 + Math.round(Math.sin(xx * 0.045) * 3);
      px(x, xx, yy, 'rgba(40, 44, 78, 0.75)');
      if (xx % 24 === 0) px(x, xx, yy + 1, 'rgba(40, 44, 78, 0.55)');
    }
    const flagCols = ['#ff8a2a', '#ffd166', '#27d3e6', '#ff5f8f', '#fff3d6', '#7c5cff'];
    const triW = [5, 5, 3, 3, 1];
    const triO = [0, 0, 1, 1, 2];
    let fi = 0;
    for (let fx0 = 6; fx0 < w - 8; fx0 += 13) {
      const baseY = 23 + Math.round(Math.sin((fx0 + 3) * 0.045) * 3);
      const col = flagCols[fi % flagCols.length];
      for (let row = 0; row < 5; row++) {
        rect(x, fx0 + triO[row], baseY + 1 + row, triW[row], 1, col);
      }
      px(x, fx0 + 1, baseY + 2, shade(col, 0.35));
      px(x, fx0 + 2, baseY + 2, shade(col, 0.35));
      fi++;
    }

    // ---- barrier wall + painted panels ----
    const wallTop = 114;
    rect(x, 0, wallTop, w, 4, '#2a3158');
    rect(x, 0, wallTop, w, 1, '#c5cef0');
    rect(x, 0, wallTop + 1, w, 1, '#5d6899');
    for (let bx = 6; bx < w; bx += 24) px(x, bx, wallTop + 2, '#e3e9ff');
    rect(x, 0, wallTop + 4, w, 132 - wallTop - 4, '#4f5a8f');
    rect(x, 0, wallTop + 4, w, 2, '#6b76ad');
    rect(x, 0, 127, w, 5, '#2c335c');
    rect(x, 0, 127, w, 1, '#525c90');

    const words = ['KINGS', '3V3', 'OWLS', 'MORNING', 'CAFE', 'STREET CUP', 'KINGS', 'OWLS'];
    const boardCols = [
      ['#3a2a5c', '#ff9a3c', '#ffe6b0'],
      ['#1f4a5c', '#6ff1ff', '#fff3d6'],
      ['#5c2a4a', '#ff7aa8', '#ffe6b0'],
      ['#3d3a1f', '#ffd166', '#fff3d6'],
    ];
    let bi = 0;
    for (let bx = 8; bx < w - 70; bx += 142) {
      const bw = 126 + (bi % 2) * 10;
      const col = boardCols[bi % boardCols.length];
      rect(x, bx, 118, bw, 9, col[0]);
      rect(x, bx, 118, bw, 1, shade(col[0], 0.3));
      rect(x, bx, 126, bw, 1, '#11132c');
      const word = words[bi % words.length];
      const tw = measurePixelText(word, 1);
      drawPixelText(x, word, bx + Math.round((bw - tw) / 2), 119, col[1], 1, '#11132c');
      px(x, bx + 4, 120, col[2]);
      px(x, bx + bw - 5, 120, col[2]);
      for (let s = 0; s < 7; s++) {
        px(x, bx + Math.floor(rng() * bw), 118 + Math.floor(rng() * 9), 'rgba(16,16,40,0.4)');
      }
      bi++;
    }
    return c;
  }

  /** Morning road strip drawn behind the spectators: far sidewalk, two lanes, near curb + sidewalk. */
  _buildRoad() {
    const w = this.roadW;
    const { c, x } = mkLayer(w, 132);
    const rng = makeRng(51234);
    // far sidewalk strip + railing
    rect(x, 0, 56, w, 8, '#dccabf');
    rect(x, 0, 56, w, 1, '#f6e9df');
    rect(x, 0, 62, w, 2, '#a9959e');
    rect(x, 0, 63, w, 1, '#8f7c8c');
    for (let px0 = 6; px0 < w; px0 += 34) {
      rect(x, px0, 51, 2, 9, '#6f7ea8');
      rect(x, px0, 51, 2, 1, '#c8d3f2');
    }
    rect(x, 0, 53, w, 1, '#8b99c2');
    // far lane asphalt
    rect(x, 0, 64, w, 14, '#6c748f');
    // centre divider + dashed warm line
    rect(x, 0, 78, w, 3, '#7b839e');
    for (let px0 = -10; px0 < w; px0 += 34) rect(x, px0, 79, 18, 1, '#ffe4a2');
    // near lane asphalt
    rect(x, 0, 81, w, 12, '#616984');
    // near curb + sidewalk
    rect(x, 0, 93, w, 2, '#f0e2d6');
    rect(x, 0, 94, w, 1, '#a48f9b');
    rect(x, 0, 95, w, 37, '#cdbcb6');
    rect(x, 0, 95, w, 1, '#b39ea4');
    // sidewalk tile seams
    for (let yy = 103; yy < 132; yy += 9) rect(x, 0, yy, w, 1, 'rgba(126, 108, 128, 0.26)');
    for (let xx = 0; xx < w; xx += 28) rect(x, xx, 96, 1, 36, 'rgba(126, 108, 128, 0.2)');
    // asphalt texture specks on both lanes
    for (let i = 0; i < 560; i++) {
      const sx = Math.floor(rng() * w);
      const yy = Math.floor(rng() < 0.5 ? 64 + rng() * 14 : 81 + rng() * 12);
      px(x, sx, yy, rng() < 0.5 ? 'rgba(232, 240, 255, 0.1)' : 'rgba(22, 26, 48, 0.16)');
    }
    // lane cracks / tar patches
    for (let i = 0; i < 16; i++) {
      const sx = 20 + rng() * (w - 80);
      const yy = rng() < 0.5 ? 67 + rng() * 9 : 83 + rng() * 8;
      plotLine(x, sx, yy, sx + 8 + rng() * 18, yy + (rng() - 0.5) * 3, 'rgba(34, 38, 62, 0.28)', 1);
    }
    // zebra crossings across both lanes
    for (const crossX of [Math.round(w * 0.24), Math.round(w * 0.72)]) {
      for (let xx = 0; xx < 28; xx += 7) {
        rect(x, crossX + xx, 65, 4, 28, 'rgba(255, 246, 228, 0.62)');
      }
    }
    // road-side planter boxes with little hedges on the far sidewalk
    for (let px0 = 96; px0 < w - 30; px0 += 224) {
      rect(x, px0, 52, 26, 7, '#8a6a5e');
      rect(x, px0, 52, 26, 1, '#b28a76');
      for (let k = 0; k < 5; k++) {
        const lx = px0 + 2 + k * 5;
        rect(x, lx, 47 + (k % 2), 4, 6, k % 2 === 0 ? '#5fa36b' : '#4a8a5e');
        rect(x, lx + 1, 46 + (k % 2), 2, 2, '#7cc283');
      }
    }
    return c;
  }

  // ================================================================= GROUND
  _buildGround(mapId = 'dusk') {
    const morning = mapId === 'morning';
    const w = this.groundW;
    const h = this.groundArtH; // 228 authored rows; stretched to this.groundH when drawn
    const layer = mkLayer(w, h);
    const x = layer.x;
    const c = layer.x; // helpers below take a 2D context
    const SX = this.SX;
    const P = this.P;
    // Source-art y scale chosen so that after the vertical stretch on draw the
    // markings line up with _screenGroundY(worldY) = groundY0 + worldY * SY.
    const SY = (this.SY * this.groundArtH) / this.groundH;
    const camMin = this.proj.camMinX;
    const LX = (worldX) => (worldX - camMin) * SX;
    const LY = (worldY) => worldY * SY;

    // Base asphalt via ImageData
    const img = x.createImageData(w, h);
    const data = img.data;
    const xL = LX(0);
    const xR = LX(P.length);
    const pitchPx = xR - xL;
    const pools = morning
      ? [
          [xL + pitchPx * 0.22, 64, pitchPx * 0.3, 112],
          [xL + pitchPx * 0.74, 82, pitchPx * 0.32, 122],
        ]
      : [
          [xL + pitchPx * 0.17, 128, Math.min(190, pitchPx * 0.13), 116],
          [xL + pitchPx * 0.5, 112, Math.min(215, pitchPx * 0.15), 128],
          [xL + pitchPx * 0.83, 128, Math.min(190, pitchPx * 0.13), 116],
        ];
    for (let yy = 0; yy < h; yy++) {
      const t = yy / (h - 1);
      // dusk: far cooler/purple, mid warm, near dark. morning: lighter sunlit asphalt.
      const baseR = morning
        ? t < 0.45
          ? 104 + t * 14
          : 110 - (t - 0.45) * 34
        : t < 0.45
          ? 54 + t * 30
          : 68 - (t - 0.45) * 48;
      const baseG = morning
        ? t < 0.45
          ? 108 + t * 12
          : 113 - (t - 0.45) * 33
        : t < 0.45
          ? 58 + t * 28
          : 71 - (t - 0.45) * 46;
      const baseB = morning
        ? t < 0.45
          ? 132 - t * 8
          : 128 - (t - 0.45) * 28
        : 90 - t * 14;
      for (let xx = 0; xx < w; xx++) {
        const inPitch = xx >= xL && xx <= xR && yy >= 0 && yy <= 220;
        const n = hash2(xx, yy);
        const n2 = hash2(xx + 91, yy + 17) - 0.5;
        let r = baseR;
        let g = baseG;
        let b = baseB;
        // aggregate speckle
        if (n > 0.965) {
          r += 14;
          g += 13;
          b += 15;
        } else if (n < 0.035) {
          r -= 12;
          g -= 12;
          b -= 10;
        } else {
          const gr = (n - 0.5) * 11 + n2 * 5;
          r += gr;
          g += gr;
          b += gr;
        }
        // sunlit pools (morning) / floodlight pools (dusk)
        let lit = 0;
        const litGain = morning ? 11 : 16;
        for (const [pxx, pyy, rx, ry] of pools) {
          const dx = (xx - pxx) / rx;
          const dy = (yy - pyy) / ry;
          const d2 = dx * dx + dy * dy;
          if (d2 < 1.3) lit += Math.exp(-d2 * 2.3) * litGain;
        }
        r += lit * (morning ? 1.05 : 1);
        g += lit * (morning ? 0.88 : 0.82);
        b += lit * (morning ? 0.62 : 0.5);
        if (!inPitch) {
          r = r * (morning ? 0.8 : 0.66) - 2;
          g = g * (morning ? 0.8 : 0.66) - 2;
          b = b * (morning ? 0.84 : 0.72);
        } else {
          // subtle painted zone tints: orange left box, teal right box
          const wx = xx / SX + camMin;
          const wy = yy / SY;
          const half = Math.abs(wy - P.goalCenterY);
          if (wx < P.penaltyBoxDepth && half < P.penaltyBoxHalfWidth) {
            r += 9;
            g += 2;
            b -= 2;
          } else if (wx > P.length - P.penaltyBoxDepth && half < P.penaltyBoxHalfWidth) {
            r -= 3;
            g += 6;
            b += 8;
          } else {
            const cdx = (wx - P.length * 0.5) / P.centerCircleRadius;
            const cdy = (wy - P.goalCenterY) / P.centerCircleRadius;
            if (cdx * cdx + cdy * cdy < 1) {
              r += 4;
              g += 4;
              b += 2;
            }
          }
        }
        const o = (yy * w + xx) * 4;
        data[o] = Math.max(0, Math.min(255, r));
        data[o + 1] = Math.max(0, Math.min(255, g));
        data[o + 2] = Math.max(0, Math.min(255, b));
        data[o + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);

    const chalk = morning ? 'rgba(255, 250, 236, 0.92)' : 'rgba(246, 233, 204, 0.82)';
    const chalkDim = morning ? 'rgba(255, 250, 236, 0.72)' : 'rgba(246, 233, 204, 0.62)';
    const chalkSoft = morning ? 'rgba(255, 250, 236, 0.46)' : 'rgba(246, 233, 204, 0.36)';
    const cy = LY(P.goalCenterY);

    // Painted zone washes (dithered)
    const ditherZone = (x0, y0, x1, y1, colA) => {
      x.fillStyle = colA;
      for (let yy = Math.round(y0); yy < y1; yy += 2) {
        for (let xx = Math.round(x0) + ((yy >> 1) & 1); xx < x1; xx += 2) {
          x.fillRect(xx, yy, 1, 1);
        }
      }
    };
    const zoneA = morning ? 'rgba(255, 160, 70, 0.1)' : 'rgba(255, 150, 60, 0.12)';
    const zoneB = morning ? 'rgba(70, 225, 240, 0.09)' : 'rgba(60, 220, 235, 0.11)';
    ditherZone(xL + 2, cy - P.penaltyBoxHalfWidth * SY, LX(P.penaltyBoxDepth), cy + P.penaltyBoxHalfWidth * SY, zoneA);
    ditherZone(LX(P.length - P.penaltyBoxDepth), cy - P.penaltyBoxHalfWidth * SY, xR - 2, cy + P.penaltyBoxHalfWidth * SY, zoneB);

    // Pitch lines
    const lineTop = 2;
    const lineBottom = LY(P.depth) - 1;
    // outer boundary
    plotLine(c, xL, lineTop, xR, lineTop, chalk, 2);
    plotLine(c, xL, lineBottom - 1, xR, lineBottom - 1, chalk, 2);
    plotLine(c, xL, lineTop, xL, lineBottom, chalk, 2);
    plotLine(c, xR, lineTop, xR, lineBottom, chalk, 2);
    // halfway line + centre circle
    const midX = LX(P.length * 0.5);
    plotLine(c, midX, lineTop, midX, lineBottom, chalk, 2);
    const ccRx = P.centerCircleRadius * SX;
    const ccRy = P.centerCircleRadius * SY;
    plotEllipse(c, midX, cy, ccRx, ccRy, chalk, 2);
    rect(c, midX - 2, cy - 1, 4, 3, chalk);
    // penalty boxes + goal areas
    const pbDepth = LX(P.penaltyBoxDepth) - xL;
    const pbHalf = P.penaltyBoxHalfWidth * SY;
    // left
    plotLine(c, xL, cy - pbHalf, xL + pbDepth, cy - pbHalf, chalk, 2);
    plotLine(c, xL, cy + pbHalf, xL + pbDepth, cy + pbHalf, chalk, 2);
    plotLine(c, xL + pbDepth, cy - pbHalf, xL + pbDepth, cy + pbHalf, chalk, 2);
    // right
    plotLine(c, xR - pbDepth, cy - pbHalf, xR, cy - pbHalf, chalk, 2);
    plotLine(c, xR - pbDepth, cy + pbHalf, xR, cy + pbHalf, chalk, 2);
    plotLine(c, xR - pbDepth, cy - pbHalf, xR - pbDepth, cy + pbHalf, chalk, 2);
    // goal areas
    const gaDepth = LX(P.goalAreaDepth) - xL;
    const gaHalf = P.goalAreaHalfWidth * SY;
    plotLine(c, xL, cy - gaHalf, xL + gaDepth, cy - gaHalf, chalkDim, 2);
    plotLine(c, xL, cy + gaHalf, xL + gaDepth, cy + gaHalf, chalkDim, 2);
    plotLine(c, xL + gaDepth, cy - gaHalf, xL + gaDepth, cy + gaHalf, chalkDim, 2);
    plotLine(c, xR - gaDepth, cy - gaHalf, xR, cy - gaHalf, chalkDim, 2);
    plotLine(c, xR - gaDepth, cy + gaHalf, xR, cy + gaHalf, chalkDim, 2);
    plotLine(c, xR - gaDepth, cy - gaHalf, xR - gaDepth, cy + gaHalf, chalkDim, 2);
    // penalty spots + arcs
    const spotLX = LX(P.penaltySpotDepth);
    const spotRX = LX(P.length - P.penaltySpotDepth);
    rect(c, spotLX - 1, cy - 1, 3, 3, chalk);
    rect(c, spotRX - 1, cy - 1, 3, 3, chalk);
    const arcRx = P.centerCircleRadius * SX;
    const arcRy = P.centerCircleRadius * SY;
    plotEllipse(c, spotLX, cy, arcRx, arcRy, chalkDim, 2, -1.02, 1.02);
    plotEllipse(c, spotRX, cy, arcRx, arcRy, chalkDim, 2, Math.PI - 1.02, Math.PI + 1.02);
    // corner arcs
    plotEllipse(c, xL, lineTop, 9, 4.2, chalkSoft, 1, 0, Math.PI / 2);
    plotEllipse(c, xR, lineTop, 9, 4.2, chalkSoft, 1, Math.PI / 2, Math.PI);
    plotEllipse(c, xL, lineBottom, 9, 4.2, chalkSoft, 1, -Math.PI / 2, 0);
    plotEllipse(c, xR, lineBottom, 9, 4.2, chalkSoft, 1, Math.PI, Math.PI * 1.5);

    // Painted centre emblem text (faded street-cup graffiti, map-specific)
    const mapInfo = this.mapMeta[mapId] || this.mapMeta.dusk || { emblem: ['AFTER HOURS', 'STREET 3V3'] };
    const em1 = mapInfo.emblem[0];
    const em2 = mapInfo.emblem[1];
    const emColA = morning ? 'rgba(255, 248, 232, 0.24)' : 'rgba(255, 238, 205, 0.14)';
    const emColB = morning ? 'rgba(255, 248, 232, 0.2)' : 'rgba(255, 238, 205, 0.13)';
    drawPixelText(c, em1, Math.round(midX - measurePixelText(em1, 2) / 2), cy - 26, emColA, 2, null);
    drawPixelText(c, em2, Math.round(midX - measurePixelText(em2, 2) / 2), cy + 2, emColB, 2, null);
    // small star above emblem
    for (let i = 0; i < 3; i++) px(c, midX - 10 + i * 10, cy - 32, morning ? 'rgba(255, 224, 140, 0.45)' : 'rgba(255, 214, 120, 0.35)');
    px(c, midX, cy - 35, morning ? 'rgba(255, 224, 140, 0.45)' : 'rgba(255, 214, 120, 0.35)');

    // Paint wear on the chalk lines
    const rng = makeRng(733);
    const wear = morning ? 'rgba(86, 92, 122, 0.55)' : 'rgba(48, 51, 74, 0.62)';
    const crackCol = morning ? 'rgba(56, 62, 90, 0.42)' : 'rgba(16, 18, 36, 0.5)';
    const scuffCol = morning ? 'rgba(58, 62, 90, 0.3)' : 'rgba(18, 18, 38, 0.3)';
    for (let i = 0; i < 46; i++) {
      const onX = rng() < 0.5;
      const wx = Math.floor((onX ? xL + 8 + rng() * (xR - xL - 16) : rng() < 0.5 ? xL : xR));
      const wy = onX ? (rng() < 0.5 ? lineTop : lineBottom - 1) : lineTop + rng() * (lineBottom - lineTop);
      rect(c, wx, wy, 2 + Math.floor(rng() * 5), 2, wear);
    }
    for (let i = 0; i < 14; i++) {
      const a = rng() * Math.PI * 2;
      const wx = midX + Math.cos(a) * ccRx;
      const wy = cy + Math.sin(a) * ccRy;
      rect(c, wx, wy, 3, 2, wear);
    }

    // Cracks
    for (let i = 0; i < 18; i++) {
      let cx0 = 20 + rng() * (w - 40);
      let cy0 = 8 + rng() * (220 - 16);
      let ang = rng() * Math.PI * 2;
      const segs = 3 + Math.floor(rng() * 5);
      c.fillStyle = crackCol;
      for (let s = 0; s < segs; s++) {
        const len = 3 + rng() * 8;
        const nx = cx0 + Math.cos(ang) * len;
        const ny = cy0 + Math.sin(ang) * len * 0.55;
        plotLine(c, cx0, cy0, nx, ny, crackCol, 1);
        cx0 = nx;
        cy0 = ny;
        ang += (rng() - 0.5) * 1.3;
      }
    }

    // Puddles reflecting the sky (placed proportionally along the pitch)
    const puddleCols = morning
      ? [
          'rgba(176, 210, 250, 0.42)',
          'rgba(255, 206, 180, 0.36)',
          'rgba(255, 228, 170, 0.38)',
          'rgba(170, 214, 250, 0.42)',
          'rgba(255, 212, 182, 0.36)',
        ]
      : [
          'rgba(126, 150, 230, 0.3)',
          'rgba(190, 120, 190, 0.28)',
          'rgba(240, 150, 120, 0.25)',
          'rgba(100, 180, 230, 0.28)',
          'rgba(250, 170, 120, 0.25)',
        ];
    const puddles = [
      [LX(P.length * 0.13), 152, 32, 9, puddleCols[0]],
      [LX(P.length * 0.3), 188, 40, 10, puddleCols[1]],
      [LX(P.length * 0.56), 78, 36, 9, puddleCols[2]],
      [LX(P.length * 0.81), 162, 42, 11, puddleCols[3]],
      [LX(P.length * 0.94), 84, 28, 8, puddleCols[4]],
    ];
    for (const [pxx, pyy, rx, ry, col] of puddles) {
      for (let yy = -ry; yy <= ry; yy++) {
        for (let xx = -rx; xx <= rx; xx++) {
          const d = (xx / rx) * (xx / rx) + (yy / ry) * (yy / ry);
          if (d <= 1) {
            const edge = d > 0.72;
            if (!edge || (xx + yy) % 2 === 0) {
              px(c, pxx + xx, pyy + yy, col);
            }
          }
        }
      }
      // glints
      rect(c, pxx - rx * 0.4, pyy - ry * 0.25, Math.round(rx * 0.45), 1, 'rgba(255, 240, 220, 0.32)');
      rect(c, pxx + rx * 0.1, pyy + ry * 0.1, Math.round(rx * 0.3), 1, 'rgba(255, 230, 210, 0.2)');
    }

    // Manhole cover, drain, and scattered paint specks / debris
    const mhx = LX(P.length * 0.4);
    const mhy = 56;
    plotEllipse(c, mhx, mhy, 13, 6, morning ? 'rgba(52, 58, 90, 0.72)' : 'rgba(20, 22, 42, 0.8)', 2);
    plotEllipse(c, mhx, mhy, 9, 4, morning ? 'rgba(52, 58, 90, 0.46)' : 'rgba(20, 22, 42, 0.55)', 1);
    for (let k = -7; k <= 7; k += 4) px(c, mhx + k, mhy, morning ? 'rgba(160, 170, 205, 0.65)' : 'rgba(95, 105, 140, 0.6)');
    const grx = LX(P.length * 0.66);
    const gry = 198;
    rect(x, grx - 14, gry - 4, 28, 8, morning ? 'rgba(42, 48, 78, 0.78)' : 'rgba(12, 14, 30, 0.8)');
    for (let k = -10; k <= 10; k += 4) rect(x, grx + k, gry - 3, 2, 6, morning ? 'rgba(146, 156, 190, 0.58)' : 'rgba(84, 92, 126, 0.55)');
    // paint specks & confetti-like litter
    const paintCols = ['#ff8a2a', '#27d3e6', '#ffd166', '#ff5f8f', '#7c5cff', '#f4ead6'];
    for (let i = 0; i < 120; i++) {
      const sx = 20 + rng() * (w - 40);
      const sy = 8 + rng() * 204;
      c.globalAlpha = 0.16 + rng() * 0.32;
      rect(x, sx, sy, 1 + Math.floor(rng() * 2.4), 1 + Math.floor(rng() * 1.5), paintCols[Math.floor(rng() * paintCols.length)]);
    }
    c.globalAlpha = 1;
    // scuff marks from boots
    for (let i = 0; i < 40; i++) {
      const sx = 30 + rng() * (w - 60);
      const sy = 14 + rng() * 198;
      plotLine(c, sx, sy, sx + (rng() - 0.5) * 8, sy + (rng() - 0.5) * 3, scuffCol, 1);
    }
    // darker run-off strips beyond goal lines
    c.globalAlpha = morning ? 0.2 : 0.25;
    rect(c, 0, 0, xL - 2, 220, morning ? '#27325c' : '#0e1026');
    rect(c, xR + 2, 0, w - xR - 2, 220, morning ? '#27325c' : '#0e1026');
    c.globalAlpha = 1;
    // Goal line emphasis
    plotLine(c, xL, lineTop, xL, lineBottom, morning ? 'rgba(255, 252, 244, 0.95)' : 'rgba(255, 248, 230, 0.9)', 2);
    plotLine(c, xR, lineTop, xR, lineBottom, morning ? 'rgba(255, 252, 244, 0.95)' : 'rgba(255, 248, 230, 0.9)', 2);

    // ---- near foreground wall strip (rows 219..228 of the layer) ----
    const fgY = 219;
    const fgTop = morning ? '#1a2148' : '#0c0e24';
    const fgHi = morning ? '#8f9bcc' : '#4e5b8e';
    const fgMid = morning ? '#3c4778' : '#262d55';
    const fgBody = morning ? '#3a416e' : '#12152d';
    const fgPanelA = morning ? '#4a3568' : '#2a1d4d';
    const fgPanelB = morning ? '#254e72' : '#122c4a';
    const fgTextA = morning ? '#ffd166' : '#ffb24a';
    const fgTextB = morning ? '#8af0ff' : '#5fe6f5';
    const fgStroke = morning ? '#141a38' : '#0c0e24';
    const fgDots = morning ? '#fff0c8' : '#ffe6b0';
    const tickA = morning ? 'MORNING CREW' : 'AFTER HOURS';
    const tickB = 'STREET 3V3';
    rect(x, 0, fgY, w, 2, fgTop);
    rect(x, 0, fgY, w, 1, fgHi);
    rect(x, 0, fgY + 2, w, 1, fgMid);
    rect(x, 0, fgY + 3, w, 6, fgBody);
    for (let ax = 6; ax < w - 70; ax += 92) {
      const panelW = 80;
      const alt = ax % 184 === 6;
      rect(x, ax, fgY + 3, panelW, 5, alt ? fgPanelA : fgPanelB);
      drawPixelText(x, alt ? tickA : tickB, ax + 4, fgY + 2, alt ? fgTextA : fgTextB, 1, fgStroke);
      px(x, ax + panelW - 3, fgY + 4, fgDots);
      px(x, ax + panelW - 3, fgY + 6, fgDots);
    }
    // bottom dark band
    rect(x, 0, fgY + 8, w, 1, morning ? '#141a36' : '#060814');
    return layer.c;
  }

  // ================================================================== GOALS
  _buildGoalSprite(accent, mirror) {
    // Tall enough for the wider goal mouth: nearBase = 70 + 2*goalHalfWidth*SY.
    const P = this.P;
    const SX = this.SX;
    const SY = this.SY;
    const PZ = this.PZ;
    const W = 68;
    const H = Math.ceil(70 + P.goalHalfWidth * 2 * SY + 12);
    const { c, x } = mkLayer(W, H);
    const ax = 58;
    const ay = 70;
    const depth = P.goalDepth * SX; // 43.75
    const farBase = ay;
    const nearBase = ay + P.goalHalfWidth * 2 * SY; // 62.5 lower
    const lift = P.goalHeight * PZ; // 58.8
    const frontFarTop = farBase - lift;
    const frontNearTop = nearBase - lift;
    const backX = ax - depth;
    const back = Math.round(backX);
    const front = ax;

    // Goal volume dither shadow
    for (let yy = Math.round(frontFarTop); yy <= Math.round(nearBase); yy++) {
      for (let xx = back; xx <= front; xx++) {
        const d = (xx - back) / depth; // 0 at back, 1 at front
        const insideVert = yy >= frontFarTop && yy <= nearBase;
        if (!insideVert) continue;
        const shadeA = yy > frontNearTop ? 0.34 : 0.2;
        if ((xx + yy) % 2 === 0) px(x, xx, yy, `rgba(6, 8, 24, ${shadeA})`);
        else if (d > 0.55 && (xx + yy) % 3 === 0) px(x, xx, yy, 'rgba(6, 8, 24, 0.16)');
      }
    }
    // Back support bars
    plotLine(x, front, frontFarTop, back, farBase, '#9aa6c8', 1);
    plotLine(x, front, frontNearTop, back, nearBase, '#7e89ad', 1);
    // Back frame
    rect(x, back - 1, frontFarTop - 1, 3, nearBase - frontFarTop + 2, '#0d1028');
    rect(x, back, frontFarTop - 1, 1, nearBase - frontFarTop + 2, accent);
    rect(x, back - 1, Math.round(frontNearTop), Math.round(front) - back + 1, 1, 'rgba(13,16,40,0.8)');
    // Net grid: vertical lines + horizontal lines
    for (let gx = back + 5; gx < front; gx += 6) {
      for (let yy = Math.round(frontFarTop); yy <= Math.round(nearBase); yy += 2) {
        px(x, gx, yy, 'rgba(232, 240, 255, 0.3)');
      }
    }
    for (let gy = Math.round(frontFarTop) + 3; gy < nearBase; gy += 6) {
      for (let xx = back + 1; xx < front; xx += 2) {
        px(x, xx, gy, 'rgba(232, 240, 255, 0.28)');
      }
    }
    // diagonal net shimmer
    for (let d = -60; d < 60; d += 9) {
      for (let yy = Math.round(frontFarTop); yy <= Math.round(nearBase); yy += 3) {
        const xx = back + ((d + (yy - frontFarTop)) % Math.round(depth));
        if (xx > back + 1 && xx < front - 1) px(x, Math.round(xx), yy, 'rgba(255,255,255,0.18)');
      }
    }
    // Top roof net cables (front top to back top edges)
    plotLine(x, front, frontFarTop, back, frontFarTop, 'rgba(240, 244, 255, 0.45)', 1);
    plotLine(x, front, frontNearTop, back, frontNearTop, 'rgba(240, 244, 255, 0.35)', 1);

    // ---- Front frame ----
    // Far post (slightly thinner, in shadow)
    rect(x, ax - 2, frontFarTop - 2, 5, farBase - frontFarTop + 3, '#0b0e24');
    rect(x, ax - 1, frontFarTop, 2, farBase - frontFarTop + 1, '#b8c1dc');
    // Crossbar from far-top to near-top (along depth)
    plotLine(x, ax, Math.round(frontFarTop), ax, Math.round(frontNearTop), '#0b0e24', 5);
    plotLine(x, ax, Math.round(frontFarTop), ax, Math.round(frontNearTop), '#fff5df', 3);
    plotLine(x, ax - 1, Math.round(frontFarTop) + 2, ax - 1, Math.round(frontNearTop) - 2, accent, 1);
    // Near post (closest to the camera, chunky)
    rect(x, ax - 3, Math.round(frontNearTop) - 2, 7, Math.round(nearBase) - Math.round(frontNearTop) + 4, '#0b0e24');
    rect(x, ax - 1, Math.round(frontNearTop), 4, Math.round(nearBase) - Math.round(frontNearTop) + 1, '#fbf2dc');
    rect(x, ax - 1, Math.round(frontNearTop) + 3, 1, Math.round(nearBase) - Math.round(frontNearTop) - 6, accent);
    rect(x, ax + 1, Math.round(frontNearTop) + 3, 2, Math.round(nearBase) - Math.round(frontNearTop) - 6, accent);
    // Caps and base
    rect(x, ax - 3, Math.round(frontNearTop) - 3, 7, 3, accent);
    rect(x, ax - 3, Math.round(frontNearTop) - 3, 7, 1, shade(accent, 0.4));
    rect(x, ax - 4, Math.round(nearBase), 9, 3, '#0b0e24');
    rect(x, ax - 3, Math.round(nearBase) + 1, 7, 1, '#5c6894');
    rect(x, ax - 3, Math.round(frontFarTop) - 3, 6, 3, '#d7deef');
    rect(x, ax - 3, Math.round(frontFarTop) - 3, 6, 1, accent);
    // Soft ground shadow under goal line
    rect(x, back, Math.round(nearBase) + 2, Math.round(depth), 2, 'rgba(4, 6, 18, 0.35)');

    if (!mirror) return { c, ax, ay };
    const m = mkLayer(W, H);
    m.x.translate(W, 0);
    m.x.scale(-1, 1);
    m.x.drawImage(c, 0, 0);
    return { c: m.c, ax: W - ax, ay };
  }

  // ================================================================== CROWD
  _buildCrowdFor(theme) {
    const morning = theme.id === 'morning';
    const rng = makeRng(morning ? 6611 : 5511);
    const crowd = [];
    // The morning map has three boombox speakers spaced along the barrier; one
    // of them is almost always on screen, vibing to the street beat.
    const speakers = morning
      ? [Math.round(this.barrierW * 0.3), Math.round(this.barrierW * 0.56), Math.round(this.barrierW * 0.82)]
      : [];
    if (morning) {
      speakers.forEach((sx, i) => {
        crowd.push({
          x: sx,
          isSpeaker: true,
          speakerIdx: i,
          phase: i * 1.7 + 0.4,
          baseY: 122,
          variant: 0,
          energy: 0.8,
          fanTeam: -1,
        });
      });
    }
    let cx = 10;
    while (cx < this.barrierW - 8) {
      if (morning && speakers.some((sx) => Math.abs(sx - cx) < 17)) {
        cx += 10;
        continue;
      }
      const fanTeam = rng() < 0.45 ? (rng() < 0.5 ? 0 : 1) : -1;
      const variant = fanTeam >= 0 ? 16 + fanTeam * 4 + Math.floor(rng() * 4) : Math.floor(rng() * 16);
      crowd.push({
        x: cx,
        variant,
        fanTeam,
        phase: rng() * 6.28,
        energy: rng(),
        baseY: morning ? 121 + Math.floor(rng() * 2) : 120 + Math.floor(rng() * 2),
      });
      cx += 24 + Math.floor(rng() * 24);
      if (rng() < 0.16) cx += 10;
    }
    crowd.sort((a, b) => a.x - b.x);
    theme.crowd = crowd;
  }

  /** Morning map: schedule cars and bicycles along the road's two lanes. */
  _buildTrafficFor(theme) {
    const rng = makeRng(31337);
    const cars = this.trafficSprites.cars;
    const bikes = this.trafficSprites.bikes;
    const roadW = this.roadW;
    const traffic = [];
    const addLane = (lane, y, dir, countCars, countBikes) => {
      const slots = countCars + countBikes;
      const slotW = roadW / slots;
      const kinds = [];
      for (let i = 0; i < countCars; i++) kinds.push('car');
      for (let i = 0; i < countBikes; i++) kinds.push('bike');
      for (let i = kinds.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
      }
      for (let i = 0; i < slots; i++) {
        const type = kinds[i];
        const variant = Math.floor(rng() * (type === 'car' ? cars.length : bikes.length));
        const x0 = i * slotW + rng() * slotW * 0.35;
        const speed =
          type === 'car'
            ? lane === 0
              ? 24 + rng() * 10
              : 32 + rng() * 12
            : lane === 0
              ? 17 + rng() * 5
              : 21 + rng() * 6;
        traffic.push({ lane, y, dir, type, variant, x0, speed, phase: rng() * 10 });
      }
    };
    addLane(0, 77, 1, 4, 2); // far lane drives right
    addLane(1, 92, -1, 4, 2); // near lane drives left
    theme.traffic = traffic;
  }

  _drawTraffic(c, scr85, time, theme) {
    const span = this.roadW;
    const cars = this.trafficSprites.cars;
    const bikes = this.trafficSprites.bikes;
    const list = theme.traffic;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      let wrapped = (v.x0 + v.dir * v.speed * time) % span;
      if (wrapped < 0) wrapped += span;
      const sx = Math.round(wrapped - scr85);
      if (sx < -70 || sx > this.L + 70) continue;
      if (v.type === 'car') {
        const spr = cars[v.variant][v.dir > 0 ? 'right' : 'left'];
        c.drawImage(spr, sx, v.y - spr.height + 1);
      } else {
        const set = bikes[v.variant];
        const f = ((Math.floor(time * 5.5 + v.phase) % 2) + 2) % 2;
        const spr = set.frames[f][v.dir > 0 ? 'right' : 'left'];
        c.drawImage(spr, sx, v.y - spr.height);
      }
    }
  }

  _drawCrowd(c, scr92, time, theme) {
    const eng = this.engine;
    let ex = eng.crowdExcite / 2.0;
    if (eng.state === 'celebrate') ex = Math.max(ex, 1);
    if (eng.state === 'ended') ex = Math.max(ex, 0.7);
    const celebrating = eng.state === 'celebrate' && eng.goalInfo;
    const crowd = theme.crowd;
    for (let i = 0; i < crowd.length; i++) {
      const sp = crowd[i];
      const sx = sp.x - scr92;
      if (sx < -22 || sx > this.L + 22) continue;
      if (sp.isSpeaker) {
        // Boombox DJ: always vibing, goes harder when the crowd is hyped.
        const beat = time * (5.4 + Math.max(0.2, ex) * 1.6) + sp.phase * 1.9;
        const f = [0, 1, 2, 3, 2, 1][((Math.floor(beat) % 6) + 6) % 6];
        const yoff = -Math.abs(Math.sin(beat * Math.PI)) * (2.2 + Math.max(0, ex) * 1.2);
        const img = this.speakerFrames[f];
        c.drawImage(img, Math.round(sx - 12), Math.round(sp.baseY - 36 + yoff));
        continue;
      }
      let localEx = ex;
      if (celebrating && sp.fanTeam === eng.goalInfo.scoringTeam) localEx += 0.6;
      let frame;
      let yoff = 0;
      if (localEx > 0.48) {
        const cyc = time * (6.5 + sp.energy * 3.5) + sp.phase * 1.7;
        frame = 2 + (((Math.floor(cyc) % 2) + 2) % 2);
        yoff = -Math.abs(Math.sin(cyc * Math.PI)) * (1.2 + sp.energy * 1.6);
      } else {
        const cyc = time * (1.5 + sp.energy * 1.4) + sp.phase * 1.3;
        const idx = ((Math.floor(cyc) % 4) + 4) % 4;
        frame = [0, 1, 2, 1][idx];
        yoff = Math.sin(cyc * Math.PI) * 0.9 - (frame === 2 ? 0.6 : 0);
      }
      const img = this.bank.getCrowdFrame(sp.variant, frame);
      c.drawImage(img, Math.round(sx - 9), Math.round(sp.baseY - 30 + yoff));
    }
  }

  /** Floating musical notes drifting up from the boombox speakers (morning map). */
  _drawSpeakerNotes(c, scr92, time, theme) {
    const eng = this.engine;
    const ex = eng.crowdExcite / 2.0;
    const cols = ['#ffe08a', '#ff8fb0', '#7af2ff', '#fff3d6'];
    for (let i = 0; i < theme.crowd.length; i++) {
      const sp = theme.crowd[i];
      if (!sp.isSpeaker) continue;
      const sx = sp.x - scr92;
      if (sx < -30 || sx > this.L + 30) continue;
      const baseX = sx + 6;
      const baseY = sp.baseY - 42;
      for (let k = 0; k < 3; k++) {
        const cycle = (time * (0.34 + k * 0.05) + sp.phase * 0.37 + k * 0.33) % 1;
        const nx = baseX + Math.sin(cycle * 6.283 + k * 2.1 + sp.phase) * (5 + k * 3) + k * 7;
        const ny = baseY - cycle * 24 + k * 2;
        c.globalAlpha = Math.sin(Math.min(1, cycle * 1.05) * Math.PI) * (0.74 + Math.min(0.26, ex * 0.2));
        drawNoteGlyph(c, nx, ny, (k + sp.speakerIdx) % 2, cols[(k + sp.speakerIdx) % cols.length]);
      }
    }
    c.globalAlpha = 1;
  }

  // =========================================================== MISC SPRITES
  _buildMiscSprites() {
    // smaller pixel ball shadow for the 10x10 street ball
    const s = mkLayer(10, 4);
    const half = [3, 5, 5, 3];
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 10; x++) {
        if (Math.abs(x - 4.5) > half[y]) continue;
        if (y === 0 || y === 3) {
          if ((x + y) % 2 === 0) px(s.x, x, y, 'rgba(8, 8, 24, 0.36)');
        } else {
          px(s.x, x, y, 'rgba(8, 8, 24, 0.4)');
        }
      }
    }
    this.ballShadow = s.c;
  }

  _buildTrafficSprites() {
    const carSpecs = [
      { w: 30, h: 14, body: '#ff5f6f', cabin: { x: 8, y: 2, w: 15, h: 6 } },
      { w: 34, h: 14, body: '#27d3e6', cabin: { x: 9, y: 2, w: 17, h: 6 }, stripe: '#f4ead6' },
      { w: 32, h: 14, body: '#ffd166', cabin: { x: 8, y: 2, w: 16, h: 6 }, taxi: true },
      { w: 38, h: 16, body: '#5b8cff', cabin: { x: 6, y: 1, w: 26, h: 8 }, van: true },
      { w: 28, h: 13, body: '#8a6cff', cabin: { x: 7, y: 1, w: 14, h: 6 } },
    ];
    const cars = carSpecs.map((spec) => ({ right: makeCarSprite(spec, false), left: makeCarSprite(spec, true) }));
    const bikeSpecs = [
      { shirt: '#27d3e6', helmet: '#ffd166', skin: '#d99a72', frame: '#ff5f8f', pack: '#3b4a8f' },
      { shirt: '#ff8a2a', helmet: '#f4ead6', skin: '#b97a52', frame: '#27d3e6', pack: null },
    ];
    const bikes = bikeSpecs.map((spec) => ({
      frames: [0, 1].map((f) => ({ right: makeBikeSprite(spec, f, false), left: makeBikeSprite(spec, f, true) })),
    }));
    return { cars, bikes };
  }

  _buildSpeakerSprites() {
    const frames = [];
    for (let f = 0; f < 4; f++) frames.push(drawSpeakerFrame(f));
    return frames;
  }

  // ================================================================== RENDER
  render(alpha) {
    const c = this.ctx;
    const cfg = this.cfg;
    const eng = this.engine;
    const fx = this.fx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = cfg.view.backgroundColor;
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(this.PXS, 0, 0, this.PXS, 0, 0);
    c.imageSmoothingEnabled = false;

    const camX = eng.camX;
    const scroll = clamp((camX - this.proj.camMinX) * this.SX, 0, this.travel);
    c.save();
    if (fx) c.translate(fx.shakeX, fx.shakeY);
    // Cinematic celebration camera: zoom in around the screen centre and shift
    // the view up toward the celebrating players at the far wire fence.
    const zoom = eng.camZoom === undefined ? 1 : eng.camZoom;
    const panY = eng.camPanY === undefined ? 0 : eng.camPanY;
    if (zoom !== 1 || panY !== 0) {
      c.translate(this.L / 2, this.H / 2 + panY);
      c.scale(zoom, zoom);
      c.translate(-this.L / 2, -this.H / 2);
    }

    // ---- background parallax (active map theme) ----
    // Backdrop art is authored for a 132px band and squashed vertically to end
    // exactly at the far touchline (groundY0), so the pitch band can start higher.
    const theme = this.themes[eng.map] || this.theme;
    c.save();
    c.scale(1, this.bgScale);
    c.drawImage(theme.sky, 0, 0);
    c.drawImage(theme.skyline, -Math.round(scroll * 0.12), 0);
    c.drawImage(theme.buildings, -Math.round(scroll * 0.3), 0);
    if (theme.road) {
      // Morning map: street road behind the fence with moving cars & bicycles.
      const scr85 = Math.round(scroll * 0.85);
      c.drawImage(theme.road, -scr85, 0);
      this._drawTraffic(c, scr85, eng.time, theme);
    }
    const scr92 = Math.round(scroll * 0.92);
    this._drawCrowd(c, scr92, eng.time, theme);
    c.drawImage(theme.barrier, -scr92, 0);
    if (theme.id === 'morning') this._drawSpeakerNotes(c, scr92, eng.time, theme);
    c.restore();

    // ---- scrolling pitch (authored 228 rows, stretched to fill groundY0..H) ----
    const goff = Math.round(scroll);
    c.drawImage(theme.ground, goff, 0, this.L, this.groundArtH, 0, this.groundY0, this.L, this.groundH);

    this._drawGoals(c, camX, theme);
    this._drawAimIndicators(c, alpha, camX);
    this._drawBallTrail(c, alpha, camX);
    this._drawShadows(c, alpha, camX);
    if (fx) this._drawWorldParticles(c, alpha, camX, 0);
    this._drawActors(c, alpha, camX);
    if (fx) this._drawWorldParticles(c, alpha, camX, 1);
    this._drawControlMarkers(c, alpha, camX);
    this._drawEdgeArrows(c, alpha, camX);
    if (fx) {
      this._drawPopups(c, camX);
      this._drawConfetti(c);
    }
    c.restore();
    c.globalAlpha = 1;
  }

  _screenX(wx, camX) {
    return Math.round((wx - camX) * this.SX);
  }

  _screenGroundY(wy) {
    return Math.round(this.groundY0 + wy * this.SY);
  }

  _drawGoals(c, camX, theme = this.theme) {
    const P = this.P;
    const gy0 = P.goalCenterY - P.goalHalfWidth;
    const sxL = this._screenX(0, camX);
    const sxR = this._screenX(P.length, camX);
    if (sxL > -80 && sxL < this.L + 30) {
      const g = theme.goalSprites.left;
      c.drawImage(g.c, sxL - g.ax, this._screenGroundY(gy0) - g.ay);
    }
    if (sxR < this.L + 80 && sxR > -30) {
      const g = theme.goalSprites.right;
      c.drawImage(g.c, sxR - g.ax, this._screenGroundY(gy0) - g.ay);
    }
  }

  _drawAimIndicators(c, alpha, camX) {
    const eng = this.engine;
    const ball = eng.ball;
    const bx = this._interp(ball.prevX, ball.x, alpha);
    const by = this._interp(ball.prevY, ball.y, alpha);
    const sx0 = this._screenX(bx, camX);
    const sy0 = this._screenGroundY(by);
    for (const p of eng.players) {
      if (!p.charging) continue;
      const accent = p.team === 0 ? this.cfg.theme.teams[0].primary : this.cfg.theme.teams[1].primary;
      const light = p.team === 0 ? this.cfg.theme.teams[0].primaryLight : this.cfg.theme.teams[1].primaryLight;
      const len = 10 + p.charge * 22;
      const dots = Math.floor(len / 5);
      for (let i = 0; i < dots; i++) {
        const dd = 8 + i * 5;
        if (dd > len + 4) break;
        const dx = Math.round(sx0 + p.aimX * dd);
        const dy = Math.round(sy0 + p.aimY * dd);
        rect(c, dx - 2, dy - 2, 4, 4, '#0c0e24');
        rect(c, dx - 1, dy - 1, 2, 2, i >= dots - 1 ? light : accent);
      }
      // power pip at ball (mini 3px bar drawn flat on ground under the ball)
      const pipW = Math.round(10 * p.charge);
      rect(c, sx0 - 5, sy0 + 7, 12, 3, '#0c0e24');
      rect(c, sx0 - 4, sy0 + 8, pipW, 1, accent);
    }
  }

  _interp(a, b, t) {
    return a + (b - a) * t;
  }

  _drawBallTrail(c, alpha, camX) {
    const ball = this.engine.ball;
    if (!ball.trailCap) return;
    const n = ball.trailCap;
    const T = this.cfg.ball.trailTime * 0.75;
    for (let i = 0; i < n; i++) {
      const life = ball.trailLife[i];
      if (life <= 0) continue;
      const sx = this._screenX(ball.trailX[i], camX);
      const gy = this._screenGroundY(ball.trailY[i]);
      const lift = Math.round(ball.trailZ[i] * this.PZ);
      const t = clamp(life / T, 0, 1);
      c.globalAlpha = t * 0.45;
      const img = this.bank.getBallFrame(ball.rotation);
      c.drawImage(img, sx - 5, gy - lift - 5);
    }
    c.globalAlpha = 1;
  }

  _drawShadows(c, alpha, camX) {
    const eng = this.engine;
    const bank = this.bank;
    // Bigger characters get the larger soft shadow (26x10 logical px).
    const shadow = bank.getShadow(1);
    const sw = shadow.width;
    const sh = shadow.height;
    for (const p of eng.players) {
      const ix = this._interp(p.prevX, p.x, alpha);
      const iy = this._interp(p.prevY, p.y, alpha);
      const iz = this._interp(p.prevZ, p.z, alpha);
      const sx = this._screenX(ix, camX);
      const gy = this._screenGroundY(iy);
      const air = clamp(iz / 70, 0, 1);
      const large = shadow;
      const lw = large.width;
      const lh = large.height;
      c.globalAlpha = 0.92 - air * 0.55;
      // GK gets a slightly larger shadow
      if (p.isGK) c.drawImage(large, 0, 0, lw, lh, Math.round(sx - lw / 2 - 2), Math.round(gy - lh / 2 + 1), lw + 4, lh);
      else c.drawImage(large, 0, 0, lw, lh, Math.round(sx - lw / 2), Math.round(gy - lh / 2 + 1), lw, lh);
    }
    c.globalAlpha = 1;
    // ball shadow
    const b = eng.ball;
    const bx = this._interp(b.prevX, b.x, alpha);
    const by = this._interp(b.prevY, b.y, alpha);
    const bz = this._interp(b.prevZ, b.z, alpha);
    const bsx = this._screenX(bx, camX);
    const bgy = this._screenGroundY(by);
    const air = clamp((bz - b.radius) / 90, 0, 1);
    c.globalAlpha = 0.95 - air * 0.55;
    c.drawImage(this.ballShadow, Math.round(bsx - 5), Math.round(bgy - 2));
    c.globalAlpha = 1;
    void sw;
    void sh;
  }

  _drawWorldParticles(c, alpha, camX, type) {
    const fx = this.fx;
    const cfg = this.cfg;
    for (let i = 0; i < fx.max; i++) {
      const p = fx.pool[i];
      if (!p.active || p.type !== type) continue;
      const k = p.life / p.maxLife;
      const sx = this._screenX(p.x, camX);
      const gy = this._screenGroundY(p.y);
      const lift = Math.round(p.z * this.PZ);
      if (type === 0) {
        const sz = Math.max(1, Math.round(p.size * (1.5 - k * 0.5)));
        c.globalAlpha = Math.min(1, k * 1.4) * p.alpha;
        c.fillStyle = cfg.fx.dustColor;
        c.fillRect(Math.round(sx - sz / 2), Math.round(gy - lift - sz / 2), sz, sz);
        if (sz > 2) c.fillRect(Math.round(sx - sz / 2) + 1, Math.round(gy - lift - sz / 2) - 1, sz - 1, 1);
      } else {
        const sz = Math.max(1, Math.round(p.size * (0.6 + k * 0.7)));
        c.globalAlpha = Math.min(1, k * 1.6) * p.alpha;
        c.fillStyle = cfg.fx.sparkColor;
        c.fillRect(Math.round(sx - sz / 2), Math.round(gy - lift - sz / 2), sz, sz);
      }
    }
    c.globalAlpha = 1;
    void alpha;
  }

  _drawActors(c, alpha, camX) {
    const eng = this.engine;
    const ball = eng.ball;
    const order = this.sortOrder;
    const keys = this.sortKeys;
    let n = 0;
    for (let i = 0; i < 8; i++) {
      const p = eng.players[i];
      const iy = this._interp(p.prevY, p.y, alpha);
      order[n] = i;
      keys[n] = iy;
      n++;
    }
    if (ball.holder === null) {
      order[n] = 8;
      keys[n] = this._interp(ball.prevY, ball.y, alpha) + 0.01;
      n++;
    }
    // insertion sort far (small y) to near (large y)
    for (let i = 1; i < n; i++) {
      const ok = order[i];
      const kk = keys[i];
      let j = i - 1;
      while (j >= 0 && keys[j] > kk) {
        order[j + 1] = order[j];
        keys[j + 1] = keys[j];
        j--;
      }
      order[j + 1] = ok;
      keys[j + 1] = kk;
    }
    for (let i = 0; i < n; i++) {
      const id = order[i];
      if (id === 8) this._drawBall(c, alpha, camX);
      else this._drawPlayer(c, eng.players[id], alpha, camX);
    }
  }

  _drawPlayer(c, p, alpha, camX) {
    const bank = this.bank;
    const cfg = this.cfg;
    const ix = this._interp(p.prevX, p.x, alpha);
    const iy = this._interp(p.prevY, p.y, alpha);
    const iz = this._interp(p.prevZ, p.z, alpha);
    const sx = this._screenX(ix, camX);
    const gy = this._screenGroundY(iy);
    const lift = Math.round(iz * this.PZ);
    const frame = bank.getPlayerFrame(p, this.engine.time);
    c.drawImage(frame.img, sx - frame.ox, gy - lift - frame.oy);
    // Goalkeeper holding ball: draw the ball in front of the keeper's hands.
    if (this.engine.ball.holder === p) {
      this._drawBall(c, alpha, camX);
    }
    // Stun stars orbit above the (bigger) head
    if (p.state === 'stunned') {
      const t = this.engine.time * 6 + p.idx;
      const hx = sx;
      const hy = gy - lift - 51;
      const star = bank.star;
      for (let s = 0; s < 3; s++) {
        const a = t + s * 2.094;
        const ox = Math.cos(a) * 11;
        const oy = Math.sin(a) * 3.2;
        c.drawImage(star, Math.round(hx + ox - 4), Math.round(hy + oy - 4));
      }
    }
    // small save flash pixels around the head/gloves
    if (p.saveFlash > 0) {
      const a = Math.min(1, p.saveFlash * 2.4);
      c.globalAlpha = a;
      rect(c, sx - 1, gy - lift - 63, 2, 2, '#fff5c8');
      rect(c, sx - 8, gy - lift - 58, 2, 2, '#ffe08c');
      rect(c, sx + 7, gy - lift - 57, 2, 2, '#ffe08c');
      c.globalAlpha = 1;
    }
    void cfg;
  }

  _drawBall(c, alpha, camX) {
    const ball = this.engine.ball;
    const ix = this._interp(ball.prevX, ball.x, alpha);
    const iy = this._interp(ball.prevY, ball.y, alpha);
    const iz = this._interp(ball.prevZ, ball.z, alpha);
    const rot = this._interp(ball.prevRotation, ball.rotation, alpha);
    const sx = this._screenX(ix, camX);
    const gy = this._screenGroundY(iy);
    const lift = Math.round(iz * this.PZ);
    const img = this.bank.getBallFrame(rot);
    c.drawImage(img, sx - 5, gy - lift - 5);
  }

  _drawControlMarkers(c, alpha, camX) {
    const eng = this.engine;
    const bank = this.bank;
    const time = eng.time;
    for (let team = 0; team < 2; team++) {
      if (!eng.humanTeams[team]) continue;
      const p = eng.controlledPlayer(team);
      if (!p) continue;
      const ix = this._interp(p.prevX, p.x, alpha);
      const iy = this._interp(p.prevY, p.y, alpha);
      const iz = this._interp(p.prevZ, p.z, alpha);
      const sx = this._screenX(ix, camX);
      const gy = this._screenGroundY(iy);
      const lift = Math.round(iz * this.PZ);
      const bob = Math.round(Math.sin(time * 6.5 + team) * 1.4);
      const marker = bank.getMarker(team);
      const top = gy - lift - 53; // clear of the taller 40x60 sprite
      c.drawImage(marker, sx - 4, top - 9 + bob);
      const label = team === 0 ? 'P1' : 'P2';
      const col = team === 0 ? '#ffd27a' : '#9af5ff';
      drawPixelText(c, label, sx + 6, top - 8 + bob, col, 1, '#0c0e24');
      if (p.charging) {
        // mini charge bar above the head
        const bx = sx - 12;
        const by = top - 2;
        rect(c, bx - 1, by - 1, 26, 5, '#0c0e24');
        for (let s = 0; s < 5; s++) {
          const on = p.charge * 5 > s + 0.05;
          rect(c, bx + s * 5, by, 4, 3, on ? (s >= 4 ? '#ff6f6f' : team === 0 ? '#ffb03a' : '#6ff1ff') : '#2a3058');
        }
      }
    }
  }

  _drawEdgeArrows(c, alpha, camX) {
    const eng = this.engine;
    const bank = this.bank;
    const time = eng.time;
    const lists = { left: [], right: [] };
    for (let team = 0; team < 2; team++) {
      if (!eng.humanTeams[team]) continue;
      const ctrl = eng.controlled[team];
      const light = team === 0 ? this.cfg.theme.teams[0].primaryLight : this.cfg.theme.teams[1].primaryLight;
      // Outfield teammates only: the keeper almost always sits off-screen and
      // its arrow would just add permanent clutter at the screen edge.
      for (let idx = 1; idx < 4; idx++) {
        if (idx === ctrl) continue;
        const p = eng.players[team * 4 + idx];
        const ix = this._interp(p.prevX, p.x, alpha);
        const iy = this._interp(p.prevY, p.y, alpha);
        const iz = this._interp(p.prevZ, p.z, alpha);
        const sx = this._screenX(ix, camX);
        if (sx >= 8 && sx <= this.L - 8) continue;
        const gy = this._screenGroundY(iy);
        const ay = clamp(
          Math.round(gy - iz * this.PZ - 42) + Math.round(Math.sin(time * 7 + idx + team * 1.6) * 1.5),
          150,
          340,
        );
        lists[sx < 8 ? 'left' : 'right'].push({ team, idx, p, ay, light });
      }
    }
    // Stack arrows of the same edge so labels never overlap each other.
    const gap = 12;
    for (const side of ['left', 'right']) {
      const list = lists[side];
      if (list.length === 0) continue;
      list.sort((a, b) => a.ay - b.ay || a.team - b.team || a.idx - b.idx);
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 1; i < list.length; i++) {
          if (list[i].ay - list[i - 1].ay < gap) list[i].ay = list[i - 1].ay + gap;
        }
        for (let i = list.length - 2; i >= 0; i--) {
          if (list[i + 1].ay - list[i].ay < gap) list[i].ay = list[i + 1].ay - gap;
        }
      }
      const overflow = list[list.length - 1].ay - 340;
      if (overflow > 0) for (const it of list) it.ay -= overflow;
      const under = 148 - list[0].ay;
      if (under > 0) for (const it of list) it.ay += under;
      for (const it of list) {
        const img = bank.getArrow(it.team, side);
        const ax = side === 'left' ? 2 : this.L - 10;
        c.drawImage(img, ax, it.ay - 4);
        const tw = measurePixelText(it.p.role, 1);
        const lx = side === 'left' ? 12 : this.L - 12 - tw;
        drawPixelText(c, it.p.role, lx, it.ay - 3, it.light, 1, '#0c0e24');
      }
    }
  }

  _drawPopups(c, camX) {
    const fx = this.fx;
    const L = this.L;
    for (let i = 0; i < fx.maxPopups; i++) {
      const p = fx.popups[i];
      if (!p.active) continue;
      const k = p.life / p.maxLife;
      const sx = this._screenX(p.x, camX);
      const gy = this._screenGroundY(p.y);
      const textW = measurePixelText(p.text, 2);
      const popRise = p.rise;
      const x0 = clamp(Math.round(sx - textW / 2), 6, L - 6 - textW);
      const y0 = Math.round(gy - 58 - popRise);
      let a = 1;
      if (k < 0.25) a = k / 0.25;
      else if (k > 0.9) a = (1 - k) / 0.1;
      c.globalAlpha = clamp(a, 0, 1);
      drawPixelText(c, p.text, x0, y0, FONT_POPUP[p.colorIdx % FONT_POPUP.length], 2, OUTLINE);
    }
    c.globalAlpha = 1;
  }

  _drawConfetti(c) {
    const fx = this.fx;
    const cols = this.cfg.fx.confettiColors;
    for (let i = 0; i < fx.max; i++) {
      const p = fx.pool[i];
      if (!p.active || p.type !== 2) continue;
      const k = p.life / p.maxLife;
      const w = Math.max(1, Math.round(p.size * (0.5 + 0.8 * Math.abs(Math.cos(p.rot)))));
      const h = Math.max(1, Math.round(p.size * 0.9));
      c.globalAlpha = Math.min(1, k * 2.5);
      c.fillStyle = cols[p.colorIdx % cols.length];
      c.fillRect(Math.round(p.x), Math.round(p.y), w, h);
    }
    c.globalAlpha = 1;
  }
}

export default Renderer;
