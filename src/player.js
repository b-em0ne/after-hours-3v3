// ---------------------------------------------------------------------------
// player.js — one of the 8 actors (3 outfield + GK per team). Moves in 8
// directions on the ground plane, performs freestyle skill moves (feints /
// spins / flicks — players never jump), slide-tackles, charges/aims shots,
// gets stunned, and (for goalkeepers) dives and holds the ball.
// All actions receive an intent; humans and AI use the same controller.
// ---------------------------------------------------------------------------

import {
  clamp,
  approach,
  dirIndexFromXY,
  normalize2,
  projectX,
  projectGroundY,
  screenDeltaX,
  screenDeltaY,
} from './math.js';

export function createIntent() {
  return {
    moveX: 0,
    moveY: 0,
    sprintHeld: false,
    shootHeld: false,
    skillDown: false,
    tackleDown: false,
    aimX: 0,
    aimY: 0,
  };
}

export function clearIntent(intent) {
  intent.moveX = 0;
  intent.moveY = 0;
  intent.sprintHeld = false;
  intent.shootHeld = false;
  intent.skillDown = false;
  intent.tackleDown = false;
  intent.aimX = 0;
  intent.aimY = 0;
  return intent;
}

function clampToField(p, cfg) {
  const P = cfg.pitch;
  const PL = cfg.player;
  const marginX = p.isGK ? PL.gkMarginFromLine : PL.marginX;
  if (p.x < marginX) {
    p.x = marginX;
    if (p.vx < 0) p.vx = 0;
  } else if (p.x > P.length - marginX) {
    p.x = P.length - marginX;
    if (p.vx > 0) p.vx = 0;
  }
  if (p.y < PL.marginY) {
    p.y = PL.marginY;
    if (p.vy < 0) p.vy = 0;
  } else if (p.y > P.depth - PL.marginY) {
    p.y = P.depth - PL.marginY;
    if (p.vy > 0) p.vy = 0;
  }
}

export class Player {
  constructor(cfg, id, team, idx, role, isGK, palette) {
    this.cfg = cfg;
    this.id = id;
    this.team = team;
    this.idx = idx;
    this.role = role; // 'GK' | 'DEF' | 'MID' | 'FWD'
    this.isGK = isGK;
    this.palette = palette; // visual palette chosen by engine/sprites
    this.stats = { goals: 0, shots: 0, passes: 0, tackles: 0, saves: 0, assists: 0 };
    this.homeX = 0;
    this.homeY = 0;
    this.reset(cfg.pitch.length * 0.5, cfg.pitch.depth * 0.5, 1, 0);
  }

  reset(x, y, faceX, faceY) {
    const PL = this.cfg.player;
    this.x = x;
    this.y = y;
    this.z = 0;
    this.prevX = x;
    this.prevY = y;
    this.prevZ = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    const fl = Math.hypot(faceX, faceY) || 1;
    this.faceX = faceX / fl;
    this.faceY = faceY / fl;
    this.faceDir = dirIndexFromXY(this.faceX, this.faceY);
    this.moveDirX = 0;
    this.moveDirY = 0;

    this.state = 'normal'; // normal | slide | stunned | dive
    this.stateTimer = 0;
    this.slideTimer = 0;
    this.slideCooldown = 0;
    this.slideDirX = this.faceX;
    this.slideDirY = this.faceY;
    this.slideHitDone = false;
    this.slideBallDone = false;
    this.slideHitPlayer = false;
    this.diveTimer = 0;
    this.diveDirX = 0;
    this.diveDirY = 0;

    this.onGround = true;

    // Freestyle skill move (aesthetic + small burst of pace / quicker touch).
    this.skillTimer = 0;
    this.skillDuration = PL.skill.duration;
    this.skillCooldown = 0;
    this.skillKind = -1; // 0 stepover, 1 spin, 2 flick, 3 rainbow, 4 elastico, 5 hocus pocus
    this.skillDirX = this.faceX;
    this.skillDirY = this.faceY;
    this.skillBoostMul = 1;
    this.nextBasicSkill = 0; // plain Skill presses cycle 0 → 1 → 2

    // Combo input memory: recent quick direction taps + last performed combo id.
    this.dirHistory = [];
    this.signX = 0;
    this.signY = 0;
    this.lastCombo = null;

    this.stamina = PL.staminaMax;
    this.sprinting = false;
    this.sprintRegenDelay = 0;

    this.charging = false;
    this.charge = 0;
    this.aimX = this.faceX;
    this.aimY = this.faceY;

    this.kickAnimTimer = 0;
    this.kickAnimDuration = PL.kickAnimTime;
    this.kickAnimType = 'shot';
    this.kickAnimPower = 0;

    this.runPhase = this.idx * 0.73;
    this.idleTime = this.idx * 1.37;
    this.slideDustTimer = 0;

    this.emote = null;
    this.emoteTime = 0;
    this.holdTimer = 0;
    this.saveFlash = 0;
  }

