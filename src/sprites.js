// ---------------------------------------------------------------------------
// sprites.js — procedural retro pixel art, pre-rendered to offscreen canvases.
// Everything here is original and generated at start-up: per-player 8-direction
// character sprite sets, slide/dive frames, animated crowd members, ball
// rotation frames, markers/arrows, stars and a 5x7 bitmap font for pop-ups.
// ---------------------------------------------------------------------------

import { DIR_VECTORS, makeRng } from './math.js';

const OUTLINE = '#14102a';

// ------------------------------------------------------------------ helpers
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Lighten (f>0) or darken (f<0) a #rrggbb colour by |f| (0..1). */
function shade(hex, f) {
  const [r, g, b] = hexToRgb(hex);
  const t = f >= 0 ? 255 : 0;
  const a = Math.min(1, Math.abs(f));
  const to = (v) => Math.round(v + (t - v) * a).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function mkCanvas(w, h) {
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

function linePoints(x0, y0, x1, y1) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const pts = [];
  let dx = Math.abs(x1 - x0);
  let dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard < 200; guard++) {
    pts.push([x0, y0]);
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
  return pts;
}

/** Outlined pixel limb: 3px dark outline, 1px colour fill. */
function strokeLimb(c, x0, y0, x1, y1, col, outline = OUTLINE, width = 1) {
  const pts = linePoints(x0, y0, x1, y1);
  for (const [x, y] of pts) rect(c, x - 1, y - 1, 3, 3, outline);
  for (const [x, y] of pts) rect(c, x, y, width, width, col);
  return pts;
}

/** Rounded, outlined block with light/shade edges (used for torsos and shorts). */
function block(c, x, y, w, h, fill, dark, light, shadow) {
  rect(c, x - 1, y - 1, w + 2, h + 2, dark);
  rect(c, x, y, w, h, fill);
  px(c, x, y, dark);
  px(c, x + w - 1, y, dark);
  px(c, x, y + h - 1, dark);
  px(c, x + w - 1, y + h - 1, dark);
  if (w >= 5) rect(c, x + 2, y, w - 4, 1, light);
  if (h >= 4) {
    rect(c, x + w - 1, y + 2, 1, h - 4, shadow);
    rect(c, x + 2, y + h - 1, w - 4, 1, shadow);
  }
}

function pixelCircle(c, cx, cy, r, fill, outline = null) {
  if (outline) {
    for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
      for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
        const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (d <= (r + 0.7) * (r + 0.7)) px(c, x, y, outline);
      }
    }
  }
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) px(c, x, y, fill);
    }
  }
}

function drawBoot(c, fx, fy, pal, faceX, isBack) {
  // fx,fy = top-centre of the boot; sole sits 2px lower.
  const toeDir = faceX > 0.3 ? 1 : faceX < -0.3 ? -1 : 0;
  const x = Math.round(fx + toeDir * 0.8);
  const y = Math.round(fy);
  rect(c, x - 3, y - 1, 6, 4, OUTLINE);
  const bootCol = isBack ? shade(pal.kit.boots, -0.22) : pal.kit.boots;
  rect(c, x - 2, y, 4, 2, bootCol);
  if (toeDir !== 0) {
    px(c, x + toeDir * 2, y + 1, bootCol);
    px(c, x + toeDir * 1, y + 1, pal.kit.bootAccent);
  } else {
    px(c, x - 1, y + 1, pal.kit.bootAccent);
    px(c, x + 1, y + 1, pal.kit.bootAccent);
  }
  px(c, x - 2, y, OUTLINE);
}

function drawLeg(c, hipX, hipY, footX, footY, fx, pal, isBack) {
  // upper leg (skin), lower leg (sock), boot
  const kneeX = Math.round((hipX + footX) / 2 + fx * 0.9);
  const kneeY = Math.round((hipY + footY) / 2 - 0.5);
  const skin = isBack ? pal.skin[2] : pal.skin[1];
  const sock = isBack ? shade(pal.kit.socks, -0.18) : pal.kit.socks;
  strokeLimb(c, hipX, hipY, kneeX, kneeY, skin);
  const pts = linePoints(kneeX, kneeY, footX, footY);
  for (const [x, y] of pts) rect(c, x - 1, y - 1, 3, 3, OUTLINE);
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    px(c, x, y, i <= 1 ? pal.kit.sockBand : sock);
  }
  drawBoot(c, footX, footY, pal, fx, isBack);
}

function drawArm(c, sx, sy, hx, hy, pal, isBack) {
  const pts = linePoints(sx, sy, hx, hy);
  const n = pts.length;
  for (const [x, y] of pts) rect(c, x - 1, y - 1, 3, 3, OUTLINE);
  for (let i = 0; i < n; i++) {
    const [x, y] = pts[i];
    const t = n > 1 ? i / (n - 1) : 0;
    let col;
    if (pal.isGK) {
      col = isBack ? pal.kit.primaryDark : pal.kit.primary;
    } else if (t < 0.45) {
      col = isBack ? pal.kit.primaryDark : pal.kit.primary;
    } else {
      col = isBack ? pal.skin[2] : pal.skin[1];
    }
    px(c, x, y, col);
  }
  const end = pts[pts.length - 1];
  if (pal.isGK) {
    // bright goalkeeper gloves
    rect(c, end[0] - 2, end[1] - 2, 4, 4, OUTLINE);
    rect(c, end[0] - 1, end[1] - 1, 2, 2, '#fff8ee');
  } else {
    px(c, end[0] - 1, end[1] + 1, isBack ? pal.skin[2] : pal.skin[1]);
    px(c, end[0] + 1, end[1] + 1, isBack ? pal.skin[2] : pal.skin[1]);
  }
}

function drawHead(c, hx, hy, fx, fy, pal, opts) {
  const style = pal.hairStyle % 5;
  const hair = pal.hair;
  const hairLight = shade(hair, 0.28);
  const frontBack = fy < -0.35;
  const freeKickCelebrate = opts && opts.mouthOpen;

  // Curly / afro blobs behind the head
  if (style === 1) {
    const blobs = [
      [hx - 2, hy - 5, 2.7],
      [hx + 2, hy - 5, 2.6],
      [hx - 4, hy - 2, 2.4],
      [hx + 4, hy - 2, 2.3],
    ];
    if (frontBack) {
      blobs.push([hx - 3, hy + 1, 2.3], [hx + 3, hy + 1, 2.3]);
    } else if (fx > 0.3) {
      blobs.push([hx - 4, hy + 1, 2.2]);
    } else if (fx < -0.3) {
      blobs.push([hx + 4, hy + 1, 2.2]);
    }
    for (const [bx, by, r] of blobs) pixelCircle(c, bx, by, r, hair, OUTLINE);
    for (const [bx, by, r] of blobs) px(c, bx - 1, by - 1, hairLight);
  }

  // Head ellipse with outlined rim, light and shade
  const rx = 4.15;
  const ry = 4.0;
  const inside = (x, y) => {
    const dx = x - hx;
    const dy = y - hy;
    return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0;
  };
  for (let y = hy - 6; y <= hy + 5; y++) {
    for (let x = hx - 6; x <= hx + 6; x++) {
      if (!inside(x, y)) {
        if (inside(x - 1, y) || inside(x + 1, y) || inside(x, y - 1) || inside(x, y + 1)) px(c, x, y, OUTLINE);
        continue;
      }
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      if (edge) {
        px(c, x, y, OUTLINE);
      } else {
        const lum = (x - hx) + (y - hy);
        px(c, x, y, lum <= -2 ? pal.skin[0] : lum >= 3 ? pal.skin[2] : pal.skin[1]);
      }
    }
  }

  // Hair cap (short, buzz, bun, cap styles)
  if (style !== 1) {
    const pts = [];
    const set = new Set();
    for (let dy = -6; dy <= 2; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const ex = (dx * dx) / (4.7 * 4.7) + (dy * dy) / (4.5 * 4.5);
        if (ex > 1.02) continue;
        let isHair = false;
        if (dy <= -2) isHair = true;
        if (frontBack && dy <= 1) isHair = true;
        if (fx > 0.3 && dx <= -2 && dy <= 0) isHair = true;
        if (fx < -0.3 && dx >= 2 && dy <= 0) isHair = true;
        if (dy === -2 && Math.abs(dx) <= 2 && !frontBack) isHair = true;
        if (isHair) {
          const X = hx + dx;
          const Y = hy + dy;
          pts.push([X, Y]);
          set.add(`${X},${Y}`);
        }
      }
    }
    for (const [X, Y] of pts) {
      for (const [nx, ny] of [[X - 1, Y], [X + 1, Y], [X, Y - 1], [X, Y + 1]]) {
        if (!set.has(`${nx},${ny}`)) px(c, nx, ny, OUTLINE);
      }
    }
    for (const [X, Y] of pts) px(c, X, Y, hair);
    // glossy hair highlight
    px(c, hx - 2, hy - 4, hairLight);
    px(c, hx - 1, hy - 5, hairLight);
    px(c, hx + 1, hy - 5, hairLight);
  }

  // Top bun
  if (style === 3) {
    const bx = hx - (fx > 0.3 ? 2 : fx < -0.3 ? -2 : 0);
    pixelCircle(c, bx, hy - 6, 2.0, hair, OUTLINE);
    px(c, bx - 1, hy - 6, hairLight);
  }

  // Headband (style 2)
  if (style === 2) {
    for (let dx = -4; dx <= 4; dx++) {
      const yy = hy - 2 + (Math.abs(dx) === 4 ? 1 : 0);
      px(c, hx + dx, yy, pal.kit.accent);
      if (Math.abs(dx) <= 3) px(c, hx + dx, yy + 1, shade(pal.kit.accent, -0.18));
    }
    px(c, hx - 5, hy - 2, OUTLINE);
    px(c, hx + 5, hy - 2, OUTLINE);
  }

  // Cap (style 4)
  if (style === 4) {
    const capCol = pal.kit.accent;
    const capLight = shade(capCol, 0.3);
    const capDark = shade(capCol, -0.25);
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -6; dy <= -2; dy++) {
        const ex = (dx * dx) / (5.0 * 5.0) + ((dy + 0.6) * (dy + 0.6)) / (4.4 * 4.4);
        if (ex <= 1.0) {
          if (dx > 2 && dy > -4) px(c, hx + dx, hy + dy + 0, OUTLINE);
          else px(c, hx + dx, hy + dy, dy <= -4 ? capLight : capCol);
        }
      }
    }
    // brim toward facing direction
    const bx = hx + (fx >= 0 ? 3 : -3);
    const dir = fx >= 0 ? 1 : -1;
    rect(c, bx - (dir < 0 ? 3 : 0), hy - 3, 4, 1, OUTLINE);
    rect(c, bx - (dir < 0 ? 2 : 0), hy - 2, 3, 1, capDark);
    px(c, hx, hy - 6, pal.kit.secondary);
  }

  // Face
  if (!frontBack) {
    const side = Math.abs(fx) > 0.55;
    const eyeY = hy;
    if (side) {
      const ex = hx + (fx > 0 ? 2 : -2);
      px(c, ex, eyeY, OUTLINE);
      px(c, ex, eyeY + 1, OUTLINE);
      px(c, ex + (fx > 0 ? 1 : -1), eyeY, shade(pal.skin[2], -0.25));
    } else {
      px(c, hx - 2, eyeY, OUTLINE);
      px(c, hx + 2, eyeY, OUTLINE);
      px(c, hx - 2, eyeY + 1, shade(pal.skin[2], -0.35));
      px(c, hx + 2, eyeY + 1, shade(pal.skin[2], -0.35));
    }
    // mouth
    if (freeKickCelebrate) {
      px(c, hx + (side ? (fx > 0 ? 2 : -2) : 0), hy + 3, OUTLINE);
      px(c, hx + (side ? (fx > 0 ? 2 : -2) : 0) + 1, hy + 3, OUTLINE);
      px(c, hx + (side ? (fx > 0 ? 2 : -2) : 0), hy + 2, OUTLINE);
    } else if (fy > -0.1) {
      px(c, hx + (side ? (fx > 0 ? 2 : -2) : 0), hy + 3, shade(pal.skin[2], -0.3));
    }
  } else {
    // Back of the head already covered by hair; add a tiny neck shadow.
    px(c, hx, hy + 4, shade(pal.skin[2], -0.1));
  }
}

