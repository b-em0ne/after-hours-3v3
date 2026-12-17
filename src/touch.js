// ---------------------------------------------------------------------------
// touch.js — mobile touch gamepad (Pointer Events, touch + mouse):
//   • Left side: floating analog joystick inside a touch zone. Touching
//     anywhere in the zone places the base under the thumb; drag to move /
//     aim (8-way, normalized, with a deadzone).
//   • Right side: SHOOT (hold to charge, release to strike), PASS/SWITCH,
//     SKILL (tricks & combos), TACKLE (slide) and a SPRINT toggle.
// It produces the same action shape the keyboard Input feeds to the engine's
// mergeRaw() contract, and drives Player 1 (config.touch.team).
// ---------------------------------------------------------------------------

import CONFIG from './config.js';

function clampN(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function makeTouchActions() {
  return {
    moveX: 0,
    moveY: 0,
    sprintHeld: false,
    shootHeld: false,
    skillDown: false,
    tackleDown: false,
    passDown: false,
  };
}

export class TouchControls {
  constructor(doc = document) {
    this.cfg = CONFIG.touch;
    this.team = this.cfg.team || 0;
    this.root = doc.getElementById('touch-controls');
    this.zone = doc.getElementById('joy-zone');
    this.base = doc.getElementById('joy-base');
    this.knob = doc.getElementById('joy-knob');
    this.buttons = Array.from(doc.querySelectorAll('[data-touch]'));

    this.enabled = false;

    // Joystick state
    this.joyActive = false;
    this.joyId = null;
    this.joyScale = 1;
    this.joyStartX = 0;
    this.joyStartY = 0;
    this.moveX = 0;
    this.moveY = 0;

    // Button state
    this.shootHeld = false;
    this.sprintOn = false;
    this.edges = { skillDown: false, tackleDown: false, passDown: false };
    this.holders = new Map(); // action -> Set(pointerId)
    this.actions = makeTouchActions();

    if (this.zone && this.root) this._bind();
    if (this.root) this.root.classList.remove('active');
  }

  _bind() {
    this.zone.addEventListener('pointerdown', (e) => this._joyDown(e));
    this.zone.addEventListener('pointermove', (e) => this._joyMove(e));
    this.zone.addEventListener('pointerup', (e) => this._joyUp(e));
    this.zone.addEventListener('pointercancel', (e) => this._joyUp(e));
    this.zone.addEventListener('lostpointercapture', (e) => this._joyUp(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    for (const btn of this.buttons) {
      const action = btn.dataset.touch;
      btn.addEventListener('pointerdown', (e) => this._btnDown(e, btn, action));
      btn.addEventListener('pointerup', (e) => this._btnUp(e, btn, action));
      btn.addEventListener('pointercancel', (e) => this._btnUp(e, btn, action));
      btn.addEventListener('lostpointercapture', (e) => this._btnUp(e, btn, action));
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    this._setBaseRest();
    this._refreshSprintBtn();
  }

  // ------------------------------------------------------------------ state
  setEnabled(on) {
    on = !!on;
    if (this.enabled === on) return;
    this.enabled = on;
    if (this.root) this.root.classList.toggle('active', on);
    if (!on) this.reset();
  }

  reset() {
    if (this.joyActive && this.joyId !== null) {
      try {
        if (this.zone.hasPointerCapture && this.zone.hasPointerCapture(this.joyId)) {
          this.zone.releasePointerCapture(this.joyId);
        }
      } catch {
        /* ignore */
      }
    }
    this.joyActive = false;
    this.joyId = null;
    this.moveX = 0;
    this.moveY = 0;
    if (this.zone) this.zone.classList.remove('active');
    this._setKnob(0, 0);
    this._setBaseRest();
    this.shootHeld = false;
    this.sprintOn = false;
    this.edges.skillDown = false;
    this.edges.tackleDown = false;
    this.edges.passDown = false;
    this.holders.clear();
    for (const b of this.buttons) b.classList.remove('pressed');
    this._refreshSprintBtn();
  }

  /** Fill the persistent raw-action object consumed by Game._frame. */
  getTeamActions(out = this.actions) {
    const on = this.enabled;
    out.moveX = on && this.joyActive ? this.moveX : 0;
    out.moveY = on && this.joyActive ? this.moveY : 0;
    out.sprintHeld = on && this.sprintOn;
    out.shootHeld = on && this.shootHeld;
    out.skillDown = on && this.edges.skillDown;
    out.tackleDown = on && this.edges.tackleDown;
    out.passDown = on && this.edges.passDown;
    return out;
  }

  /** Clear latched one-shot edges after a rendered frame. */
  endFrame() {
    this.edges.skillDown = false;
    this.edges.tackleDown = false;
    this.edges.passDown = false;
  }

  // --------------------------------------------------------------- joystick
  _setBaseRest() {
    if (!this.base) return;
    this.base.style.left = `${this.cfg.baseRestX}px`;
    this.base.style.top = `${this.cfg.baseRestY}px`;
  }

  _setKnob(x, y) {
    if (this.knob) this.knob.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  _joyDown(e) {
    if (!this.enabled || this.joyActive) return;
    e.preventDefault();
    const r = this.zone.getBoundingClientRect();
    const scale = r.width / this.cfg.zoneW || 1;
    const lx = (e.clientX - r.left) / scale;
    const ly = (e.clientY - r.top) / scale;
    const half = this.cfg.baseSize / 2;
    // Floating base: center it under the thumb, clamped inside the zone.
    const cx = clampN(lx, half + 4, this.cfg.zoneW - half - 4);
    const cy = clampN(ly, half + 4, this.cfg.zoneH - half - 4);
    this.joyActive = true;
    this.joyId = e.pointerId;
    this.joyScale = scale;
    this.joyStartX = e.clientX;
    this.joyStartY = e.clientY;
    this.base.style.left = `${(cx - half).toFixed(1)}px`;
    this.base.style.top = `${(cy - half).toFixed(1)}px`;
    this.zone.classList.add('active');
    this._setKnob(0, 0);
    this.moveX = 0;
    this.moveY = 0;
    try {
      this.zone.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  _joyMove(e) {
    if (!this.joyActive || e.pointerId !== this.joyId) return;
    e.preventDefault();
    const dx = (e.clientX - this.joyStartX) / this.joyScale;
    const dy = (e.clientY - this.joyStartY) / this.joyScale;
    const len = Math.hypot(dx, dy);
    const maxR = this.cfg.stickRadius;
    const k = len > maxR ? maxR / len : 1;
    this._setKnob(dx * k, dy * k);
    const m = len / maxR;
    if (len < 0.001 || m < this.cfg.deadzone) {
      this.moveX = 0;
      this.moveY = 0;
      return;
    }
    const mag = Math.min(1, (m - this.cfg.deadzone) / (1 - this.cfg.deadzone));
    this.moveX = (dx / len) * mag;
    this.moveY = (dy / len) * mag;
  }

  _joyUp(e) {
    if (!this.joyActive || e.pointerId !== this.joyId) return;
    const id = this.joyId;
    this.joyActive = false;
    this.joyId = null;
    this.moveX = 0;
    this.moveY = 0;
    this._setKnob(0, 0);
    this.zone.classList.remove('active');
    this._setBaseRest();
    try {
      if (this.zone.hasPointerCapture && this.zone.hasPointerCapture(id)) this.zone.releasePointerCapture(id);
    } catch {
      /* ignore */
    }
  }

  // ---------------------------------------------------------------- buttons
  _btnDown(e, btn, action) {
    if (!this.enabled) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    let set = this.holders.get(action);
    if (!set) {
      set = new Set();
      this.holders.set(action, set);
    }
    const first = set.size === 0;
    set.add(e.pointerId);
    btn.classList.add('pressed');
    if (action === 'shoot') {
      this.shootHeld = true;
    } else if (action === 'sprint') {
      // Toggle sprint on each fresh press so the thumb is free for other buttons.
      if (first) {
        this.sprintOn = !this.sprintOn;
        this._refreshSprintBtn();
      }
    } else if (action === 'pass' || action === 'tackle' || action === 'skill') {
      if (first) this.edges[`${action}Down`] = true;
    }
  }

  _btnUp(e, btn, action) {
    const set = this.holders.get(action);
    if (!set || !set.has(e.pointerId)) return;
    set.delete(e.pointerId);
    if (set.size === 0) {
      btn.classList.remove('pressed');
      if (action === 'shoot') this.shootHeld = false;
    }
    try {
      if (btn.hasPointerCapture && btn.hasPointerCapture(e.pointerId)) btn.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  _refreshSprintBtn() {
    for (const b of this.buttons) {
      if (b.dataset.touch !== 'sprint') continue;
      b.setAttribute('aria-pressed', this.sprintOn ? 'true' : 'false');
      b.classList.toggle('on', this.sprintOn);
    }
  }
}

export default TouchControls;
