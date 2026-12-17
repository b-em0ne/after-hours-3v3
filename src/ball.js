// ---------------------------------------------------------------------------
// ball.js — 3D ball state (x, y, z), possession/kick metadata, rotation and a
// pooled afterimage trail for powerful shots.
// ---------------------------------------------------------------------------

export class Ball {
  constructor(cfg) {
    this.cfg = cfg;
    this.radius = cfg.pitch.ballRadius;
    this.trailCap = cfg.ball.trailPoints;
    this.trailX = new Float32Array(this.trailCap);
    this.trailY = new Float32Array(this.trailCap);
    this.trailZ = new Float32Array(this.trailCap);
    this.trailLife = new Float32Array(this.trailCap);
    this.trailHead = 0;
    this.reset(cfg.pitch.length * 0.5, cfg.pitch.depth * 0.5);
  }

  reset(x, y) {
    const r = this.radius;
    this.x = x;
    this.y = y;
    this.z = r;
    this.prevX = x;
    this.prevY = y;
    this.prevZ = r;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.rotation = 0;
    this.prevRotation = 0;
    this.onGround = true;

    this.holder = null; // Player instance when a goalkeeper holds the ball
    this.lastTouchId = -1;
    this.lastTouchTeam = -1;
    this.lastKickerId = -1;
    this.lastKickType = 'none'; // shot | pass | dribble | tackle | block | none
    this.lastKickTime = -10;
    this.shotActive = false;
    this.shotCharge = 0;
    this.shotFromX = x;
    this.passTargetId = -1;
    this.passTeam = -1;
    this.lastPasserId = -1;
    this.noControlId = -1;
    this.noControlUntil = -1;

    this.emitTrail = false;
    this.trailTimer = 0;
    this.trailHead = 0;
    this.trailLife.fill(0);
  }

  savePrev() {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
    this.prevRotation = this.rotation;
  }

  startTrail() {
    this.emitTrail = true;
    this.trailTimer = this.cfg.ball.trailTime;
  }

  /** Called after each physics tick. */
  postStep(dt, time) {
    const speed = Math.hypot(this.vx, this.vy / this.cfg.projection.depthFactor);
    if (this.onGround) {
      this.rotation += (this.vx / this.radius) * dt;
    } else {
      this.rotation += (this.vx / this.radius) * dt + 3.2 * dt;
    }
    const n = this.trailCap;
    for (let i = 0; i < n; i++) {
      if (this.trailLife[i] > 0) this.trailLife[i] -= dt;
    }
    if (this.emitTrail) {
      this.trailTimer -= dt;
      if (this.trailTimer <= 0 || speed < this.cfg.ball.trailMinSpeed * 0.45 || this.holder) {
        this.emitTrail = false;
      } else {
        const i = this.trailHead;
        this.trailX[i] = this.x;
        this.trailY[i] = this.y;
        this.trailZ[i] = this.z;
        this.trailLife[i] = this.cfg.fx.shotChargeThreshold > 0 ? this.cfg.ball.trailTime * 0.75 : 0.25;
        this.trailHead = (i + 1) % n;
      }
    }
    if (this.noControlId >= 0 && time !== undefined && time >= this.noControlUntil) {
      this.noControlId = -1;
    }
  }
}

export default Ball;