/**
 * Draw an upright character on a 28x44 canvas.
 * anim: idle | run | kick | skill | stun | celebrate
 * `skill` uses 24 frames: 6 freestyle moves × 4 frames each:
 *   0 stepover, 1 spin, 2 flick (basic press) · 3 rainbow, 4 elastico, 5 hocus pocus (combos)
 */
function drawUpright(c, pal, dirIdx, anim, frame) {
  const dv = DIR_VECTORS[dirIdx];
  const fx = dv[0];
  const fy = dv[1];
  const side = Math.abs(fx);
  const bob = 0;

  let bodyBob = 0;
  let swingA = 0;
  let swingB = 0;
  let liftA = 0;
  let liftB = 0;
  let kickFrame = -1;
  let skillFrame = -1;
  let skillMove = 0;
  let skillPh = 0;
  let skillLean = 0;
  let skillTw = 0;
  let celebrate = false;
  let armsUp = false;
  let armsOut = false;
  let idle = false;
  let mouthOpen = false;

  if (anim === 'idle') {
    idle = true;
    bodyBob = frame === 1 ? 1 : 0;
  } else if (anim === 'run') {
    const phase = (frame / 4) * Math.PI * 2;
    swingA = Math.sin(phase);
    swingB = -swingA;
    liftA = Math.max(0, Math.sin(phase + 0.65)) * 2.3;
    liftB = Math.max(0, Math.sin(phase + 0.65 + Math.PI)) * 2.3;
    bodyBob = frame === 1 || frame === 3 ? -1 : 0;
  } else if (anim === 'kick') {
    kickFrame = frame;
    bodyBob = frame === 1 ? -1 : frame === 2 ? 0 : 1;
    mouthOpen = frame === 1;
  } else if (anim === 'skill') {
    skillFrame = frame;
    skillMove = Math.floor(frame / 4);
    skillPh = frame % 4;
    mouthOpen = skillMove === 1 || (skillMove === 2 && skillPh === 2) || (skillMove === 3 && skillPh === 2);
    const dirLean = side > 0.25 ? fx : 1;
    if (skillMove === 0) {
      // Stepover: sway across the ball with one foot sweeping over it.
      if (skillPh === 0) { skillLean = 1.0 * dirLean; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = -1.0 * dirLean; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = 0.8 * dirLean; bodyBob = 1; }
      else { skillLean = 0; bodyBob = -1; }
    } else if (skillMove === 1) {
      // Spin: twisting narrow torso, wrapped then flung-out arms, crossing feet.
      if (skillPh === 0) { skillLean = 0.6 * dirLean; skillTw = -1; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = 0; skillTw = -2; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -0.5 * dirLean; skillTw = -2; bodyBob = 1; }
      else { skillLean = 0; skillTw = 0; bodyBob = -1; }
    } else if (skillMove === 2) {
      // Freestyle flick: wind up behind the ball, then toe it up in front.
      if (skillPh === 0) { skillLean = -0.9 * dirLean; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = 0.6 * dirLean; bodyBob = 1; }
      else if (skillPh === 2) { skillLean = 1.3 * dirLean; bodyBob = -1; }
      else { skillLean = 0; bodyBob = 0; }
    } else if (skillMove === 3) {
      // Rainbow: dip, scoop behind the ball, then throw the body back and flick up.
      if (skillPh === 0) { skillLean = 1.1 * dirLean; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = -0.6 * dirLean; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -1.2 * dirLean; bodyBob = -1; }
      else { skillLean = 0.3 * dirLean; bodyBob = 0; }
    } else if (skillMove === 4) {
      // Elastico: sharp feint to one side, then snap the body and ball the other way.
      if (skillPh === 0) { skillLean = 1.3 * dirLean; skillTw = -1; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = -1.2 * dirLean; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -0.9 * dirLean; skillTw = -1; bodyBob = 1; }
      else { skillLean = 0.5 * dirLean; bodyBob = -1; }
    } else {
      // Hocus pocus: wrap a leg behind the ball, twist, then flick it around the other side.
      if (skillPh === 0) { skillLean = 0; skillTw = -2; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = 0.6 * dirLean; skillTw = -2; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -0.8 * dirLean; skillTw = -1; bodyBob = -1; }
      else { skillLean = 0.4 * dirLean; skillTw = 0; bodyBob = 0; }
    }
  } else if (anim === 'stun') {
    armsOut = true;
    bodyBob = 1;
    mouthOpen = true;
  } else if (anim === 'celebrate') {
    celebrate = true;
    armsUp = true;
    bodyBob = frame === 1 ? -1 : 0;
    liftA = frame === 1 ? 1.2 : 0;
    liftB = frame === 1 ? 0.4 : 0;
    mouthOpen = true;
  }

  let lean = kickFrame >= 0 ? (kickFrame === 0 ? -0.6 : 0.7) * (side > 0.25 ? fx : 0) : 0;
  if (skillFrame >= 0) lean = skillLean;
  const tx = 14 + Math.round(fx * 1.2 + lean);
  let tw = side > 0.6 ? 7 : side > 0.3 ? 8 : 9;
  if (skillTw) tw = Math.max(5, tw + skillTw);
  const x0 = tx - Math.floor(tw / 2);
  const y0 = 18 + bodyBob;

  // ---- Arm & leg targets ----
  const shAy = y0 + 2;
  const shAx = x0 - 1;
  const shBx = x0 + tw;

  let handAx;
  let handAy;
  let handBx;
  let handBy;

  if (armsUp) {
    const wave = frame === 1 ? 1 : -1;
    handAx = shAx - 2 + wave;
    handAy = shAy - 9;
    handBx = shBx + 2 - wave;
    handBy = shAy - 9;
  } else if (armsOut) {
    handAx = shAx - 4;
    handAy = shAy + 1;
    handBx = shBx + 4;
    handBy = shAy + 1;
  } else if (skillFrame >= 0) {
    const dirArm = side > 0.25 ? fx : 1;
    if (skillMove === 0) {
      // stepover balance: arms out wide, alternating.
      if (skillPh === 0) { handAx = shAx - 4; handAy = shAy + 2; handBx = shBx + 4; handBy = shAy; }
      else if (skillPh === 1) { handAx = shAx - 5; handAy = shAy - 1; handBx = shBx + 3; handBy = shAy + 3; }
      else if (skillPh === 2) { handAx = shAx - 3; handAy = shAy + 3; handBx = shBx + 5; handBy = shAy - 1; }
      else { handAx = shAx - 4; handAy = shAy + 1; handBx = shBx + 4; handBy = shAy + 1; }
    } else if (skillMove === 1) {
      // spin: arms spread, then wrapped across the body, then out again.
      if (skillPh === 0) { handAx = shAx - 5; handAy = shAy + 1; handBx = shBx + 5; handBy = shAy + 1; }
      else if (skillPh === 1) { handAx = tx + 2.5; handAy = shAy + 3; handBx = tx - 2.5; handBy = shAy + 2; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy + 3; handBx = shBx + 4; handBy = shAy; }
      else { handAx = shAx - 4; handAy = shAy + 2; handBx = shBx + 4; handBy = shAy + 2; }
    } else if (skillMove === 2) {
      // flick: reach forward, coil back, throw both arms up on the flick.
      if (skillPh === 0) { handAx = shAx + dirArm; handAy = shAy + 4; handBx = shBx - dirArm; handBy = shAy + 4; }
      else if (skillPh === 1) { handAx = shAx - 2; handAy = shAy + 4; handBx = shBx + 1; handBy = shAy + 3; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy - 4; handBx = shBx + 3; handBy = shAy - 2; }
      else { handAx = shAx - 2; handAy = shAy - 7; handBx = shBx + 2; handBy = shAy - 7; }
    } else if (skillMove === 3) {
      // rainbow: reach low, sweep back, then throw both arms up and outward.
      if (skillPh === 0) { handAx = shAx + dirArm; handAy = shAy + 5; handBx = shBx - dirArm; handBy = shAy + 5; }
      else if (skillPh === 1) { handAx = shAx - dirArm * 1.5; handAy = shAy + 4; handBx = shBx + dirArm * 1.2; handBy = shAy + 4; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy - 4; handBx = shBx + 4; handBy = shAy - 5; }
      else { handAx = shAx - 3; handAy = shAy; handBx = shBx + 3; handBy = shAy - 1; }
    } else if (skillMove === 4) {
      // elastico: tight balance, then arms out as the body snaps and bursts away.
      if (skillPh === 0) { handAx = shAx - 4; handAy = shAy + 2; handBx = shBx + 3; handBy = shAy + 3; }
      else if (skillPh === 1) { handAx = shAx - 2; handAy = shAy + 3; handBx = shBx + 2; handBy = shAy + 3; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy + 1; handBx = shBx + 4; handBy = shAy + 2; }
      else { handAx = shAx - 4; handAy = shAy - 2; handBx = shBx + 4; handBy = shAy - 2; }
    } else {
      // hocus pocus: one arm wraps behind the back, the other balances, then both spring up.
      if (skillPh === 0) { handAx = tx - 2; handAy = shAy + 3; handBx = shBx + 4; handBy = shAy + 1; }
      else if (skillPh === 1) { handAx = shAx - 3; handAy = shAy + 3; handBx = shBx + 3; handBy = shAy + 2; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy - 3; handBx = shBx + 3; handBy = shAy - 3; }
      else { handAx = shAx - 4; handAy = shAy + 1; handBx = shBx + 4; handBy = shAy; }
    }
  } else if (kickFrame >= 0) {
    const dir = side > 0.3 ? fx : 1;
    const balance = kickFrame === 0 ? -1 : 1;
    handAx = shAx - dir * balance * 2.8 - (side > 0.3 ? 0 : balance * 3);
    handAy = shAy + (kickFrame === 1 ? 1 : 3);
    handBx = shBx + dir * balance * 2.8 + (side > 0.3 ? 0 : balance * 3);
    handBy = shAy + (kickFrame === 1 ? 2 : 3);
  } else if (anim === 'run') {
    const armA = side > 0.3 ? fx * swingB * 2.6 : swingB * 2.1;
    const armB = side > 0.3 ? fx * swingA * 2.6 : swingA * 2.1;
    handAx = shAx + armA;
    handAy = shAy + 5 - Math.abs(swingB) * 0.9;
    handBx = shBx + armB;
    handBy = shAy + 5 - Math.abs(swingA) * 0.9;
  } else {
    // idle
    const sway = frame === 1 ? 0 : 0;
    handAx = shAx - 0.4 + sway;
    handAy = shAy + 5;
    handBx = shBx + 0.4;
    handBy = shAy + 5;
  }

  // ---- Foot targets ----
  const hipA = tx - (side > 0.6 ? 1.6 : 2.3);
  const hipB = tx + (side > 0.6 ? 1.6 : 2.3);
  const hipY = 30 + bodyBob;
  let footAx = side > 0.55 ? tx - 1.4 : tx - 2.3;
  let footBx = side > 0.55 ? tx + 1.4 : tx + 2.3;
  let footAy = 38 + 1;
  let footBy = 38 + 1;

  if (anim === 'run') {
    if (side > 0.3) {
      footAx = tx - 0.8 + fx * swingA * 3.0 - (fx > 0 ? 0.5 : -0.5);
      footBx = tx + 0.8 + fx * swingB * 3.0 + (fx > 0 ? 0.5 : -0.5);
    } else {
      footAx = tx - 2.3 + swingA * 0.8;
      footBx = tx + 2.3 - swingA * 0.8;
    }
    footAy = 39 - liftA;
    footBy = 39 - liftB;
  } else if (anim === 'kick') {
    // Plant leg A
    footAx = side > 0.55 ? tx - 1.8 + fx * 0.8 : tx - 2.4;
    footAy = 39;
    if (side > 0.3) {
      const offsets = [-3.4, 4.2, 3.4];
      const lifts = [1.4, 1.0, 3.2];
      footBx = tx + 1.2 + fx * offsets[kickFrame];
      footBy = 39 - lifts[kickFrame];
    } else {
      const offsets = [-1, 1.6, 1.2];
      const lifts = [1.8, 2.8, 4.0];
      footBx = tx + 2.2 + offsets[kickFrame];
      footBy = 39 - lifts[kickFrame];
    }
  } else if (anim === 'skill') {
    const cross = side > 0.3 ? fx : 1;
    const wide = side > 0.55 ? 1.2 : 2.4;
    if (skillMove === 0) {
      if (skillPh === 0) { footAx = tx - wide; footAy = 39; footBx = tx + cross * 3.6; footBy = 35.0; }
      else if (skillPh === 1) { footAx = tx - wide * 0.8; footAy = 39; footBx = tx - cross * 3.8; footBy = 36.4; }
      else if (skillPh === 2) { footAx = tx + cross * 3.2; footAy = 35.2; footBx = tx - cross * 1.8; footBy = 39; }
      else { footAx = tx + cross * 0.8; footAy = 39; footBx = tx - cross * 0.8; footBy = 39; }
    } else if (skillMove === 1) {
      if (skillPh === 0) { footAx = tx - cross * 2.7; footAy = 39; footBx = tx + cross * 2.7; footBy = 39; }
      else if (skillPh === 1) { footAx = tx + cross * 2.3; footAy = 36.2; footBx = tx - cross * 0.4; footBy = 39; }
      else if (skillPh === 2) { footAx = tx + cross * 0.4; footAy = 39; footBx = tx - cross * 2.3; footBy = 36.2; }
      else { footAx = tx - cross * 1.5; footAy = 39; footBx = tx + cross * 1.5; footBy = 39; }
    } else if (skillMove === 2) {
      if (skillPh === 0) { footAx = tx - cross * 3.4; footAy = 37.2; footBx = tx + cross * 0.5; footBy = 39; }
      else if (skillPh === 1) { footAx = tx - cross * 1.6; footAy = 39; footBx = tx + cross * 1.2; footBy = 39; }
      else if (skillPh === 2) { footAx = tx - cross * 0.8; footAy = 39; footBx = tx + cross * 4.2; footBy = 31.6; }
      else { footAx = tx - cross * 0.6; footAy = 39; footBx = tx + cross * 2.8; footBy = 36.8; }
    } else if (skillMove === 3) {
      // rainbow: dip, scoop behind with the near foot, then swing it high over the front.
      if (skillPh === 0) { footAx = tx - cross * 1.4; footAy = 39; footBx = tx + cross * 1.0; footBy = 39; }
      else if (skillPh === 1) { footAx = tx - cross * 1.0; footAy = 39; footBx = tx - cross * 2.8; footBy = 37.4; }
      else if (skillPh === 2) { footAx = tx - cross * 1.2; footAy = 39; footBx = tx + cross * 4.4; footBy = 30.8; }
      else { footAx = tx - cross * 1.6; footAy = 39; footBx = tx + cross * 2.8; footBy = 37.0; }
    } else if (skillMove === 4) {
      // elastico: feint wide, whip the foot across the back of the ball, then burst out.
      if (skillPh === 0) { footAx = tx + cross * 2.6; footAy = 38.6; footBx = tx - cross * 0.6; footBy = 39; }
      else if (skillPh === 1) { footAx = tx - cross * 2.4; footAy = 37.6; footBx = tx + cross * 0.3; footBy = 39; }
      else if (skillPh === 2) { footAx = tx + cross * 0.8; footAy = 39; footBx = tx - cross * 3.4; footBy = 37.2; }
      else { footAx = tx - cross * 1.8; footAy = 38.6; footBx = tx + cross * 2.2; footBy = 39; }
    } else {
      // hocus pocus: wrap one leg behind, step around, flick the ball up on the far side.
      if (skillPh === 0) { footAx = tx + cross * 0.6; footAy = 39; footBx = tx - cross * 3.0; footBy = 38.2; }
      else if (skillPh === 1) { footAx = tx - cross * 3.2; footAy = 38.0; footBx = tx + cross * 1.0; footBy = 39; }
      else if (skillPh === 2) { footAx = tx - cross * 0.4; footAy = 39; footBx = tx + cross * 3.8; footBy = 32.6; }
      else { footAx = tx - cross * 1.1; footAy = 39; footBx = tx + cross * 1.3; footBy = 39; }
    }
  } else if (anim === 'celebrate') {
    footAx = tx - 2.7;
    footBx = tx + 2.7;
    footAy = 39 - liftA;
    footBy = 39 - liftB;
  } else if (anim === 'stun') {
    footAx = tx - 2.9;
    footBx = tx + 2.9;
    footAy = 39;
    footBy = 39;
  } else {
    // idle
    footAx = side > 0.55 ? tx - 1.3 + fx * 0.6 : tx - 2.3;
    footBx = side > 0.55 ? tx + 1.3 + fx * 0.6 : tx + 2.3;
    footAy = 39;
    footBy = 39;
  }

  // 1) far arm
  drawArm(c, shAx, shAy, handAx, handAy, pal, true);

  // 2) legs (far leg first)
  drawLeg(c, hipA, hipY, footAx, footAy, fx, pal, true);
  drawLeg(c, hipB, hipY, footBx, footBy, fx, pal, false);

  // 3) torso
  block(c, x0, y0, tw, 10, pal.kit.primary, OUTLINE, pal.kit.primaryLight, pal.kit.primaryDark);
  // shirt detailing: stripe / collar / back number patch
  if (side > 0.55) {
    const stripeX = fx > 0 ? x0 + tw - 2 : x0;
    rect(c, stripeX, y0 + 1, 2, 8, pal.kit.secondary);
    px(c, stripeX + (fx > 0 ? 0 : 1), y0 + 1, pal.kit.primaryLight);
  } else {
    rect(c, tx - 1, y0 + 1, 2, 8, pal.kit.secondary);
    rect(c, x0 + 2, y0, tw - 4, 1, pal.kit.secondary);
    if (fy < -0.25) {
      // back number hint
      rect(c, tx - 1, y0 + 3, 3, 3, pal.kit.secondary);
      px(c, tx, y0 + 4, pal.kit.primaryDark);
    }
  }
  // GK contrast zig-zag hint
  if (pal.isGK) {
    px(c, x0 + 1, y0 + 5, pal.kit.secondary);
    px(c, x0 + tw - 2, y0 + 6, pal.kit.secondary);
    px(c, x0 + 2, y0 + 8, pal.kit.secondary);
  }

  // 4) shorts
  const sw = tw + (side > 0.55 ? 1 : 2);
  const sx0 = tx - Math.floor(sw / 2);
  const sy0 = 27 + bodyBob;
  block(c, sx0, sy0, sw, 4, pal.kit.shorts, OUTLINE, shade(pal.kit.shorts, 0.22), pal.kit.shortsDark);
  px(c, fx > 0 ? sx0 + sw - 2 : sx0 + 1, sy0 + 1, pal.kit.secondary);
  px(c, fx > 0 ? sx0 + sw - 2 : sx0 + 1, sy0 + 2, pal.kit.secondary);

  // 5) near arm
  drawArm(c, shBx, shAy, handBx, handBy, pal, false);

  // 6) head (the spin frames throw a look back over the shoulder)
  const headX = tx + Math.round(fx * 0.7);
  const headY = 13 + bodyBob + (stunnedTilt(anim) ? 1 : 0);
  let hfx = fx;
  let hfy = fy;
  if (skillFrame >= 0 && ((skillMove === 1 && skillPh === 1) || (skillMove === 5 && skillPh === 0))) {
    hfx = -fx;
    hfy = -fy;
  }
  drawHead(c, headX, headY, hfx, hfy, pal, { mouthOpen });
  void idle;
  void bob;
  void celebrate;
}

