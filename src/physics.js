// ---------------------------------------------------------------------------
// physics.js — 3D ball physics, goals/nets/posts, depth-aware player contacts,
// slide tackles, goalkeeper catches and close-control dribbling. All distances
// for contacts are measured in projected logical-pixel ground space.
// ---------------------------------------------------------------------------

import { clamp, depthFactor, len2, sign } from './math.js';

function clampPlayerToField(p, cfg) {
  const P = cfg.pitch;
  const PL = cfg.player;
  const marginX = p.isGK ? PL.gkMarginFromLine : PL.marginX;
  if (p.x < marginX) p.x = marginX;
  else if (p.x > P.length - marginX) p.x = P.length - marginX;
  if (p.y < PL.marginY) p.y = PL.marginY;
  else if (p.y > P.depth - PL.marginY) p.y = P.depth - PL.marginY;
}

function screenDist(cfg, ax, ay, bx, by) {
  const dx = (ax - bx) * cfg.projection.scaleX;
  const dy = (ay - by) * cfg.projection.scaleY;
  return Math.sqrt(dx * dx + dy * dy);
}

// ===========================================================================
// Ball physics
// ===========================================================================
/**
 * Advance the ball by dt and resolve ground, walls, goals, nets, posts and
 * crossbars. Returns 0 normally, 1 for a left-end post/crossbar hit, 2 for a
 * right-end post/crossbar hit.
 */
