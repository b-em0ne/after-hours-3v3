// ---------------------------------------------------------------------------
// math.js — pure helpers shared by simulation, AI, sprites and renderer.
// Includes the 3D-world -> 2D-screen projection for the elevated side camera.
// ---------------------------------------------------------------------------

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function approach(current, target, maxDelta) {
  if (current < target) return Math.min(current + maxDelta, target);
  if (current > target) return Math.max(current - maxDelta, target);
  return target;
}

export function sign(v) {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

export function len2(x, y) {
  return Math.sqrt(x * x + y * y);
}

/** Normalize a 2D vector; returns false if it was degenerate. */
export function normalize2(out, x, y) {
  const len = Math.sqrt(x * x + y * y);
  if (len < 1e-6) {
    out.x = 0;
    out.y = 0;
    return false;
  }
  out.x = x / len;
  out.y = y / len;
  return true;
}

/** Convert an x-speed (world-x units/s) and screen direction into world velocity. */
export function worldVel(dirX, dirY, speedX, out) {
  out.vx = dirX * speedX;
  out.vy = dirY * speedX * CFG_DEPTH_FACTOR;
  return out;
}

// Set by initMath() so math helpers stay free of import cycles.
let CFG_DEPTH_FACTOR = 0.625 / (220 / 760);
export function initMath(cfg) {
  CFG_DEPTH_FACTOR = cfg.projection.depthFactor;
}
export function depthFactor() {
  return CFG_DEPTH_FACTOR;
}

/**
 * Project a world position to logical 640x360 pixels. `cam` is the world x at
 * the screen's left edge. Returns rounded logical pixels for crisp pixel art.
 */
export function projectX(cfg, worldX, camX) {
  return Math.round((worldX - camX) * cfg.projection.scaleX);
}

export function projectGroundY(cfg, worldY) {
  return Math.round(cfg.projection.farY + worldY * cfg.projection.scaleY);
}

export function projectLift(cfg, worldZ) {
  return worldZ * cfg.projection.heightScale;
}

/** Screen-space (logical px) horizontal offset from world dx,dy without rounding. */
export function screenDeltaX(cfg, dxWorld) {
  return dxWorld * cfg.projection.scaleX;
}
export function screenDeltaY(cfg, dyWorld) {
  return dyWorld * cfg.projection.scaleY;
}

/** Logical-pixel ground distance between two world positions (x,y). */
export function groundDistScreen(cfg, ax, ay, bx, by) {
  const dx = (ax - bx) * cfg.projection.scaleX;
  const dy = (ay - by) * cfg.projection.scaleY;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Direction from one world position to another in screen-normalized space.
 * Returns [dirX, dirY] (unit in projected screen space).
 */
export function dirToScreen(cfg, fromX, fromY, toX, toY, out) {
  const dx = (toX - fromX) * cfg.projection.scaleX;
  const dy = (toY - fromY) * cfg.projection.scaleY;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1e-6) {
    out.x = 1;
    out.y = 0;
    return 0;
  }
  out.x = dx / d;
  out.y = dy / d;
  return d;
}

/** Rotate a screen-space direction by angle (radians) into out. */
export function rotateDir(dx, dy, angle, out) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out.x = dx * c - dy * s;
  out.y = dx * s + dy * c;
  return out;
}

// Eight compass facings for sprites, ordered: S, SW, W, NW, N, NE, E, SE.
export const DIR_VECTORS = [
  [0, 1],
  [-0.7071, 0.7071],
  [-1, 0],
  [-0.7071, -0.7071],
  [0, -1],
  [0.7071, -0.7071],
  [1, 0],
  [0.7071, 0.7071],
];

/** Map a screen-space direction to one of 8 sprite facing indices. */
export function dirIndexFromXY(dx, dy) {
  // atan2 with 0 = east, positive = south (down on screen)
  let a = Math.atan2(dy, dx); // -pi..pi, east=0, south=+pi/2
  // Index order: 0=S(90deg),1=SW(135),2=W(180),3=NW(-135),4=N(-90),5=NE(-45),6=E(0),7=SE(45)
  let i = Math.round((a - Math.PI / 2) / (Math.PI / 4));
  i = ((i % 8) + 8) % 8;
  return i;
}

export function dirVector(index) {
  return DIR_VECTORS[((index % 8) + 8) % 8];
}

/** Deterministic RNG for repeatable sprite generation. */
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Critically-damped-ish spring step for the camera. */
export function springStep(pos, vel, target, stiffness, damping, dt) {
  const a = (target - pos) * stiffness - vel * damping;
  const v = vel + a * dt;
  return [pos + v * dt, v];
}
