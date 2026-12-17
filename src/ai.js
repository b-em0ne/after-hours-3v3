// ---------------------------------------------------------------------------
// ai.js — TeamAI drives every non-human-controlled player: CPU teams use it
// for all four players; human teams use it for AI teammates and the goalkeeper.
//
// It reads world state, writes intents for the shared Player controller, and
// calls the shared pass/dive actions. Difficulty changes only reaction time
// (how often decisions and targets refresh, including keeper reactions) and
// accuracy (shot aim/power error and pass direction error).
// ---------------------------------------------------------------------------

import {
  clamp,
  groundDistScreen,
  dirIndexFromXY,
  rotateDir,
} from './math.js';
import { clearIntent } from './player.js';

export class TeamAI {
  constructor(engine, team) {
    this.engine = engine;
    this.cfg = engine.cfg;
    this.team = team;
    this.players = engine.players.slice(team * 4, team * 4 + 4);
    this.difficulty = 'medium';
    this.rngState = (0x51f15e2d ^ Math.imul(team + 1, 0x9e3779b1)) >>> 0;

    this.reactionTimer = 0;
    this.passThinkTimer = 0;
    this.tackleTimer = 0;
    this.shotCooldown = 0;

    this.planActive = false;
    this.planPlayerId = -1;
    this.planCharge = 0.5;
    this.planAimX = 1;
    this.planAimY = 0;
    this.planHold = 0;
    this.planReleasedTick = -1;

    this.keeperTargetX = 0;
    this.keeperTargetY = 0;
    this.activeIdx = 3;

    this._tmp = { x: 0, y: 0 };
    this._tmp2 = { x: 0, y: 0 };
    this.configure('medium');
  }

  configure(difficulty) {
    this.difficulty = difficulty;
    this.onKickoff();
  }

  _skill() {
    const ai = this.cfg.ai;
    return this.engine.humanTeams[this.team] ? ai.teammate : ai[this.difficulty];
  }

  onKickoff() {
    this.reactionTimer = 0;
    this.passThinkTimer = 0.7;
    this.tackleTimer = 0.7;
    this.shotCooldown = 0.4;
    this.planActive = false;
    this.planPlayerId = -1;
    this.planHold = 0;
    this.planReleasedTick = -1;
    this.activeIdx = 3;
    for (const p of this.players) {
      p.charging = false;
      p.charge = 0;
      p.holdTimer = 0;
    }
    const gk = this.players[0];
    const ownX = this.engine.ownGoalX(this.team);
    const d = this.engine.attackDir(this.team);
    this.keeperTargetX = ownX + d * 38;
    this.keeperTargetY = this.cfg.pitch.goalCenterY;
    gk.homeX = this.keeperTargetX;
    gk.homeY = this.keeperTargetY;
  }