export function stepBallPhysics(engine, dt) {
  const cfg = engine.cfg;
  const B = cfg.ball;
  const P = cfg.pitch;
  const ball = engine.ball;
  if (ball.holder) return 0;

  const r = P.ballRadius;
  const sx = cfg.projection.scaleX;
  const sy = cfg.projection.scaleY;
  const df = cfg.projection.depthFactor;

  // Forces
  const drag = Math.exp(-B.airDrag * dt);
  ball.vx *= drag;
  ball.vy *= drag;
  ball.vz *= Math.exp(-0.05 * dt);
  if (ball.z > r + 0.01 || ball.vz > 0) {
    ball.vz -= B.gravity * dt;
    if (ball.vz < -B.maxVz) ball.vz = -B.maxVz;
  }

  // Cap screen-equivalent horizontal speed
  let ux = ball.vx;
  let uy = ball.vy / df;
  const sp = Math.hypot(ux, uy);
  if (sp > B.maxSpeed) {
    const k = B.maxSpeed / sp;
    ux *= k;
    uy *= k;
    ball.vx = ux;
    ball.vy = uy * df;
  }
  if (ball.vz > B.maxVz) ball.vz = B.maxVz;

  // Integrate
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.z += ball.vz * dt;

  // Ground bounce / rolling
  if (ball.z <= r) {
    ball.z = r;
    if (ball.vz < -B.minBounceSpeed) {
      ball.vz = -ball.vz * B.groundRestitution;
      ux = ball.vx * (1 - B.bounceFriction);
      uy = (ball.vy / df) * (1 - B.bounceFriction);
      ball.vx = ux;
      ball.vy = uy * df;
      ball.onGround = false;
    } else {
      ball.vz = 0;
      ball.onGround = true;
    }
  } else {
    ball.onGround = false;
  }
  if (ball.onGround) {
    ux = ball.vx;
    uy = ball.vy / df;
    const us = Math.hypot(ux, uy);
    if (us > 0) {
      const dec = B.rollFriction * dt;
      if (us <= dec + B.stopSpeed * 0.15) {
        ball.vx = 0;
        ball.vy = 0;
        if (us < B.stopSpeed) {
          ball.vx = 0;
          ball.vy = 0;
        }
      } else {
        const k = (us - dec) / us;
        ball.vx = ux * k;
        ball.vy = uy * k * df;
      }
    } else {
      ball.vx = 0;
      ball.vy = 0;
    }
  }

  // Side boards (far / near touchlines)
  if (ball.y < r) {
    ball.y = r;
    if (ball.vy < 0) ball.vy = -ball.vy * B.wallRestitution;
    if (ball.shotActive && Math.abs(ball.vy) > 80) ball.shotActive = false;
  } else if (ball.y > P.depth - r) {
    ball.y = P.depth - r;
    if (ball.vy > 0) ball.vy = -ball.vy * B.wallRestitution;
    if (ball.shotActive && Math.abs(ball.vy) > 80) ball.shotActive = false;
  }

  // End walls, goals, nets, posts and crossbars
  let postHit = 0;
  const xMin = -P.goalDepth + r;
  const xMax = P.length + P.goalDepth - r;
  const gy0 = P.goalCenterY - P.goalHalfWidth;
  const gy1 = P.goalCenterY + P.goalHalfWidth;

  // ----- LEFT END (x = 0, net back at -goalDepth) -----
  if (ball.x < P.postHitRadius + r * 0.5 + 2) {
    // Already inside the net region: just keep it contained.
    if (ball.x < -0.01) {
      constrainInNet(ball, P, B, 'left');
    } else {
      // Approaching from the field side.
      if (ball.vx < 0) {
        // Crossbar (only around bar height, between posts)
        const nearBarZ = ball.z > P.goalHeight - 5 && ball.z < P.goalHeight + r * 0.9 + 5;
        if (ball.y > gy0 - 2 && ball.y < gy1 + 2 && nearBarZ) {
          ball.x = P.postHitRadius + 2;
          ball.vx = -ball.vx * B.crossbarRestitution;
          ball.vz = Math.abs(ball.vz) * 0.35 + 30;
          ball.shotActive = false;
          postHit = 1;
        } else {
          const dFar = Math.abs(ball.y - gy0);
          const dNear = Math.abs(ball.y - gy1);
          if ((dFar < P.postHitRadius + r * 0.25 || dNear < P.postHitRadius + r * 0.25) && ball.z < P.goalHeight + 1) {
            const hittingFar = dFar < dNear;
            const py = hittingFar ? gy0 : gy1;
            ball.x = P.postHitRadius + 2;
            ball.vx = -Math.abs(ball.vx) * B.postRestitution;
            // Bounce off the post side and nudge back toward the field side of the post.
            const away = hittingFar ? (ball.y >= py ? -1 : 1) : ball.y >= py ? 1 : -1;
            ball.y = py + away * (r * 0.5 + 2);
            ball.vy = Math.abs(ball.vy) * 0.5 * (away > 0 ? 1 : -1) - 25 * away;
            ball.shotActive = false;
            postHit = 1;
          } else if (ball.y > gy0 + 4 && ball.y < gy1 - 4 && ball.z < P.goalHeight - 2) {
            // Legal goal mouth: let it pass into the net.
            if (ball.x < xMin) {
              ball.x = xMin;
              if (ball.vx < 0) ball.vx = -ball.vx * B.netRestitution;
            }
          } else if (ball.x < r) {
            // End fence outside the mouth / above the bar.
            ball.x = r;
            if (ball.vx < 0) ball.vx = -ball.vx * B.endFenceRestitution;
            ball.shotActive = false;
          }
        }
      } else if (ball.x < -0.01) {
        constrainInNet(ball, P, B, 'left');
      }
    }
    if (ball.x < -0.01) constrainInNet(ball, P, B, 'left');
  }

  // ----- RIGHT END (x = L, net back at L + goalDepth) -----
  if (ball.x > P.length - P.postHitRadius - r * 0.5 - 2) {
    if (ball.x > P.length + 0.01) {
      constrainInNet(ball, P, B, 'right');
    } else if (ball.vx > 0) {
      const nearBarZ = ball.z > P.goalHeight - 5 && ball.z < P.goalHeight + r * 0.9 + 5;
      if (ball.y > gy0 - 2 && ball.y < gy1 + 2 && nearBarZ) {
        ball.x = P.length - P.postHitRadius - 2;
        ball.vx = -ball.vx * B.crossbarRestitution;
        ball.vz = Math.abs(ball.vz) * 0.35 + 30;
        ball.shotActive = false;
        postHit = 2;
      } else {
        const dFar = Math.abs(ball.y - gy0);
        const dNear = Math.abs(ball.y - gy1);
        if ((dFar < P.postHitRadius + r * 0.25 || dNear < P.postHitRadius + r * 0.25) && ball.z < P.goalHeight + 1) {
          const hittingFar = dFar < dNear;
          const py = hittingFar ? gy0 : gy1;
          ball.x = P.length - P.postHitRadius - 2;
          ball.vx = -Math.abs(ball.vx) * B.postRestitution;
          const away = hittingFar ? (ball.y >= py ? -1 : 1) : ball.y >= py ? 1 : -1;
          ball.y = py + away * (r * 0.5 + 2);
          ball.vy = Math.abs(ball.vy) * 0.5 * (away > 0 ? 1 : -1) - 25 * away;
          ball.shotActive = false;
          postHit = 2;
        } else if (ball.y > gy0 + 4 && ball.y < gy1 - 4 && ball.z < P.goalHeight - 2) {
          if (ball.x > xMax) {
            ball.x = xMax;
            if (ball.vx > 0) ball.vx = -ball.vx * B.netRestitution;
          }
        } else if (ball.x > P.length - r) {
          ball.x = P.length - r;
          if (ball.vx > 0) ball.vx = -ball.vx * B.endFenceRestitution;
          ball.shotActive = false;
        }
      }
    }
    if (ball.x > P.length + 0.01) constrainInNet(ball, P, B, 'right');
  }

  // Final hard containment (cannot ever leave the world)
  if (ball.x < xMin) ball.x = xMin;
  if (ball.x > xMax) ball.x = xMax;
  if (ball.y < r) ball.y = r;
  if (ball.y > P.depth - r) ball.y = P.depth - r;
  if (ball.z < r) ball.z = r;
  if (ball.z > 420) {
    ball.z = 420;
    if (ball.vz > 0) ball.vz = 0;
  }
  void sx;
  void sy;
  return postHit;
}

