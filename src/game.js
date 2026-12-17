// ---------------------------------------------------------------------------
// game.js — browser wrapper around the pure MatchEngine: fixed 120 Hz
// simulation with render interpolation, keyboard + touch input merging,
// online 1v1 glue (host runs the sim + sends snapshots; guest streams inputs
// and renders interpolated snapshots), pause/menu/end flow, the 640x360 pixel
// renderer and UI update. No gameplay rules live here; they all belong to
// engine.js and its modules.
// ---------------------------------------------------------------------------

import CONFIG from './config.js';
import { Input } from './input.js';
import { TouchControls, makeTouchActions } from './touch.js';
import { Effects } from './effects.js';
import { MatchEngine } from './engine.js';
import { Renderer } from './render.js';
import {
  OnlineSession,
  makeRawActions,
  buildSnapshot,
  applySnapshot,
  prepareGuestEngine,
  tapFx,
  replayFx,
} from './net.js';

export class Game {
  constructor(canvas) {
    this.cfg = CONFIG;
    this.input = new Input();
    this.touch = new TouchControls();
    this._touchScratch = makeTouchActions();
    this.fx = new Effects(CONFIG);
    this.fxTap = tapFx(this.fx); // queues host FX descriptors for snapshots
    this.engine = new MatchEngine(CONFIG, this.fx);
    this.renderer = new Renderer(canvas, this.engine, this.fx);
    this.ui = null;

    this.paused = false;
    this.lastMode = 'cpu';
    this.lastDifficulty = 'medium';
    this.lastMap = 'dusk';
    this.inputMode = 'desktop'; // active control scheme: 'desktop' | 'mobile'
    this.lastInputMode = 'desktop';
    this.localTeam = 0; // team controlled locally (0 = CORNER KINGS; 1 = online guest)

    // Online 1v1 session (PeerJS / WebRTC). Hooks call back into this Game.
    this.net = new OnlineSession(CONFIG, {
      onHostMatch: (info) => this._hostOnlineMatch(info),
      onGuestMatch: (info) => this._guestOnlineMatch(info),
      onMatchReset: () => this._guestOnlineReset(),
      onHostPause: (paused) => this._onHostPauseFlag(paused),
      onGuestPauseRequest: () => {
        if (!this.paused && this.engine.state !== 'ended' && this.engine.state !== 'menu') this.togglePause();
      },
      onRematch: () => {},
      onBothRematch: () => this._hostOnlineRematch(),
      onFxEvents: (events) => replayFx(this.fx, events),
      onClosed: (info) => this._onOnlineClosed(info),
    });
    this._localScratch = [makeRawActions(), makeRawActions()];
    this._guestSendScratch = makeRawActions();
    this._netInput = makeRawActions();
    this._snapSeq = 0;
    this._nextSnapAt = 0;
    this._guestSample = null;

    // Fixed-step accumulator / loop stats.
    this.accumulator = 0;
    this.renderAlpha = 1;
    this.stepsLastFrame = 0;
    this.lastTime = performance.now();
    this.fps = 0;
    this.fpsFrames = 0;
    this.fpsElapsed = 0;
    this.frameMsAvg = 0;
    this.frameMsPeak = 0;
    this.workMsAvg = 0;
    this.workMsPeak = 0;
    this.debugVisible = false;

    this.input.onBlur = () => {
      this._cancelHumanActions();
    };

    this._frame = this._frame.bind(this);
    this._raf = requestAnimationFrame(this._frame);
  }

  attachUI(ui) {
    this.ui = ui;
  }

  // --------------------------------------------------------- proxied views
  get state() {
    return this.engine.state;
  }
  get mode() {
    return this.engine.mode;
  }
  get difficulty() {
    return this.engine.difficulty;
  }
  get score() {
    return this.engine.score;
  }
  get timeLeft() {
    return this.engine.timeLeft;
  }
  get goldenGoal() {
    return this.engine.goldenGoal;
  }
  get goldenTime() {
    return this.engine.goldenTime;
  }
  get goldenSerial() {
    return this.engine.goldenSerial;
  }
  get winner() {
    return this.engine.winner;
  }
  get goalSerial() {
    return this.engine.goalSerial;
  }
  get goalInfo() {
    return this.engine.goalInfo;
  }
  get countdownRemaining() {
    return this.engine.countdownRemaining;
  }
  get countdownTotal() {
    return this.engine.countdownTotal;
  }
  get countdownMode() {
    return this.engine.countdownMode;
  }
  get goFlashTimer() {
    return this.engine.goFlashTimer;
  }
  get celebrateTimer() {
    return this.engine.celebrateTimer;
  }
  get players() {
    return this.engine.players;
  }
  get ball() {
    return this.engine.ball;
  }
  get humanTeams() {
    return this.engine.humanTeams;
  }
  get map() {
    return this.engine.map;
  }