  // ------------------------------------------------------------------- rng
  _rand() {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  _range(a, b) {
    return a + (b - a) * this._rand();
  }

  _gauss() {
    const g = (this._rand() + this._rand() + this._rand() - 1.5) * 2;
    return clamp(g, -2.3, 2.3);
  }

  _screenDist(a, bx, by) {
    return groundDistScreen(this.cfg, a.x, a.y, bx, by);
  }

  _nearestOpponentDist(p) {
    const cfg = this.cfg;
    let best = Infinity;
    for (const o of this.engine.players) {
      if (o.team === this.team) continue;
      const d = groundDistScreen(cfg, p.x, p.y, o.x, o.y);
      if (d < best) best = d;
    }
    return best;
  }

  /** Number of opponents close to the straight screen line from (x0,y0) to (x1,y1). */
  _laneBlockers(x0, y0, x1, y1, startFrac = 0.08, endFrac = 0.92) {
    const cfg = this.cfg;
    const sx = cfg.projection.scaleX;
    const sy = cfg.projection.scaleY;
    const S = cfg.ai.shot.laneBlockDist;
    const ax = x0 * sx;
    const ay = y0 * sy;
    const bx = x1 * sx;
    const by = y1 * sy;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let count = 0;
    for (const o of this.engine.players) {
      if (o.team === this.team) continue;
      const ox = o.x * sx;
      const oy = o.y * sy;
      const t = ((ox - ax) * dx + (oy - ay) * dy) / len2;
      if (t < startFrac || t > endFrac) continue;
      const px = ax + dx * t;
      const py = ay + dy * t;
      if (Math.hypot(ox - px, oy - py) <= S) count++;
    }
    return count;
  }

  // ------------------------------------------------------------- movement
  _moveToward(p, tx, ty, intent, canSprint) {
    const cfg = this.cfg;
    const dx = (tx - p.x) * cfg.projection.scaleX;
    const dy = (ty - p.y) * cfg.projection.scaleY;
    const d = Math.hypot(dx, dy);
    if (d < 1.1) {
      intent.moveX = 0;
      intent.moveY = 0;
      intent.sprintHeld = false;
      return d;
    }
    intent.moveX = dx / d;
    intent.moveY = dy / d;
    intent.sprintHeld = !!(canSprint && d > 68 && p.stamina > 22 && !p.charging);
    return d;
  }

  _dirTo(p, target, out) {
    const cfg = this.cfg;
    const dx = (target.x - p.x) * cfg.projection.scaleX;
    const dy = (target.y - p.y) * cfg.projection.scaleY;
    const d = Math.hypot(dx, dy);
    if (d < 1e-4) {
      out.x = p.faceX;
      out.y = p.faceY;
      return d;
    }
    out.x = dx / d;
    out.y = dy / d;
    return d;
  }

  // ------------------------------------------------------ formation targets
  _computeFormationTarget(idx, poss, carrier, passedTarget) {
    const cfg = this.cfg;
    const P = cfg.pitch;
    const F = cfg.ai.formation;
    const PL = cfg.player;
    const p = this.players[idx];
    const team = this.team;
    const d = this.engine.attackDir(team);
    const ownX = this.engine.ownGoalX(team);
    const L = P.length;
    const D = P.depth;
    const cy = P.goalCenterY;
    const ball = this.engine.ball;
    const prog = clamp((ball.x - ownX) * d, 0, L);
    const press = poss > 0 ? 0.5 + 0.5 * (poss === 1 ? 1 : poss) : poss < 0 ? 0.5 + 0.5 * (poss === -1 ? 1 : -poss) : 0;

    let progT;
    let y;
    if (p.role === 'DEF') {
      progT = F.defMin + (F.defMax - F.defMin) * (prog / L);
      y = cy + (ball.y - cy) * F.defYCenterPull;
      if (poss > 0) progT += F.attackPushDef * press;
      else if (poss < 0) progT -= F.defendDropDef * press;
    } else if (p.role === 'MID') {
      progT = F.midMin + (F.midMax - F.midMin) * (prog / L);
      y = (ball.y < cy ? cy + F.midYSwitch : cy - F.midYSwitch) + (ball.y - cy) * F.midYPull;
      if (poss > 0) progT += F.attackPushMid * press;
      else if (poss < 0) progT -= F.defendDropMid * press;
    } else {
      progT = F.fwdMin + (F.fwdMax - F.fwdMin) * (prog / L);
      y = cy + (ball.y < cy ? F.fwdYOffset : -F.fwdYOffset) + (ball.y - cy) * F.fwdYPull;
      if (poss > 0) progT += F.attackPushFwd * press;
      else if (poss < 0) progT -= F.defendDropFwd * press;
    }

    // Attacking runs and defensive shape relative to the ball (world-x offsets
    // scaled by 2/3 for the 1280-long pitch).
    if (poss > 0.5) {
      if (p.role === 'FWD') progT = Math.max(progT, prog + 133);
      else if (p.role === 'MID') progT = Math.max(progT, prog + 30);
    } else if (poss < -0.5) {
      if (p.role === 'DEF') progT = Math.min(progT, Math.max(97, prog - 72));
      else if (p.role === 'MID') progT = Math.min(progT, Math.max(163, prog - 21));
    }

    // Limits: never stand in our own goal area; attackers stay a stride from the goal line
    const minProg = p.role === 'DEF' ? 75 : p.role === 'MID' ? 130 : 175;
    const maxProg = p.role === 'FWD' ? L - 70 : p.role === 'MID' ? L - 100 : L - 220;
    progT = clamp(progT, minProg, maxProg);
    let tx = ownX + d * progT;
    let ty = clamp(y, 100, D - 100);

    // Spacing: don't stack on top of teammates (or the ball carrier)
    const sx = cfg.projection.scaleX;
    const sy = cfg.projection.scaleY;
    for (let j = 1; j <= 3; j++) {
      if (j === idx) continue;
      const o = this.players[j];
      let ox = o.x;
      let oy = o.y;
      if (passedTarget && passedTarget.idx === j) {
        ox = passedTarget.x;
        oy = passedTarget.y;
      }
      const ddx = (tx - ox) * sx;
      const ddy = (ty - oy) * sy;
      const dist = Math.hypot(ddx, ddy);
      if (dist < F.spacingMin) {
        const push = (F.spacingMin - dist + 8) / sy;
        const signY = ty >= oy ? 1 : -1;
        ty += signY * push * 0.65;
        tx += (tx >= ox ? 1 : -1) * ((F.spacingMin - dist + 8) / sx) * 0.35;
      }
    }
    if (poss > 0 && carrier && carrier.idx !== idx) {
      const ddx = (tx - carrier.x) * sx;
      const ddy = (ty - carrier.y) * sy;
      const dist = Math.hypot(ddx, ddy);
      if (dist < 44) {
        const signY = ty >= carrier.y ? 1 : -1;
        ty += (signY * (44 - dist + 6)) / sy * 0.9;
      }
    }
    ty = clamp(ty, 100, D - 100);
    tx = clamp(tx, PL.marginX + 40, L - PL.marginX - 40);
    p.homeX = tx;
    p.homeY = ty;
  }

  _updateChaseTarget(p, carrier, ball, passedTarget) {
    const cfg = this.cfg;
    const P = cfg.pitch;
    const D = P.depth;
    const PL = cfg.player;
    if (passedTarget && passedTarget === p) {
      // Receiver: run onto the pass
      const lead = 0.26;
      p.chaseX = clamp(ball.x + ball.vx * lead, PL.marginX, P.length - PL.marginX);
      p.chaseY = clamp(ball.y + ball.vy * lead, PL.marginY, P.depth - PL.marginY);
      return;
    }
    if (carrier === p) {
      // AI ball carrier: dribble toward the opponent goal, steering around pressure.
      const d = this.engine.attackDir(this.team);
      const goalX = this.engine.targetGoalX(this.team);
      const gy = P.goalCenterY;
      let tx = goalX - d * 31;
      let ty = gym(gy, p, ball);
      // steer around the nearest opponent
      let nearest = null;
      let nd = Infinity;
      for (const o of this.engine.players) {
        if (o.team === this.team) continue;
        const od = groundDistScreen(cfg, p.x, p.y, o.x, o.y);
        if (od < nd) {
          nd = od;
          nearest = o;
        }
      }
      if (nearest && nd < 34) {
        const side = p.y >= nearest.y ? 1 : -1;
        const away = ((34 - nd) / cfg.projection.scaleY) * 0.9;
        ty += side * away;
      }
      // if very close to the goal line and still not shooting, curl toward a better angle
      if (Math.abs(goalX - p.x) < 45) {
        ty = gy + (p.y >= gy ? 31 : -31);
      }
      p.chaseX = clamp(tx, PL.marginX + 27, P.length - PL.marginX - 27);
      p.chaseY = clamp(ty, 92, D - 92);
      return;
    }
    // Chase the predicted ball position.
    const speedLogical = Math.max(160, Math.hypot(ball.vx, ball.vy / cfg.projection.depthFactor) * cfg.projection.scaleX);
    const dSelf = groundDistScreen(cfg, p.x, p.y, ball.x, ball.y);
    const lead = ball.holder ? 0 : clamp(dSelf / (speedLogical + 120), 0.04, 0.34);
    p.chaseX = clamp(ball.x + ball.vx * lead, PL.marginX, P.length - PL.marginX);
    p.chaseY = clamp(ball.y + ball.vy * lead, PL.marginY, P.depth - PL.marginY);
  }

  // ------------------------------------------------------------ goalkeeper
  _updateKeeperTarget(ball) {
    const cfg = this.cfg;
    const P = cfg.pitch;
    const PL = cfg.player;
    const gk = this.players[0];
    const team = this.team;
    const d = this.engine.attackDir(team);
    const ownX = this.engine.ownGoalX(team);
    const gy = P.goalCenterY;
    const gy0 = gy - P.goalHalfWidth;
    const gy1 = gy + P.goalHalfWidth;
    const lineX = ownX + d * 30;
    let tx = lineX;
    let ty = clamp(gy + (ball.y - gy) * 0.5, gy0 + 14, gy1 - 14);

    // Shot stopping: predict where the ball will cross the keeper's line.
    const towardsOwnGoal = -d;
    if (ball.vx * towardsOwnGoal > 90) {
      const t = (lineX - ball.x) / ball.vx;
      if (t > 0 && t < 1.0) {
        const predY = ball.y + ball.vy * t;
        ty = clamp(gy + (predY - gy) * 0.9, gy0 + 8, gy1 - 8);
      }
    }

    // Rush loose balls inside the six-yard-ish area when no opponent is closer.
    const progFromOwnGoal = (ball.x - ownX) * d;
    if (!ball.holder && !ball.shotActive && progFromOwnGoal > 0 && progFromOwnGoal < PL.gkMaxRushX) {
      const dBall = groundDistScreen(cfg, gk.x, gk.y, ball.x, ball.y);
      let oppNear = Infinity;
      for (const o of this.engine.players) {
        if (o.team === team) continue;
        const od = groundDistScreen(cfg, o.x, o.y, ball.x, ball.y);
        if (od < oppNear) oppNear = od;
      }
      if (dBall < 60 || dBall < oppNear + 3) {
        const lead = clamp(dBall / 380, 0.04, 0.16);
        tx = clamp(ball.x + ball.vx * lead, Math.min(ownX + d * 34, ownX + d * PL.gkMaxRushX), Math.max(ownX + d * 34, ownX + d * PL.gkMaxRushX));
        ty = clamp(ball.y + ball.vy * lead, gy0 - 12, gy1 + 12);
      }
    }
    this.keeperTargetX = tx;
    this.keeperTargetY = clamp(ty, gy - P.goalHalfWidth - 16, gy + P.goalHalfWidth + 16);
  }

  _distributeKeeper(gk) {
    const engine = this.engine;
    const A = this._skill();
    const ball = engine.ball;
    const d = engine.attackDir(this.team);
    let target = engine.selectPassTarget(gk, d, 0, false);
    let outlet = false;
    if (!target) {
      target = engine.selectOutletTarget(gk);
      outlet = true;
    }
    if (!target) return false;
    const lofted = true; // keepers always distribute over the top of nearby pressers
    const errorAngle = this._gauss() * A.passError;
    void outlet;
    const speedScale = 1 + this._gauss() * A.passError * 0.45;
    const ok = engine.performPass(gk, target, lofted, { errorAngle, speedScale });
    if (ok) {
      gk.holdTimer = 0;
      if (engine.humanTeams[this.team]) {
        engine.controlled[this.team] = target.idx;
        engine.controlLock[this.team] = 0.55;
      }
    }
    return ok;
  }

  _updateKeeper(dt, controlledIdx, ball, reactDue) {
    const cfg = this.cfg;
    const PL = cfg.player;
    const gk = this.players[0];
    const engine = this.engine;

    if (ball.holder === gk) {
      gk.holdTimer += dt;
      if (gk.idx === controlledIdx) {
        // Human keeper: the engine handles movement/pass/shoot. Emergency auto-punt only.
        if (gk.holdTimer >= PL.gkHoldTimeHuman) this._distributeKeeper(gk);
      } else {
        const intent = engine.intents[gk.id];
        intent.moveX = 0;
        intent.moveY = 0;
        intent.sprintHeld = false;
        intent.shootHeld = false;
        intent.skillDown = false;
        intent.tackleDown = false;
        intent.aimX = 0;
        intent.aimY = 0;
        if (gk.holdTimer >= PL.gkHoldTimeAi) this._distributeKeeper(gk);
      }
      return;
    }

    if (gk.idx === controlledIdx) return; // human keeper without ball (rare)

    const intent = engine.intents[gk.id];
    // Dive to hold shots, drives and crosses that are heading for goal just
    // outside standing catch reach. Keeper dives reach much further than the
    // standing catch radius and end with the keeper holding the ball.
    if (
      reactDue &&
      gk.state === 'normal' &&
      gk.onGround &&
      !ball.holder &&
      ball.z <= PL.gkCatchHeight + 12
    ) {
      const P = cfg.pitch;
      const d = engine.attackDir(this.team);
      const lineX = engine.ownGoalX(this.team) + d * 30;
      const gy = P.goalCenterY;
      const gy0 = gy - P.goalHalfWidth;
      const gy1 = gy + P.goalHalfWidth;
      const incoming = ball.vx * -d;
      if (incoming > 120) {
        const t = (lineX - ball.x) / ball.vx;
        if (t > 0.015 && t < 0.46) {
          const predY = ball.y + ball.vy * t;
          // Only dive when the ball is actually heading towards the mouth.
          if (predY > gy0 - 26 && predY < gy1 + 26) {
            const errY = predY - gk.y;
            const errLogical = errY * cfg.projection.scaleY;
            // Anything wider than the comfortable body/standing-catch zone is
            // a diving save (even shots that will pass close to the keeper).
            if (Math.abs(errLogical) > PL.gkCatchRadius * 0.45) {
              const dirY = errY >= 0 ? 1 : -1;
              const forward = clamp(Math.abs(t) * 0.7, 0.06, 0.32);
              const ny = 1 / Math.hypot(forward, 1);
              // Choose a launch speed whose decelerating dive stops just past
              // the predicted crossing point: long enough to be a proper
              // dive, short enough not to overshoot the ball.
              const a = PL.gkAccel * PL.gkDiveDecelFactor; // scalar decel (units/s²)
              const wantLogical = Math.min(Math.abs(errLogical) * 1.1 + 3, 60);
              let vVert = Math.sqrt((2 * a * wantLogical) / cfg.projection.scaleX);
              vVert = Math.min(vVert, PL.gkDiveSpeed * 0.98 * ny);
              const vTotal = Math.max(70, vVert / ny);
              gk.startDive(engine, d * forward, dirY, vTotal);
            }
          }
        }
      }
    }

    if (gk.state === 'dive') return; // dive trajectory handled by Player
    this._moveToward(gk, this.keeperTargetX, this.keeperTargetY, intent, false);
    intent.shootHeld = false;
    intent.skillDown = false;
    intent.aimX = 0;
    intent.aimY = 0;
  }

  // --------------------------------------------------------- carrier brain
  _evaluateCarrier(p, ball) {
    const engine = this.engine;
    const cfg = this.cfg;
    const PL = cfg.player;
    const P = cfg.pitch;
    const A = cfg.ai;
    const S = A.shot;
    const skill = this._skill();
    const d = engine.attackDir(this.team);
    const goalX = engine.targetGoalX(this.team);
    const gy = P.goalCenterY;
    const gy0 = gy - P.goalHalfWidth;
    const gy1 = gy + P.goalHalfWidth;
    const intent = engine.intents[p.id];

    const distGoal = this._screenDist(p, goalX, gy);
    const pressure = this._nearestOpponentDist(p);
    const blockers = this._laneBlockers(ball.x, ball.y, goalX, gy, 0.08, 0.9);
    const inRange = distGoal <= A.shotRange;
    const inLongRange = distGoal <= A.longShotRange;
    const side = p.idx % 2 === 0 ? 0 : 1;
    void side;

    // ---- Pass evaluation ----
    if (this.passThinkTimer <= 0) {
      this.passThinkTimer = this._range(A.passCooldownMin, A.passCooldownMax);
      let wantPass = false;
      const underPressure = pressure < A.pressureRadius;
      if (underPressure && (!inRange || blockers > 0 || this._rand() < 0.4)) wantPass = true;
      else if (blockers > 0 && distGoal > A.closeShotRange && this._rand() < 0.55) wantPass = true;
      else if (distGoal > A.shotRange * 0.95 && this._rand() < 0.24) wantPass = true;
      else if (p.role === 'DEF' && (ball.x - engine.ownGoalX(this.team)) * d < P.length * 0.28 && this._rand() < 0.5) wantPass = true;
      if (wantPass) {
        const target = engine.selectPassTarget(p, d, 0, false);
        if (target) {
          const dS = groundDistScreen(cfg, ball.x, ball.y, target.x, target.y);
          if (dS <= A.passMaxDistance || underPressure) {
            const errorAngle = this._gauss() * skill.passError;
            const speedScale = 1 + this._gauss() * skill.passError * 0.4;
            const lofted = (blockers > 0 && dS > 85 && this._rand() < 0.65) || (dS > 205 && this._rand() < 0.5);
            engine.performPass(p, target, lofted, { errorAngle, speedScale });
            this.shotCooldown = Math.max(this.shotCooldown, 0.35);
            return true;
          }
        }
      }
    }

    // ---- Shot evaluation ----
    if (this.shotCooldown > 0) return false;
    // If the lane is crowded from range under pressure, prefer to keep moving/passing next think.
    if (!inRange && !(inLongRange && blockers === 0 && pressure > A.pressureRadius && this._rand() < 0.3)) {
      return false;
    }

    // Pick a corner away from the keeper.
    const oppGk = engine.players[(1 - this.team) * 4];
    let targetSide = 1;
    if (oppGk) {
      const rel = oppGk.y - gy;
      if (rel > 10) targetSide = -1;
      else if (rel < -10) targetSide = 1;
      else targetSide = this._rand() < 0.5 ? -1 : 1;
    }
    const cornerDepth = 10 + this._rand() * 10;
    let targetY = gy + targetSide * (P.goalHalfWidth - cornerDepth);
    if (this._rand() < 0.25) {
      targetY = gy + (this._rand() * 2 - 1) * (P.goalHalfWidth - 20);
    }
    targetY = clamp(targetY, gy0 + 9, gy1 - 9);

    const dxS = (goalX - ball.x) * cfg.projection.scaleX;
    const dyS = (targetY - ball.y) * cfg.projection.scaleY;
    const dl = Math.hypot(dxS, dyS) || 1;
    const dirX = dxS / dl;
    const dirY = dyS / dl;

    // Accuracy error (angle) and power error
    const errAngle = this._gauss() * skill.aimError;
    rotateDir(dirX, dirY, errAngle, this._tmp2);
    let charge = clamp(S.chargeBase + distGoal * S.chargePerLogical, 0.35, S.chargeMax);
    if (pressure < A.pressureRadius) charge -= S.pressureChargePenalty;
    charge += this._gauss() * skill.aimError * 0.35;
    charge = clamp(charge, PL.chargeMin + 0.02, 1);

    this.planActive = true;
    this.planPlayerId = p.id;
    this.planCharge = charge;
    this.planAimX = this._tmp2.x;
    this.planAimY = this._tmp2.y;
    this.planHold = 0;

    intent.shootHeld = true;
    intent.aimX = this.planAimX;
    intent.aimY = this.planAimY;
    intent.moveX = 0;
    intent.moveY = 0;
    intent.sprintHeld = false;
    return true;
  }

  // ------------------------------------------------------------- main update
  update(dt, controlledIdx) {
    const engine = this.engine;
    const cfg = this.cfg;
    const A = cfg.ai;
    const P = cfg.pitch;
    const PL = cfg.player;
    const team = this.team;
    const teamPlayers = this.players;
    const gk = teamPlayers[0];
    const ball = engine.ball;

    // Timers
    this.reactionTimer -= dt;
    this.passThinkTimer -= dt;
    this.tackleTimer = Math.max(0, this.tackleTimer - dt);
    this.shotCooldown = Math.max(0, this.shotCooldown - dt);
    const reactDue = this.reactionTimer <= 0;
    if (reactDue) {
      const skill = this._skill();
      this.reactionTimer = Math.max(0.03, skill.reaction);
    }

    // Clear intents for every AI-controlled player this tick.
    for (let idx = 0; idx < 4; idx++) {
      if (idx === controlledIdx) continue;
      clearIntent(engine.intents[teamPlayers[idx].id]);
    }

    // Possession assessment (from last tick's resolved state)
    let poss = 0;
    if (ball.holder) poss = ball.holder.team === team ? 1 : -1;
    else if (engine.ballController) poss = engine.ballController.team === team ? 1 : -1;
    else if (ball.lastTouchTeam === team) poss = 0.55;
    else if (ball.lastTouchTeam >= 0) poss = -0.55;

    // Who is on the ball, and who is our AI chaser/receiver?
    let carrier = null;
    if (ball.holder) {
      if (ball.holder.team === team && !ball.holder.isGK) carrier = ball.holder;
    } else if (engine.ballController && engine.ballController.team === team && !engine.ballController.isGK) {
      carrier = engine.ballController;
    }

    const passedTarget = ball.passTargetId >= 0 ? engine.players[ball.passTargetId] : null;
    let chaser = null;
    let bestScore = Infinity;
    for (let idx = 1; idx <= 3; idx++) {
      const p = teamPlayers[idx];
      if (idx === controlledIdx) continue;
      let score = groundDistScreen(cfg, p.x, p.y, ball.x, ball.y);
      if (passedTarget === p) score -= 1000;
      if (carrier === p) score -= 500;
      if (p.state === 'stunned' || p.state === 'slide') score += 40;
      if (score < bestScore) {
        bestScore = score;
        chaser = p;
      }
    }
    if (carrier && carrier.idx !== controlledIdx) chaser = carrier;
    // Pass target on our team gets priority if it is an AI player
    if (passedTarget && passedTarget.team === team && passedTarget.idx !== 0 && passedTarget.idx !== controlledIdx) {
      chaser = passedTarget;
    }
    // Nobody chases a ball that is being held by a goalkeeper (ours or theirs):
    // our players offer outlets, theirs hold their defensive shape.
    if (ball.holder) chaser = null;

    // On a human team, AI teammates don't crowd the human-controlled player off the ball.
    if (controlledIdx >= 1 && controlledIdx <= 3) {
      const ctrl = teamPlayers[controlledIdx];
      if (ctrl && chaser && chaser !== passedTarget && chaser !== carrier) {
        const dCh = groundDistScreen(cfg, chaser.x, chaser.y, ball.x, ball.y);
        const dCtrl = groundDistScreen(cfg, ctrl.x, ctrl.y, ball.x, ball.y);
        const ctrlBusy = ctrl.state === 'stunned' || ctrl.state === 'slide';
        if (!(dCh + 26 < dCtrl || (ctrlBusy && dCh < dCtrl))) chaser = null;
      }
    }

    // Reaction-gated target updates (slow reactions chase stale targets)
    if (reactDue) {
      if (chaser) this._updateChaseTarget(chaser, carrier, ball, passedTarget);
      this._updateKeeperTarget(ball);
      for (let idx = 1; idx <= 3; idx++) {
        if (idx === controlledIdx) continue;
        this._computeFormationTarget(idx, poss, carrier, passedTarget);
      }
    }

    // Goalkeeper (AI movement, holding, distribution, dives)
    this._updateKeeper(dt, controlledIdx, ball, reactDue);
    // If a pass was released earlier this tick (by the keeper or a human
    // teammate), don't run stale on-ball logic for last tick's carrier.
    const passAlreadyThisTick = engine.lastPassTick === engine.tick;

    // Shot plan lifecycle
    if (this.planActive && passAlreadyThisTick) {
      const pp = engine.players[this.planPlayerId];
      if (pp && pp.charging) {
        pp.charging = false;
        pp.charge = 0;
      }
      this.planActive = false;
    }
    if (this.planActive) {
      const p = engine.players[this.planPlayerId];
      const intent = engine.intents[p.id];
      const stillOurs =
        !ball.holder &&
        (engine.ballController === p || engine.time < ball.lastKickTime + 0.06) &&
        p.team === team;
      if (p.idx === controlledIdx || !stillOurs || p.state !== 'normal') {
        if (p.charging) {
          p.charging = false;
          p.charge = 0;
        }
        intent.shootHeld = false;
        this.planActive = false;
        this.shotCooldown = 0.3;
      } else {
        this.planHold += dt;
        intent.shootHeld = true;
        intent.aimX = this.planAimX;
        intent.aimY = this.planAimY;
        // Keep running along the shooting lane while winding up: a stationary
        // shooter is far too easy to slide-tackle, and the moving shot reads
        // much better. Aim stays locked on via the intent override.
        intent.moveX = this.planAimX;
        intent.moveY = this.planAimY;
        intent.sprintHeld = false;
        const targetHold = this.planCharge * PL.chargeTime;
        const ready = (p.charging && p.charge >= this.planCharge - 0.012) || this.planHold >= targetHold + 0.32;
        if (ready) {
          // Release: keep aim override, zero movement, drop shootHeld -> Player shoots this tick.
          intent.shootHeld = false;
          intent.moveX = 0;
          intent.moveY = 0;
          this.planActive = false;
          this.shotCooldown = 0.55;
          this.planReleasedTick = engine.tick;
        }
      }
    }

    // Carrier decisions (AI on-ball passing/shooting)
    let chaserActed = passAlreadyThisTick;
    if (!passAlreadyThisTick && !this.planActive && this.planReleasedTick !== engine.tick && carrier && carrier.idx !== controlledIdx && carrier !== gk) {
      if (reactDue) {
        const acted = this._evaluateCarrier(carrier, ball);
        if (acted) chaserActed = true;
      }
    }

    // Chaser / receiver / carrier movement + tackle attempts
    if (chaser && chaser.idx !== controlledIdx) {
      const intent = engine.intents[chaser.id];
      const inPlan = this.planActive && this.planPlayerId === chaser.id;
      const justReleased = this.planReleasedTick === engine.tick && this.planPlayerId === chaser.id;
      if (!inPlan && !chaserActed && !justReleased) {
        this._moveToward(chaser, chaser.chaseX, chaser.chaseY, intent, true);
        if (
          reactDue &&
          this.tackleTimer <= 0 &&
          chaser !== carrier &&
          chaser.state === 'normal' &&
          chaser.onGround &&
          chaser.z <= 1 &&
          chaser.slideCooldown <= 0 &&
          !ball.holder
        ) {
          const oppCtrl =
            engine.ballController && engine.ballController.team !== team ? engine.ballController : null;
          const target = oppCtrl || ball;
          const dT = this._dirTo(chaser, target, this._tmp);
          const range = oppCtrl ? A.tackleThreatRange : A.tackleRange;
          if (dT <= range) {
            const skill = this._skill();
            const r = this._rand();
            if (oppCtrl) {
              if (r < A.tackleAggression) {
                intent.moveX = this._tmp.x;
                intent.moveY = this._tmp.y;
                intent.tackleDown = true;
                this.tackleTimer = A.tackleCooldown;
              }
            } else if (r < 0.32) {
              intent.moveX = this._tmp.x;
              intent.moveY = this._tmp.y;
              intent.tackleDown = true;
              this.tackleTimer = A.tackleCooldown;
            }
            void skill;
          }
        }
      } else if (justReleased) {
        intent.moveX = 0;
        intent.moveY = 0;
        intent.sprintHeld = false;
      }
    }

    // Off-ball AI players keep shape, offer passing options and defend space
    for (let idx = 1; idx <= 3; idx++) {
      const p = teamPlayers[idx];
      if (idx === controlledIdx) continue;
      if (p === chaser) continue;
      if (this.planActive && this.planPlayerId === p.id) continue;
      const intent = engine.intents[p.id];
      this._moveToward(p, p.homeX, p.homeY, intent, true);
    }

    // Active player for HUD stamina bar
    if (ball.holder === gk) this.activeIdx = 0;
    else if (carrier) this.activeIdx = carrier.idx;
    else if (chaser) this.activeIdx = chaser.idx;
    else if (controlledIdx >= 0) this.activeIdx = controlledIdx;
  }
}

// Tiny helper kept separate so the dribble target reads clearly above.
function gym(gy, p, ball) {
  return clamp(gy + (p.y - gy) * 0.34 + (ball.y - gy) * 0.12, 100, 9999);
}

export default TeamAI;