function constrainInNet(ball, P, B, side) {
  const r = P.ballRadius;
  const gy0 = P.goalCenterY - P.goalHalfWidth;
  const gy1 = P.goalCenterY + P.goalHalfWidth;
  const left = side === 'left';
  const back = left ? -P.goalDepth + r : P.length + P.goalDepth - r;
  if (left) {
    if (ball.x < back) {
      ball.x = back;
      if (ball.vx < 0) ball.vx = -ball.vx * B.netRestitution;
    }
  } else if (ball.x > back) {
    ball.x = back;
    if (ball.vx > 0) ball.vx = -ball.vx * B.netRestitution;
  }
  // Side nets
  if (ball.y < gy0 + r) {
    ball.y = gy0 + r;
    if (ball.vy < 0) ball.vy = -ball.vy * B.netRestitution;
  } else if (ball.y > gy1 - r) {
    ball.y = gy1 - r;
    if (ball.vy > 0) ball.vy = -ball.vy * B.netRestitution;
  }
  // Roof net
  if (ball.z > P.goalHeight - r) {
    ball.z = P.goalHeight - r;
    if (ball.vz > 0) ball.vz = -ball.vz * B.netRestitution;
  }
}

/** @returns {'left'|'right'|null} when the whole ball has crossed a goal line in the mouth. */
export function checkGoal(engine) {
  const ball = engine.ball;
  const P = engine.cfg.pitch;
  const r = P.ballRadius;
  const gy0 = P.goalCenterY - P.goalHalfWidth;
  const gy1 = P.goalCenterY + P.goalHalfWidth;
  if (ball.holder) return null;
  if (ball.y <= gy0 + 1 || ball.y >= gy1 - 1) return null;
  if (ball.z >= P.goalHeight - 1) return null;
  if (ball.x + r < 0) return 'left';
  if (ball.x - r > P.length) return 'right';
  return null;
}

