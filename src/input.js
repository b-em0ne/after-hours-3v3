// ---------------------------------------------------------------------------
// input.js — keyboard state with simultaneous multi-key support and edge
// detection. Physical KeyboardEvent.code values keep both players independent
// of layout and allow every key combination to be pressed at the same time.
// ---------------------------------------------------------------------------

export const PLAYER_MAPS = [
  {
    up: 'KeyW',
    down: 'KeyS',
    left: 'KeyA',
    right: 'KeyD',
    shoot: 'KeyF',
    pass: 'KeyG',
    tackle: 'KeyH',
    skill: 'Space',
    // no sprint (removed)
  },
  {
    up: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    shoot: 'KeyK',
    pass: 'KeyL',
    tackle: 'KeyJ',
    skill: 'ControlRight',
    // no sprint (removed)
  },
];

const PREVENT_CODES = new Set([
  ...Object.values(PLAYER_MAPS[0]),
  ...Object.values(PLAYER_MAPS[1]),
  'Enter',
  'NumpadEnter',
  'Escape',
  'F3',
]);

function makeActions() {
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

export class Input {
  constructor(target = window) {
    this.held = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.actions = [makeActions(), makeActions()];
    this.onBlur = null;

    // Typing in a form field (e.g. the online room-code box) must never be
    // swallowed by the game's physical-key handler.
    this._isEditable = (e) => {
      const t = e.target;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable === true);
    };

    this._onKeyDown = (e) => {
      if (this._isEditable(e)) return;
      if (e.metaKey || e.altKey) return;
      // P2's skill key is Right Ctrl. Let browser shortcuts (Ctrl+W, Ctrl+R…)
      // through unless Right Ctrl itself is what is being held.
      if (e.ctrlKey && e.code !== 'ControlRight' && !this.held.has('ControlRight')) return;
      if (PREVENT_CODES.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.held.add(e.code);
      this.pressed.add(e.code);
    };
    this._onKeyUp = (e) => {
      if (this._isEditable(e)) return;
      if (this.held.has(e.code)) this.released.add(e.code);
      this.held.delete(e.code);
    };
    this._onBlur = () => {
      this.clear();
      if (this.onBlur) this.onBlur();
    };

    target.addEventListener('keydown', this._onKeyDown, { passive: false });
    target.addEventListener('keyup', this._onKeyUp, { passive: false });
    window.addEventListener('blur', this._onBlur);
  }

  isDown(code) {
    return this.held.has(code);
  }

  wasPressed(code) {
    return this.pressed.has(code);
  }

  wasReleased(code) {
    return this.released.has(code);
  }

  /** Any of the given codes pressed this frame. */
  anyPressed(...codes) {
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  clear() {
    this.held.clear();
    this.pressed.clear();
    this.released.clear();
  }

  /** Clear edge sets once per rendered frame (after simulation + UI). */
  endFrame() {
    this.pressed.clear();
    this.released.clear();
  }

  /**
   * Fill and return the persistent raw-actions object for team 0 (P1) or 1
   * (P2). Field names match the engine's `mergeRaw` source contract:
   * { moveX, moveY, sprintHeld, shootHeld, skillDown, tackleDown, passDown }.
   * `skillDown` is the freestyle skill button (P1 Space / P2 Right Ctrl); it
   * replaces the old jump input.
   */
  getTeamActions(team, out = this.actions[team]) {
    const map = PLAYER_MAPS[team];
    const held = this.held;
    const pressed = this.pressed;
    out.moveX = (held.has(map.right) ? 1 : 0) - (held.has(map.left) ? 1 : 0);
    out.moveY = (held.has(map.down) ? 1 : 0) - (held.has(map.up) ? 1 : 0);
    out.sprintHeld = false; // sprint removed; field kept for raw-action shape
    out.shootHeld = held.has(map.shoot);
    out.skillDown = pressed.has(map.skill);
    out.tackleDown = pressed.has(map.tackle);
    out.passDown = pressed.has(map.pass);
    return out;
  }
}

export default Input;