function stunnedTilt(anim) {
  return anim === 'stun';
}

// ---------------------------------------------------------- slide / dive art
/** Draw a horizontal (feet-first slide or goalkeeper dive) facing RIGHT on 44x30. */
function drawHorizontal(c, pal, kind, frame) {
  // Facing right; renderer mirrors the canvas for left-facing slides/dives.
  const isDive = kind === 'dive';
  const bodyShift = frame === 1 ? 1 : 0;

  if (!isDive) {
    // ---- Slide tackle: feet-first toward the right, torso/head trailing left ----
    // trailing arm
    strokeLimb(c, 13, 17, 7, 20 - frame, pal.skin[2], OUTLINE);
    // legs (extended toward the right)
    const legTopY = 21 - frame;
    const legLowY = 24;
    // upper leg (raised slightly)
    let pts = linePoints(26, 19, 37, legTopY);
    for (const [x, y] of pts) rect(c, x - 1, y - 1, 3, 3, OUTLINE);
    for (let i = 0; i < pts.length; i++) px(c, pts[i][0], pts[i][1], i < 3 ? pal.kit.socks : pal.skin[1]);
    drawBoot(c, 39, legTopY - 1, pal, 1, false);
    // lower leg
    pts = linePoints(26, 23, 38, legLowY);
    for (const [x, y] of pts) rect(c, x - 1, y - 1, 3, 3, OUTLINE);
    for (let i = 0; i < pts.length; i++) px(c, pts[i][0], pts[i][1], i < 3 ? shade(pal.kit.socks, -0.15) : pal.skin[2]);
    drawBoot(c, 40, legLowY - 1, pal, 1, true);
    // shorts / hips
    block(c, 22, 17, 8, 8, pal.kit.shorts, OUTLINE, shade(pal.kit.shorts, 0.22), pal.kit.shortsDark);
    // torso (leaning back)
    const tx0 = 12 + bodyShift;
    block(c, tx0, 14, 12, 9, pal.kit.primary, OUTLINE, pal.kit.primaryLight, pal.kit.primaryDark);
    rect(c, tx0 + 5, 15, 2, 7, pal.kit.secondary);
    rect(c, tx0 + 2, 14, 8, 1, pal.kit.secondary);
    // near arm braced back
    strokeLimb(c, tx0 + 2, 17, tx0 - 4, 21, pal.kit.primary, OUTLINE);
    px(c, tx0 - 4, 22, pal.skin[1]);
    px(c, tx0 - 5, 22, pal.skin[1]);
    // head (upright-ish on the back side)
    drawHead(c, tx0 - 1, 11, 0.7, 0.7, pal, { mouthOpen: false });
  } else {
    // ---- Goalkeeper dive: arms stretched toward the right, legs trailing left ----
    // trailing legs
    let pts = linePoints(13, 21, 4, 24 + frame);
    for (const [x, y] of pts) rect(c, x - 1, y - 1, 3, 3, OUTLINE);
    for (let i = 0; i < pts.length; i++) px(c, pts[i][0], pts[i][1], i < 4 ? pal.kit.socks : pal.skin[2]);
    drawBoot(c, 3, 23 + frame, pal, -1, true);
    pts = linePoints(13, 23, 7, 26 + frame);
    for (const [x, y] of pts) rect(c, x - 1, y - 1, 3, 3, OUTLINE);
    for (let i = 0; i < pts.length; i++) px(c, pts[i][0], pts[i][1], pal.kit.socks);
    drawBoot(c, 6, 25 + frame, pal, -1, false);
    // shorts
    block(c, 12, 17, 8, 8, pal.kit.shorts, OUTLINE, shade(pal.kit.shorts, 0.22), pal.kit.shortsDark);
    // torso
    block(c, 18, 15, 11, 9, pal.kit.primary, OUTLINE, pal.kit.primaryLight, pal.kit.primaryDark);
    rect(c, 21, 16, 2, 7, pal.kit.secondary);
    px(c, 25, 20, pal.kit.secondary);
    px(c, 27, 17, pal.kit.secondary);
    // arms reaching right with big white gloves
    strokeLimb(c, 28, 17, 37, 14 - frame, pal.kit.primary, OUTLINE);
    strokeLimb(c, 28, 21, 38, 21 + frame, pal.kit.primary, OUTLINE);
    for (const [gx, gy] of [[39, 14 - frame], [40, 21 + frame]]) {
      rect(c, gx - 1, gy - 2, 4, 4, OUTLINE);
      rect(c, gx, gy - 1, 2, 2, '#fff8ee');
    }
    // head
    drawHead(c, 31, 13, 0.9, 0.4, pal, { mouthOpen: true });
  }
}

// ===========================================================================
// BIG DETAILED CHARACTERS — native 40x60 upright sprites and 60x40 slide/dive
// sprites (players grew ~35% and gained faces, kit patterns, numbers, sock
// bands, boot accents, keeper gloves and more shading). The pose maths below
// mirrors the original animations; coordinates are mapped into native space
// with NX()/NY() so every idle/run/kick/skill/celebrate frame still works.
// ===========================================================================
const BIG_W = 40;
const BIG_H = 60;
const BIG_OX = 20;
const BIG_OY = 56;
const NX = (ox) => 20 + (ox - 14) * 1.36;
const NY = (oy) => 56 + (oy - 41) * 1.366;