  savePrev() {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
  }

  get speedLogical() {
    const SX = this.cfg.projection.scaleX;
    const SY = this.cfg.projection.scaleY;
    return Math.hypot(this.vx * SX, this.vy * SY);
  }

  stumble(duration, screenPushX, screenPushY, lift) {
    const PL = this.cfg.player;
    const DF = this.cfg.projection.depthFactor;
    this.state = 'stunned';
    this.stateTimer = duration;
    this.slideTimer = 0;
    this.diveTimer = 0;
    this.charging = false;
    this.charge = 0;
    this.sprinting = false;
    this.skillTimer = 0;
    this.kickAnimTimer = 0;
    this.emote = null;
    this.vx = screenPushX;
    this.vy = screenPushY * DF;
    this.vz = Math.max(lift, 20);
    this.onGround = false;
    void PL;
  }

  startSlide(engine, dirX, dirY) {
    const PL = this.cfg.player;
    if (this.state !== 'normal' || !this.onGround || this.slideCooldown > 0) return false;
    const len = Math.hypot(dirX, dirY);
    if (len < 0.05) {
      dirX = this.faceX;
      dirY = this.faceY;
    } else {
      dirX /= len;
      dirY /= len;
    }
    const DF = this.cfg.projection.depthFactor;
    this.state = 'slide';
    this.slideTimer = PL.slideDuration;
    this.slideCooldown = PL.slideCooldown;
    this.slideDirX = dirX;
    this.slideDirY = dirY;
    this.slideHitDone = false;
    this.slideBallDone = false;
    this.slideHitPlayer = false;
    this.slideDustTimer = 0;
    this.faceX = dirX;
    this.faceY = dirY;
    this.faceDir = dirIndexFromXY(dirX, dirY);
    this.vx = dirX * PL.slideSpeed;
    this.vy = dirY * PL.slideSpeed * DF;
    this.vz = 0;
    this.z = 0;
    this.onGround = true;
    this.charging = false;
    this.charge = 0;
    this.sprinting = false;
    this.skillTimer = 0;
    this.kickAnimTimer = 0;
    engine.onSlideStart(this, dirX, dirY);
    return true;
  }

  /**
   * Goalkeeper dive. `speed` (optional) is the launch speed in the same units
   * as runSpeed / gkDiveSpeed; the AI passes a reduced speed so short dives
   * stop on the ball instead of flying past it.
   */
  startDive(engine, dirX, dirY, speed = this.cfg.player.gkDiveSpeed) {
    const PL = this.cfg.player;
    if (!this.isGK || this.state !== 'normal' || !this.onGround) return false;
    const len = Math.hypot(dirX, dirY);
    if (len < 0.05) {
      dirX = 0;
      dirY = 0;
    } else {
      dirX /= len;
      dirY /= len;
    }
    const v0 = Math.max(40, Math.min(PL.gkDiveSpeed, speed));
    const DF = this.cfg.projection.depthFactor;
    this.state = 'dive';
    this.diveTimer = PL.gkDiveDuration;
    this.diveDirX = dirX;
    this.diveDirY = dirY;
    this.vx = dirX * v0;
    this.vy = dirY * v0 * DF;
    this.vz = 0;
    this.z = 0;
    this.onGround = true;
    this.charging = false;
    this.charge = 0;
    this.skillTimer = 0;
    engine.onDive(this);
    return true;
  }

  _resetDirHistory(clearSigns = false) {
    this.dirHistory.length = 0;
    if (clearSigns) {
      this.signX = 0;
      this.signY = 0;
    }
  }