  // --------------------------------------------------------- online helpers
  isOnlineHost() {
    return this.net.role === 'host' && this.net.phase === 'connected' && this.engine.mode === 'online';
  }

  isOnlineGuest() {
    return this.net.role === 'guest' && this.net.phase === 'connected' && this.engine.mode === 'online';
  }

  isOnlineMatch() {
    return this.engine.mode === 'online' && this.net.isConnected();
  }

  /** Menu: open a room with the selected pitch. */
  createRoom(map = this.lastMap) {
    this.net.host({ map });
  }

  /** Menu: join a room by its 5-character code. */
  joinRoom(code) {
    this.net.join(code);
  }

  /** Menu: cancel hosting / joining / clear a notice. */
  cancelOnline() {
    this.net.cancel();
  }

  // ----------------------------------------------------------- match flow
  _beginPlay() {
    this.paused = false;
    this.accumulator = 0;
    this.lastTime = performance.now();
    this.input.clear();
    this.touch.reset();
  }

  _cancelHumanActions() {
    const eng = this.engine;
    eng.clearRawInputs();
    this.touch.reset();
    for (const p of eng.players) {
      if (p.charging || p.charge) {
        p.charging = false;
        p.charge = 0;
      }
    }
  }

  startMatch(mode = this.lastMode, difficulty = this.lastDifficulty, map = this.lastMap, inputMode = this.lastInputMode) {
    this.lastMode = mode;
    this.lastDifficulty = difficulty;
    this.lastMap = map;
    this.lastInputMode = inputMode === 'mobile' ? 'mobile' : 'desktop';
    this.inputMode = this.lastInputMode;
    this.localTeam = 0;
    this.engine.startMatch(mode, difficulty, map);
    this._beginPlay();
  }

  restartMatch() {
    if (this.isOnlineMatch()) {
      // Online rematch needs both players: this only registers our request.
      this.requestRematch();
      return;
    }
    this.startMatch(this.lastMode, this.lastDifficulty, this.lastMap, this.lastInputMode);
  }

  requestRematch() {
    if (this.net.role === 'host' && this.net.phase === 'connected') this.net.requestHostRematch();
    else if (this.net.role === 'guest' && this.net.phase === 'connected') this.net.requestGuestRematch();
  }

  toMenu() {
    if (this.net.isActive()) this.net.leave(true);
    this.paused = false;
    this.accumulator = 0;
    this.localTeam = 0;
    this.touch.setEnabled(false);
    this.touch.reset();
    this.engine.toMenu();
    this.input.clear();
    this.fxTap.clear();
    this.lastTime = performance.now();
  }

  togglePause() {
    const st = this.engine.state;
    if (st === 'menu' || st === 'ended') return;

    if (this.isOnlineGuest()) {
      // The guest cannot pause/unpause the authoritative sim — it asks the host,
      // which pauses both sides. Only the host can resume.
      if (this.net.hostPaused) return;
      if (!this.paused && this.net.requestPause()) {
        this.paused = true;
        this._cancelHumanActions();
        this.input.endFrame();
      }
      return;
    }

    this.paused = !this.paused;
    if (this.paused) {
      this._cancelHumanActions();
      this.input.endFrame();
    } else {
      this.accumulator = 0;
      this.lastTime = performance.now();
    }
    if (this.isOnlineHost()) {
      this.net.setHostPaused(this.paused);
      this._sendOnlineSnapshot(true);
    }
  }

  resume() {
    if (this.isOnlineGuest()) return; // only the host resumes an online match
    if (!this.paused) return;
    this.paused = false;
    this.accumulator = 0;
    this.lastTime = performance.now();
    if (this.isOnlineHost()) {
      this.net.setHostPaused(false);
      this._sendOnlineSnapshot(true);
    }
  }

  // ---------------------------------------------------- online host / guest
  /** Each peer uses its own menu-selected control scheme (desktop / mobile). */
  _applyMenuInputMode() {
    if (this.ui && (this.ui.menuInput === 'mobile' || this.ui.menuInput === 'desktop')) {
      this.lastInputMode = this.ui.menuInput;
    }
    this.inputMode = this.lastInputMode === 'mobile' ? 'mobile' : 'desktop';
  }