const TINY_DIGITS = {
  0: ['###', '#.#', '#.#', '#.#', '###'],
  1: ['.#.', '##.', '.#.', '.#.', '###'],
  2: ['##.', '..#', '.#.', '#..', '###'],
  3: ['##.', '..#', '.#.', '..#', '##.'],
  4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '##.', '..#', '##.'],
  6: ['.##', '#..', '###', '#.#', '###'],
  7: ['###', '..#', '.#.', '.#.', '.#.'],
  8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '##.'],
};

/** Tiny 3x5 jersey number centred on cx (native pixels). */
function drawTinyNumber(c, text, cx, y, color) {
  const str = String(text);
  const w = str.length * 4 - 1;
  let x0 = Math.round(cx - w / 2);
  for (const ch of str) {
    const rows = TINY_DIGITS[ch];
    if (!rows) {
      x0 += 4;
      continue;
    }
    for (let ry = 0; ry < 5; ry++) {
      for (let rx = 0; rx < 3; rx++) {
        if (rows[ry][rx] === '#') rect(c, x0 + rx, y + ry, 1, 1, color);
      }
    }
    x0 += 4;
  }
}

/** Thick outlined limb in native space: fillW wide colour with a 1px outline. */
function limbBig(c, x0, y0, x1, y1, col, fillW = 3, outline = OUTLINE) {
  const pts = linePoints(x0, y0, x1, y1);
  const ow = fillW + 2;
  for (const [x, y] of pts) rect(c, x - Math.floor(ow / 2), y - Math.floor(ow / 2), ow, ow, outline);
  for (const [x, y] of pts) rect(c, x - Math.floor(fillW / 2), y - Math.floor(fillW / 2), fillW, fillW, col);
  return pts;
}

function drawArmBig(c, sx, sy, hx, hy, pal, isBack) {
  const pts = linePoints(sx, sy, hx, hy);
  const n = pts.length;
  const fill = 3;
  // outline first
  for (const [x, y] of pts) rect(c, x - 2, y - 2, fill + 2, fill + 2, OUTLINE);
  for (let i = 0; i < n; i++) {
    const [x, y] = pts[i];
    const t = n > 1 ? i / (n - 1) : 0;
    let col;
    if (pal.isGK) {
      col = isBack ? pal.kit.primaryDark : pal.kit.primary;
    } else if (t < 0.4) {
      col = isBack ? pal.kit.primaryDark : pal.kit.primary;
      if (t < 0.18 && !isBack) col = pal.kit.primaryLight;
    } else if (t < 0.55) {
      col = pal.kit.secondary; // sleeve cuff / armband
    } else {
      col = isBack ? pal.skin[2] : pal.skin[1];
    }
    rect(c, x - 1, y - 1, fill, fill, col);
  }
  const end = pts[pts.length - 1];
  if (pal.isGK) {
    // chunky goalkeeper gloves
    rect(c, end[0] - 3, end[1] - 3, 7, 7, OUTLINE);
    rect(c, end[0] - 2, end[1] - 2, 5, 5, '#fff8ee');
    rect(c, end[0] - 1, end[1] - 2, 3, 2, '#ffe9c4');
    px(c, end[0] + 1, end[1] + 1, pal.kit.accent);
  } else {
    // hand / thumb shading
    rect(c, end[0] - 1, end[1] - 1, 3, 3, isBack ? pal.skin[2] : pal.skin[1]);
    px(c, end[0], end[1] + 1, isBack ? shade(pal.skin[2], -0.2) : shade(pal.skin[1], -0.2));
    if (!isBack) px(c, end[0] - 1, end[1] - 1, pal.skin[0]);
  }
}

function drawBootBig(c, fx, fy, pal, faceX, isBack) {
  const toeDir = faceX > 0.3 ? 1 : faceX < -0.3 ? -1 : 0;
  const x = Math.round(fx);
  const y = Math.round(fy);
  const bootCol = isBack ? shade(pal.kit.boots, -0.24) : pal.kit.boots;
  const bootHi = isBack ? shade(pal.kit.boots, 0.05) : shade(pal.kit.boots, 0.3);
  const w = toeDir === 0 ? 7 : 8;
  const ox = toeDir < 0 ? x - 4 : toeDir > 0 ? x - 3 : x - 3;
  rect(c, ox - 1, y - 3, w + 2, 6, OUTLINE);
  rect(c, ox, y - 2, w, 4, bootCol);
  rect(c, ox + 1, y - 2, w - 2, 1, bootHi);
  // sole
  rect(c, ox, y + 1, w, 1, shade(bootCol, -0.42));
  if (toeDir !== 0) {
    const tx = toeDir > 0 ? ox + w - 1 : ox;
    rect(c, tx, y - 1, 1, 3, OUTLINE);
    px(c, tx - toeDir * 2, y, pal.kit.bootAccent);
    px(c, tx - toeDir * 3, y, pal.kit.bootAccent);
  } else {
    px(c, ox + 2, y, pal.kit.bootAccent);
    px(c, ox + w - 3, y, pal.kit.bootAccent);
  }
}

function drawLegBig(c, hipX, hipY, footX, footY, fx, pal, isBack) {
  const kneeX = Math.round((hipX + footX) / 2 + fx * 1.2);
  const kneeY = Math.round((hipY + footY) / 2 - 0.6);
  const skin = isBack ? pal.skin[2] : pal.skin[1];
  const skinHi = isBack ? pal.skin[1] : pal.skin[0];
  const sock = isBack ? shade(pal.kit.socks, -0.18) : pal.kit.socks;
  // thigh (skin) with outline
  const up = limbBig(c, hipX, hipY, kneeX, kneeY, skin, 3);
  if (up.length > 2) {
    px(c, up[1][0] - 1, up[1][1], skinHi);
    px(c, up[2][0] - 1, up[2][1], skinHi);
  }
  // shin / sock
  const pts = linePoints(kneeX, kneeY, Math.round(footX), Math.round(footY));
  for (const [x, y] of pts) rect(c, x - 2, y - 2, 5, 5, OUTLINE);
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    const band = i <= 1 || (pts.length > 6 && i === 2);
    const col = band ? pal.kit.sockBand : sock;
    rect(c, x - 1, y - 1, 3, 3, col);
    if (!isBack && !band && i < pts.length - 2) px(c, x - 1, y - 1, shade(sock, 0.25));
  }
  drawBootBig(c, footX, footY + 1, pal, fx, isBack);
}

function drawTorsoBig(c, pal, x0, y0, w, h, opts) {
  const { fx, fy, side, twNum } = opts;
  // outlined rounded block with light/shade
  rect(c, x0 - 1, y0 - 1, w + 2, h + 2, OUTLINE);
  px(c, x0 - 1, y0 - 1, 'rgba(0,0,0,0)');
  rect(c, x0, y0, w, h, pal.kit.primary);
  // shading: left/top highlights, right/bottom shadow
  rect(c, x0 + 1, y0, w - 2, 1, pal.kit.primaryLight);
  rect(c, x0, y0 + 1, 1, h - 2, pal.kit.primaryLight);
  rect(c, x0 + w - 1, y0 + 1, 1, h - 2, pal.kit.primaryDark);
  rect(c, x0 + 1, y0 + h - 1, w - 2, 1, pal.kit.primaryDark);
  // rounded corners in outline colour
  px(c, x0, y0, OUTLINE);
  px(c, x0 + w - 1, y0, OUTLINE);
  px(c, x0, y0 + h - 1, OUTLINE);
  px(c, x0 + w - 1, y0 + h - 1, OUTLINE);

  // team kit pattern
  const frontBack = fy < -0.35;
  if (pal.isGK) {
    // goalkeeper contrast zig-zag
    for (let yy = y0 + 2; yy < y0 + h - 1; yy += 3) {
      px(c, x0 + 2, yy, pal.kit.secondary);
      px(c, x0 + w - 3, yy + 1, pal.kit.secondary);
      px(c, x0 + 3, yy + 1, pal.kit.secondary);
      px(c, x0 + w - 4, yy + 2, pal.kit.secondary);
    }
  } else if (pal.team === 1) {
    // NIGHT OWLS: horizontal chest hoops
    for (let yy = y0 + 4; yy < y0 + h - 2; yy += 4) rect(c, x0 + 1, yy, w - 2, 2, pal.kit.secondary);
  } else {
    // CORNER KINGS: diagonal sash / side stripe
    if (side > 0.55) {
      const sx = fx > 0 ? x0 + w - 3 : x0 + 1;
      rect(c, sx, y0 + 1, 2, h - 2, pal.kit.secondary);
      px(c, sx + (fx > 0 ? 0 : 1), y0 + 2, pal.kit.primaryLight);
    } else {
      rect(c, x0 + 2, y0 + 2, 2, h - 3, pal.kit.secondary);
      px(c, x0 + 2, y0 + 2, pal.kit.primaryLight);
      if (w >= 11) rect(c, x0 + w - 4, y0 + 2, 1, h - 3, pal.kit.secondary);
    }
  }
  // collar
  rect(c, x0 + 2, y0, w - 4, 1, pal.kit.secondary);
  px(c, x0 + Math.floor(w / 2) - 1, y0 + 1, shade(pal.kit.secondary, -0.2));
  px(c, x0 + Math.floor(w / 2), y0 + 1, shade(pal.kit.secondary, -0.2));
  // back number (clear on the back view; hinted on the front for variety)
  if (frontBack) {
    drawTinyNumber(c, twNum || pal.number, x0 + w / 2, y0 + 3, pal.kit.secondary);
  } else if (side <= 0.55 && w >= 11) {
    // small chest crest on the front
    px(c, x0 + 2, y0 + h - 4, pal.kit.accent);
    px(c, x0 + 3, y0 + h - 3, pal.kit.accent);
  }
  // hem shadow
  rect(c, x0 + 1, y0 + h - 2, w - 2, 1, shade(pal.kit.primary, -0.32));
}

function drawShortsBig(c, txN, twN, y, pal, fx, side) {
  const sw = twN + 2;
  const sx0 = Math.round(txN - sw / 2);
  rect(c, sx0 - 1, y - 1, sw + 2, 8, OUTLINE);
  px(c, sx0 - 1, y - 1, 'rgba(0,0,0,0)');
  rect(c, sx0, y, sw, 6, pal.kit.shorts);
  rect(c, sx0 + 1, y, sw - 2, 1, shade(pal.kit.shorts, 0.24));
  rect(c, sx0 + 1, y + 5, sw - 2, 1, pal.kit.shortsDark);
  // waistband
  rect(c, sx0 + 1, y, sw - 2, 1, pal.kit.shortsDark);
  // side stripes
  const stripeX = fx > 0 ? sx0 + sw - 3 : sx0 + 1;
  rect(c, stripeX, y + 1, 2, 4, pal.kit.secondary);
  px(c, stripeX + (fx > 0 ? 0 : 1), y + 1, shade(pal.kit.secondary, -0.18));
  if (side <= 0.55) {
    px(c, sx0 + 2, y + 3, pal.kit.secondary);
    px(c, sx0 + sw - 3, y + 3, pal.kit.secondary);
  }
}