  /** Record quick direction taps (e.g. Left → Right) for combo skill moves. */
  _trackDirectionTaps(intent) {
    const now = this.idleTime;
    const x = intent.moveX || 0;
    const y = intent.moveY || 0;
    const sx = x > 0.45 ? 1 : x < -0.45 ? -1 : 0;
    const sy = y > 0.45 ? 1 : y < -0.45 ? -1 : 0;
    if (sx !== 0 && sx !== this.signX) this.dirHistory.push({ d: sx > 0 ? 'R' : 'L', t: now });
    if (sy !== 0 && sy !== this.signY) this.dirHistory.push({ d: sy > 0 ? 'D' : 'U', t: now });
    this.signX = sx;
    this.signY = sy;
    while (this.dirHistory.length && now - this.dirHistory[0].t > 0.95) this.dirHistory.shift();
    if (this.dirHistory.length > 6) this.dirHistory.splice(0, this.dirHistory.length - 6);
  }

  /** Match the last two quick direction taps against the combo skill patterns. */
  _matchCombo() {
    const S = this.cfg.player.skill;
    const now = this.idleTime;
    const hist = this.dirHistory;
    if (hist.length < 2) return null;
    const a = hist[hist.length - 2];
    const b = hist[hist.length - 1];
    if (b.t - a.t > S.comboWindow + 1e-6) return null;
    if (now - b.t > S.comboPressWindow + 1e-6) return null;
    const pair = a.d + b.d;
    let combo = null;
    let kind = 0;
    if (pair === 'LR') {
      combo = S.combos.rainbow;
      kind = 3;
    } else if (pair === 'RL') {
      combo = S.combos.elastico;
      kind = 4;
    } else if (pair === 'UD' || pair === 'DU') {
      combo = S.combos.hocus;
      kind = 5;
    }
    if (!combo) return null;
    // Execute toward the second (last) tapped direction.
    const dirs = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };
    const dv = dirs[b.d];
    return { combo, kind, dx: dv[0], dy: dv[1] };
  }

  /** Launch / whip the ball for the combo tricks (only when it is at the feet). */
  _applyComboBall(engine, combo, dx, dy) {
    const ball = engine.ball;
    if (ball.holder || ball.shotActive) return; // held by a keeper or a live shot
    const cfg = this.cfg;
    const PL = cfg.player;
    // Note: engine.ballController is cleared for the tick before Player.update,
    // so eligibility is checked by distance to the ball at the feet instead.
    const SX = cfg.projection.scaleX;
    const SY = cfg.projection.scaleY;
    const dist = Math.hypot((ball.x - this.x) * SX, (ball.y - this.y) * SY);
    const reach = PL.controlRadius + (engine.isControlledByHuman(this) ? PL.humanControlBonus : 0) + 3;
    if (dist > reach || ball.z > 60) return;
    const DF = cfg.projection.depthFactor;
    const r = ball.radius;
    if (combo.id === 'rainbow') {
      ball.vx = dx * combo.ballVx;
      ball.vy = dy * combo.ballVx * DF * 0.35;
      ball.vz = combo.ballVz;
      ball.z = Math.max(ball.z, r + 2);
    } else if (combo.id === 'elastico') {
      ball.vx = dx * combo.ballVx;
      ball.vy = dy * combo.ballVx * DF * 0.35;
      ball.vz = combo.ballVz;
      ball.z = Math.max(ball.z, r + 0.5);
    } else {
      // hocus pocus: vertical-axis flick (dx is 0, dy is ±1)
      ball.vx = dx * 140;
      ball.vy = dy * combo.ballVy * DF;
      ball.vz = combo.ballVz;
      ball.z = Math.max(ball.z, r + 1);
    }
    ball.onGround = false;
    ball.shotActive = false;
    ball.emitTrail = false;
    ball.passTargetId = -1;
    ball.passTeam = -1;
    ball.lastTouchId = this.id;
    ball.lastTouchTeam = this.team;
    ball.lastKickerId = this.id;
    ball.lastKickType = 'skill';
    ball.lastKickTime = engine.time;
    ball.noControlId = this.id;
    ball.noControlUntil = engine.time + combo.lock;
  }

  /**
   * Freestyle skill move. Replaces jumping entirely. `kind` null = plain Skill
   * press (cycles 0 stepover → 1 spin → 2 flick); kinds 3..5 are the combo
   * tricks (3 rainbow, 4 elastico, 5 hocus pocus) triggered by two quick
   * direction taps followed by Skill.
   */
  startSkill(engine, dirX, dirY, moving, kind = null) {
    const PL = this.cfg.player;
    const S = PL.skill;
    const DF = this.cfg.projection.depthFactor;
    const combo = kind !== null && kind >= 3 ? [S.combos.rainbow, S.combos.elastico, S.combos.hocus][kind - 3] : null;
    let dx = dirX;
    let dy = dirY;
    if (combo) {
      // Combo directions are exact cardinals chosen by the tapped pattern.
      dx = dirX;
      dy = dirY;
      this.skillKind = kind;
    } else {
      if (!dx && !dy) {
        dx = this.faceX;
        dy = this.faceY;
      }
      const l = Math.hypot(dx, dy) || 1;
      dx /= l;
      dy /= l;
      this.skillKind = this.nextBasicSkill;
      this.nextBasicSkill = (this.nextBasicSkill + 1) % 3;
    }
    this.lastCombo = combo ? combo.id : null;
    const dur = combo ? combo.duration : S.duration;
    const boostMul = combo ? combo.boost : S.speedBoost;
    this.skillTimer = dur;
    this.skillDuration = dur;
    this.skillCooldown = S.cooldown;
    this.skillBoostMul = boostMul;
    this.skillDirX = dx;
    this.skillDirY = dy;
    this.faceX = dx;
    this.faceY = dy;
    this.faceDir = dirIndexFromXY(dx, dy);
    // While a skill is active the player glides along skillDir when no keys
    // are held (see update), so combos keep their momentum after the taps.
    this.moveDirX = moving ? dx : 0;
    this.moveDirY = moving ? dy : 0;
    this._resetDirHistory();
    // Immediate burst of pace.
    const boost = (this.isGK ? PL.gkMoveSpeed : PL.runSpeed) * boostMul;
    this.vx = dx * boost;
    this.vy = dy * boost * DF;
    this.sprinting = false;
    if (combo && !this.isGK) this._applyComboBall(engine, combo, dx, dy);
    engine.onSkill(this, this.skillKind);
    return true;
  }

  /**
   * @param {number} dt
   * @param {object} intent
   * @param {import('./engine.js').MatchEngine} engine
   */
  update(dt, intent, engine) {
    const cfg = this.cfg;
    const PL = cfg.player;
    const DF = cfg.projection.depthFactor;
    const SX = cfg.projection.scaleX;
    const SY = cfg.projection.scaleY;

    if (this.emote) this.emoteTime += dt;
    if (this.saveFlash > 0) this.saveFlash = Math.max(0, this.saveFlash - dt);
    if (this.slideCooldown > 0) this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    if (this.skillCooldown > 0) this.skillCooldown = Math.max(0, this.skillCooldown - dt);
    if (this.skillTimer > 0) this.skillTimer = Math.max(0, this.skillTimer - dt);
    if (this.kickAnimTimer > 0) this.kickAnimTimer = Math.max(0, this.kickAnimTimer - dt);
    // Only the normal state remembers quick direction taps for combo skills.
    if (this.state !== 'normal') {
      this.dirHistory.length = 0;
      this.signX = 0;
      this.signY = 0;
    }

    // ------------------------------------------------------------- Stunned
    if (this.state === 'stunned') {
      this.stateTimer -= dt;
      this.charging = false;
      this.charge = 0;
      this.sprinting = false;
      this.skillTimer = 0;
      this.moveDirX = 0;
      this.moveDirY = 0;
      this._regenStamina(dt, false);

      let ux = this.vx;
      let uy = this.vy / DF;
      const acc = this.onGround ? PL.groundDecel * 0.5 : PL.airDecel;
      const dec = acc * dt;
      const sp = Math.hypot(ux, uy);
      if (sp <= dec) {
        ux = 0;
        uy = 0;
      } else {
        const k = (sp - dec) / sp;
        ux *= k;
        uy *= k;
      }
      this.vx = ux;
      this.vy = uy * DF;
      this._integrateVertical(dt, engine);
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      clampToField(this, cfg);
      if (this.stateTimer <= 0) {
        this.stateTimer = 0;
        if (this.z <= 0.01) {
          this.state = 'normal';
          this.z = 0;
          this.vz = 0;
          this.onGround = true;
        } else {
          // Stay stunned until landing; timer clamps at 0.
          this.stateTimer = 0.05;
        }
      }
      return;
    }

    // ------------------------------------------------------------ Slide / dive
    if (this.state === 'slide' || this.state === 'dive') {
      const isSlide = this.state === 'slide';
      if (isSlide) this.slideTimer -= dt;
      else this.diveTimer -= dt;
      this.charging = false;
      this.charge = 0;
      this.sprinting = false;
      this.skillTimer = 0;
      this.moveDirX = 0;
      this.moveDirY = 0;
      this._regenStamina(dt, false);

      let ux = this.vx;
      let uy = this.vy / DF;
      const dec = (isSlide ? PL.slideDecel : PL.gkAccel * PL.gkDiveDecelFactor) * dt;
      const sp = Math.hypot(ux, uy);
      if (sp <= dec) {
        ux = 0;
        uy = 0;
      } else {
        const k = (sp - dec) / sp;
        ux *= k;
        uy *= k;
      }
      this.vx = ux;
      this.vy = uy * DF;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      clampToField(this, cfg);

      // dust trail
      if (isSlide) {
        this.slideDustTimer -= dt;
        const logicalSpeed = Math.hypot(this.vx * SX, this.vy * SY);
        if (this.slideDustTimer <= 0 && logicalSpeed > 45) {
          this.slideDustTimer = 0.055;
          engine.onSlideDust(this);
        }
      }
      const t = isSlide ? this.slideTimer : this.diveTimer;
      if (t <= 0) {
        if (isSlide) this.slideTimer = 0;
        else this.diveTimer = 0;
        this.state = 'normal';
        this.vx *= 0.78;
        this.vy *= 0.78;
      }
      return;
    }

    // ---------------------------------------------------------------- Normal
    let movX = intent.moveX || 0;
    let movY = intent.moveY || 0;
    const mlen = Math.hypot(movX, movY);
    let moving = false;
    if (mlen > 0.18) {
      movX /= mlen;
      movY /= mlen;
      moving = true;
      this.moveDirX = movX;
      this.moveDirY = movY;
      this.faceX = movX;
      this.faceY = movY;
      this.faceDir = dirIndexFromXY(movX, movY);
    } else {
      this.moveDirX = 0;
      this.moveDirY = 0;
    }

    // Slide tackle takes priority over other actions on the same tick.
    if (intent.tackleDown && this.slideCooldown <= 0 && this.onGround && this.z <= 0.01) {
      if (this.startSlide(engine, movX, movY)) {
        // advance the slide for this tick
        this.update(dt, intent, engine);
        return;
      }
    }

    // Freestyle skill moves (no jumping in this game). Direction taps are
    // remembered; a plain Skill press cycles stepover → spin → flick, while a
    // quick tap pair + Skill (Left→Right, Right→Left, Up→Down/Down→Up) fires
    // one of the three combo tricks: rainbow, elastico or hocus pocus.
    if (this.charging) {
      this._resetDirHistory(true); // aiming taps during a charge never build combos
    } else {
      this._trackDirectionTaps(intent);
    }
    if (intent.skillDown && this.skillCooldown <= 0 && !this.charging && this.skillTimer <= 0) {
      const match = this._matchCombo();
      if (match) {
        this.startSkill(engine, match.dx, match.dy, false, match.kind);
      } else {
        this.startSkill(engine, moving ? movX : 0, moving ? movY : 0, moving, null);
      }
    }

    // Shot charging / aiming
    if (!this.charging && intent.shootHeld && engine.canStartCharge(this, intent)) {
      this.charging = true;
      this.charge = 0;
      let ax = 0;
      let ay = 0;
      if (intent.aimX || intent.aimY) {
        ax = intent.aimX;
        ay = intent.aimY;
      } else if (moving) {
        ax = movX;
        ay = movY;
      } else {
        ax = this.faceX;
        ay = this.faceY;
      }
      const al = Math.hypot(ax, ay) || 1;
      this.aimX = ax / al;
      this.aimY = ay / al;
    }
    if (this.charging) {
      if (intent.aimX || intent.aimY) {
        const al = Math.hypot(intent.aimX, intent.aimY) || 1;
        this.aimX = intent.aimX / al;
        this.aimY = intent.aimY / al;
      } else if (moving) {
        this.aimX = movX;
        this.aimY = movY;
      }
      this.charge = Math.min(1, this.charge + dt / PL.chargeTime);
      if (!intent.shootHeld) {
        const power = this.charge;
        const ax = this.aimX;
        const ay = this.aimY;
        this.charging = false;
        this.charge = 0;
        this.executeShot(engine, power, ax, ay);
      }
    }

    // Sprint + stamina (sprinting is paused while performing a skill move)
    const wantsSprint =
      !!intent.sprintHeld &&
      moving &&
      !this.charging &&
      this.skillTimer <= 0 &&
      !(engine.ball.holder === this && this.isGK === false);
    if (this.sprinting) {
      if (!wantsSprint || this.stamina <= 0) this.sprinting = false;
    } else if (wantsSprint && this.stamina >= PL.sprintMinStart) {
      this.sprinting = true;
    }
    this._regenStamina(dt, this.sprinting);

    // Movement (feet stay on the pitch: no jumping). While a skill is active
    // and no direction key is held, the player glides along the skill's
    // direction — so combo tricks keep their momentum after the quick taps.
    const SK = PL.skill;
    const gliding = this.skillTimer > 0 && !moving;
    const moveDirX = moving ? movX : gliding ? this.skillDirX : 0;
    const moveDirY = moving ? movY : gliding ? this.skillDirY : 0;
    let maxSpeed = this.isGK ? PL.gkMoveSpeed : PL.runSpeed;
    if (this.sprinting) maxSpeed *= PL.sprintMultiplier;
    if (this.skillTimer > 0) maxSpeed *= this.skillBoostMul || SK.speedBoost;
    if (this.charging) maxSpeed *= PL.chargeMoveMultiplier;
    let accel = moving || gliding ? PL.groundAccel : PL.groundDecel;
    if (this.skillTimer > 0) accel *= SK.accelBoost;
    if (this.isGK) accel = PL.gkAccel;
    const sx = this.vx;
    const sy = this.vy / DF;
    const tx = moveDirX * maxSpeed;
    const ty = moveDirY * maxSpeed;
    const nux = approach(sx, tx, accel * dt);
    const nuy = approach(sy, ty, accel * dt);
    this.vx = nux;
    this.vy = nuy * DF;

    // Horizontal integration + bounds (normal state always has feet grounded)
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    clampToField(this, cfg);
    this.z = 0;
    this.vz = 0;
    this.onGround = true;

    // Animation clocks
    const logicalSpeed = Math.hypot(this.vx * SX, this.vy * SY);
    if (logicalSpeed > 8) {
      this.runPhase += logicalSpeed * dt * 0.055;
    }
    this.idleTime += dt;
  }

  /**
   * Vertical physics for knock-ups only (stumble from a slide tackle). Normal
   * play never leaves the ground; the freestyle skill button does not jump.
   */
  _integrateVertical(dt, engine) {
    const PL = this.cfg.player;
    if (!this.onGround || this.z > 0.01) {
      this.vz -= PL.gravity * dt;
      if (this.vz < -PL.maxFallSpeed) this.vz = -PL.maxFallSpeed;
      this.z += this.vz * dt;
      if (this.z <= 0) {
        const impact = -this.vz;
        this.z = 0;
        this.vz = 0;
        if (!this.onGround) {
          this.onGround = true;
          if (impact > 110) engine.onLand(this, impact);
        }
      }
    } else {
      this.z = 0;
      this.vz = 0;
    }
  }

  _regenStamina(dt, sprinting) {
    const PL = this.cfg.player;
    if (sprinting) {
      this.stamina = Math.max(0, this.stamina - PL.sprintDrain * dt);
      this.sprintRegenDelay = PL.sprintRegenDelay;
      if (this.stamina <= 0) this.sprinting = false;
    } else {
      if (this.sprintRegenDelay > 0) this.sprintRegenDelay -= dt;
      else this.stamina = Math.min(PL.staminaMax, this.stamina + PL.sprintRegen * dt);
    }
  }

  /**
   * Release a charged shot in screen-space direction (dirX, dirY).
   * Returns true if the ball was struck, false for a whiff.
   */
  executeShot(engine, charge, dirX, dirY) {
    const cfg = this.cfg;
    const PL = cfg.player;
    const P = cfg.pitch;
    const B = cfg.ball;
    const ball = engine.ball;
    const DF = cfg.projection.depthFactor;

    let dl = Math.hypot(dirX, dirY);
    if (dl < 0.01) {
      dirX = this.faceX;
      dirY = this.faceY;
      dl = Math.hypot(dirX, dirY) || 1;
    }
    dirX /= dl;
    dirY /= dl;

    this.charging = false;
    this.charge = 0;
    this.sprinting = false;

    const heldBySelf = ball.holder === this;
    if (heldBySelf) engine.releaseHeldBall(this, false);

    const dxS = (ball.x - this.x) * cfg.projection.scaleX;
    const dyS = (ball.y - this.y) * cfg.projection.scaleY;
    const reach = this.isGK ? PL.controlRadius + 8 : PL.controlRadius + PL.shotChargeRadiusBonus + 5;
    const valid =
      !ball.holder &&
      Math.hypot(dxS, dyS) <= (heldBySelf ? 60 : reach) &&
      ball.z <= PL.maxKickZ + 10;

    if (!valid) {
      this.kickAnimTimer = PL.kickWhiffTime;
      this.kickAnimDuration = PL.kickWhiffTime;
      this.kickAnimType = 'whiff';
      this.kickAnimPower = 0.2;
      return false;
    }

    charge = clamp(charge, PL.chargeMin, 1);
    const speed = PL.shotMinSpeed + (PL.shotMaxSpeed - PL.shotMinSpeed) * Math.pow(charge, PL.shotPowerCurve);
    const goalX = this.team === 0 ? P.length : 0;
    const distGoalWorld = Math.abs(goalX - ball.x);
    const farFactor = clamp(distGoalWorld / (P.length * 0.5), 0, 1);
    const upness = clamp(0.5 - 0.5 * dirY, 0, 1); // aiming up/far -> more loft
    const vz =
      PL.shotLiftBase +
      PL.shotLiftCharge * charge +
      PL.shotLiftAim * upness +
      PL.shotLiftFarMax * charge * farFactor;

    ball.vx = dirX * speed;
    ball.vy = dirY * speed * DF;
    ball.vz = vz;
    if (ball.z < ball.radius + 0.5) ball.z = ball.radius + 0.5;
    ball.onGround = false;
    ball.shotActive = true;
    ball.shotCharge = charge;
    ball.shotFromX = this.x;
    ball.lastTouchId = this.id;
    ball.lastTouchTeam = this.team;
    ball.lastKickerId = this.id;
    ball.lastKickType = 'shot';
    ball.lastKickTime = engine.time;
    ball.passTargetId = -1;
    ball.passTeam = -1;
    ball.noControlId = this.id;
    ball.noControlUntil = engine.time + PL.kickLock;
    if (speed >= B.trailMinSpeed || charge >= 0.58) ball.startTrail();

    this.kickAnimTimer = PL.kickAnimTime;
    this.kickAnimDuration = PL.kickAnimTime;
    this.kickAnimType = 'shot';
    this.kickAnimPower = charge;
    this.stats.shots++;
    this.faceX = dirX;
    this.faceY = dirY;
    this.faceDir = dirIndexFromXY(dirX, dirY);
    engine.onShot(this, charge, dirX, dirY, speed);
    return true;
  }

  /** Small kick/pass animation hook used when the engine releases a pass. */
  onPass(engine) {
    const PL = this.cfg.player;
    this.charging = false;
    this.charge = 0;
    this.kickAnimTimer = PL.passAnimTime;
    this.kickAnimDuration = PL.passAnimTime;
    this.kickAnimType = 'pass';
    this.kickAnimPower = 0.4;
    this.stats.passes++;
  }

  // Exposed for tests/tools that need to project this player's ground point.
  screenX(camX) {
    return projectX(this.cfg, this.x, camX);
  }
  screenGroundY() {
    return projectGroundY(this.cfg, this.y);
  }
  screenDeltaTo(other) {
    return [screenDeltaX(this.cfg, other.x - this.x), screenDeltaY(this.cfg, other.y - this.y)];
  }
}

export { normalize2, clampToField };
export default Player;