  _hostOnlineMatch(info) {
    this.lastMode = 'online';
    this.lastDifficulty = 'medium';
    this.lastMap = info.map;
    this.localTeam = 0;
    this._applyMenuInputMode();
    this.paused = false;
    this.engine.startMatch('online', 'medium', info.map);
    this._beginPlay();
    this.fxTap.clear();
    this.fx.clear();
    this._snapSeq = 0;
    this._nextSnapAt = 0;
    this.net.setHostPaused(false);
    this._sendOnlineSnapshot(true);
  }

  _guestOnlineMatch(info) {
    this.lastMode = 'online';
    this.lastDifficulty = 'medium';
    this.lastMap = info.map;
    this.localTeam = 1;
    this._applyMenuInputMode();
    // Placeholder kickoff layout + map until the first snapshot arrives; the
    // guest never calls fixedUpdate, snapshots simply overwrite this state.
    this.engine.startMatch('online', 'medium', info.map);
    prepareGuestEngine(this.engine);
    this.fxTap.clear();
    this.fx.clear();
    this._beginPlay();
  }

  _guestOnlineReset() {
    // Host started a rematch: clear old FX and local input state; the next
    // snapshot fills the engine in.
    this.fxTap.clear();
    this.fx.clear();
    this._beginPlay();
  }

  _onHostPauseFlag(paused) {
    if (paused) {
      if (!this.paused) {
        this.paused = true;
        this._cancelHumanActions();
        this.input.endFrame();
      }
    } else {
      this.paused = false;
      this.accumulator = 0;
      this.lastTime = performance.now();
    }
  }

  _hostOnlineRematch() {
    if (this.net.role !== 'host' || this.net.phase !== 'connected') return;
    this.engine.startMatch('online', 'medium', this.lastMap);
    this._beginPlay();
    this.fxTap.clear();
    this.fx.clear();
    this._snapSeq = 0;
    this.net.beginHostNewMatch();
    this._sendOnlineSnapshot(true);
  }

  _onOnlineClosed(info) {
    // Opponent left / connection lost: return to the menu and tell the player.
    this.toMenu();
    this.net.setNotice(info.reason, info.message);
    if (this.ui && this.ui.showOnlineNotice) this.ui.showOnlineNotice(info.reason, info.message);
  }

  /** Build and send a host snapshot. `force` sends immediately (pause/rematch). */
  _sendOnlineSnapshot(force) {
    if (this.net.role !== 'host' || this.net.phase !== 'connected') return false;
    const N = this.cfg.net;
    const iv = this.paused ? 1 / N.pausedSnapshotHz : 1 / N.snapshotHz;
    const now = performance.now() / 1000;
    if (!force) {
      if (now + 0.0005 < this._nextSnapAt) return false;
      this._nextSnapAt += iv;
      if (this._nextSnapAt <= now) this._nextSnapAt = now + iv;
    } else {
      this._nextSnapAt = now + iv;
    }
    const snap = buildSnapshot(this.engine, {
      seq: ++this._snapSeq,
      matchSerial: this.net.matchSerial,
      paused: this.paused,
      rematch: this.net.rematch,
      fxEvents: this.fxTap.drain(),
    });
    return this.net.sendSnapshot(snap);
  }

  /** Keyboard (+ touch gamepad in mobile mode) raw actions for a team. */
  _gatherLocalActions(team, out) {
    const src = this.input.getTeamActions(team, out);
    if (this.inputMode === 'mobile' && team === this.localTeam) {
      const t = this.touch.getTeamActions(this._touchScratch);
      if (t.moveX !== 0 || t.moveY !== 0) {
        src.moveX = t.moveX;
        src.moveY = t.moveY;
      }
      src.sprintHeld = src.sprintHeld || t.sprintHeld;
      src.shootHeld = src.shootHeld || t.shootHeld;
      src.skillDown = src.skillDown || t.skillDown;
      src.tackleDown = src.tackleDown || t.tackleDown;
      src.passDown = src.passDown || t.passDown;
    }
    return src;
  }

  // --------------------------------------------------------- frame input
  _handleFrameInput() {
    const input = this.input;
    if (input.wasPressed('F3')) this.debugVisible = !this.debugVisible;
    const st = this.engine.state;

    if (st === 'menu') {
      if (this.ui && this.ui.noticeVisible) {
        if (input.anyPressed('Enter', 'NumpadEnter', 'Space', 'Escape')) this.ui.dismissNotice();
        return;
      }
      if (input.wasPressed('Escape') && this.net.isActive()) {
        this.net.cancel();
        return;
      }
      if (this.ui && this.ui.handleMenuKeys) this.ui.handleMenuKeys();
      return;
    }
    if (st === 'ended') {
      if (input.anyPressed('Enter', 'NumpadEnter', 'Space')) {
        this.restartMatch();
      } else if (input.wasPressed('Escape')) {
        this.toMenu();
      }
      return;
    }
    if (input.wasPressed('Escape')) {
      this.togglePause();
      return;
    }
    if (this.paused) {
      if (input.anyPressed('Enter', 'NumpadEnter', 'Space')) this.resume();
    }
  }