function drawHeadBig(c, hxIn, hyIn, fx, fy, pal, opts) {
  const hx = Math.round(hxIn);
  const hy = Math.round(hyIn);
  const style = pal.hairStyle % 5;
  const hair = pal.hair;
  const hairLight = shade(hair, 0.32);
  const hairDark = shade(hair, -0.26);
  const frontBack = fy < -0.35;
  const mouthOpen = !!(opts && opts.mouthOpen);
  const side = Math.abs(fx) > 0.55;

  // neck (under the chin)
  rect(c, hx - 2, hy + 5, 4, 3, OUTLINE);
  rect(c, hx - 1, hy + 5, 2, 2, shade(pal.skin[2], -0.12));

  // curly / afro blobs behind the head
  if (style === 1) {
    const blobs = [
      [hx - 3, hy - 7, 3.6],
      [hx + 3, hy - 7, 3.5],
      [hx - 6, hy - 3, 3.2],
      [hx + 6, hy - 3, 3.1],
    ];
    if (frontBack) blobs.push([hx - 4, hy + 1, 3.0], [hx + 4, hy + 1, 3.0]);
    else if (fx > 0.3) blobs.push([hx - 6, hy + 1, 2.9]);
    else if (fx < -0.3) blobs.push([hx + 6, hy + 1, 2.9]);
    for (const [bx, by, r] of blobs) pixelCircle(c, bx, by, r, hair, OUTLINE);
    for (const [bx, by] of blobs) {
      px(c, Math.round(bx - 1), Math.round(by - 1), hairLight);
      px(c, Math.round(bx + 0), Math.round(by - 2), hairLight);
      px(c, Math.round(bx + 1), Math.round(by + 1), hairDark);
    }
  }

  // head ellipse (outline, 3-tone skin)
  const rx = 5.7;
  const ry = 5.4;
  const inside = (x, y) => {
    const dx = x - hx;
    const dy = y - hy;
    return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0;
  };
  for (let y = hy - 8; y <= hy + 7; y++) {
    for (let x = hx - 8; x <= hx + 8; x++) {
      if (!inside(x, y)) {
        if (inside(x - 1, y) || inside(x + 1, y) || inside(x, y - 1) || inside(x, y + 1)) px(c, x, y, OUTLINE);
        continue;
      }
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      if (edge) {
        px(c, x, y, OUTLINE);
      } else {
        const lum = (x - hx) * 1.1 + (y - hy) * 0.9;
        px(c, x, y, lum <= -3 ? pal.skin[0] : lum >= 4 ? pal.skin[2] : pal.skin[1]);
      }
    }
  }
  // ear on the side away from facing
  if (style !== 1 && !frontBack) {
    const ex = fx > 0.3 ? hx - 5 : fx < -0.3 ? hx + 5 : hx - (side ? 0 : 0);
    if (ex !== hx) {
      rect(c, ex - 1, hy, 2, 3, OUTLINE);
      px(c, ex, hy + 1, shade(pal.skin[2], -0.12));
    }
  }

  // hair cap (styles 0, 2, 3, 4)
  if (style !== 1) {
    const pts = [];
    const set = new Set();
    for (let dy = -8; dy <= 3; dy++) {
      for (let dx = -7; dx <= 7; dx++) {
        const ex = (dx * dx) / (6.4 * 6.4) + (dy * dy) / (5.9 * 5.9);
        if (ex > 1.03) continue;
        let isHair = false;
        if (dy <= -3) isHair = true;
        if (frontBack && dy <= 1) isHair = true;
        if (fx > 0.3 && dx <= -3 && dy <= 0) isHair = true;
        if (fx < -0.3 && dx >= 3 && dy <= 0) isHair = true;
        if (dy === -3 && Math.abs(dx) <= 3 && !frontBack) isHair = true;
        if (isHair) {
          const X = hx + dx;
          const Y = hy + dy;
          pts.push([X, Y]);
          set.add(`${X},${Y}`);
        }
      }
    }
    for (const [X, Y] of pts) {
      for (const [nx, ny] of [[X - 1, Y], [X + 1, Y], [X, Y - 1], [X, Y + 1]]) {
        if (!set.has(`${nx},${ny}`)) px(c, nx, ny, OUTLINE);
      }
    }
    for (const [X, Y] of pts) px(c, X, Y, hair);
    // glossy highlights
    px(c, hx - 3, hy - 5, hairLight);
    px(c, hx - 2, hy - 6, hairLight);
    px(c, hx + 0, hy - 7, hairLight);
    px(c, hx + 2, hy - 7, hairLight);
    px(c, hx + 4, hy - 5, hairDark);
    // sideburn shading
    if (fx > 0.3) px(c, hx - 4, hy, hairDark);
    if (fx < -0.3) px(c, hx + 4, hy, hairDark);
  }

  // top bun (style 3)
  if (style === 3) {
    const bx = hx - (fx > 0.3 ? 3 : fx < -0.3 ? -3 : 0);
    pixelCircle(c, bx, hy - 8, 2.7, hair, OUTLINE);
    px(c, bx - 1, hy - 9, hairLight);
    px(c, bx + 1, hy - 7, hairDark);
  }

  // headband (style 2)
  if (style === 2) {
    for (let dx = -5; dx <= 5; dx++) {
      const yy = hy - 3 + (Math.abs(dx) === 5 ? 1 : 0);
      px(c, hx + dx, yy, pal.kit.accent);
      if (Math.abs(dx) <= 4) px(c, hx + dx, yy + 1, shade(pal.kit.accent, -0.2));
    }
    px(c, hx - 6, hy - 3, OUTLINE);
    px(c, hx + 6, hy - 3, OUTLINE);
  }

  // cap (style 4)
  if (style === 4) {
    const capCol = pal.kit.accent;
    const capLight = shade(capCol, 0.32);
    const capDark = shade(capCol, -0.26);
    for (let dx = -5; dx <= 5; dx++) {
      for (let dy = -8; dy <= -3; dy++) {
        const ex = (dx * dx) / (6.4 * 6.4) + ((dy + 0.8) * (dy + 0.8)) / (5.6 * 5.6);
        if (ex <= 1.0) {
          if (dx > 3 && dy > -5) px(c, hx + dx, hy + dy, OUTLINE);
          else px(c, hx + dx, hy + dy, dy <= -5 ? capLight : capCol);
        }
      }
    }
    // brim toward facing direction
    const dir = fx >= 0 ? 1 : -1;
    const bx = hx + dir * 4;
    rect(c, dir > 0 ? bx : bx - 6, hy - 4, 7, 2, OUTLINE);
    rect(c, dir > 0 ? bx + 1 : bx - 5, hy - 3, 5, 1, capDark);
    px(c, hx, hy - 8, pal.kit.secondary);
    px(c, hx - 1, hy - 8, pal.kit.secondary);
  }

  // face
  if (!frontBack) {
    const eyeY = hy - 1;
    const browCol = shade(hair, -0.15);
    if (side) {
      const s = fx > 0 ? 1 : -1;
      const ex = hx + s * 2;
      // eye white + pupil + brow
      rect(c, ex, eyeY, 2, 2, '#fff8ee');
      px(c, ex + (s > 0 ? 1 : 0), eyeY + 1, OUTLINE);
      px(c, ex + (s > 0 ? 0 : 1), eyeY, OUTLINE);
      px(c, ex - (s > 0 ? 0 : 0), eyeY - 2, browCol);
      px(c, ex + s, eyeY - 2, browCol);
      // nose + cheek
      px(c, hx + s * 4, hy + 1, shade(pal.skin[2], -0.22));
      px(c, hx + s * 2, hy + 2, shade(pal.skin[0], 0.15));
      // mouth
      if (mouthOpen) {
        rect(c, hx + s * 2 - (s < 0 ? 2 : 0), hy + 4, 3, 2, OUTLINE);
        px(c, hx + s * 2 - (s < 0 ? 1 : -1), hy + 5, '#b84a5a');
      } else {
        px(c, hx + s * 2, hy + 4, shade(pal.skin[2], -0.35));
        px(c, hx + s * 3, hy + 4, shade(pal.skin[2], -0.25));
      }
    } else {
      // front view: two eyes with whites, pupils and brows
      for (const s of [-1, 1]) {
        const ex = hx + s * 3;
        rect(c, ex - 1, eyeY, 2, 2, '#fff8ee');
        px(c, ex - 1 + (s > 0 ? 1 : 0), eyeY + 1, OUTLINE);
        rect(c, ex - 1, eyeY - 2, 3, 1, browCol);
        px(c, hx + s * 5, hy + 1, shade(pal.skin[2], -0.15)); // cheek shading
      }
      // nose
      px(c, hx, hy + 1, shade(pal.skin[2], -0.22));
      px(c, hx, hy + 2, shade(pal.skin[2], -0.12));
      // mouth
      if (mouthOpen) {
        rect(c, hx - 1, hy + 4, 3, 2, OUTLINE);
        px(c, hx, hy + 5, '#b84a5a');
      } else {
        rect(c, hx - 1, hy + 4, 3, 1, shade(pal.skin[2], -0.35));
      }
    }
  } else {
    // back view: tiny neck shadow
    px(c, hx, hy + 5, shade(pal.skin[2], -0.2));
  }
}