// ===========================================================================
// Player vs player contact + slide tackles + slide ball pokes
// ===========================================================================
export function resolvePlayerContacts(engine) {
  const cfg = engine.cfg;
  const PL = cfg.player;
  const players = engine.players;
  const n = players.length;
  const ball = engine.ball;

  // --- Slide hits on opponents ---
  for (let i = 0; i < n; i++) {
    const a = players[i];
    if (a.state !== 'slide') continue;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const b = players[j];
      if (a.team === b.team) continue;
      if (a.slideHitDone) continue;
      if (b.state === 'slide' || b.state === 'stunned') continue;
      if (ball.holder === b) continue; // protected goalkeeper
      if (Math.abs(b.z - a.z) > PL.slideHitMaxZ) continue;
      if (screenDist(cfg, a.x, a.y, b.x, b.y) > PL.slideHitRadius) continue;

      // Stumble the victim, pushed away along the ground.
      let nx = (b.x - a.x) * cfg.projection.scaleX;
      let ny = (b.y - a.y) * cfg.projection.scaleY;
      let d = Math.hypot(nx, ny);
      if (d < 0.01) {
        nx = a.faceX;
        ny = a.faceY;
        d = 1;
      }
      nx /= d;
      ny /= d;
      b.stumble(PL.slideStunTime, nx * PL.slideHitPush, ny * PL.slideHitPush, PL.slideHitLift);
      a.slideHitDone = true;
      a.slideHitPlayer = true;
      engine.onSlideHit(a, b);
    }
  }

  // --- Sliding poke on the ball ---
  for (let i = 0; i < n; i++) {
    const a = players[i];
    if (a.state !== 'slide' || a.slideBallDone) continue;
    if (ball.holder) continue;
    if (ball.noControlId === a.id && engine.time < ball.noControlUntil) continue;
    if (ball.z > PL.slideBallMaxZ) continue;
    if (screenDist(cfg, a.x, a.y, ball.x, ball.y) > PL.slideBallRadius) continue;
    const speed = PL.slideBallSpeed + Math.min(70, Math.abs(a.vx) * 0.12);
    const df = cfg.projection.depthFactor;
    let dx = a.slideDirX;
    let dy = a.slideDirY;
    if (!dx && !dy) {
      dx = a.faceX;
      dy = a.faceY;
    }
    ball.vx = dx * speed;
    ball.vy = dy * speed * df;
    ball.vz = PL.slideBallLift;
    if (ball.z < ball.radius + 2) ball.z = ball.radius + 2;
    ball.onGround = false;
    ball.shotActive = false;
    ball.emitTrail = false;
    ball.passTargetId = -1;
    ball.passTeam = -1;
    ball.lastTouchId = a.id;
    ball.lastTouchTeam = a.team;
    ball.lastKickerId = a.id;
    ball.lastKickType = 'tackle';
    ball.lastKickTime = engine.time;
    ball.noControlId = a.id;
    ball.noControlUntil = engine.time + PL.kickLock;
    a.slideBallDone = true;
    engine.onSlideBall(a, ball);
  }

  // --- Goalkeeper crease: while a keeper holds the ball, opponents are kept
  // out of a small protected arc so they can't camp on the distribution.
  if (ball.holder && ball.holder.isGK) {
    const gk = ball.holder;
    const protect = PL.gkHoldProtectRadius;
    for (let i = 0; i < n; i++) {
      const o = players[i];
      if (o.team === gk.team) continue;
      let dx = (o.x - gk.x) * cfg.projection.scaleX;
      let dy = (o.y - gk.y) * cfg.projection.scaleY;
      let d = Math.hypot(dx, dy);
      if (d >= protect) continue;
      if (d < 0.01) {
        dx = gk.faceX || 1;
        dy = gk.faceY || 0;
        d = 1;
      }
      const nx = dx / d;
      const ny = dy / d;
      const push = protect - d + 0.5;
      o.x += (nx * push) / cfg.projection.scaleX;
      o.y += (ny * push) / cfg.projection.scaleY;
      const toward = -(o.vx * nx + (o.vy / cfg.projection.depthFactor) * ny);
      if (toward > 0) {
        o.vx += nx * toward * 0.9;
        o.vy += ny * toward * 0.9 * cfg.projection.depthFactor;
      }
      clampPlayerToField(o, cfg);
    }
  }

  // --- Positional separation (2 passes to settle crowding) ---
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const a = players[i];
      for (let j = i + 1; j < n; j++) {
        const b = players[j];
        if (Math.abs(a.z - b.z) > PL.playerSeparationZ) continue;
        const dx = (a.x - b.x) * cfg.projection.scaleX;
        const dy = (a.y - b.y) * cfg.projection.scaleY;
        let d = Math.hypot(dx, dy);
        const minD = PL.playerSpacing;
        if (d >= minD) continue;
        let nx;
        let ny;
        if (d < 0.001) {
          nx = 1;
          ny = 0;
          d = 0.001;
        } else {
          nx = dx / d;
          ny = dy / d;
        }
        const overlap = minD - d;
        let wa = 0.5;
        let wb = 0.5;
        if (ball.holder === a) {
          wa = 0;
          wb = 1;
        } else if (ball.holder === b) {
          wa = 1;
          wb = 0;
        } else if (a.state === 'stunned' && b.state !== 'stunned') {
          wa = 0.25;
          wb = 0.75;
        } else if (b.state === 'stunned' && a.state !== 'stunned') {
          wa = 0.75;
          wb = 0.25;
        } else if (b.state === 'slide' && a.state === 'slide') {
          wa = 0.5;
          wb = 0.5;
        }
        a.x += (nx * overlap * wa) / cfg.projection.scaleX;
        a.y += (ny * overlap * wa) / cfg.projection.scaleY;
        b.x -= (nx * overlap * wb) / cfg.projection.scaleX;
        b.y -= (ny * overlap * wb) / cfg.projection.scaleY;
        clampPlayerToField(a, cfg);
        clampPlayerToField(b, cfg);
      }
    }
  }
}