  // -------------------------------------------------------------- loop
  _frame(now) {
    const t0 = performance.now();
    let rawDelta = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (rawDelta < 0) rawDelta = 0;
    const delta = Math.min(rawDelta, this.cfg.loop.maxFrameDelta);
    const nowSec = now / 1000;

    this._handleFrameInput();

    // Network housekeeping every frame: handshake deadlines, ping, timeouts.
    this.net.poll(nowSec);

    const eng = this.engine;
    const st = eng.state;
    const step = this.cfg.loop.fixedStep;
    this.stepsLastFrame = 0;
    const onlineHost = this.isOnlineHost();
    const onlineGuest = this.isOnlineGuest();

    // Touch gamepad is live during countdown / play / celebrate in mobile mode.
    this.touch.setEnabled(
      this.inputMode === 'mobile' && !this.paused && (st === 'play' || st === 'countdown' || st === 'celebrate'),
    );

    if (onlineGuest) {
      // ---- GUEST: no simulation here. Send raw inputs up; render snapshots.
      if (!this.paused && st === 'play') {
        const src = this._gatherLocalActions(this.localTeam, this._guestSendScratch);
        this.net.sendInput(src, nowSec);
      }
      this._guestSample = this.net.sample(nowSec);
      this.renderAlpha = 1;
      if (this._guestSample) {
        applySnapshot(eng, this._guestSample.b, this._guestSample.a, this._guestSample.alpha);
        this.renderAlpha = this.paused ? 1 : this._guestSample.alpha;
        // FX particles/shake are simulated locally from the host's descriptors.
        if (!this.paused) this.fx.update(delta);
      }
      this.renderer.render(this.renderAlpha);
    } else {
      // ---- HOST or LOCAL: run the fixed 120 Hz simulation.
      if (!this.paused) {
        if (st === 'play') {
          // Merge held keys + edge presses for every human team. Edges stay
          // latched inside the engine until a simulation step consumes them.
          for (let team = 0; team < 2; team++) {
            if (!eng.humanTeams[team]) continue;
            if (onlineHost && team !== this.localTeam) continue; // remote guest team
            const src = this._gatherLocalActions(team, this._localScratch[team]);
            eng.mergeRaw(team, src);
          }
          if (onlineHost) {
            // Guest's raw inputs arrive over the data channel (latched edges are
            // cleared once handed to the engine).
            const remote = this.net.takeGuestInput(this._netInput);
            eng.mergeRaw(1, remote);
          }
        } else if (onlineHost) {
          this.net.flushGuestInput();
        }
        this.accumulator += delta;
        const maxSteps = this.cfg.loop.maxStepsPerFrame;
        while (this.accumulator >= step && this.stepsLastFrame < maxSteps) {
          eng.fixedUpdate(step);
          this.accumulator -= step;
          this.stepsLastFrame++;
        }
        if (this.accumulator >= step) this.accumulator = 0;
      } else if (onlineHost) {
        this.net.flushGuestInput();
      }

      // Host: broadcast state snapshots at CONFIG.net.snapshotHz (paused: slower).
      if (onlineHost) this._sendOnlineSnapshot(false);

      this.renderAlpha = this.paused ? 1 : Math.max(0, Math.min(1, this.accumulator / step));
      this.renderer.render(this.renderAlpha);
    }

    if (this.ui) this.ui.update(this, delta);
    this.input.endFrame();
    this.touch.endFrame();

    // Timing stats for the F3 overlay.
    const work = performance.now() - t0;
    this.workMsAvg += (work - this.workMsAvg) * 0.05;
    this.workMsPeak = Math.max(this.workMsPeak * 0.985, work);
    this.fpsFrames++;
    this.fpsElapsed += rawDelta;
    this.frameMsPeak = Math.max(this.frameMsPeak * 0.985, rawDelta * 1000);
    if (this.fpsElapsed >= this.cfg.loop.fpsWindow) {
      this.fps = this.fpsFrames / this.fpsElapsed;
      this.frameMsAvg = (this.fpsElapsed / this.fpsFrames) * 1000;
      this.fpsFrames = 0;
      this.fpsElapsed = 0;
    }

    this._raf = requestAnimationFrame(this._frame);
  }
}

export default Game;