/** Full-detail upright sprite (40x60). anim: idle|run|kick|skill|stun|celebrate */
function drawUprightBig(c, pal, dirIdx, anim, frame) {
  const dv = DIR_VECTORS[dirIdx];
  const fx = dv[0];
  const fy = dv[1];
  const side = Math.abs(fx);

  // ---- pose (same maths as the original 28x44 art) ----
  let bodyBob = 0;
  let swingA = 0;
  let swingB = 0;
  let liftA = 0;
  let liftB = 0;
  let kickFrame = -1;
  let skillFrame = -1;
  let skillMove = 0;
  let skillPh = 0;
  let skillLean = 0;
  let skillTw = 0;
  let armsUp = false;
  let armsOut = false;
  let mouthOpen = false;

  if (anim === 'idle') {
    bodyBob = frame === 1 ? 1 : 0;
  } else if (anim === 'run') {
    const phase = (frame / 4) * Math.PI * 2;
    swingA = Math.sin(phase);
    swingB = -swingA;
    liftA = Math.max(0, Math.sin(phase + 0.65)) * 2.3;
    liftB = Math.max(0, Math.sin(phase + 0.65 + Math.PI)) * 2.3;
    bodyBob = frame === 1 || frame === 3 ? -1 : 0;
  } else if (anim === 'kick') {
    kickFrame = frame;
    bodyBob = frame === 1 ? -1 : frame === 2 ? 0 : 1;
    mouthOpen = frame === 1;
  } else if (anim === 'skill') {
    skillFrame = frame;
    skillMove = Math.floor(frame / 4);
    skillPh = frame % 4;
    mouthOpen = skillMove === 1 || (skillMove === 2 && skillPh === 2) || (skillMove === 3 && skillPh === 2);
    const dirLean = side > 0.25 ? fx : 1;
    if (skillMove === 0) {
      if (skillPh === 0) { skillLean = 1.0 * dirLean; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = -1.0 * dirLean; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = 0.8 * dirLean; bodyBob = 1; }
      else { skillLean = 0; bodyBob = -1; }
    } else if (skillMove === 1) {
      if (skillPh === 0) { skillLean = 0.6 * dirLean; skillTw = -1; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = 0; skillTw = -2; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -0.5 * dirLean; skillTw = -2; bodyBob = 1; }
      else { skillLean = 0; skillTw = 0; bodyBob = -1; }
    } else if (skillMove === 2) {
      if (skillPh === 0) { skillLean = -0.9 * dirLean; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = 0.6 * dirLean; bodyBob = 1; }
      else if (skillPh === 2) { skillLean = 1.3 * dirLean; bodyBob = -1; }
      else { skillLean = 0; bodyBob = 0; }
    } else if (skillMove === 3) {
      if (skillPh === 0) { skillLean = 1.1 * dirLean; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = -0.6 * dirLean; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -1.2 * dirLean; bodyBob = -1; }
      else { skillLean = 0.3 * dirLean; bodyBob = 0; }
    } else if (skillMove === 4) {
      if (skillPh === 0) { skillLean = 1.3 * dirLean; skillTw = -1; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = -1.2 * dirLean; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -0.9 * dirLean; skillTw = -1; bodyBob = 1; }
      else { skillLean = 0.5 * dirLean; bodyBob = -1; }
    } else {
      if (skillPh === 0) { skillLean = 0; skillTw = -2; bodyBob = 1; }
      else if (skillPh === 1) { skillLean = 0.5 * dirLean; skillTw = -2; bodyBob = 0; }
      else if (skillPh === 2) { skillLean = -0.8 * dirLean; skillTw = -1; bodyBob = -1; }
      else { skillLean = 0.4 * dirLean; skillTw = 0; bodyBob = 0; }
    }
  } else if (anim === 'stun') {
    armsOut = true;
    bodyBob = 1;
    mouthOpen = true;
  } else if (anim === 'celebrate') {
    armsUp = true;
    bodyBob = frame === 1 ? -1 : 0;
    liftA = frame === 1 ? 1.2 : 0;
    liftB = frame === 1 ? 0.4 : 0;
    mouthOpen = true;
  }

  let lean = kickFrame >= 0 ? (kickFrame === 0 ? -0.6 : 0.7) * (side > 0.25 ? fx : 0) : 0;
  if (skillFrame >= 0) lean = skillLean;
  const tx = 14 + Math.round(fx * 1.2 + lean);
  let tw = side > 0.6 ? 7 : side > 0.3 ? 8 : 9;
  if (skillTw) tw = Math.max(5, tw + skillTw);
  const x0 = tx - Math.floor(tw / 2);
  const y0 = 18 + bodyBob;

  const shAy = y0 + 2;
  const shAx = x0 - 1;
  const shBx = x0 + tw;
  let handAx;
  let handAy;
  let handBx;
  let handBy;

  if (armsUp) {
    const wave = frame === 1 ? 1 : -1;
    handAx = shAx - 2 + wave;
    handAy = shAy - 9;
    handBx = shBx + 2 - wave;
    handBy = shAy - 9;
  } else if (armsOut) {
    handAx = shAx - 4;
    handAy = shAy + 1;
    handBx = shBx + 4;
    handBy = shAy + 1;
  } else if (skillFrame >= 0) {
    const dirArm = side > 0.25 ? fx : 1;
    if (skillMove === 0) {
      if (skillPh === 0) { handAx = shAx - 4; handAy = shAy + 2; handBx = shBx + 4; handBy = shAy; }
      else if (skillPh === 1) { handAx = shAx - 5; handAy = shAy - 1; handBx = shBx + 3; handBy = shAy + 3; }
      else if (skillPh === 2) { handAx = shAx - 3; handAy = shAy + 3; handBx = shBx + 5; handBy = shAy - 1; }
      else { handAx = shAx - 4; handAy = shAy + 1; handBx = shBx + 4; handBy = shAy + 1; }
    } else if (skillMove === 1) {
      if (skillPh === 0) { handAx = shAx - 5; handAy = shAy + 1; handBx = shBx + 5; handBy = shAy + 1; }
      else if (skillPh === 1) { handAx = tx + 2.5; handAy = shAy + 3; handBx = tx - 2.5; handBy = shAy + 2; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy + 3; handBx = shBx + 4; handBy = shAy; }
      else { handAx = shAx - 4; handAy = shAy + 2; handBx = shBx + 4; handBy = shAy + 2; }
    } else if (skillMove === 2) {
      if (skillPh === 0) { handAx = shAx + dirArm; handAy = shAy + 4; handBx = shBx - dirArm; handBy = shAy + 4; }
      else if (skillPh === 1) { handAx = shAx - 2; handAy = shAy + 4; handBx = shBx + 1; handBy = shAy + 3; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy - 4; handBx = shBx + 3; handBy = shAy - 2; }
      else { handAx = shAx - 2; handAy = shAy - 7; handBx = shBx + 2; handBy = shAy - 7; }
    } else if (skillMove === 3) {
      if (skillPh === 0) { handAx = shAx + dirArm; handAy = shAy + 5; handBx = shBx - dirArm; handBy = shAy + 5; }
      else if (skillPh === 1) { handAx = shAx - dirArm * 1.5; handAy = shAy + 4; handBx = shBx + dirArm * 1.2; handBy = shAy + 4; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy - 4; handBx = shBx + 4; handBy = shAy - 5; }
      else { handAx = shAx - 3; handAy = shAy; handBx = shBx + 3; handBy = shAy - 1; }
    } else if (skillMove === 4) {
      if (skillPh === 0) { handAx = shAx - 4; handAy = shAy + 2; handBx = shBx + 3; handBy = shAy + 3; }
      else if (skillPh === 1) { handAx = shAx - 2; handAy = shAy + 3; handBx = shBx + 2; handBy = shAy + 3; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy + 1; handBx = shBx + 4; handBy = shAy + 2; }
      else { handAx = shAx - 4; handAy = shAy - 2; handBx = shBx + 4; handBy = shAy - 2; }
    } else {
      if (skillPh === 0) { handAx = tx - 2; handAy = shAy + 3; handBx = shBx + 4; handBy = shAy + 1; }
      else if (skillPh === 1) { handAx = shAx - 3; handAy = shAy + 3; handBx = shBx + 3; handBy = shAy + 2; }
      else if (skillPh === 2) { handAx = shAx - 4; handAy = shAy - 3; handBx = shBx + 3; handBy = shAy - 3; }
      else { handAx = shAx - 4; handAy = shAy + 1; handBx = shBx + 4; handBy = shAy; }
    }
  } else if (kickFrame >= 0) {
    const dir = side > 0.3 ? fx : 1;
    const balance = kickFrame === 0 ? -1 : 1;
    handAx = shAx - dir * balance * 2.8 - (side > 0.3 ? 0 : balance * 3);
    handAy = shAy + (kickFrame === 1 ? 1 : 3);
    handBx = shBx + dir * balance * 2.8 + (side > 0.3 ? 0 : balance * 3);
    handBy = shAy + (kickFrame === 1 ? 2 : 3);
  } else if (anim === 'run') {
    const armA = side > 0.3 ? fx * swingB * 2.6 : swingB * 2.1;
    const armB = side > 0.3 ? fx * swingA * 2.6 : swingA * 2.1;
    handAx = shAx + armA;
    handAy = shAy + 5 - Math.abs(swingB) * 0.9;
    handBx = shBx + armB;
    handBy = shAy + 5 - Math.abs(swingA) * 0.9;
  } else {
    handAx = shAx - 0.4;
    handAy = shAy + 5;
    handBx = shBx + 0.4;
    handBy = shAy + 5;
  }

  // feet
  const hipA = tx - (side > 0.6 ? 1.6 : 2.3);
  const hipB = tx + (side > 0.6 ? 1.6 : 2.3);
  const hipY = 30 + bodyBob;
  let footAx = side > 0.55 ? tx - 1.4 : tx - 2.3;
  let footBx = side > 0.55 ? tx + 1.4 : tx + 2.3;
  let footAy = 39;
  let footBy = 39;
  if (anim === 'run') {
    if (side > 0.3) {
      footAx = tx - 0.8 + fx * swingA * 3.0 - (fx > 0 ? 0.5 : -0.5);
      footBx = tx + 0.8 + fx * swingB * 3.0 + (fx > 0 ? 0.5 : -0.5);
    } else {
      footAx = tx - 2.3 + swingA * 0.8;
      footBx = tx + 2.3 - swingA * 0.8;
    }
    footAy = 39 - liftA;
    footBy = 39 - liftB;
  } else if (anim === 'kick') {
    footAx = side > 0.55 ? tx - 1.8 + fx * 0.8 : tx - 2.4;
    footAy = 39;
    if (side > 0.3) {
      const offsets = [-3.4, 4.2, 3.4];
      const lifts = [1.4, 1.0, 3.2];
      footBx = tx + 1.2 + fx * offsets[kickFrame];
      footBy = 39 - lifts[kickFrame];
    } else {
      const offsets = [-1, 1.6, 1.2];
      const lifts = [1.8, 2.8, 4.0];
      footBx = tx + 2.2 + offsets[kickFrame];
      footBy = 39 - lifts[kickFrame];
    }
  } else if (anim === 'skill') {
    const cross = side > 0.3 ? fx : 1;
    const wide = side > 0.55 ? 1.2 : 2.4;
    if (skillMove === 0) {
      if (skillPh === 0) { footAx = tx - wide; footAy = 39; footBx = tx + cross * 3.6; footBy = 35.0; }
      else if (skillPh === 1) { footAx = tx - wide * 0.8; footAy = 39; footBx = tx - cross * 3.8; footBy = 36.4; }
      else if (skillPh === 2) { footAx = tx + cross * 3.2; footAy = 35.2; footBx = tx - cross * 1.8; footBy = 39; }
      else { footAx = tx + cross * 0.8; footAy = 39; footBx = tx - cross * 0.8; footBy = 39; }
    } else if (skillMove === 1) {
      if (skillPh === 0) { footAx = tx - cross * 2.7; footAy = 39; footBx = tx + cross * 2.7; footBy = 39; }
      else if (skillPh === 1) { footAx = tx + cross * 2.3; footAy = 36.2; footBx = tx - cross * 0.4; footBy = 39; }
      else if (skillPh === 2) { footAx = tx + cross * 0.4; footAy = 39; footBx = tx - cross * 2.3; footBy = 36.2; }
      else { footAx = tx - cross * 1.5; footAy = 39; footBx = tx + cross * 1.5; footBy = 39; }
    } else if (skillMove === 2) {
      if (skillPh === 0) { footAx = tx - cross * 3.4; footAy = 37.2; footBx = tx + cross * 0.5; footBy = 39; }
      else if (skillPh === 1) { footAx = tx - cross * 1.6; footAy = 39; footBx = tx + cross * 1.2; footBy = 39; }
      else if (skillPh === 2) { footAx = tx - cross * 0.8; footAy = 39; footBx = tx + cross * 4.2; footBy = 31.6; }
      else { footAx = tx - cross * 0.6; footAy = 39; footBx = tx + cross * 2.8; footBy = 36.8; }
    } else if (skillMove === 3) {
      if (skillPh === 0) { footAx = tx - cross * 1.4; footAy = 39; footBx = tx + cross * 1.0; footBy = 39; }
      else if (skillPh === 1) { footAx = tx - cross * 1.0; footAy = 39; footBx = tx - cross * 2.8; footBy = 37.4; }
      else if (skillPh === 2) { footAx = tx - cross * 1.2; footAy = 39; footBx = tx + cross * 4.4; footBy = 30.8; }
      else { footAx = tx - cross * 1.6; footAy = 39; footBx = tx + cross * 2.8; footBy = 37.0; }
    } else if (skillMove === 4) {
      if (skillPh === 0) { footAx = tx + cross * 2.6; footAy = 38.6; footBx = tx - cross * 0.6; footBy = 39; }
      else if (skillPh === 1) { footAx = tx - cross * 2.4; footAy = 37.6; footBx = tx + cross * 0.3; footBy = 39; }
      else if (skillPh === 2) { footAx = tx + cross * 0.8; footAy = 39; footBx = tx - cross * 3.4; footBy = 37.2; }
      else { footAx = tx - cross * 1.8; footAy = 38.6; footBx = tx + cross * 2.2; footBy = 39; }
    } else {
      if (skillPh === 0) { footAx = tx + cross * 0.6; footAy = 39; footBx = tx - cross * 3.0; footBy = 38.2; }
      else if (skillPh === 1) { footAx = tx - cross * 3.2; footAy = 38.0; footBx = tx + cross * 1.0; footBy = 39; }
      else if (skillPh === 2) { footAx = tx - cross * 0.4; footAy = 39; footBx = tx + cross * 3.8; footBy = 32.6; }
      else { footAx = tx - cross * 1.1; footAy = 39; footBx = tx + cross * 1.3; footBy = 39; }
    }
  } else if (anim === 'celebrate') {
    footAx = tx - 2.7;
    footBx = tx + 2.7;
    footAy = 39 - liftA;
    footBy = 39 - liftB;
  } else if (anim === 'stun') {
    footAx = tx - 2.9;
    footBx = tx + 2.9;
    footAy = 39;
    footBy = 39;
  } else {
    footAx = side > 0.55 ? tx - 1.3 + fx * 0.6 : tx - 2.3;
    footBx = side > 0.55 ? tx + 1.3 + fx * 0.6 : tx + 2.3;
    footAy = 39;
    footBy = 39;
  }

  // ---- native painting -----------------------------------------------------
  const txN = NX(tx);
  const twN = Math.max(8, Math.round(tw * 1.36) + (skillTw ? skillTw : 0));
  const topN = Math.round(NY(y0));
  const torsoH = 14;
  const x0N = Math.round(txN - twN / 2);
  const shAyN = Math.round(NY(shAy));
  const shAxN = Math.round(NX(shAx));
  const shBxN = Math.round(NX(shBx));
  const hAx = NX(handAx);
  const hAy = NY(handAy);
  const hBx = NX(handBx);
  const hBy = NY(handBy);
  const hipNA = NX(hipA);
  const hipNB = NX(hipB);
  const hipYN = NY(hipY);
  const fAx = NX(footAx);
  const fAy = NY(footAy);
  const fBx = NX(footBx);
  const fBy = NY(footBy);

  // 1) far arm
  drawArmBig(c, shAxN, shAyN, hAx, hAy, pal, true);
  // 2) legs (far then near)
  drawLegBig(c, hipNA, hipYN, fAx, fAy, fx, pal, true);
  drawLegBig(c, hipNB, hipYN, fBx, fBy, fx, pal, false);
  // 3) torso (before shorts so shorts overlap the shirt hem)
  drawTorsoBig(c, pal, x0N, topN, twN, torsoH, {
    fx,
    fy,
    side,
    twNum: pal.number,
  });
  // 4) shorts
  drawShortsBig(c, txN, twN, Math.round(NY(27 + bodyBob)), pal, fx, side);
  // 5) near arm (drawn over torso)
  drawArmBig(c, shBxN, shAyN, hBx, hBy, pal, false);
  // 6) head
  const headX = tx + Math.round(fx * 0.7);
  const headY = 13 + bodyBob + (anim === 'stun' ? 1 : 0);
  let hfx = fx;
  let hfy = fy;
  if (skillFrame >= 0 && ((skillMove === 1 && skillPh === 1) || (skillMove === 5 && skillPh === 0))) {
    hfx = -fx;
    hfy = -fy;
  }
  // tiny boot shadow / contact pixels are baked into the boots themselves
  drawHeadBig(c, NX(headX), NY(headY), hfx, hfy, pal, { mouthOpen });
}