// ===========================================================================
// Goalkeeper catches
// ===========================================================================
export function resolveGoalkeeperCatch(engine) {
  const cfg = engine.cfg;
  const PL = cfg.player;
  const ball = engine.ball;
  if (ball.holder) return false;
  const players = engine.players;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p.isGK) continue;
    if (p.state === 'stunned' || p.state === 'slide') continue;
    if (ball.noControlId === p.id && engine.time < ball.noControlUntil) continue;
    if (ball.z > PL.gkCatchHeight) continue;
    const radius = p.state === 'dive' ? PL.gkDiveCatchRadius : PL.gkCatchRadius;
    if (screenDist(cfg, p.x, p.y, ball.x, ball.y) > radius) continue;
    engine.catchBall(p);
    return true;
  }
  return false;
}

// ===========================================================================
// Outfield blocks and close-control dribbling
// ===========================================================================
/**
 * Returns the controlling outfield player (or null). Sets engine.ballController.
 */
export function resolveBallControl(engine, dt) {
  const cfg = engine.cfg;
  const PL = cfg.player;
  const B = cfg.ball;
  const ball = engine.ball;
  engine.ballController = null;
  if (ball.holder) return null;

  const sx = cfg.projection.scaleX;
  const sy = cfg.projection.scaleY;
  const df = cfg.projection.depthFactor;
  const r = cfg.pitch.ballRadius;
  const players = engine.players;

  // ---- Blocks: live shots can hit outfield bodies and deflect ----
  if (ball.shotActive && ball.z <= PL.blockMaxZ) {
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.isGK || p.state === 'stunned') continue;
      const d = screenDist(cfg, p.x, p.y, ball.x, ball.y);
      if (d > PL.blockRadius + 5.5) continue;
      const nx = ((ball.x - p.x) * sx) / (d || 0.001);
      const ny = ((ball.y - p.y) * sy) / (d || 0.001);
      // ball screen velocity
      let bux = ball.vx;
      let buy = ball.vy / df;
      const vn = bux * nx + buy * ny;
      if (vn >= 0) continue; // moving away already
      const pux = p.vx * 0.35;
      const puy = (p.vy / df) * 0.35;
      const rel = (bux - pux) * nx + (buy - puy) * ny;
      if (rel >= 0) continue;
      const j = -(1 + PL.blockRestitution) * rel;
      bux += j * nx;
      buy += j * ny;
      // small deterministic scatter so blocks don't ping-pong perfectly straight
      const scatter = ((p.id * 37 + Math.floor(engine.time * 13)) % 7) - 3;
      const tmpX = bux * 0.94 - buy * scatter * 0.03;
      const tmpY = buy * 0.94 + bux * scatter * 0.03;
      ball.vx = tmpX;
      ball.vy = tmpY * df;
      ball.vz = Math.max(ball.vz, 26);
      ball.onGround = false;
      ball.shotActive = false;
      ball.passTargetId = -1;
      ball.lastTouchId = p.id;
      ball.lastTouchTeam = p.team;
      ball.lastKickerId = p.id;
      ball.lastKickType = 'block';
      ball.lastKickTime = engine.time;
      ball.noControlId = p.id;
      ball.noControlUntil = engine.time + 0.14;
      engine.onBlock(p, ball);
      return null;
    }
  }

  if (ball.shotActive) return null;
  if (ball.z > 62) return null;

  // ---- Find the best eligible controller ----
  // screen velocities for relative-speed checks
  const ballSx = ball.vx * sx;
  const ballSy = (ball.vy / df) * sy;
  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.isGK) continue;
    if (p.state === 'stunned' || p.state === 'slide') continue;
    if (p.z > 46) continue;
    if (ball.noControlId === p.id && engine.time < ball.noControlUntil) continue;
    // Teammates other than the intended receiver don't poach a fresh pass
    // (especially the keeper's distribution from inside the crease).
    if (
      ball.lastKickType === 'pass' &&
      ball.passTargetId >= 0 &&
      p.team === ball.passTeam &&
      p.id !== ball.passTargetId &&
      engine.time < ball.lastKickTime + 0.24
    ) {
      continue;
    }
    const dx = (ball.x - p.x) * sx;
    const dy = (ball.y - p.y) * sy;
    const d = Math.sqrt(dx * dx + dy * dy);
    const human = engine.isControlledByHuman(p);
    const isTarget = p.id === ball.passTargetId;
    // The intended receiver gets a slightly larger first-touch reach so a
    // well-aimed pass is trapped reliably even if they stop or slow down.
    const radius = PL.controlRadius + (human ? PL.humanControlBonus : 0) + (isTarget ? 3.5 : 0);
    if (d > radius) continue;

    // Relative speed (logical px/s)
    const relX = ballSx - p.vx * sx;
    const relY = ballSy - (p.vy / df) * sy;
    const relSpeed = Math.hypot(relX, relY);
    const ballSpeed = Math.hypot(ballSx, ballSy);
    const lastKickerLocked = ball.noControlId === p.id && engine.time < ball.noControlUntil;
    if (!isTarget && lastKickerLocked) continue;
    if (!isTarget && relSpeed > PL.controlMaxRelSpeed && ballSpeed > 150) continue;

    // AI teammates don't steal a ball that the human-controlled teammate is taking.
    if (!human && engine.teamHasHuman(p.team)) {
      const ctrl = engine.players[p.team * 4 + engine.controlled[p.team]];
      if (ctrl && ctrl !== p && !ctrl.isGK && ctrl.state === 'normal' && ctrl.z <= 46) {
        const cd = screenDist(cfg, ctrl.x, ctrl.y, ball.x, ball.y);
        if (cd <= PL.controlRadius + PL.humanControlBonus + 3) continue;
      }
    }

    let score = d - (human ? PL.humanControlBonus : 0) - (isTarget ? 2.5 : 0);
    // Pass target gets priority if in reach.
    if (isTarget) score -= 6;
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  if (!best) return null;

  const p = best;
  const prevPassTarget = ball.passTargetId;
  const prevPassTeam = ball.passTeam;
  const prevPasser = ball.lastPasserId;
  const prevKickType = ball.lastKickType;
  engine.ballController = p;

  // Pass completion / interception / loose-ball events
  engine.onControl(p, prevPassTarget, prevPassTeam, prevPasser, prevKickType);
  if (prevPassTarget >= 0 && prevPassTarget !== p.id) {
    // Someone other than the intended receiver took the pass (teammate or interception).
    ball.passTargetId = -1;
    ball.passTeam = -1;
  } else if (prevPassTarget === p.id) {
    ball.passTargetId = -1;
    ball.passTeam = -1;
  }

  // ---- Close-control push dribble ----
  // Move input direction (screen) set by Player.update, or facing when still.
  let dirX = p.moveDirX;
  let dirY = p.moveDirY;
  if (!dirX && !dirY) {
    dirX = p.faceX;
    dirY = p.faceY;
  }
  const moving = Math.abs(dirX) + Math.abs(dirY) > 0.05;
  const pSx = p.vx * sx;
  const pSy = (p.vy / df) * sy; // logical px/s
  // Freestyle skill moves add a quicker, flashier touch on the ball.
  const stylish = p.skillTimer > 0;
  const pushLogical = 24 * (stylish ? PL.skill.dribblePush : 1);
  const desiredSx = pSx + (moving ? dirX * pushLogical : 0);
  const desiredSy = pSy + (moving ? dirY * pushLogical : 0);

  // Desired position: slightly ahead of the player's feet.
  const leadLogical = 6.2 * (stylish ? PL.skill.dribbleLead : 1);
  const playerSx = p.x * sx;
  const playerSy = p.y * sy;
  const wantSx = playerSx + (moving ? dirX * leadLogical : 0);
  const wantSy = playerSy + (moving ? dirY * leadLogical * 0.9 : 0);
  const actualSx = ball.x * sx;
  const actualSy = ball.y * sy;
  let errSx = wantSx - actualSx;
  let errSy = wantSy - actualSy;
  const errLen = Math.hypot(errSx, errSy);
  const maxErr = 10;
  if (errLen > maxErr) {
    errSx *= maxErr / errLen;
    errSy *= maxErr / errLen;
  }

  // Blend ball logical velocity toward the player's + a spring toward the foot.
  const grip = 1 - Math.exp(-13 * dt);
  const pull = 11;
  let newSx = ballSx + (desiredSx - ballSx) * grip + errSx * pull;
  let newSy = ballSy + (desiredSy - ballSy) * grip + errSy * pull;

  // Convert back to world velocities (cap screen-equivalent speed)
  let nvx = newSx / sx;
  let nvy = (newSy / sy) * df;
  const ux = nvx;
  const uy = nvy / df;
  const usp = Math.hypot(ux, uy);
  const maxU = B.maxSpeed * 0.62;
  if (usp > maxU) {
    const k = maxU / usp;
    nvx *= k;
    nvy *= k;
  }
  ball.vx = nvx;
  ball.vy = nvy;
  ball.vz = 0;
  ball.z = r;
  ball.onGround = true;
  ball.shotActive = false;
  ball.emitTrail = false;
  ball.lastTouchId = p.id;
  ball.lastTouchTeam = p.team;
  ball.lastKickerId = p.id;
  if (ball.lastKickType !== 'dribble') {
    ball.lastKickTime = engine.time;
  }
  ball.lastKickType = 'dribble';

  return p;
}

export { screenDist, clampPlayerToField, sign, len2, clamp, depthFactor };
