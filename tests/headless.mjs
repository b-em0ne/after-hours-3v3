// ---------------------------------------------------------------------------
// tests/headless.mjs — DOM-free convenience driver around the real
// MatchEngine. It only supplies raw human inputs per tick (the same mergeRaw
// contract the browser Input module uses) and small scene helpers so tests can
// exercise the production simulation end to end.
// ---------------------------------------------------------------------------
import CONFIG from '../src/config.js';
import { MatchEngine } from '../src/engine.js';

export const DT = CONFIG.loop.fixedStep;
export const L = CONFIG.pitch.length;
export const CX = L / 2;

export function makeRaw() {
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

export class HeadlessMatch {
  /**
   * @param {{mode?: 'cpu'|'2p', difficulty?: 'easy'|'medium'|'hard', fx?: object|null, autoStart?: boolean}} opts
   */
  constructor({ mode = 'cpu', difficulty = 'medium', fx = null, autoStart = true } = {}) {
    this.cfg = CONFIG;
    this.engine = new MatchEngine(CONFIG, fx);
    this.raw = [makeRaw(), makeRaw()];
    if (autoStart) this.engine.startMatch(mode, difficulty);
  }

  /** Advance the simulation by `seconds` of fixed 120 Hz ticks. */
  step(seconds) {
    const n = Math.max(1, Math.round(seconds / DT));
    for (let i = 0; i < n; i++) {
      if (this.engine.state === 'play') {
        for (let t = 0; t < 2; t++) {
          if (this.engine.humanTeams[t]) this.engine.mergeRaw(t, this.raw[t]);
        }
      }
      this.engine.fixedUpdate(DT);
      for (const r of this.raw) {
        r.skillDown = false;
        r.tackleDown = false;
        r.passDown = false;
      }
    }
  }

  /** Advance until `pred(engine)` is true or the timeout expires. Returns pred result. */
  stepUntil(pred, maxSeconds = 5) {
    const maxTicks = Math.round(maxSeconds / DT);
    for (let i = 0; i < maxTicks; i++) {
      if (pred(this.engine)) return true;
      this.step(DT);
    }
    return !!pred(this.engine);
  }

  /** Run through the opening countdown into live play. */
  toPlay(maxSeconds = 5) {
    const ok = this.stepUntil((e) => e.state === 'play', maxSeconds);
    if (!ok) throw new Error(`match did not reach play (state=${this.engine.state})`);
    return this.engine;
  }

  clearRaw(team = null) {
    const zero = () => makeRaw();
    if (team === null) {
      this.raw[0] = zero();
      this.raw[1] = zero();
    } else {
      this.raw[team] = zero();
    }
  }

  hold(team, patch) {
    Object.assign(this.raw[team], patch);
  }

  /** Press an edge action (skill/tackle/pass) for exactly one simulation tick. */
  tap(team, key, extra = null) {
    const r = this.raw[team];
    if (extra) Object.assign(r, extra);
    r[key] = true;
    this.step(DT);
    r[key] = false;
  }

  // ------------------------------------------------------------- scene helpers
  place(idx, x, y, fx = 1, fy = 0) {
    this.engine.players[idx].reset(x, y, fx, fy);
    return this.engine.players[idx];
  }

  placeBall(x, y, z = CONFIG.pitch.ballRadius) {
    const b = this.engine.ball;
    b.reset(x, y);
    b.z = z;
    b.prevZ = z;
    return b;
  }

  /** Lock control on a specific outfield player for both teams. */
  lockControl(idx0 = 3, idx1 = 3, seconds = 5) {
    this.engine.controlled[0] = idx0;
    this.engine.controlled[1] = idx1;
    this.engine.controlLock[0] = seconds;
    this.engine.controlLock[1] = seconds;
  }

  /** Park every outfield player far from the middle (keepers stay home). */
  park(except = []) {
    const E = this.engine;
    const home = {
      0: [60, 380],
      1: [L * 0.13, 150],
      2: [L * 0.13, 610],
      3: [L * 0.19, 380],
      4: [L - 60, 380],
      5: [L - L * 0.13, 150],
      6: [L - L * 0.13, 610],
      7: [L - L * 0.19, 380],
    };
    for (let i = 0; i < 8; i++) {
      if (except.includes(i)) continue;
      const [x, y] = home[i];
      E.players[i].reset(x, y, i < 4 ? 1 : -1, 0);
    }
  }
}

export default HeadlessMatch;