/** Horizontal slide / dive art at native 60x40 (feet-first facing right; mirrored for left). */
function drawHorizontalBig(c, pal, kind, frame) {
  const isDive = kind === 'dive';
  const b = frame === 1 ? 1 : 0;
  // helper for outlines-heavy horizontal limbs
  const hLimb = (x0, y0, x1, y1, col, w = 4) => limbBig(c, x0, y0, x1, y1, col, w);

  if (!isDive) {
    // ---- Slide tackle: feet first toward the right, torso/head trailing left ----
    // trailing arm braced on the ground
    hLimb(21, 25, 10, 31 - b, pal.kit.primary, 4);
    px(c, 9, 32 - b, pal.skin[1]);
    px(c, 8, 32 - b, pal.skin[2]);
    // legs extended right: thigh skin, long socks with band, boots
    hLimb(38, 27 - b, 44, 26 - b, pal.skin[1], 4);
    hLimb(44, 26 - b, 53, 24 - b, pal.kit.socks, 4);
    rect(c, 45, 25 - b, 2, 4, pal.kit.sockBand);
    drawBootBig(c, 55, 24 - b, pal, 1, false);
    hLimb(38, 32, 43, 34, pal.skin[2], 4);
    hLimb(43, 34, 53, 35, shade(pal.kit.socks, -0.16), 4);
    rect(c, 44, 33, 2, 4, pal.kit.sockBand);
    drawBootBig(c, 55, 35, pal, 1, true);
    // shorts / hips
    rect(c, 31, 24, 14, 12, OUTLINE);
    rect(c, 32, 25, 12, 10, pal.kit.shorts);
    rect(c, 33, 25, 10, 1, shade(pal.kit.shorts, 0.24));
    rect(c, 33, 34, 10, 1, pal.kit.shortsDark);
    rect(c, 40, 26, 2, 8, pal.kit.secondary);
    rect(c, 34, 26, 2, 8, pal.kit.secondary);
    // torso leaning back
    rect(c, 16, 19, 17, 14, OUTLINE);
    rect(c, 17, 20, 15, 12, pal.kit.primary);
    rect(c, 18, 20, 13, 1, pal.kit.primaryLight);
    rect(c, 18, 31, 13, 1, pal.kit.primaryDark);
    rect(c, 17, 24, 15, 2, pal.kit.secondary); // chest band
    rect(c, 18, 20, 15, 1, pal.kit.secondary); // collar
    drawTinyNumber(c, pal.number, 25, 24, pal.kit.secondary);
    // near arm braced back
    hLimb(19, 25, 12, 31, pal.kit.primary, 4);
    px(c, 11, 32, pal.skin[1]);
    px(c, 10, 32, pal.skin[1]);
    // head
    drawHeadBig(c, 14, 16, 0.7, 0.7, pal, { mouthOpen: false });
  } else {
    // ---- Goalkeeper dive: arms stretched right with big gloves, legs trailing left ----
    hLimb(19, 27, 9, 32 + b, pal.skin[2], 4);
    hLimb(9, 32 + b, 5, 34 + b, shade(pal.kit.socks, -0.16), 4);
    rect(c, 8, 31 + b, 2, 4, pal.kit.sockBand);
    drawBootBig(c, 4, 35 + b, pal, -1, true);
    hLimb(19, 31, 13, 35 + b, pal.kit.socks, 4);
    rect(c, 14, 33 + b, 2, 4, pal.kit.sockBand);
    drawBootBig(c, 9, 36 + b, pal, -1, false);
    // shorts
    rect(c, 16, 24, 14, 12, OUTLINE);
    rect(c, 17, 25, 12, 10, pal.kit.shorts);
    rect(c, 18, 25, 10, 1, shade(pal.kit.shorts, 0.24));
    rect(c, 18, 34, 10, 1, pal.kit.shortsDark);
    rect(c, 25, 26, 2, 8, pal.kit.secondary);
    // torso
    rect(c, 28, 21, 17, 14, OUTLINE);
    rect(c, 29, 22, 15, 12, pal.kit.primary);
    rect(c, 30, 22, 13, 1, pal.kit.primaryLight);
    rect(c, 30, 33, 13, 1, pal.kit.primaryDark);
    // GK zig-zag + number
    rect(c, 33, 26, 2, 4, pal.kit.secondary);
    rect(c, 37, 28, 2, 4, pal.kit.secondary);
    px(c, 39, 24, pal.kit.secondary);
    drawTinyNumber(c, pal.number, 37, 24, pal.kit.secondary);
    // arms reaching right with big white gloves
    hLimb(43, 24, 52, 20 - b, pal.kit.primary, 4);
    hLimb(43, 30, 53, 30 + b, pal.kit.primaryDark, 4);
    for (const [gx, gy] of [[54, 20 - b], [55, 30 + b]]) {
      rect(c, gx - 3, gy - 3, 7, 7, OUTLINE);
      rect(c, gx - 2, gy - 2, 5, 5, '#fff8ee');
      rect(c, gx - 1, gy - 2, 3, 2, '#ffe9c4');
      px(c, gx + 1, gy + 1, pal.kit.accent);
    }
    // head
    drawHeadBig(c, 43, 18, 0.9, 0.4, pal, { mouthOpen: true });
  }
}

// -------------------------------------------------------------------- crowd
function drawCrowdMember(c, spec, frame) {
  // 18x30 canvas; baseline ~28; barrier covers the lower legs.
  const bob = frame === 3 ? -1 : 0;
  const skin = spec.skin;
  const skinD = shade(skin, -0.28);
  const shirt = spec.shirt;
  const shirtD = shade(shirt, -0.3);
  const shirtL = shade(shirt, 0.28);
  const pants = spec.pants;
  const hair = spec.hair;
  const cx = 9;
  const fy = 28;
  // legs
  rect(c, cx - 3, 21 + bob, 3, 7, OUTLINE);
  rect(c, cx + 0, 21 + bob, 3, 7, OUTLINE);
  rect(c, cx - 2, 22 + bob, 1, 6, pants);
  rect(c, cx + 1, 22 + bob, 1, 6, shade(pants, 0.2));
  // torso
  const torsoY = 13 + bob;
  block(c, cx - 4, torsoY, 8, 9, shirt, OUTLINE, shirtL, shirtD);
  if (spec.stripes) {
    rect(c, cx - 3, torsoY + 1, 1, 7, spec.accent);
    rect(c, cx + 2, torsoY + 1, 1, 7, spec.accent);
  } else if (spec.scarf) {
    rect(c, cx - 3, torsoY + 1, 6, 1, spec.accent);
  }
  // arms
  let handLy;
  let handLx;
  let handRy;
  let handRx;
  if (frame === 0) {
    handLx = cx - 6;
    handLy = torsoY + 6;
    handRx = cx + 6;
    handRy = torsoY + 6;
  } else if (frame === 1) {
    handLx = cx - 4;
    handLy = torsoY + 3;
    handRx = cx + 4;
    handRy = torsoY + 3;
  } else if (frame === 2) {
    handLx = cx - 6;
    handLy = torsoY - 6;
    handRx = cx + 6;
    handRy = torsoY - 6;
  } else {
    handLx = cx - 5;
    handLy = torsoY - 8;
    handRx = cx + 5;
    handRy = torsoY - 8;
  }
  strokeLimb(c, cx - 4, torsoY + 2, handLx, handLy, skin, OUTLINE);
  strokeLimb(c, cx + 4, torsoY + 2, handRx, handRy, skin, OUTLINE);
  px(c, handLx, handLy, skin);
  px(c, handRx, handRy, skin);
  // head
  const hy = 8 + bob;
  pixelCircle(c, cx, hy, 4.1, skin, OUTLINE);
  // hair / cap
  if (spec.accessory === 1) {
    // cap
    for (let dx = -4; dx <= 4; dx++) {
      const yy = hy - 4 + (Math.abs(dx) === 4 ? 1 : 0);
      px(c, cx + dx, yy, spec.accent);
      px(c, cx + dx, yy + 1, dx >= 0 ? shade(spec.accent, -0.2) : spec.accent);
      if (dx >= 0) px(c, cx + dx + 1, yy + 1, OUTLINE);
    }
  } else {
    for (let dx = -4; dx <= 4; dx++) {
      const top = hy - 4 + (Math.abs(dx) >= 4 ? 1 : Math.abs(dx) === 3 ? 0 : 0);
      px(c, cx + dx, top, hair);
      if (Math.abs(dx) <= 2) px(c, cx + dx, top + 1, hair);
      if (Math.abs(dx) === 4) px(c, cx + dx, top + 1, hair);
    }
    px(c, cx - 1, hy - 4, shade(hair, 0.28));
  }
  // face
  px(c, cx - 2, hy, OUTLINE);
  px(c, cx + 2, hy, OUTLINE);
  if (spec.accessory === 2) {
    // glasses
    px(c, cx - 3, hy, OUTLINE);
    px(c, cx + 3, hy, OUTLINE);
    px(c, cx, hy, OUTLINE);
  }
  if (frame >= 2) {
    // cheering open mouth
    px(c, cx - 1, hy + 2, OUTLINE);
    px(c, cx, hy + 2, OUTLINE);
  } else {
    px(c, cx, hy + 2, skinD);
  }
  void fy;
}

// --------------------------------------------------------------------- ball
function drawBallFrame(c, frame) {
  // Small 10x10 street ball (drawn at 2x on the 1280x720 backing store).
  // Procedural panel pattern rotates with the ball's roll.
  const cx = 4.5;
  const cy = 4.5;
  const r = 4.15;
  const ang = (frame / 8) * Math.PI * 2;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 10; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d > r + 0.95) continue;
      if (d > r + 0.05) {
        px(c, x, y, OUTLINE);
        continue;
      }
      // rotate into pattern space
      const rx = dx * ca - dy * sa;
      const ry = dx * sa + dy * ca;
      const rr = Math.hypot(rx, ry);
      let col = '#fff4de';
      // shading lower-right / highlight upper-left
      if (dx + dy > 2.9) col = '#d5c4a8';
      else if (dx + dy < -3.4) col = '#ffffff';
      // centre pentagon patch
      if (rr < 1.5) col = '#1a2146';
      else {
        const sector = Math.atan2(ry, rx);
        const k = Math.floor((sector + Math.PI) / ((Math.PI * 2) / 5) + 0.5) % 5;
        if (rr > 2.75 && k % 2 === 0) col = '#1a2146';
      }
      px(c, x, y, col);
    }
  }
}

// ---------------------------------------------------------- markers & arrows
function drawMarker(c, w, h, color, dir) {
  // dir: 'down' (controlled player) or 'left' / 'right' (edge arrows)
  const light = shade(color, 0.45);
  const dark = shade(color, -0.25);
  if (dir === 'down') {
    // 9x8 downward arrow
    rect(c, 1, 0, 7, 1, OUTLINE);
    for (let row = 0; row < 6; row++) {
      const inset = row;
      const ww = 9 - row * 2;
      if (ww <= 0) break;
      rect(c, inset - 1, row + 1, ww + 2, 1, OUTLINE);
      if (ww > 2) rect(c, inset, row + 1, ww, 1, row === 0 ? light : color);
    }
    px(c, 4, 7, OUTLINE);
    px(c, 3, 2, light);
    void w;
    void h;
    void dark;
  } else {
    // 8x9 horizontal edge arrow
    rect(c, 1, 2, 1, 5, OUTLINE);
    for (let row = 0; row < 9; row++) {
      const dist = Math.abs(row - 4);
      const col = dir === 'right' ? 0 : 7;
      const len = 8 - dist * 1.4;
      if (dir === 'right') {
        rect(c, 1, row, Math.max(1, len + 1), 1, OUTLINE);
        rect(c, 1, row, Math.max(0, len - 1), 1, row === 4 ? light : color);
      } else {
        rect(c, 8 - (len + 1), row, Math.max(1, len + 1), 1, OUTLINE);
        rect(c, 8 - (len - 1), row, Math.max(0, len - 1), 1, row === 4 ? light : color);
      }
      void col;
    }
  }
}

