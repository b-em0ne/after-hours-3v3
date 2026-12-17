// ---------------------------------------------------------------------------
// engine.js — pure simulation core (no DOM, no Canvas): 3v3 + goalkeeper match
// state machine, 3D ball/player orchestration, control switching, passing,
// shooting, goalkeepers, scoring, clock, golden goal and camera follow.
// ---------------------------------------------------------------------------

import CONFIG from './config.js';
import {
  clamp,
  lerp,
  initMath,
  springStep,
  projectX,
  projectGroundY,
  groundDistScreen,
  rotateDir,
} from './math.js';
import { Ball } from './ball.js';
import { Player, createIntent, clearIntent } from './player.js';
import {
  stepBallPhysics,
  checkGoal,
  resolvePlayerContacts,
  resolveGoalkeeperCatch,
  resolveBallControl,
} from './physics.js';
import { TeamAI } from './ai.js';

const STATE = {
  MENU: 'menu',
  COUNTDOWN: 'countdown',
  PLAY: 'play',
  CELEBRATE: 'celebrate',
  ENDED: 'ended',
};

export function createRawActions() {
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

export function clearRawActions(raw) {
  raw.moveX = 0;
  raw.moveY = 0;
  raw.sprintHeld = false;
  raw.shootHeld = false;
  raw.skillDown = false;
  raw.tackleDown = false;
  raw.passDown = false;
  return raw;
}

function makePalette(cfg, team, idx, role, isGK) {
  const teamTheme = cfg.theme.teams[team];
  const kit = isGK ? teamTheme.gk : teamTheme;
  const T = cfg.theme;
  const skinIdx = (idx + team * 2 + (isGK ? 1 : 0)) % T.skinTones.length;
  const hair = T.hairColors[(idx * 3 + team * 2 + (isGK ? 3 : 0)) % T.hairColors.length];
  const hairStyle = (idx + team * 2 + (isGK ? 3 : 0)) % 5;
  return {
    team,
    idx,
    role,
    isGK,
    teamName: teamTheme.name,
    kit: {
      primary: kit.primary,
      primaryLight: kit.primaryLight,
      primaryDark: kit.primaryDark,
      secondary: kit.secondary,
      shorts: kit.shorts,
      shortsDark: kit.shortsDark,
      socks: kit.socks,
      sockBand: kit.sockBand,
      boots: kit.boots,
      bootAccent: kit.bootAccent,
      accent: kit.accent,
    },
    skin: T.skinTones[skinIdx],
    hair,
    hairStyle,
    number: isGK ? '1' : String(idx + (idx === 1 ? 3 : idx === 2 ? 6 : 9)),
  };
}

export class MatchEngine {
  constructor(cfg = CONFIG, fx = null) {
    initMath(cfg);
    this.cfg = cfg;
    this.fx = fx;
    this.ball = new Ball(cfg);
    this.players = [];
    for (let team = 0; team < 2; team++) {
      const roles = ['GK', 'DEF', 'MID', 'FWD'];
      for (let idx = 0; idx < 4; idx++) {
        const role = roles[idx];
        const isGK = idx === 0;
        const p = new Player(cfg, team * 4 + idx, team, idx, role, isGK, makePalette(cfg, team, idx, role, isGK));
        this.players.push(p);
      }
    }
    this.intents = this.players.map(() => createIntent());
    this.teamAIs = [new TeamAI(this, 0), new TeamAI(this, 1)];
    this.humanRaw = [createRawActions(), createRawActions()];
    this.idleIntent = createIntent();

    this.mode = 'cpu';
    this.difficulty = 'medium';
    this.map = 'dusk'; // backdrop/pitch theme id (see cfg.theme.maps)
    this.humanTeams = [true, false];
    this.controlled = [3, -1];
    this.controlLock = [0, 0];

    this.time = 0;
    this.tick = 0;
    this.lastPassTick = -1;
    this.state = STATE.MENU;

    this.score = [0, 0];
    this.timeLeft = cfg.match.duration;
    this.goldenGoal = false;
    this.goldenTime = 0;
    this.goldenSerial = 0;
    this.winner = -1;
    this.goalSerial = 0;
    this.goalInfo = null;
    this.matchOverAfterCelebrate = false;
    this.kickoffTeam = 0;
    this.countdownRemaining = 0;
    this.countdownTotal = 0;
    this.countdownMode = 'start';
    this.goFlashTimer = 0;
    this.celebrateTimer = 0;
    this.endedTime = 0;
    this.crowdExcite = 0;

    this.camX = cfg.projection.menuCamX;
    this.camVel = 0;
    this.camZoom = 1; // 1 normally; zooms in during the goal celebration
    this.camPanY = 0; // logical px vertical shift during the celebration camera
    this.celebration = null; // { team, fenceY, members: [{ id, x, y, reached }] }
    this.ballController = null;
    this.lastCompletedPass = { passerId: -1, receiverId: -1, team: -1, time: -100 };
    this.passChain = [0, 0];

    this.toMenu();
  }

  // ------------------------------------------------------------------ setup
  player(team, idx) {
    return this.players[team * 4 + idx];
  }

  controlledPlayer(team) {
    const idx = this.controlled[team];
    if (idx < 0) return null;
    return this.players[team * 4 + idx];
  }

  activeIdx(team) {
    if (this.humanTeams[team]) return this.controlled[team];
    return this.teamAIs[team].activeIdx;
  }

  activePlayer(team) {
    const idx = this.activeIdx(team);
    return idx >= 0 ? this.players[team * 4 + idx] : null;
  }

  isControlledByHuman(p) {
    return this.humanTeams[p.team] && this.controlled[p.team] === p.idx;
  }

  teamHasHuman(team) {
    return this.humanTeams[team];
  }

  attackDir(team) {
    return team === 0 ? 1 : -1;
  }

  ownGoalX(team) {
    return team === 0 ? 0 : this.cfg.pitch.length;
  }

  targetGoalX(team) {
    return team === 0 ? this.cfg.pitch.length : 0;
  }

  clearRawInputs() {
    clearRawActions(this.humanRaw[0]);
    clearRawActions(this.humanRaw[1]);
  }

  toMenu() {
    this.state = STATE.MENU;
    this.score = [0, 0];
    this.timeLeft = this.cfg.match.duration;
    this.goldenGoal = false;
    this.goldenTime = 0;
    this.winner = -1;
    this.goalInfo = null;
    this.matchOverAfterCelebrate = false;
    this.celebrateTimer = 0;
    this.controlled = [-1, -1];
    this.controlLock = [0, 0];
    this.passChain = [0, 0];
    if (this.fx) this.fx.clear();
    this.crowdExcite = 0;
    for (const p of this.players) {
      p.emote = null;
      p.stats = { goals: 0, shots: 0, passes: 0, tackles: 0, saves: 0, assists: 0 };
    }
    this.placeForKickoff(0);
    for (const p of this.players) {
      p.emote = 'idle';
    }
    this.camX = this.cfg.projection.menuCamX;
    this.camVel = 0;
    this.camZoom = 1;
    this.camPanY = 0;
    this.celebration = null;
    this.ballController = null;
    this.clearRawInputs();
  }

  /** Choose the backdrop/pitch theme id (e.g. 'dusk' or 'morning'). */
  setMap(mapId) {
    const maps = this.cfg.theme.maps;
    if (maps && maps[mapId]) {
      this.map = mapId;
      return true;
    }
    return false;
  }

  startMatch(mode = this.mode, difficulty = this.difficulty, map = this.map) {
    this.mode = mode; // 'cpu' | '2p' | 'online' (both teams human, host-authoritative)
    this.difficulty = difficulty;
    if (!this.setMap(map)) this.setMap('dusk');
    this.humanTeams = [true, mode !== 'cpu'];
    this.score = [0, 0];
    this.timeLeft = this.cfg.match.duration;
    this.goldenGoal = false;
    this.goldenTime = 0;
    this.winner = -1;
    this.goalInfo = null;
    this.matchOverAfterCelebrate = false;
    this.celebration = null;
    this.camZoom = 1;
    this.camPanY = 0;
    this.goFlashTimer = 0;
    this.endedTime = 0;
    this.passChain = [0, 0];
    this.crowdExcite = 0;
    this.lastCompletedPass = { passerId: -1, receiverId: -1, team: -1, time: -100 };
    if (this.fx) this.fx.clear();
    for (const p of this.players) {
      p.stats = { goals: 0, shots: 0, passes: 0, tackles: 0, saves: 0, assists: 0 };
    }
    for (const ai of this.teamAIs) ai.configure(difficulty);
    this.kickoffTeam = 0;
    this.placeForKickoff(0);
    this.controlled = [3, mode !== 'cpu' ? 3 : -1];
    this.controlLock = [0, 0];
    this.clearRawInputs();
    this._beginCountdown('start');
  }

  placeForKickoff(kickoffTeam) {
    const cfg = this.cfg;
    const P = cfg.pitch;
    const L = P.length;
    const D = P.depth;
    const cx = P.length * 0.5;
    const cy = P.goalCenterY;
    this.kickoffTeam = kickoffTeam;
    // Midfielders sit ±135 world y from the centre line (same screen spread on the 900-deep pitch).
    const midY = [cy - 135, cy + 135];
    for (let team = 0; team < 2; team++) {
      const d = this.attackDir(team);
      const ownX = this.ownGoalX(team);
      // Kickoff shape scaled to the 1280-long pitch (DEF/MID/FWD offsets and
      // the FWD's distance from the centre spot are 2/3 of the old 1920 values;
      // the keeper stays just off its line).
      const xs = [
        ownX + d * 38 + (team === 1 ? 4 : 0), // GK a little off the line
        ownX + d * 212,
        ownX + d * 392,
        cx - d * (team === kickoffTeam ? 44 : 117),
      ];
      const ys = [
        cy,
        cy,
        midY[team],
        cy + (team === 0 ? -34 : 34),
      ];
      for (let idx = 0; idx < 4; idx++) {
        const p = this.players[team * 4 + idx];
        const fx = cx - xs[idx] || (team === 0 ? 1 : -1);
        const fy = cy - ys[idx];
        p.reset(xs[idx], ys[idx], fx, fy || 0.001);
        p.emote = null;
        p.holdTimer = 0;
      }
    }
    this.ball.reset(cx, cy);
    this.ballController = null;
    this.snapCamera();
  }

  _beginCountdown(mode) {
    const M = this.cfg.match;
    this.state = STATE.COUNTDOWN;
    this.countdownMode = mode;
    this.countdownTotal = mode === 'start' ? M.startCountdown : M.kickoffCountdown;
    this.countdownRemaining = this.countdownTotal;
    this.goFlashTimer = 0;
    for (const p of this.players) {
      p.emote = null;
      p.emoteTime = 0;
      p.cancelCharge?.();
      p.charging = false;
      p.charge = 0;
      p.skillTimer = 0;
      p.skillCooldown = 0;
      p.moveDirX = 0;
      p.moveDirY = 0;
    }
    for (const idx of [0, 1]) {
      clearIntent(this.intents[idx]);
    }
    for (const ai of this.teamAIs) ai.onKickoff();
    for (let team = 0; team < 2; team++) {
      if (this.humanTeams[team]) {
        this.controlled[team] = 3;
        this.controlLock[team] = 0;
      } else {
        this.controlled[team] = -1;
      }
    }
    this.clearRawInputs();
    this.snapCamera();
  }

  _finishMatch() {
    const cfg = this.cfg;
    this.winner = this.score[0] > this.score[1] ? 0 : 1;
    this.state = STATE.ENDED;
    this.endedTime = 0;
    this.goFlashTimer = 0;
    for (const p of this.players) {
      p.charging = false;
      p.charge = 0;
      p.sprinting = false;
      p.emote = p.team === this.winner ? 'celebrate' : 'dejected';
      p.emoteTime = 0;
    }
    if (this.fx) this.fx.confetti();
    this.clearRawInputs();
    void cfg;
  }

  // --------------------------------------------------------------- camera
  _cameraTargetX() {
    const cam = this.cfg.projection;
    const vw = this.cfg.view.logicalW / cam.scaleX;
    const ball = this.ball;
    let vx = ball.vx;
    if (ball.holder) vx = ball.holder.vx;
    const look = clamp(vx * cam.lookAheadTime, -cam.lookAheadMax, cam.lookAheadMax);
    return clamp(ball.x + look - vw * 0.5, cam.camMinX, cam.camMaxX);
  }

  snapCamera() {
    this.camX = this._cameraTargetX();
    this.camVel = 0;
    this.camZoom = 1;
    this.camPanY = 0;
  }

  /** Cinematic celebration camera: pan to the scoring outfielders at the fence and zoom in. */
  _celebrationTargetX(zoom) {
    const cam = this.cfg.projection;
    let sum = 0;
    let n = 0;
    if (this.celebration && this.celebration.members) {
      for (const m of this.celebration.members) {
        const p = this.players[m.id];
        if (!p) continue;
        sum += p.x;
        n++;
      }
    }
    const focusX = n > 0 ? sum / n : this.ball.x;
    const visW = this.cfg.view.logicalW / (cam.scaleX * zoom);
    return clamp(focusX - visW * 0.5, cam.camMinX, cam.camMaxX);
  }

  _updateCamera(dt) {
    const cam = this.cfg.projection;
    const PL = this.cfg.player;
    if (this.state === STATE.MENU) {
      this.camX = cam.menuCamX;
      this.camVel = 0;
      this.camZoom = 1;
      this.camPanY = 0;
      return;
    }
    const celebrating = this.state === STATE.CELEBRATE && !!this.celebration;
    const zoomTarget = celebrating ? PL.celebrationZoom : 1;
    const panTarget = celebrating ? PL.celebrationPanY : 0;
    const target = celebrating ? this._celebrationTargetX(zoomTarget) : this._cameraTargetX();
    const [nx, nv] = springStep(this.camX, this.camVel, target, cam.followStiffness, cam.followDamping, dt);
    this.camX = clamp(nx, cam.camMinX, cam.camMaxX);
    this.camVel = nv;
    const k = Math.min(1, dt * 6.5);
    this.camZoom += (zoomTarget - this.camZoom) * k;
    this.camPanY += (panTarget - this.camPanY) * k;
  }

  // ---------------------------------------------------------------- raw input
  /**
   * Merge held keys and edge presses from a raw input source (Input module in
   * the browser, or a test script) into the engine's persistent raw actions.
   * Edges stay latched until a simulation tick consumes them.
   */
  mergeRaw(team, src) {
    const raw = this.humanRaw[team];
    if (!this.humanTeams[team]) return;
    raw.moveX = src.moveX;
    raw.moveY = src.moveY;
    raw.sprintHeld = !!src.sprintHeld;
    raw.shootHeld = !!src.shootHeld;
    if (src.skillDown) raw.skillDown = true;
    if (src.tackleDown) raw.tackleDown = true;
    if (src.passDown) raw.passDown = true;
  }

  _buildHumanIntents() {
    for (let team = 0; team < 2; team++) {
      if (!this.humanTeams[team]) continue;
      const p = this.controlledPlayer(team);
      if (!p) continue;
      const raw = this.humanRaw[team];
      const intent = this.intents[p.id];
      let mx = raw.moveX;
      let my = raw.moveY;
      const l = Math.hypot(mx, my);
      if (l > 1) {
        mx /= l;
        my /= l;
      }
      intent.moveX = mx;
      intent.moveY = my;
      intent.sprintHeld = raw.sprintHeld;
      intent.shootHeld = raw.shootHeld;
      intent.skillDown = raw.skillDown;
      intent.tackleDown = raw.tackleDown;
      intent.aimX = 0;
      intent.aimY = 0;
      raw.skillDown = false;
      raw.tackleDown = false;
    }
  }

  _processHumanActions() {
    for (let team = 0; team < 2; team++) {
      if (!this.humanTeams[team]) continue;
      const raw = this.humanRaw[team];
      if (raw.passDown) {
        raw.passDown = false;
        this.humanPassOrSwitch(team);
      }
    }
  }

  // ------------------------------------------------------- control switching
  _updateAutoControl(team, dt) {
    if (!this.humanTeams[team]) return;
    if (this.controlLock[team] > 0) this.controlLock[team] = Math.max(0, this.controlLock[team] - dt);
    const ball = this.ball;
    const gk = this.players[team * 4];
    const cur = this.controlled[team];

    if (ball.holder === gk) {
      if (cur !== 0) {
        this.controlled[team] = 0;
        this.controlLock[team] = 0;
      }
      return;
    }
    if (this.controlLock[team] > 0 && cur >= 1) return;

    // Pass in flight to our team: keep / switch to the receiver.
    if (ball.holder === null && ball.passTargetId >= 0 && ball.passTeam === team) {
      const target = this.players[ball.passTargetId];
      if (target && target.team === team) {
        if (this.controlled[team] !== target.idx) this.controlled[team] = target.idx;
        return;
      }
    }

    let bestIdx = 1;
    let bestD = Infinity;
    for (let idx = 1; idx <= 3; idx++) {
      const p = this.players[team * 4 + idx];
      const d = groundDistScreen(this.cfg, p.x, p.y, ball.x, ball.y);
      if (d < bestD) {
        bestD = d;
        bestIdx = idx;
      }
    }
    if (cur >= 1) {
      const cp = this.players[team * 4 + cur];
      const cd = groundDistScreen(this.cfg, cp.x, cp.y, ball.x, ball.y);
      if (cd <= bestD + 7.5) bestIdx = cur;
    }
    if (bestIdx !== this.controlled[team]) this.controlled[team] = bestIdx;
  }

  manualSwitch(team) {
    const cur = this.controlled[team];
    let next = 1;
    if (cur >= 1) {
      next = cur === 3 ? 1 : cur + 1;
    } else {
      // Current is GK (shouldn't normally happen without holding the ball): nearest outfield.
      let bd = Infinity;
      for (let idx = 1; idx <= 3; idx++) {
        const p = this.players[team * 4 + idx];
        const d = groundDistScreen(this.cfg, p.x, p.y, this.ball.x, this.ball.y);
        if (d < bd) {
          bd = d;
          next = idx;
        }
      }
    }
    this.controlled[team] = next;
    this.controlLock[team] = 1.1;
    return next;
  }

  humanPassOrSwitch(team) {
    const p = this.controlledPlayer(team);
    if (!p) return;
    const raw = this.humanRaw[team];
    const ball = this.ball;
    const cfg = this.cfg;
    const PL = cfg.player;

    // Goalkeeper holding the ball: pass it out.
    if (ball.holder === p) {
      let dx = raw.moveX;
      let dy = raw.moveY;
      const l = Math.hypot(dx, dy);
      const explicit = l > 0.25;
      if (explicit) {
        dx /= l;
        dy /= l;
      } else {
        dx = this.attackDir(team);
        dy = 0;
      }
      let target = this.selectPassTarget(p, dx, dy, explicit);
      if (!target) target = this.selectPassTarget(p, dx, dy, false);
      if (!target) target = this.selectOutletTarget(p);
      if (target) {
        this.performPass(p, target, true, { errorAngle: 0, speedScale: 1 });
        this.controlled[team] = target.idx;
        this.controlLock[team] = 0.55;
      }
      return;
    }

    // Outfield pass: near the ball and it isn't held by a keeper.
    const dBall = groundDistScreen(cfg, p.x, p.y, ball.x, ball.y);
    if (!ball.holder && dBall <= PL.controlRadius + 4.2 && ball.z <= 72) {
      let dx = raw.moveX;
      let dy = raw.moveY;
      const l = Math.hypot(dx, dy);
      let explicit = l > 0.25;
      if (explicit) {
        dx /= l;
        dy /= l;
      } else {
        dx = p.faceX;
        dy = p.faceY;
      }
      let target = this.selectPassTarget(p, dx, dy, explicit);
      if (!target) target = this.selectPassTarget(p, dx, dy, false);
      if (target) {
        this.performPass(p, target, false, { errorAngle: 0, speedScale: 1 });
        this.controlled[team] = target.idx;
        this.controlLock[team] = 0.55;
        return;
      }
    }
    this.manualSwitch(team);
  }

  /** Pick the best pass target for `passer`, biased by direction. */
  selectPassTarget(passer, dirX, dirY, explicit) {
    const cfg = this.cfg;
    const sx = cfg.projection.scaleX;
    const sy = cfg.projection.scaleY;
    const P = cfg.pitch;
    const PL = cfg.player;
    const A = cfg.ai;
    const ball = this.ball;
    const team = passer.team;
    const teamDir = this.attackDir(team);
    let dx = dirX;
    let dy = dirY;
    if (dx === undefined || dy === undefined || Math.hypot(dx, dy) < 0.01) {
      dx = teamDir;
      dy = 0;
      explicit = false;
    }
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl;
    dy /= dl;

    const originX = ball.x * sx;
    const originY = ball.y * sy;
    let best = null;
    let bestScore = -Infinity;

    for (let idx = 0; idx < 4; idx++) {
      if (idx === passer.idx) continue;
      const t = this.players[team * 4 + idx];
      // AI never passes back to its own keeper; humans can aim at the keeper explicitly.
      if (t.isGK && !explicit) continue;
      const tx = t.x * sx;
      const ty = t.y * sy;
      const vx = tx - originX;
      const vy = ty - originY;
      const d = Math.hypot(vx, vy);
      if (d < A.passMinDistance * 0.6) continue;
      if (d > A.passMaxDistance * 1.2) continue;
      const ux = d > 0.001 ? vx / d : 0;
      const uy = d > 0.001 ? vy / d : 1;
      const align = ux * dx + uy * dy;
      let score = align * (explicit ? 4.6 : 1.1);

      // Forward progress preference
      score += ux * teamDir * 0.75;

      // Openness: nearest opponent
      let nearestOpp = Infinity;
      for (let j = 0; j < 8; j++) {
        const o = this.players[j];
        if (o.team === team) continue;
        const odx = (t.x - o.x) * sx;
        const ody = (t.y - o.y) * sy;
        const od = Math.hypot(odx, ody);
        if (od < nearestOpp) nearestOpp = od;
      }
      score += clamp(nearestOpp / 16, 0, 2.1);
      if (nearestOpp < 8) score -= 1.3;

      // Lane risk: opponents sitting on the pass line
      let risk = 0;
      const ex = tx;
      const ey = ty;
      const segX = ex - originX;
      const segY = ey - originY;
      const segLen2 = segX * segX + segY * segY || 1;
      for (let j = 0; j < 8; j++) {
        const o = this.players[j];
        if (o.team === team) continue;
        const ox = o.x * sx;
        const oy = o.y * sy;
        let tt = ((ox - originX) * segX + (oy - originY) * segY) / segLen2;
        if (tt < 0.06 || tt > 0.94) continue;
        const px = originX + segX * tt;
        const py = originY + segY * tt;
        const dist = Math.hypot(ox - px, oy - py);
        if (dist < 7) risk += 0.9 + (1 - dist / 7) * 0.9;
      }
      score -= risk;

      // Distance preference (long-pass threshold scaled to the 1280 pitch)
      if (d < 28) score -= (28 - d) * 0.022;
      if (d > 127) score -= (d - 127) * 0.014;
      if (d > A.passMaxDistance) score -= (d - A.passMaxDistance) * 0.06;

      // Goalkeeper is only considered when a human explicitly aims back at
      // them (AI and default passing always skip the keeper above).
      if (t.isGK) score -= explicit ? 0.15 : 2.0;

      // Slight preference for passes that stay inside the field comfortably.
      const marginPenaltyX = Math.max(0, 40 - Math.min(t.x, P.length - t.x));
      const marginPenaltyY = Math.max(0, 40 - Math.min(t.y, P.depth - t.y));
      score -= (marginPenaltyX + marginPenaltyY) * 0.004;
      void PL;

      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  }

  /** Fallback outlet when no teammate is within normal pass range (e.g. keeper punts). */
  selectOutletTarget(passer) {
    const cfg = this.cfg;
    const team = passer.team;
    const d = this.attackDir(team);
    const ownX = this.ownGoalX(team);
    let best = null;
    let bestScore = -Infinity;
    for (let idx = 0; idx < 4; idx++) {
      if (idx === passer.idx) continue;
      const t = this.players[team * 4 + idx];
      if (t.isGK) continue;
      const prog = (t.x - ownX) * d;
      let nearestOpp = Infinity;
      for (const o of this.players) {
        if (o.team === team) continue;
        const od = groundDistScreen(cfg, t.x, t.y, o.x, o.y);
        if (od < nearestOpp) nearestOpp = od;
      }
      const score = prog * 0.012 + clamp(nearestOpp / 16, 0, 2) + (idx === 2 ? 0.7 : 0) + (idx === 3 ? 0.4 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  }

  // -------------------------------------------------------------- ball actions
  canStartCharge(player, intent) {
    const cfg = this.cfg;
    const PL = cfg.player;
    const ball = this.ball;
    if (this.state !== STATE.PLAY) return false;
    if (ball.holder === player) return true;
    if (ball.holder) return false;
    if (ball.lastKickerId === player.id && this.time < ball.lastKickTime + PL.kickControlCooldown) return false;
    if (ball.z > PL.maxKickZ) return false;
    const rad = PL.controlRadius + PL.shotChargeRadiusBonus + (this.isControlledByHuman(player) ? PL.humanControlBonus * 0.5 : 0);
    if (groundDistScreen(cfg, player.x, player.y, ball.x, ball.y) > rad) return false;
    void intent;
    return true;
  }

  releaseHeldBall(gk, viaPass) {
    const ball = this.ball;
    if (ball.holder !== gk) return;
    const cfg = this.cfg;
    const sx = cfg.projection.scaleX;
    const sy = cfg.projection.scaleY;
    ball.holder = null;
    gk.holdTimer = 0;
    ball.x = gk.x + (gk.faceX * 10) / sx;
    ball.y = gk.y + (gk.faceY * 7) / sy;
    ball.z = ball.radius + 4;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.onGround = false;
    ball.lastKickerId = gk.id;
    ball.lastTouchId = gk.id;
    ball.lastTouchTeam = gk.team;
    ball.lastKickTime = this.time;
    ball.noControlId = gk.id;
    ball.noControlUntil = this.time + cfg.player.kickLock;
    void viaPass;
  }

  catchBall(gk) {
    const ball = this.ball;
    const wasShot = ball.shotActive;
    const shotCharge = ball.shotCharge;
    const shotSpeed = Math.hypot(ball.vx, ball.vy / this.cfg.projection.depthFactor);
    ball.holder = gk;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.onGround = false;
    ball.shotActive = false;
    ball.emitTrail = false;
    ball.passTargetId = -1;
    ball.passTeam = -1;
    ball.lastTouchId = gk.id;
    ball.lastTouchTeam = gk.team;
    ball.lastKickerId = gk.id;
    ball.lastKickType = 'save';
    ball.lastKickTime = this.time;
    ball.noControlId = -1;
    gk.holdTimer = 0;
    gk.charging = false;
    gk.charge = 0;
    gk.state = 'normal';
    gk.diveTimer = 0;
    gk.vx = 0;
    gk.vy = 0;
    gk.saveFlash = 0.55;
    gk.stats.saves++;
    this._syncHeldBall(gk);
    if (this.humanTeams[gk.team]) {
      this.controlled[gk.team] = 0;
      this.controlLock[gk.team] = 0;
    }
    this.onSave(gk, wasShot, shotCharge, shotSpeed);
  }

  _syncHeldBall(gk) {
    const ball = this.ball;
    if (ball.holder !== gk) return;
    const sx = this.cfg.projection.scaleX;
    const sy = this.cfg.projection.scaleY;
    ball.x = gk.x + (gk.faceX * 10) / sx;
    ball.y = gk.y + (gk.faceY * 7) / sy;
    ball.z = gk.z + 50;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.onGround = false;
  }

  performPass(passer, target, lofted = false, opts = null) {
    const cfg = this.cfg;
    const P = cfg.pitch;
    const PL = cfg.player;
    const B = cfg.ball;
    const PC = cfg.pass;
    const ball = this.ball;
    const sx = cfg.projection.scaleX;
    const sy = cfg.projection.scaleY;
    const df = cfg.projection.depthFactor;

    if (ball.holder === passer) this.releaseHeldBall(passer, true);
    if (ball.holder) return false;

    const errAngle = opts && opts.errorAngle ? opts.errorAngle : 0;
    const speedScale = opts && opts.speedScale ? opts.speedScale : 1;

    // Work in logical screen space (the same space the ball moves in): D is
    // the target's current offset from the ball and V the target's screen
    // velocity. Instead of guessing a lead time we solve for the actual
    // interception point so passes meet running receivers instead of flying
    // past or wildly over-leading them.
    const bx = ball.x;
    const by = ball.y;
    const Dx = (target.x - bx) * sx;
    const Dy = (target.y - by) * sy;
    const Vx = target.vx * sx;
    const Vy = target.vy * sy;
    const d0 = Math.hypot(Dx, Dy) || 0.001;
    // A human receiving a pass takes over control and may stop dead the moment
    // the ball is released, so passes involving a human use a short, reliable
    // lead. AI-to-AI passes (CPU attacks, AI teammates, CPU keeper throws) can
    // be played into space because the receiver AI runs onto the ball.
    const tightLead = this.isControlledByHuman(passer) || this.isControlledByHuman(target);
    let dxS;
    let dyS;
    let speedX;
    let vz;

    if (lofted) {
      // Lofted passes (keeper throws / chips) drop almost on the receiver's
      // current spot: a long air-time lead would sail far past a teammate who
      // stops as soon as control switches to them.
      let T = clamp(Math.max((d0 / PC.travelTimeDivisor) * 1.35, PC.loftedTimeMin), PC.loftedTimeMin, PC.loftedTimeMax);
      const vMag = Math.hypot(Vx, Vy);
      let ox = Dx;
      let oy = Dy;
      let dist = d0;
      for (let it = 0; it < 2; it++) {
        const leadCap = tightLead ? 8 : 80; // logical px
        const leadDist = Math.min(vMag * T * PC.leadScale, leadCap);
        const leadT = vMag > 1 ? leadDist / vMag : 0;
        const ptx = clamp(target.x + (Vx * leadT) / sx, PL.marginX, P.length - PL.marginX);
        const pty = clamp(target.y + (Vy * leadT) / sy, PL.marginY, P.depth - PL.marginY);
        ox = (ptx - bx) * sx;
        oy = (pty - by) * sy;
        dist = Math.hypot(ox, oy) || 0.001;
        T = clamp(Math.max((dist / PC.travelTimeDivisor) * 1.35, PC.loftedTimeMin), PC.loftedTimeMin, PC.loftedTimeMax);
      }
      dxS = ox / dist;
      dyS = oy / dist;
      speedX = clamp((dist / T / sx) * (tightLead ? 0.98 : 1.05) * speedScale, 240, B.maxSpeed * 0.88);
      vz = clamp(0.5 * B.gravity * T, PC.loftedLiftMin, PC.loftedLiftMax);
    } else {
      const comp = PC.groundFrictionCompensation;
      const sMin = (PC.groundSpeedMin * sx) / comp;
      const sMax = Math.min((PC.groundSpeedMax * sx) / comp, (B.maxSpeed * 0.84 * sx) / comp);
      const vMag = Math.hypot(Vx, Vy);
      let s = clamp(PC.travelTimeDivisor * comp, sMin, sMax);
      const solve = (spd) => {
        const a = vMag * vMag - spd * spd;
        const b = 2 * (Dx * Vx + Dy * Vy);
        const c = d0 * d0;
        if (Math.abs(a) < 1e-3) {
          if (b >= -1e-6) return -1;
          const tt = -c / b;
          return tt > 0.02 ? tt : -1;
        }
        const disc = b * b - 4 * a * c;
        if (disc < 0) return -1;
        const sq = Math.sqrt(disc);
        const t1 = (-b - sq) / (2 * a);
        const t2 = (-b + sq) / (2 * a);
        let best = -1;
        if (t1 > 0.02) best = t1;
        if (t2 > 0.02 && (best < 0 || t2 < best)) best = t2;
        return best;
      };
      let t = solve(s);
      if (t < 0 && vMag > s) {
        // Receiver is pulling away faster than the nominal pass: hit it harder.
        s = clamp(Math.max(s, vMag * 1.12 + 10), sMin, sMax);
        t = solve(s);
      }
      if (t < 0) {
        // Fallback (e.g. receiver running straight away at max sprint): aim
        // into the space ahead using the nominal travel time.
        t = clamp(d0 / (s * 0.85), PC.travelTimeMin, PC.travelTimeMax) * PC.leadScale;
      }
      t = clamp(t, 0.05, PC.travelTimeMax);
      // Keep the lead short: a receiver (especially a human who just took
      // control after the pass switched to them) may stop or change direction
      // at any moment, so never play the ball far into empty space.
      const leadMax = tightLead ? 20 : 80; // logical px
      const leadDist = Math.min(vMag * t * PC.leadScale, leadMax);
      const leadT = vMag > 1 ? leadDist / vMag : 0;
      let ptx = target.x + (Vx * leadT) / sx;
      let pty = target.y + (Vy * leadT) / sy;
      ptx = clamp(ptx, PL.marginX, P.length - PL.marginX);
      pty = clamp(pty, PL.marginY, P.depth - PL.marginY);
      const ox = (ptx - bx) * sx;
      const oy = (pty - by) * sy;
      const dist = Math.hypot(ox, oy) || 0.001;
      dxS = ox / dist;
      dyS = oy / dist;
      // Desired initial screen speed: cover the distance to the lead point in
      // the (uncapped) interception time, clamped to the ground-pass range.
      const T = clamp(t, PC.travelTimeMin, PC.travelTimeMax);
      const speedLogical = clamp(dist / T, sMin, sMax);
      speedX = clamp((speedLogical / sx) * comp * speedScale, PC.groundSpeedMin, PC.groundSpeedMax);
      speedX = Math.min(speedX, B.maxSpeed * 0.84);
      vz = PC.groundLift;
    }

    if (errAngle) {
      const tmp = { x: 0, y: 0 };
      rotateDir(dxS, dyS, errAngle, tmp);
      dxS = tmp.x;
      dyS = tmp.y;
    }

    ball.vx = dxS * speedX;
    ball.vy = dyS * speedX * df;
    ball.vz = vz;
    ball.z = Math.max(ball.z, ball.radius + 1);
    ball.onGround = false;
    ball.shotActive = false;
    ball.emitTrail = false;
    ball.lastTouchId = passer.id;
    ball.lastTouchTeam = passer.team;
    ball.lastKickerId = passer.id;
    ball.lastKickType = 'pass';
    ball.lastKickTime = this.time;
    ball.passTargetId = target.id;
    ball.passTeam = passer.team;
    ball.lastPasserId = passer.id;
    ball.noControlId = passer.id;
    ball.noControlUntil = this.time + PL.kickLock;

    this.lastPassTick = this.tick;
    passer.onPass(this);
    passer.sprinting = false;
    this.onPass(passer, target, lofted);
    return true;
  }

  // ---------------------------------------------------------- callback events
  // Freestyle skill move: dust ring + sparkle burst. Combo tricks (kind 3..5)
  // also shout their name and get a bigger crowd reaction.
  onSkill(p, kind) {
    if (!this.fx) return;
    const S = this.cfg.player.skill;
    const isCombo = kind >= 3;
    this.fx.dust(p.x, p.y, isCombo ? 6 : 4, p.skillDirX, isCombo ? 1 : 0.8);
    this.fx.sparks(
      p.x + p.skillDirX * 5,
      p.y + p.skillDirY * 3,
      isCombo ? 26 : 22,
      kind === 1 ? 10 : isCombo ? 14 : 7,
      p.skillDirX,
      isCombo ? 1 : 0.8,
    );
    if (isCombo) {
      const combo = [S.combos.rainbow, S.combos.elastico, S.combos.hocus][kind - 3];
      this.fx.popup(combo.label, p.x, p.y, 48, this.popupColor(p.team));
      this.crowdExcite = Math.max(this.crowdExcite, 0.85);
    } else {
      this.crowdExcite = Math.max(this.crowdExcite, 0.4);
    }
  }

  onLand(p, impact) {
    if (this.fx) this.fx.dust(p.x, p.y, impact > 360 ? 5 : 3, 0, 0.55);
  }

  onSlideStart(p, dx, dy) {
    if (this.fx) this.fx.dust(p.x, p.y, 6, dx, 0.9);
  }

  onSlideDust(p) {
    if (this.fx) this.fx.dust(p.x - p.slideDirX * 4, p.y - p.slideDirY * 6, 2, -p.slideDirX, 0.55);
  }

  onDive(p) {
    if (this.fx) this.fx.dust(p.x, p.y, 3, 0, 0.6);
  }

  onShot(p, charge, dx, dy, speed) {
    if (this.passChain[p.team]) this.passChain[p.team] = 0;
    if (!this.fx) return;
    this.fx.dust(p.x + dx * 4, p.y + dy * 4, charge >= 0.55 ? 6 : 3, dx, 0.55 + charge * 0.4);
    const S = this.cfg.fx.shake;
    if (charge >= S.shotChargeThreshold) {
      this.fx.shake(S.shotMagnitude * (0.6 + charge * 0.4), S.shotTime);
    }
    this.crowdExcite = Math.max(this.crowdExcite, 0.35 + charge * 0.5);
    void speed;
  }

  onBlock(p, ball) {
    if (!this.fx) return;
    this.fx.sparks(ball.x, ball.y, Math.max(ball.z, 22), 5, ball.vx >= 0 ? 1 : -1, 0.8);
    this.fx.dust(p.x, p.y, 3, 0, 0.55);
    this.crowdExcite = Math.max(this.crowdExcite, 0.45);
  }

  onPass(passer, target, lofted) {
    if (this.fx) this.fx.dust(passer.x, passer.y, 2, passer.faceX, 0.45);
    this.crowdExcite = Math.max(this.crowdExcite, 0.2);
    void target;
    void lofted;
  }

  onControl(p, prevTarget, prevTeam, prevPasser, prevKickType) {
    if (prevTarget === p.id && prevTeam === p.team) {
      // Completed pass to its intended receiver
      this.passChain[p.team]++;
      this.lastCompletedPass = {
        passerId: prevPasser,
        receiverId: p.id,
        team: p.team,
        time: this.time,
      };
      if (this.passChain[p.team] === 3) {
        if (this.fx) this.fx.popup('GREAT PASS!', p.x, p.y, 44, this.popupColor(p.team));
        this.crowdExcite = Math.max(this.crowdExcite, 0.7);
      }
    } else if (prevTarget >= 0) {
      // Pass intercepted or ran loose to someone else
      if (prevTeam >= 0) this.passChain[prevTeam] = 0;
      if (prevKickType === 'pass' && p.team !== prevTeam) {
        this.crowdExcite = Math.max(this.crowdExcite, 0.45);
      }
    }
  }

  onPassReceived() {
    // retained for compatibility with older probes
  }

  onLooseBallWon() {}

  onSlideHit(slider, victim) {
    slider.stats.tackles++;
    if (!this.fx) return;
    const S = this.cfg.fx.shake;
    this.fx.sparks(victim.x, victim.y, 34, 9, slider.slideDirX, 1.15);
    this.fx.shake(S.tackleMagnitude, S.tackleTime);
    this.fx.popup('TACKLE!', slider.x, slider.y, 46, this.popupColor(slider.team));
    this.crowdExcite = Math.max(this.crowdExcite, 0.9);
  }

  onSlideBall(slider, ball) {
    if (this.fx) this.fx.dust(ball.x, ball.y, 4, slider.slideDirX, 0.8);
  }

  onSave(gk, wasShot, shotCharge, shotSpeed) {
    if (!this.fx) return;
    if (wasShot) {
      const big = shotCharge >= 0.55 || shotSpeed >= 760;
      this.fx.popup(big ? 'WHAT A SAVE!' : 'SAVE!', gk.x, gk.y, 56, this.popupColor(gk.team));
      this.fx.sparks(gk.x, gk.y, 48, 6, 0, 0.9);
    }
    this.crowdExcite = Math.max(this.crowdExcite, wasShot ? 1.3 : 0.3);
  }

  onPostHit(hitCode, ball) {
    if (!this.fx) return;
    const S = this.cfg.fx.shake;
    this.fx.shake(S.postMagnitude, S.postTime);
    this.fx.sparks(ball.x, ball.y, Math.max(ball.z, 30), 7, hitCode === 1 ? 1 : -1, 0.9);
    this.crowdExcite = Math.max(this.crowdExcite, 0.75);
  }

  popupColor(team) {
    return team === 0 ? 4 : 1;
  }

  // --------------------------------------------------------------- goal flow
  onGoal(side) {
    const cfg = this.cfg;
    const P = cfg.pitch;
    const PL = cfg.player;
    const scoringTeam = side === 'left' ? 1 : 0;
    const conceding = 1 - scoringTeam;
    const ball = this.ball;
    const lastId = ball.lastTouchId;
    const lastTeam = ball.lastTouchTeam;
    const ownGoal = lastTeam >= 0 && lastTeam !== scoringTeam;
    let scorerId = lastId >= 0 ? lastId : -1;
    let assistId = -1;

    if (!ownGoal) {
      if (lastId >= 0 && this.players[lastId].team === scoringTeam) {
        this.players[lastId].stats.goals++;
        const lp = this.lastCompletedPass;
        if (
          lp.team === scoringTeam &&
          lp.receiverId === lastId &&
          lp.passerId >= 0 &&
          lp.passerId !== lastId &&
          this.time - lp.time < 6
        ) {
          assistId = lp.passerId;
          this.players[assistId].stats.assists++;
        }
      }
    }

    const goalLineX = scoringTeam === 0 ? P.length : 0;
    const fromX = ball.lastKickType === 'shot' ? ball.shotFromX : ball.x;
    const distanceLogical = Math.abs(goalLineX - fromX) * cfg.projection.scaleX;
    const skill =
      !ownGoal && ball.lastKickType === 'shot' && (distanceLogical > 140 || ball.shotCharge >= 0.76)
        ? 'COOL!'
        : 'GREAT!';

    this.score[scoringTeam]++;
    this.goalInfo = {
      side,
      scoringTeam,
      concedingTeam: conceding,
      scorerId,
      ownGoal,
      assistId,
      golden: this.goldenGoal,
      time: this.time,
      clock: this.timeLeft,
      distanceLogical,
      skill,
      lastKickType: ball.lastKickType,
    };
    this.goalSerial++;
    this.state = STATE.CELEBRATE;
    this.celebrateTimer = cfg.match.celebrateTime;
    this.matchOverAfterCelebrate = this.goldenGoal;
    this.kickoffTeam = conceding;
    this.ballController = null;
    this.passChain = [0, 0];
    ball.holder = null;
    ball.emitTrail = false;
    ball.shotActive = false;
    ball.passTargetId = -1;
    ball.passTeam = -1;

    // Goal celebration: the scoring outfielders sprint to the wire fence along
    // the far touchline (then celebrate there); their keeper and the conceding
    // team stay put with celebrate/dejected emotes. Camera zooms toward the group.
    const fenceY = PL.marginY + 2;
    const focusX = scorerId >= 0 && this.players[scorerId] ? this.players[scorerId].x : ball.x;
    const members = [];
    for (const p of this.players) {
      p.charging = false;
      p.charge = 0;
      p.sprinting = false;
      p.skillTimer = 0;
      p.state = 'normal';
      p.stateTimer = 0;
      p.slideTimer = 0;
      p.diveTimer = 0;
      p.charging = false;
      // Everyone lands on their feet for the celebration (no mid-air statues).
      p.z = 0;
      p.vz = 0;
      p.onGround = true;
      p.slideTimer = 0;
      p.diveTimer = 0;
      p.state = 'normal';
      p.stateTimer = 0;
      p.emote = p.team === scoringTeam ? 'celebrate' : 'dejected';
      p.emoteTime = 0;
      p.moveDirX = 0;
      p.moveDirY = 0;
      p.charge = 0;
      if (p.team === scoringTeam && !p.isGK) {
        p.emote = null; // run animation until they reach the fence
        members.push({
          id: p.id,
          x: clamp(p.x * 0.55 + focusX * 0.45 + (p.idx - 2) * 24, PL.marginX + 14, P.length - PL.marginX - 14),
          y: fenceY,
          reached: false,
        });
      }
    }
    this.celebration = { team: scoringTeam, fenceY, members };
    this.controlLock = [0, 0];
    this.crowdExcite = 2.5;
    if (this.fx) {
      this.fx.confetti();
      const S = cfg.fx.shake;
      this.fx.shake(S.goalMagnitude, S.goalTime);
      if (!ownGoal && scorerId >= 0) {
        this.fx.popup(skill, fromX, P.goalCenterY, 58, this.popupColor(scoringTeam));
      }
    }
  }

  onGoldenGoal() {
    this.goldenGoal = true;
    this.goldenTime = 0;
    this.goldenSerial++;
    this.passChain = [0, 0];
    this.crowdExcite = Math.max(this.crowdExcite, 0.8);
  }

  // ------------------------------------------------------------ main update
  fixedUpdate(dt) {
    this.time += dt;
    this.tick++;
    if (this.fx) this.fx.update(dt);
    if (this.crowdExcite > 0) this.crowdExcite = Math.max(0, this.crowdExcite - dt);

    if (this.state === STATE.MENU) {
      this._updateCamera(dt);
      return;
    }

    if (this.state === STATE.COUNTDOWN) {
      this.countdownRemaining -= dt;
      this._updateCamera(dt);
      if (this.countdownRemaining <= 0) {
        this.countdownRemaining = 0;
        this.state = STATE.PLAY;
        this.goFlashTimer = this.cfg.match.goFlashTime;
        for (const ai of this.teamAIs) ai.onKickoff();
      }
      return;
    }

    if (this.state === STATE.ENDED) {
      this.endedTime += dt;
      for (const p of this.players) if (p.emote) p.emoteTime += dt;
      this._updateCamera(dt);
      return;
    }

    if (this.state === STATE.CELEBRATE) {
      this.celebrateTimer -= dt;
      for (const p of this.players) clearIntent(this.intents[p.id]);
      // Scoring outfielders run to their spot at the wire fence and then celebrate.
      if (this.celebration && this.celebration.members) {
        const SX = this.cfg.projection.scaleX;
        const SY = this.cfg.projection.scaleY;
        for (const m of this.celebration.members) {
          const p = this.players[m.id];
          if (!p) continue;
          const intent = this.intents[p.id];
          if (m.reached) {
            p.emote = 'celebrate';
            continue;
          }
          const dx = (m.x - p.x) * SX;
          const dy = (m.y - p.y) * SY;
          const d = Math.hypot(dx, dy);
          if (d < 6) {
            m.reached = true;
            p.emote = 'celebrate';
            p.emoteTime = 0;
            p.moveDirX = 0;
            p.moveDirY = 0;
          } else {
            intent.moveX = dx / d;
            intent.moveY = dy / d;
            intent.celebrateRun = true;
          }
        }
      }
      for (const p of this.players) {
        p.savePrev();
        p.update(dt, this.intents[p.id], this);
      }
      this.ball.savePrev();
      const hit = stepBallPhysics(this, dt);
      this.ball.postStep(dt, this.time);
      if (hit) this.onPostHit(hit, this.ball);
      // The ball stays in the net during the celebration: keep it behind the
      // goal line and bleed off its speed so it settles instead of rolling
      // back out onto the pitch.
      if (this.goalInfo) {
        const b = this.ball;
        const P = this.cfg.pitch;
        const inX = P.ballRadius + 4;
        if (this.goalInfo.side === 'right') {
          if (b.x < P.length + inX) {
            b.x = P.length + inX;
            if (b.vx < 0) b.vx = 0;
          }
          b.prevX = Math.max(b.prevX, P.length + inX);
        } else {
          if (b.x > -inX) {
            b.x = -inX;
            if (b.vx > 0) b.vx = 0;
          }
          b.prevX = Math.min(b.prevX, -inX);
        }
        const damp = Math.exp(-4.5 * dt);
        b.vx *= damp;
        b.vy *= damp;
        b.shotActive = false;
        b.emitTrail = false;
      }
      this._updateCamera(dt);
      if (this.celebrateTimer <= 0) {
        this.celebrateTimer = 0;
        this.celebration = null;
        if (this.matchOverAfterCelebrate) {
          this._finishMatch();
        } else {
          this.placeForKickoff(this.kickoffTeam);
          this._beginCountdown('kickoff');
        }
      }
      return;
    }

    // ------------------------------------------------------------- PLAY state
    this._updateAutoControl(0, dt);
    this._updateAutoControl(1, dt);
    this._processHumanActions();

    for (let team = 0; team < 2; team++) {
      const ctrl = this.humanTeams[team] ? this.controlled[team] : -1;
      this.teamAIs[team].update(dt, ctrl);
    }
    this._buildHumanIntents();

    for (const p of this.players) p.savePrev();
    this.ball.savePrev();
    this.ballController = null;

    for (const p of this.players) {
      p.update(dt, this.intents[p.id], this);
    }
    this.ball.prevX = this.ball.x;
    this.ball.prevY = this.ball.y;
    this.ball.prevZ = this.ball.z;

    // Contacts, tackles, keeper catches, blocks and close control
    resolvePlayerContacts(this);
    let ballHit = 0;
    if (!this.ball.holder) {
      const caught = resolveGoalkeeperCatch(this);
      if (!caught) resolveBallControl(this, dt);
    }
    if (this.ball.holder) {
      this._syncHeldBall(this.ball.holder);
    } else {
      ballHit = stepBallPhysics(this, dt);
    }
    this.ball.postStep(dt, this.time);
    if (ballHit) this.onPostHit(ballHit, this.ball);

    // Goal?
    const side = checkGoal(this);
    if (side) {
      this.onGoal(side);
      this._updateCamera(dt);
      return;
    }

    if (this.goFlashTimer > 0) this.goFlashTimer = Math.max(0, this.goFlashTimer - dt);

    // Clock
    if (!this.goldenGoal) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        if (this.score[0] === this.score[1]) this.onGoldenGoal();
        else {
          this._finishMatch();
          return;
        }
      }
    } else {
      this.goldenTime += dt;
    }

    this._updateCamera(dt);
  }
}

export { STATE, projectX, projectGroundY, lerp };
export default MatchEngine;
