// ---------------------------------------------------------------------------
// effects.js — pooled particles (ground dust, sparks, screen-space confetti),
// world-anchored pop-up words ("COOL!", "GREAT!", ...) and screen shake.
// Everything is allocated once; no per-frame allocations in the hot path.
// ---------------------------------------------------------------------------

export class Effects {
  constructor(cfg) {
    this.cfg = cfg;
    const max = cfg.fx.maxParticles;
    this.max = max;
    this.pool = new Array(max);
    for (let i = 0; i < max; i++) {
      this.pool[i] = {
        active: false,
        type: 0, // 0 dust (world x,y ground), 1 spark (world x,y,z), 2 confetti (logical screen)
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 1,
        colorIdx: 0,
        rot: 0,
        vr: 0,
        gravity: 0,
        drag: 0,
        alpha: 1,
      };
    }
    this.cursor = 0;
    this.activeCount = 0;
    this.rngState = 0x1a2b3c4d;

    const maxPopups = cfg.fx.maxPopups;
    this.maxPopups = maxPopups;
    this.popups = new Array(maxPopups);
    for (let i = 0; i < maxPopups; i++) {
      this.popups[i] = {
        active: false,
        text: '',
        x: 0,
        y: 0,
        z: 0,
        life: 0,
        maxLife: 1,
        colorIdx: 0,
        rise: 0,
      };
    }
    this.popupCursor = 0;

    this.shakeTime = 0;
    this.shakeDuration = 1;
    this.shakeMag = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  random() {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  range(a, b) {
    return a + (b - a) * this.random();
  }

  clear() {
    for (let i = 0; i < this.max; i++) this.pool[i].active = false;
    this.activeCount = 0;
    this.cursor = 0;
    for (let i = 0; i < this.maxPopups; i++) this.popups[i].active = false;
    this.popupCursor = 0;
    this.shakeTime = 0;
    this.shakeMag = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  spawn(type, x, y, z, vx, vy, vz, life, size, colorIdx, gravity, drag, rot, vr, alpha) {
    let slot = null;
    for (let k = 0; k < this.max; k++) {
      const idx = (this.cursor + k) % this.max;
      if (!this.pool[idx].active) {
        slot = this.pool[idx];
        this.cursor = (idx + 1) % this.max;
        this.activeCount++;
        break;
      }
    }
    if (!slot) {
      slot = this.pool[this.cursor];
      this.cursor = (this.cursor + 1) % this.max;
    }
    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.life = life;
    slot.maxLife = life;
    slot.size = size;
    slot.colorIdx = colorIdx;
    slot.gravity = gravity;
    slot.drag = drag;
    slot.rot = rot;
    slot.vr = vr;
    slot.alpha = alpha;
  }

  /** Puff of asphalt dust at a world ground position. */
  dust(x, y, count, dirX = 0, power = 1) {
    const D = this.cfg.fx.dust;
    const c = Math.max(1, Math.round(count));
    for (let i = 0; i < c; i++) {
      const side = this.random() < 0.5 ? -1 : 1;
      const vx = this.range(D.speedMin, D.speedMax) * side * (0.5 + 0.5 * power) + dirX * this.range(10, 40) * power;
      const vy = this.range(D.speedMin, D.speedMax) * 0.55 * (this.random() * 2 - 1) + dirX * 0;
      const vz = this.range(D.upMin, D.upMax) * (0.6 + 0.5 * power);
      const life = this.range(D.lifeMin, D.lifeMax);
      const size = this.range(D.sizeMin, D.sizeMax) * (0.85 + 0.2 * power);
      this.spawn(0, x + this.range(-6, 6), y + this.range(-8, 8), 0, vx, vy, vz, life, size, 0, D.gravity, D.drag, 0, 0, 0.85);
    }
  }

  /** Bright pixel sparks at a world position. */
  sparks(x, y, z, count, dirX = 0, power = 1) {
    const S = this.cfg.fx.sparks;
    const c = Math.max(1, Math.round(count));
    for (let i = 0; i < c; i++) {
      const a = this.range(0, Math.PI * 2);
      const sp = this.range(S.speedMin, S.speedMax) * power;
      const life = this.range(S.lifeMin, S.lifeMax);
      const size = this.range(S.sizeMin, S.sizeMax);
      this.spawn(
        1,
        x,
        y,
        z,
        Math.cos(a) * sp + dirX * 35 * power,
        Math.sin(a) * sp * 0.55,
        this.range(30, 110) * power,
        life,
        size,
        0,
        S.gravity,
        S.drag,
        a,
        this.range(-10, 10),
        1,
      );
    }
  }

  /** Confetti rain in logical screen space (drawn in front of the scene). */
  confetti() {
    const C = this.cfg.fx.confetti;
    const W = this.cfg.view.logicalW;
    const nColors = this.cfg.fx.confettiColors.length;
    for (let i = 0; i < C.count; i++) {
      const x = this.range(10, W - 10);
      const y = this.range(-24, 40);
      const life = this.range(C.lifeMin, C.lifeMax);
      const size = this.range(C.sizeMin, C.sizeMax);
      this.spawn(
        2,
        x,
        y,
        0,
        this.range(C.speedXMin, C.speedXMax),
        this.range(C.speedYMin, C.speedYMax),
        0,
        life,
        size,
        Math.floor(this.random() * nColors) % nColors,
        C.gravity,
        C.drag,
        this.range(0, Math.PI * 2),
        this.range(-9, 9),
        1,
      );
    }
  }

  /** World-anchored pop-up word. colorIdx: 0 gold, 1 cyan, 2 pink, 3 white, 4 orange. */
  popup(text, x, y, z, colorIdx = 0) {
    let slot = null;
    for (let k = 0; k < this.maxPopups; k++) {
      const idx = (this.popupCursor + k) % this.maxPopups;
      if (!this.popups[idx].active) {
        slot = this.popups[idx];
        this.popupCursor = (idx + 1) % this.maxPopups;
        break;
      }
    }
    if (!slot) {
      slot = this.popups[this.popupCursor];
      this.popupCursor = (this.popupCursor + 1) % this.maxPopups;
    }
    slot.active = true;
    slot.text = text;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.life = this.cfg.fx.popupDuration;
    slot.maxLife = this.cfg.fx.popupDuration;
    slot.colorIdx = colorIdx;
    slot.rise = 0;
  }

  shake(magnitude, duration) {
    const remaining = this.shakeDuration > 0 ? this.shakeMag * (this.shakeTime / this.shakeDuration) : 0;
    if (magnitude >= remaining) {
      this.shakeMag = magnitude;
      this.shakeTime = duration;
      this.shakeDuration = duration;
    }
  }

  update(dt) {
    const cfg = this.cfg;
    const logicalH = cfg.view.logicalH;
    const farY = cfg.projection.farY;
    const nearY = cfg.projection.nearY;
    for (let i = 0; i < this.max; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.activeCount--;
        continue;
      }
      if (p.type === 2) {
        // screen-space confetti
        p.vy += p.gravity * dt;
        p.vx *= Math.exp(-p.drag * dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        if (p.y > logicalH - 4) {
          p.y = logicalH - 4;
          p.vy = 0;
          p.vx *= 0.8;
          p.vr *= 0.8;
        }
        continue;
      }
      // world-space dust/sparks
      p.vz += p.gravity * dt;
      if (p.drag > 0) {
        const d = Math.exp(-p.drag * dt);
        p.vx *= d;
        p.vy *= d;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.z < 0) {
        p.z = 0;
        p.vz = 0;
        p.vx *= 0.8;
        p.vy *= 0.8;
      }
      p.rot += p.vr * dt;
    }
    // popups
    for (let i = 0; i < this.maxPopups; i++) {
      const p = this.popups[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.rise += (cfg.fx.popupRise / cfg.fx.popupDuration) * dt;
    }
    // shake
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const k = this.shakeDuration > 0 ? this.shakeTime / this.shakeDuration : 0;
      const mag = this.shakeMag * k * k;
      this.shakeX = Math.round((this.random() * 2 - 1) * mag);
      this.shakeY = Math.round((this.random() * 2 - 1) * mag * 0.66);
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
    void farY;
    void nearY;
  }
}

export default Effects;