function drawStar(c) {
  // 7x7 yellow star with outline
  const rows = ['...#...', '..###..', '#######', '.#####.', '..###..', '.##.##.', '.#...#.'];
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      if (rows[y][x] === '#') px(c, x, y, y <= 2 ? '#fff3a8' : '#ffd23f');
    }
  }
  // outline
  const inside = (x, y) => x >= 0 && y >= 0 && x < 7 && y < 7 && rows[y][x] === '#';
  for (let y = -1; y <= 7; y++) {
    for (let x = -1; x <= 7; x++) {
      if (!inside(x, y) && (inside(x - 1, y) || inside(x + 1, y) || inside(x, y - 1) || inside(x, y + 1))) {
        px(c, x + 1, y + 1, OUTLINE);
      }
    }
  }
}

// ------------------------------------------------------------------ pixel font
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00000', '00100'],
  ',': ['00000', '00000', '00000', '00000', '00000', '00100', '01000'],
  "'": ['00100', '00100', '00000', '00000', '00000', '00000', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ':': ['00000', '00100', '00000', '00000', '00000', '00100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/** Draw outlined pixel text; (x,y) is the top-left in logical pixels. */
export function drawPixelText(c, text, x, y, color, scale = 1, outline = OUTLINE) {
  const str = String(text).toUpperCase();
  const s = Math.max(1, Math.round(scale));
  if (outline) {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        if (ox === 0 && oy === 0) continue;
        drawRawText(c, str, Math.round(x + ox * s), Math.round(y + oy * s), outline, s);
      }
    }
  }
  drawRawText(c, str, Math.round(x), Math.round(y), color, s);
  return measurePixelText(str, s);
}

function drawRawText(c, str, x, y, color, s) {
  c.fillStyle = color;
  let cx = x;
  for (const ch of str) {
    const g = FONT[ch] || FONT['?'];
    for (let gy = 0; gy < 7; gy++) {
      const row = g[gy];
      for (let gx = 0; gx < 5; gx++) {
        if (row[gx] === '1') c.fillRect(cx + gx * s, y + gy * s, s, s);
      }
    }
    cx += 6 * s;
  }
}

export function measurePixelText(text, scale = 1) {
  return Math.max(0, String(text).length * 6 * scale - scale);
}

// ===========================================================================
// SpriteBank
// ===========================================================================
export class SpriteBank {
  constructor(cfg, palettes) {
    this.cfg = cfg;
    this.playerSets = palettes.map((pal) => this._buildPlayerSet(pal));
    this.crowdSets = this._buildCrowdSets();
    this.ballFrames = [];
    this._buildBall();
    this.markers = [];
    this.arrows = { left: [], right: [] };
    this._buildMarkers();
    this.star = this._buildStar();
    this.shadows = this._buildShadows();
  }

  _buildPlayerSet(pal) {
    const dirs = 8;
    const normal = {
      idle: [],
      run: [],
      kick: [],
      skill: [],
      stun: [],
      celebrate: [],
    };
    const animSpecs = [
      ['idle', 2],
      ['run', 4],
      ['kick', 3],
      ['skill', 24], // 6 freestyle moves × 4 frames (stepover/spin/flick + rainbow/elastico/hocus)
      ['stun', 1],
      ['celebrate', 2],
    ];
    // Bigger, more detailed native sprites (40x60 upright; 60x40 slide/dive).
    const W = BIG_W;
    const H = BIG_H;
    for (const [anim, count] of animSpecs) {
      for (let d = 0; d < dirs; d++) normal[anim][d] = [];
      for (let f = 0; f < count; f++) {
        for (let d = 0; d < dirs; d++) {
          const { c, x } = mkCanvas(W, H);
          drawUprightBig(x, pal, d, anim, f);
          normal[anim][d][f] = c;
        }
      }
    }
    const HW = 60;
    const HH = 40;
    const slide = { right: [], left: [] };
    const dive = { right: [], left: [] };
    for (let f = 0; f < 2; f++) {
      {
        const { c, x } = mkCanvas(HW, HH);
        drawHorizontalBig(x, pal, 'slide', f);
        slide.right[f] = c;
        const b = mkCanvas(HW, HH);
        b.x.translate(HW, 0);
        b.x.scale(-1, 1);
        b.x.drawImage(c, 0, 0);
        slide.left[f] = b.c;
      }
      {
        const { c, x } = mkCanvas(HW, HH);
        drawHorizontalBig(x, pal, 'dive', f);
        dive.right[f] = c;
        const b = mkCanvas(HW, HH);
        b.x.translate(HW, 0);
        b.x.scale(-1, 1);
        b.x.drawImage(c, 0, 0);
        dive.left[f] = b.c;
      }
    }
    return {
      normal,
      slide,
      dive,
      meta: {
        normalW: W,
        normalH: H,
        normalOx: BIG_OX,
        normalOy: BIG_OY,
        horizW: HW,
        horizH: HH,
        horizOx: 30,
        horizOy: 36,
      },
    };
  }

  _buildCrowdSets() {
    const C = this.cfg.theme.crowd;
    const rng = makeRng(4242);
    const sets = [];
    const count = 16;
    for (let i = 0; i < count; i++) {
      const spec = {
        shirt: C.shirts[i % C.shirts.length],
        pants: C.pants[Math.floor(rng() * C.pants.length)],
        skin: C.skins[Math.floor(rng() * C.skins.length)],
        hair: C.hairs[Math.floor(rng() * C.hairs.length)],
        accent: C.shirts[Math.floor(rng() * C.shirts.length)],
        stripes: rng() < 0.3,
        scarf: rng() < 0.35,
        accessory: rng() < 0.25 ? 1 : rng() < 0.2 ? 2 : 0,
      };
      const frames = [];
      for (let f = 0; f < 4; f++) {
        const { c, x } = mkCanvas(18, 30);
        drawCrowdMember(x, spec, f);
        frames.push(c);
      }
      sets.push(frames);
    }
    // Extra home/away supporters in team colours.
    for (let t = 0; t < 2; t++) {
      const team = this.cfg.theme.teams[t];
      for (let k = 0; k < 4; k++) {
        const spec = {
          shirt: team.primary,
          pants: C.pants[Math.floor(rng() * C.pants.length)],
          skin: C.skins[Math.floor(rng() * C.skins.length)],
          hair: C.hairs[Math.floor(rng() * C.hairs.length)],
          accent: team.secondary,
          stripes: k % 2 === 0,
          scarf: k % 2 === 1,
          accessory: k === 3 ? 1 : k === 2 ? 2 : 0,
        };
        const frames = [];
        for (let f = 0; f < 4; f++) {
          const { c, x } = mkCanvas(18, 30);
          drawCrowdMember(x, spec, f);
          frames.push(c);
        }
        sets.push(frames);
      }
    }
    return sets;
  }

  _buildBall() {
    for (let f = 0; f < 8; f++) {
      const { c, x } = mkCanvas(10, 10);
      drawBallFrame(x, f);
      this.ballFrames.push(c);
    }
  }

  _buildMarkers() {
    const colors = [this.cfg.theme.teams[0].primary, this.cfg.theme.teams[1].primary];
    for (const col of colors) {
      {
        const { c, x } = mkCanvas(9, 8);
        drawMarker(x, 9, 8, col, 'down');
        this.markers.push(c);
      }
      {
        const { c, x } = mkCanvas(8, 9);
        drawMarker(x, 8, 9, col, 'left');
        this.arrows.left.push(c);
      }
      {
        const { c, x } = mkCanvas(8, 9);
        drawMarker(x, 8, 9, col, 'right');
        this.arrows.right.push(c);
      }
    }
  }

  _buildStar() {
    const { c, x } = mkCanvas(9, 9);
    drawStar(x);
    return c;
  }

  _buildShadows() {
    const sizes = [10, 13, 16];
    return sizes.map((size) => {
      const { c, x } = mkCanvas(size * 2, Math.ceil(size * 0.8));
      const cx = size;
      const cy = Math.ceil(size * 0.4);
      const rows = [
        ['..####..', '.#....#.'],
      ];
      void rows;
      // pixel ellipse filled with a checker/dither of dark alpha
      for (let yy = 0; yy < c.height; yy++) {
        for (let xx = 0; xx < c.width; xx++) {
          const dx = (xx + 0.5 - cx) / size;
          const dy = (yy + 0.5 - cy) / (size * 0.38);
          const d = dx * dx + dy * dy;
          if (d <= 1) {
            const alpha = d > 0.62 ? 0.28 : 0.42;
            x.fillStyle = `rgba(8, 8, 24, ${alpha})`;
            x.fillRect(xx, yy, 1, 1);
          }
        }
      }
      return c;
    });
  }

  /**
   * Pick a pre-rendered player frame.
   * Returns { img, ox, oy } where (ox, oy) is the offset from the player's foot
   * point to the sprite's top-left.
   */
  getPlayerFrame(player, time) {
    const set = this.playerSets[player.id];
    const meta = set.meta;
    const dir = player.faceDir;
    const fx = player.faceX;
    if (player.state === 'slide' || player.state === 'dive') {
      const kind = player.state === 'slide' ? set.slide : set.dive;
      const rightFacing = player.state === 'slide' ? player.slideDirX >= 0 : player.diveDirX >= 0;
      const frames = rightFacing ? kind.right : kind.left;
      let f = 0;
      if (player.state === 'slide') f = player.slideTimer < 0.16 ? 1 : 0;
      else f = player.diveTimer < 0.17 ? 1 : 0;
      return { img: frames[f], ox: meta.horizOx, oy: meta.horizOy };
    }

    let anim;
    let frame = 0;
    if (player.emote === 'celebrate') {
      anim = 'celebrate';
      frame = Math.floor(player.emoteTime * 7) % 2;
    } else if (player.state === 'stunned') {
      anim = 'stun';
      frame = 0;
    } else if (player.skillTimer > 0 && player.skillKind >= 0) {
      anim = 'skill';
      const dur = Math.max(0.01, player.skillDuration || 0.42);
      const prog = Math.max(0, Math.min(0.999, 1 - player.skillTimer / dur));
      frame = (Math.floor(player.skillKind) % 6) * 4 + Math.min(3, Math.floor(prog * 4));
    } else if (player.kickAnimTimer > 0) {
      anim = 'kick';
      const p = 1 - player.kickAnimTimer / Math.max(0.001, player.kickAnimDuration);
      frame = p < 0.33 ? 0 : p < 0.68 ? 1 : 2;
    } else if (player.emote === 'dejected') {
      anim = 'idle';
      frame = 1;
    } else {
      const speed = player.speedLogical;
      if (speed > 18 || player.charging) {
        if (player.charging && speed <= 18) {
          anim = 'idle';
          frame = 0;
        } else {
          anim = 'run';
          frame = Math.floor(player.runPhase) % 4;
        }
      } else {
        anim = 'idle';
        frame = Math.floor(time * 1.6 + player.idx * 0.37) % 2;
      }
    }
    const img = set.normal[anim][dir][frame] || set.normal.idle[dir][0];
    return { img, ox: meta.normalOx, oy: meta.normalOy };
  }

  getCrowdFrame(variant, frame) {
    const set = this.crowdSets[variant % this.crowdSets.length];
    return set[((frame % 4) + 4) % 4];
  }

  getBallFrame(rotation) {
    const i = ((Math.floor(rotation * 2.4) % 8) + 8) % 8;
    return this.ballFrames[i];
  }

  getShadow(worldSize) {
    // worldSize logical radius bucket 0/1/2
    return this.shadows[Math.max(0, Math.min(2, worldSize))];
  }

  getMarker(team) {
    return this.markers[team] || this.markers[0];
  }

  getArrow(team, dir) {
    return dir === 'left' ? this.arrows.left[team] : this.arrows.right[team];
  }
}

export { FONT, OUTLINE, shade };
export default SpriteBank;
