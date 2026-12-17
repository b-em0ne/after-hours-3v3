// ---------------------------------------------------------------------------
// net.js — online 1v1 transport + protocol (PeerJS / WebRTC data channel).
//
// There is no game server: PeerJS's public broker is only used for signalling
// (room discovery), and the match itself runs over a direct WebRTC data
// connection between the two browsers. PeerJS 1.5.5 is vendored under
// vendor/ and pinned (see CONFIG.net.peerjsVersion).
//
// Roles:
//   • HOST  — generates a 5-character room code, runs the authoritative
//             MatchEngine, merges local input with the guest's raw inputs and
//             broadcasts state snapshots (CONFIG.net.snapshotHz = 25/s) with
//             monotonically increasing sequence numbers.
//   • GUEST — joins with the code, sends raw input packets (CONFIG.net.inputHz
//             = 60/s cap) and renders the host's snapshots, ignoring stale
//             sequence numbers and interpolating between the last two.
//
// This module is DOM-free apart from looking up window.Peer when hosting or
// joining; everything else can be unit-tested in Node with a fake Peer class.
// ---------------------------------------------------------------------------

import CONFIG from './config.js';

// ---------------------------------------------------------------- room codes

/** Generate a room code from the look-alike-free alphabet (no 0/O, 1/I/L). */
export function generateRoomCode(rng = Math.random, cfg = CONFIG) {
  const N = cfg.net;
  const alpha = N.codeAlphabet;
  let out = '';
  for (let i = 0; i < N.codeLength; i++) {
    let r = Number(rng());
    if (!Number.isFinite(r) || r < 0) r = 0;
    if (r >= 1) r = 0.999999;
    out += alpha[Math.floor(r * alpha.length)];
  }
  return out;
}

/** Uppercase and strip separators from user-typed codes (keeps invalid chars so validation can reject them). */
export function normalizeRoomCode(raw, cfg = CONFIG) {
  return String(raw == null ? '' : raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, cfg.net.codeLength);
}

export function isValidRoomCode(code, cfg = CONFIG) {
  const N = cfg.net;
  if (typeof code !== 'string' || code.length !== N.codeLength) return false;
  for (let i = 0; i < code.length; i++) {
    if (N.codeAlphabet.indexOf(code[i]) < 0) return false;
  }
  return true;
}

export function peerIdForCode(code, cfg = CONFIG) {
  return cfg.net.roomPrefix + code;
}

export function validMapId(mapId, cfg = CONFIG) {
  const maps = cfg.theme && cfg.theme.maps;
  return maps && maps[mapId] ? mapId : 'dusk';
}

// ----------------------------------------------------------- human-readable text

function verLabel(x) {
  return `protocol v${x.v}, app ${x.a}, build ${x.b || '?'}`;
}

function hostVersionText(host, guest) {
  return `VERSION MISMATCH — host (${verLabel(host)}), yours (${verLabel(guest)}). Both players need the same game version.`;
}

function guestVersionTextForHost(guest, host) {
  return `VERSION MISMATCH — opponent (${verLabel(guest)}), yours (${verLabel(host)}). Both players need the same game version.`;
}

/** Clear user-facing message for every failure / disconnect path. */
export function onlineErrorMessage(code, info = {}, cfg = CONFIG) {
  switch (code) {
    case 'wrong-code':
      return info.text || `ROOM NOT FOUND — no open room with code ${info.code || '?????'}. Double-check the code.`;
    case 'invalid-code':
      return `INVALID CODE — enter the ${cfg.net.codeLength}-character room code (no 0/O or 1/I/L).`;
    case 'full':
      return 'ROOM IS FULL — this room already has a host and a guest.';
    case 'version':
      return info.text || hostVersionText({ v: info.hv, a: info.ha, b: info.hb }, { v: info.v, a: info.a, b: info.b });
    case 'connect-timeout':
      return `CONNECTION TIMED OUT — no answer from room ${info.code || '?????'}. Check the code; the host may be offline or behind a strict firewall.`;
    case 'handshake-timeout':
      return `CONNECTION TIMED OUT — no handshake from room ${info.code || '?????'}. The host may be offline or behind a strict firewall.`;
    case 'connect-closed':
      return 'CONNECTION CLOSED — the host closed the connection before the match started.';
    case 'host-left':
      return 'HOST CLOSED THE ROOM — the match was abandoned.';
    case 'host-lost':
      return 'HOST DISCONNECTED — the connection was lost mid-match.';
    case 'opponent-left':
      return 'OPPONENT LEFT THE MATCH — the match was abandoned.';
    case 'opponent-lost':
      return 'OPPONENT DISCONNECTED — the connection was lost mid-match.';
    case 'host-timeout':
      return `CONNECTION LOST — no data from the host for ${Math.round(cfg.net.hostTimeout)} s.`;
    case 'guest-timeout':
      return `OPPONENT DISCONNECTED — no data from the opponent for ${Math.round(cfg.net.guestTimeout)} s.`;
    case 'network':
      return `NETWORK ERROR — could not reach the matchmaking service${info.detail ? ` (${info.detail})` : ''}. Check your connection and try again.`;
    case 'code-collision':
      return 'COULD NOT ALLOCATE A ROOM CODE — the matchmaking service kept returning busy codes. Try again.';
    case 'peer-error':
      return `CONNECTION ERROR — ${info.detail || 'the data channel failed'}.`;
    default:
      return info.text || `CONNECTION CLOSED — ${info.detail || code}.`;
  }
}

// ----------------------------------------------------------------- snapshots
// Snapshots are compact JSON: player tuples are fixed-order number arrays and
// the ball is a small object. The guest never simulates physics — it only
// decodes these into the local MatchEngine object for the renderer + UI.

const PLAYER_STATES = ['normal', 'slide', 'stunned', 'dive'];
const PLAYER_EMOTES = [null, 'celebrate', 'dejected', 'idle'];

function r0(v) {
  return Number.isFinite(v) ? Math.round(v) : 0;
}
function r1(v) {
  return Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
}
function r2(v) {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function encodePlayer(p) {
  let st = PLAYER_STATES.indexOf(p.state);
  if (st < 0) st = 0;
  let em = PLAYER_EMOTES.indexOf(p.emote);
  if (em < 0) em = 0;
  return [
    r1(p.x), r1(p.y), r1(p.z),
    r0(p.vx), r0(p.vy),
    r2(p.faceX), r2(p.faceY), r0(p.faceDir),
    st, r2(p.slideTimer), r2(p.diveTimer), r2(p.slideDirX), r2(p.diveDirX),
    em, r2(p.emoteTime),
    r2(p.skillTimer), r0(p.skillKind), r2(p.skillDuration),
    r2(p.kickAnimTimer), r2(p.kickAnimDuration),
    r1(p.runPhase),
    p.charging ? 1 : 0, r2(p.charge), r2(p.aimX), r2(p.aimY),
    r2(p.saveFlash), r1(p.stamina),
    p.sprinting ? 1 : 0, r2(p.holdTimer),
  ];
}

function decodePlayer(p, t, prevT) {
  p.x = t[0];
  p.y = t[1];
  p.z = t[2];
  p.prevX = prevT ? prevT[0] : t[0];
  p.prevY = prevT ? prevT[1] : t[1];
  p.prevZ = prevT ? prevT[2] : t[2];
  p.vx = t[3];
  p.vy = t[4];
  p.faceX = t[5];
  p.faceY = t[6];
  p.faceDir = t[7];
  p.state = PLAYER_STATES[t[8]] || 'normal';
  p.slideTimer = t[9];
  p.diveTimer = t[10];
  p.slideDirX = t[11];
  p.diveDirX = t[12];
  p.emote = PLAYER_EMOTES[t[13]] || null;
  p.emoteTime = t[14];
  p.skillTimer = t[15];
  p.skillKind = t[16];
  p.skillDuration = t[17];
  p.kickAnimTimer = t[18];
  p.kickAnimDuration = t[19];
  p.runPhase = t[20];
  p.charging = !!t[21];
  p.charge = t[22];
  p.aimX = t[23];
  p.aimY = t[24];
  p.saveFlash = t[25];
  p.stamina = t[26];
  p.sprinting = !!t[27];
  p.holdTimer = t[28];
  // Fields only read by non-render gameplay on the host; keep the guest copy sane.
  p.stateTimer = 0;
}

function encodeBall(b) {
  const trail = [];
  if (b.trailCap) {
    for (let i = 0; i < b.trailCap; i++) {
      const life = b.trailLife[i];
      if (life > 0) trail.push([r1(b.trailX[i]), r1(b.trailY[i]), r1(b.trailZ[i]), r2(life)]);
    }
  }
  return {
    x: r1(b.x), y: r1(b.y), z: r1(b.z), r: r2(b.rotation),
    vx: r0(b.vx), vy: r0(b.vy), vz: r0(b.vz),
    h: b.holder ? b.holder.id : -1,
    et: b.emitTrail ? 1 : 0, sa: b.shotActive ? 1 : 0,
    sc: r2(b.shotCharge), sfx: r1(b.shotFromX),
    lkt: b.lastKickType, lktm: r2(b.lastKickTime), lkid: b.lastKickerId,
    lti: b.lastTouchId, ltt: b.lastTouchTeam,
    pt: b.passTargetId, pteam: b.passTeam, lp: b.lastPasserId,
    nc: b.noControlId, ncu: r2(b.noControlUntil),
    tr: trail,
  };
}

function decodeBall(ball, b, prevB) {
  ball.prevX = prevB ? prevB.x : b.x;
  ball.prevY = prevB ? prevB.y : b.y;
  ball.prevZ = prevB ? prevB.z : b.z;
  ball.prevRotation = prevB ? prevB.r : b.r;
  ball.x = b.x;
  ball.y = b.y;
  ball.z = b.z;
  ball.rotation = b.r;
  ball.vx = b.vx;
  ball.vy = b.vy;
  ball.vz = b.vz;
  ball.emitTrail = !!b.et;
  ball.shotActive = !!b.sa;
  ball.shotCharge = b.sc;
  ball.shotFromX = b.sfx;
  ball.lastKickType = b.lkt;
  ball.lastKickTime = b.lktm;
  ball.lastKickerId = b.lkid;
  ball.lastTouchId = b.lti;
  ball.lastTouchTeam = b.ltt;
  ball.passTargetId = b.pt;
  ball.passTeam = b.pteam;
  ball.lastPasserId = b.lp;
  ball.noControlId = b.nc;
  ball.noControlUntil = b.ncu;
  const cap = ball.trailCap;
  ball.trailLife.fill(0);
  ball.trailHead = 0;
  if (cap && Array.isArray(b.tr)) {
    let n = 0;
    for (let i = 0; i < b.tr.length && n < cap; i++) {
      const t = b.tr[i];
      ball.trailX[n] = t[0];
      ball.trailY[n] = t[1];
      ball.trailZ[n] = t[2];
      ball.trailLife[n] = t[3];
      n++;
    }
    ball.trailHead = n % cap;
  }
}

/**
 * Capture the full renderable + UI-relevant state of the authoritative engine.
 * opts: { seq, matchSerial, paused, rematch:[bool,bool], fxEvents?:Array }
 */
export function buildSnapshot(engine, opts = {}) {
  const snap = {
    t: 's',
    q: opts.seq | 0,
    m: opts.matchSerial | 0,
    k: engine.tick,
    tm: Math.round(engine.time * 1000) / 1000,
    st: engine.state,
    sc: [engine.score[0], engine.score[1]],
    tl: r2(engine.timeLeft),
    gg: engine.goldenGoal ? 1 : 0,
    gt: r2(engine.goldenTime),
    gn: engine.goldenSerial,
    gsl: engine.goalSerial,
    win: engine.winner,
    kt: engine.kickoffTeam,
    mo: engine.matchOverAfterCelebrate ? 1 : 0,
    cd: [r2(engine.countdownRemaining), r2(engine.countdownTotal)],
    cm: engine.countdownMode,
    gf: r2(engine.goFlashTimer),
    ct: r2(engine.celebrateTimer),
    ce: r2(engine.crowdExcite),
    cx: r1(engine.camX),
    zm: r2(engine.camZoom === undefined ? 1 : engine.camZoom),
    py: r1(engine.camPanY === undefined ? 0 : engine.camPanY),
    ctrl: [engine.controlled[0], engine.controlled[1]],
    map: engine.map,
    diff: engine.difficulty,
    pc: [engine.passChain[0], engine.passChain[1]],
    gi: engine.goalInfo ? { ...engine.goalInfo } : null,
    ps: engine.players.map(encodePlayer),
    b: encodeBall(engine.ball),
    sts: engine.players.map((p) => [
      p.stats.goals, p.stats.shots, p.stats.passes, p.stats.tackles, p.stats.saves, p.stats.assists,
    ]),
    pz: opts.paused ? 1 : 0,
    rm: [opts.rematch && opts.rematch[0] ? 1 : 0, opts.rematch && opts.rematch[1] ? 1 : 0],
  };
  if (opts.fxEvents && opts.fxEvents.length) snap.fx = opts.fxEvents;
  return snap;
}

/** Prepare a MatchEngine instance to act as the guest's display-only replica. */
export function prepareGuestEngine(engine) {
  engine.mode = 'online';
  engine.humanTeams[0] = true;
  engine.humanTeams[1] = true;
}

/**
 * Decode snapshot `b` into the guest's engine object. When `a` (the previous
 * snapshot) is supplied, prev/current position pairs are set so the renderer's
 * own render interpolation (lerp(prev, cur, alpha)) produces smooth motion;
 * camX and time are interpolated directly because the renderer reads them raw.
 */
export function applySnapshot(engine, b, a = null, alpha = 1) {
  const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  engine.state = b.st;
  engine.score[0] = b.sc[0];
  engine.score[1] = b.sc[1];
  engine.timeLeft = b.tl;
  engine.goldenGoal = !!b.gg;
  engine.goldenTime = b.gt;
  engine.goldenSerial = b.gn;
  engine.goalSerial = b.gsl;
  engine.winner = b.win;
  engine.kickoffTeam = b.kt;
  engine.matchOverAfterCelebrate = !!b.mo;
  engine.countdownRemaining = b.cd[0];
  engine.countdownTotal = b.cd[1];
  engine.countdownMode = b.cm;
  engine.goFlashTimer = b.gf;
  engine.celebrateTimer = b.ct;
  engine.crowdExcite = b.ce;
  engine.camX = a ? a.cx + (b.cx - a.cx) * t : b.cx;
  engine.camVel = 0;
  const az = a && a.zm !== undefined ? a.zm : 1;
  const bz = b.zm !== undefined ? b.zm : 1;
  const ap = a && a.py !== undefined ? a.py : 0;
  const bp = b.py !== undefined ? b.py : 0;
  engine.camZoom = a ? az + (bz - az) * t : bz;
  engine.camPanY = a ? ap + (bp - ap) * t : bp;
  engine.controlled[0] = b.ctrl[0];
  engine.controlled[1] = b.ctrl[1];
  engine.mode = 'online';
  engine.humanTeams[0] = true;
  engine.humanTeams[1] = true;
  engine.map = b.map;
  engine.difficulty = b.diff;
  engine.tick = b.k;
  engine.time = a ? a.tm + (b.tm - a.tm) * t : b.tm;
  engine.passChain[0] = b.pc[0];
  engine.passChain[1] = b.pc[1];
  engine.goalInfo = b.gi ? { ...b.gi } : null;
  const n = engine.players.length;
  for (let i = 0; i < n; i++) {
    decodePlayer(engine.players[i], b.ps[i], a ? a.ps[i] : null);
  }
  decodeBall(engine.ball, b.b, a ? a.b : null);
  const hid = b.b.h;
  engine.ball.holder = hid >= 0 && hid < n ? engine.players[hid] : null;
  if (b.sts) {
    for (let i = 0; i < n; i++) {
      const s = engine.players[i].stats;
      const d = b.sts[i];
      s.goals = d[0];
      s.shots = d[1];
      s.passes = d[2];
      s.tackles = d[3];
      s.saves = d[4];
      s.assists = d[5];
    }
  }
  engine.ballController = null;
}

// ----------------------------------------------------------------- FX events
// The host's Effects instance is wrapped so each dust/sparks/confetti/popup/
// shake call is also queued as a tiny descriptor. Descriptors ride along in
// the next snapshot and are replayed on the guest's own Effects pool.

export function tapFx(fx) {
  const queue = [];
  const orig = {
    dust: fx.dust.bind(fx),
    sparks: fx.sparks.bind(fx),
    confetti: fx.confetti.bind(fx),
    popup: fx.popup.bind(fx),
    shake: fx.shake.bind(fx),
  };
  fx.dust = (x, y, count, dirX = 0, power = 1) => {
    queue.push(['d', r1(x), r1(y), r0(count), r2(dirX), r2(power)]);
    orig.dust(x, y, count, dirX, power);
  };
  fx.sparks = (x, y, z, count, dirX = 0, power = 1) => {
    queue.push(['k', r1(x), r1(y), r1(z), r0(count), r2(dirX), r2(power)]);
    orig.sparks(x, y, z, count, dirX, power);
  };
  fx.confetti = () => {
    queue.push(['c']);
    orig.confetti();
  };
  fx.popup = (text, x, y, z, colorIdx = 0) => {
    queue.push(['p', String(text), r1(x), r1(y), r1(z), r0(colorIdx)]);
    orig.popup(text, x, y, z, colorIdx);
  };
  fx.shake = (magnitude, duration) => {
    queue.push(['s', r2(magnitude), r2(duration)]);
    orig.shake(magnitude, duration);
  };
  return {
    queue,
    drain() {
      return queue.splice(0, queue.length);
    },
    clear() {
      queue.length = 0;
    },
  };
}

export function replayFx(fx, events) {
  if (!fx || !Array.isArray(events)) return;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (!e || !e.length) continue;
    switch (e[0]) {
      case 'd':
        fx.dust(e[1], e[2], e[3], e[4], e[5]);
        break;
      case 'k':
        fx.sparks(e[1], e[2], e[3], e[4], e[5], e[6]);
        break;
      case 'c':
        fx.confetti();
        break;
      case 'p':
        fx.popup(e[1], e[2], e[3], e[4], e[5]);
        break;
      case 's':
        fx.shake(e[1], e[2]);
        break;
      default:
        break;
    }
  }
}

// ------------------------------------------------------------- raw action shape

export function makeRawActions() {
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

function clampN(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ------------------------------------------------------------------ session

export class OnlineSession {
  /**
   * @param {object} cfg  CONFIG
   * @param {object} hooks  gameplay callbacks (all optional):
   *   onHostMatch({map, matchSerial})    host: guest accepted → start authoritative match
   *   onGuestMatch({map, matchSerial})   guest: welcome accepted → prepare replica
   *   onMatchReset({matchSerial})        guest: host started a new match (rematch)
   *   onHostPause(paused)                guest: host paused/resumed the match
   *   onGuestPauseRequest()              host: guest asked to pause
   *   onRematch(flags)                   rematch request flags changed
   *   onBothRematch()                    host: both players requested a rematch
   *   onFxEvents(events)                 guest: replay host FX descriptors
   *   onClosed({reason, message, role})  connection lost / opponent left mid-match
   * @param {object} deps  test seams: { getPeerCtor, now, rng, setTimeout, clearTimeout }
   */
  constructor(cfg = CONFIG, hooks = {}, deps = {}) {
    this.cfg = cfg;
    this.net = cfg.net;
    this.hooks = hooks || {};
    this.getPeerCtor =
      deps.getPeerCtor ||
      (() => (typeof window !== 'undefined' ? window.Peer : undefined));
    this._now =
      deps.now ||
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000);
    this.rng = deps.rng || Math.random;
    this._setTimeout = deps.setTimeout || ((fn, ms) => setTimeout(fn, ms));

    this.role = null; // 'host' | 'guest' | null
    this.phase = 'idle'; // idle | host-starting | host-waiting | host-handshaking | guest-connecting | guest-handshaking | connected | failed
    this.lastAction = null; // 'host' | 'join' | 'match'
    this.code = '';
    this.hostMap = 'dusk';
    this.errorCode = null;
    this.errorText = '';
    this.statusText = '';

    this.peer = null;
    this.conn = null;
    this._deadline = 0;
    this._codeAttempts = 0;
    this._usedCodes = new Set();

    // ping (ms RTT, smoothed)
    this.ping = 0;
    this._lastPingSentAt = -Infinity;

    // shared match bookkeeping
    this.matchSerial = 0;
    this.rematch = [false, false];
    this.hostPaused = false; // guest's view of the host pause flag
    this.pauseRequested = false; // guest asked to pause, host hasn't confirmed yet
    this.lastRecvAt = 0;
    this.lastSnapshotAt = 0;

    // guest → host inputs
    this.inputSeq = 0;
    this.lastInputSentAt = -Infinity;
    this.guestInput = makeRawActions();
    this._lastGuestInputAt = -Infinity;

    // host → guest snapshots
    this.lastSnapshotSeq = -1;
    this.snapBuf = []; // [{ t: local receive time (s), snap }]
  }

  // ------------------------------------------------------------- state views
  isActive() {
    return this.role !== null && this.phase !== 'idle' && this.phase !== 'failed';
  }

  isConnected() {
    return this.phase === 'connected' && !!this.conn && this.role !== null;
  }

  isHost() {
    return this.role === 'host' && this.phase === 'connected';
  }

  isGuest() {
    return this.role === 'guest' && this.phase === 'connected';
  }

  clearError() {
    if (this.phase === 'connected') return;
    this.errorCode = null;
    this.errorText = '';
  }

  // ---------------------------------------------------------------- host flow
  /** Create a room. `map` is the host's selected pitch (used for the match). */
  host(opts = {}) {
    this.leave(false);
    this.clearError();
    this.role = 'host';
    this.phase = 'host-starting';
    this.lastAction = 'host';
    this.hostMap = validMapId(opts.map, this.cfg);
    this.code = '';
    this.statusText = 'Opening room…';
    this.matchSerial = 0;
    this.rematch = [false, false];
    this.hostPaused = false;
    this.pauseRequested = false;
    this._resetGuestInput();
    this.ping = 0;
    this._lastPingSentAt = -Infinity;
    this._codeAttempts = 0;
    this._usedCodes.clear();
    this._deadline = this._now() + this.net.connectTimeout;
    this._openHostPeer();
  }

  _openHostPeer() {
    const N = this.net;
    if (this.role !== 'host') return;
    let PeerCtor;
    try {
      PeerCtor = this.getPeerCtor();
    } catch {
      PeerCtor = null;
    }
    if (typeof PeerCtor !== 'function') {
      this._failHost('network', { detail: 'PeerJS library not loaded' });
      return;
    }
    this._codeAttempts++;
    let code = generateRoomCode(this.rng, this.cfg);
    for (let i = 0; i < 24 && this._usedCodes.has(code); i++) {
      code = generateRoomCode(this.rng, this.cfg);
    }
    this._usedCodes.add(code);
    this.code = code;
    this.phase = 'host-starting';
    this.statusText = 'Opening room…';

    let peer;
    try {
      peer = new PeerCtor(peerIdForCode(code, this.cfg), { ...(N.peerOptions || {}) });
    } catch (err) {
      this._failHost('network', { detail: err && err.message ? err.message : 'PeerJS failed' });
      return;
    }
    this.peer = peer;
    let opened = false;
    const isCurrent = () => this.peer === peer && this.role === 'host';

    peer.on('open', () => {
      if (!isCurrent()) return;
      opened = true;
      this.phase = 'host-waiting';
      this.statusText = 'Waiting for opponent…';
      this._deadline = 0;
    });

    peer.on('connection', (conn) => {
      if (!isCurrent()) {
        try {
          conn.close();
        } catch {
          /* ignore */
        }
        return;
      }
      this._onIncoming(conn);
    });

    peer.on('error', (err) => {
      if (!isCurrent()) return;
      const type = String((err && (err.type || err.message)) || 'unknown');
      if (!opened && type === 'unavailable-id' && this.phase === 'host-starting') {
        // Room-code collision: another peer already owns that id. Throw this
        // peer away and allocate a fresh code (a few times before giving up).
        try {
          peer.destroy();
        } catch {
          /* ignore */
        }
        if (this.peer === peer) this.peer = null;
        if (this._codeAttempts < N.maxCodeRetries) {
          this._openHostPeer();
        } else {
          this._failHost('code-collision', {});
        }
        return;
      }
      if (!opened) {
        try {
          peer.destroy();
        } catch {
          /* ignore */
        }
        if (this.peer === peer) this.peer = null;
        this._failHost('network', { detail: type });
        return;
      }
      // Signalling hiccups after the room is open do not kill an established
      // data channel; the data-channel handlers + timeouts cover real losses.
    });

    peer.on('disconnected', () => {
      if (!isCurrent()) return;
      // Broker socket dropped. Existing data connections survive; while waiting
      // for a guest, try to reconnect to the broker.
      if (this.phase === 'host-waiting') {
        try {
          peer.reconnect();
        } catch {
          /* ignore */
        }
      }
    });
  }

  _onIncoming(conn) {
    if (this.role !== 'host') {
      try {
        conn.close();
      } catch {
        /* ignore */
      }
      return;
    }
    if (this.conn && (this.phase === 'host-handshaking' || this.phase === 'connected')) {
      // The room only has seats for one guest.
      this._rejectConn(conn, { reason: 'full' });
      return;
    }
    const now = this._now();
    this.conn = conn;
    this.phase = 'host-handshaking';
    this.statusText = 'Opponent connecting…';
    this._deadline = now + this.net.handshakeTimeout;
    this.lastRecvAt = now;
    this.rematch = [false, false];
    this.errorCode = null;
    this.errorText = '';

    conn.on('open', () => {
      if (this.conn === conn) this.lastRecvAt = this._now();
    });
    conn.on('data', (msg) => {
      if (this.conn === conn) this._onHostData(conn, msg);
    });
    conn.on('close', () => {
      if (this.conn === conn) this._handleHostConnLost(conn);
    });
    conn.on('error', () => {
      if (this.conn === conn) this._handleHostConnLost(conn);
    });
  }

  _rejectConn(conn, payload) {
    const send = () => {
      try {
        conn.send({ t: 'reject', ...payload });
      } catch {
        /* ignore */
      }
    };
    if (conn.open) send();
    else {
      try {
        conn.on('open', send);
      } catch {
        /* ignore */
      }
    }
    this._setTimeout(() => {
      try {
        conn.close();
      } catch {
        /* ignore */
      }
    }, 280);
    this._setTimeout(() => {
      try {
        conn.close();
      } catch {
        /* ignore */
      }
    }, 2200);
  }

  _onHostData(conn, msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    const now = this._now();
    this.lastRecvAt = now;
    const N = this.net;

    if (this.phase === 'host-handshaking') {
      if (msg.t !== 'hello') return;
      const guestVer = {
        v: Number(msg.v),
        a: String(msg.app == null ? '?' : msg.app),
        b: String(msg.b == null ? '?' : msg.b),
      };
      const hostVer = { v: N.protocol, a: N.appVersion, b: N.build };
      // Protocol, app version AND release build must match: a client stuck on
      // an older cached build can never join a newer host (and vice versa).
      const ok =
        Number.isFinite(guestVer.v) &&
        guestVer.v === hostVer.v &&
        guestVer.a === hostVer.a &&
        guestVer.b === hostVer.b;
      if (!ok) {
        const text = guestVersionTextForHost(guestVer, hostVer);
        try {
          // No pre-baked message: the guest formats it from its own perspective.
          conn.send({
            t: 'reject',
            reason: 'version',
            hv: hostVer.v,
            ha: hostVer.a,
            hb: hostVer.b,
            v: guestVer.v || 0,
            a: guestVer.a,
            b: guestVer.b,
          });
        } catch {
          /* ignore */
        }
        // Keep the room open for a compatible guest; drop only this connection
        // and show the host why it was turned away.
        this.conn = null;
        this.phase = 'host-waiting';
        this.statusText = 'Waiting for opponent…';
        this._deadline = 0;
        this.errorCode = 'version';
        this.errorText = text;
        this._setTimeout(() => {
          try {
            conn.close();
          } catch {
            /* ignore */
          }
        }, 400);
        return;
      }
      // Accepted: the host starts the authoritative match and sends welcome.
      this.phase = 'connected';
      this.rematch = [false, false];
      this.hostPaused = false;
      this.pauseRequested = false;
      this.matchSerial++;
      this._resetGuestInput();
      this.lastRecvAt = now;
      this.lastSnapshotAt = now;
      this.ping = 0;
      this._lastPingSentAt = -Infinity;
      this.statusText = '';
      this.errorCode = null;
      this.errorText = '';
      this._deadline = 0;
      try {
        conn.send({
          t: 'welcome',
          v: N.protocol,
          app: N.appVersion,
          b: N.build,
          m: this.matchSerial,
          map: this.hostMap,
          team: 1,
        });
      } catch {
        this._handlePeerLeft('peer-error', { detail: 'welcome failed' });
        return;
      }
      if (this.hooks.onHostMatch) this.hooks.onHostMatch({ map: this.hostMap, matchSerial: this.matchSerial });
      return;
    }

    if (this.phase !== 'connected') return;
    switch (msg.t) {
      case 'in':
        this._onGuestInput(msg, now);
        break;
      case 'ping':
        try {
          conn.send({ t: 'pong', ts: msg.ts });
        } catch {
          /* ignore */
        }
        break;
      case 'pong':
        this._onPong(msg, now);
        break;
      case 'pause':
        if (!this.hostPaused && this.hooks.onGuestPauseRequest) this.hooks.onGuestPauseRequest();
        break;
      case 'rematch':
        if (!this.rematch[1]) {
          this.rematch[1] = true;
          this._notifyRematch();
          this._checkBothRematch();
        }
        break;
      case 'bye':
        this._handlePeerLeft('opponent-left');
        break;
      default:
        break;
    }
  }

  _handleHostConnLost(conn) {
    if (this.conn !== conn) return;
    if (this.phase === 'host-handshaking') {
      // A guest dropped before the handshake finished: keep the room open.
      this.conn = null;
      this.phase = 'host-waiting';
      this.statusText = 'Waiting for opponent…';
      this._deadline = 0;
      try {
        conn.close();
      } catch {
        /* ignore */
      }
      return;
    }
    if (this.phase === 'connected') this._handlePeerLeft('opponent-lost');
  }

  _failHost(code, info = {}) {
    const peer = this.peer;
    const conn = info.conn || this.conn;
    this.peer = null;
    this.conn = null;
    this.role = null;
    this.phase = 'failed';
    this.lastAction = 'host';
    this.errorCode = code;
    this.errorText = info.text || onlineErrorMessage(code, info, this.cfg);
    this.statusText = '';
    this._deadline = 0;
    this.hostPaused = false;
    this.rematch = [false, false];
    this._resetGuestInput();
    const closeConn = conn;
    this._setTimeout(() => {
      try {
        closeConn && closeConn.close();
      } catch {
        /* ignore */
      }
      try {
        peer && peer.destroy();
      } catch {
        /* ignore */
      }
    }, code === 'version' ? 400 : 60);
  }

  // --------------------------------------------------------------- guest flow
  join(rawCode) {
    this.leave(false);
    this.clearError();
    const N = this.net;
    this.role = 'guest';
    this.lastAction = 'join';
    this.code = normalizeRoomCode(rawCode, this.cfg);
    this.rematch = [false, false];
    this.hostPaused = false;
    this.pauseRequested = false;
    this.snapBuf.length = 0;
    this.lastSnapshotSeq = -1;
    this.ping = 0;
    this._lastPingSentAt = -Infinity;
    this._lastInputSentAt = -Infinity;
    this._resetGuestInput();
    if (!isValidRoomCode(this.code, this.cfg)) {
      this._failGuest('invalid-code', { code: this.code });
      return;
    }
    let PeerCtor;
    try {
      PeerCtor = this.getPeerCtor();
    } catch {
      PeerCtor = null;
    }
    if (typeof PeerCtor !== 'function') {
      this._failGuest('network', { detail: 'PeerJS library not loaded' });
      return;
    }
    this.phase = 'guest-connecting';
    this.statusText = `Connecting to room ${this.code}…`;
    const now = this._now();
    this._deadline = now + N.connectTimeout;
    const targetId = peerIdForCode(this.code, this.cfg);

    let peer;
    try {
      peer = new PeerCtor(undefined, { ...(N.peerOptions || {}) });
    } catch (err) {
      this._failGuest('network', { detail: err && err.message ? err.message : 'PeerJS failed' });
      return;
    }
    this.peer = peer;
    const isCurrent = () => this.peer === peer && this.role === 'guest';

    peer.on('open', () => {
      if (!isCurrent()) return;
      if (this.phase !== 'guest-connecting') return;
      let conn;
      try {
        conn = peer.connect(targetId, { reliable: true, serialization: 'json' });
      } catch (err) {
        this._failGuest('network', { detail: err && err.message ? err.message : 'connect failed' });
        return;
      }
      this.conn = conn;
      this.phase = 'guest-handshaking';
      this.statusText = `Joining room ${this.code}…`;
      // Peer open + data channel open + hello/welcome must all finish in time.
      this._deadline = Math.max(this._deadline, this._now() + N.handshakeTimeout);

      conn.on('open', () => {
        if (this.conn !== conn) return;
        this.lastRecvAt = this._now();
        // Once the data channel is up, the hello/welcome exchange gets its own
        // (shorter) deadline.
        this._deadline = this._now() + N.handshakeTimeout;
        try {
          conn.send({ t: 'hello', v: N.protocol, app: N.appVersion, b: N.build });
        } catch {
          /* ignore */
        }
      });
      conn.on('data', (msg) => {
        if (this.conn === conn) this._onGuestData(conn, msg);
      });
      conn.on('close', () => {
        if (this.conn === conn) this._handleGuestConnLost(conn);
      });
      conn.on('error', () => {
        if (this.conn === conn) this._handleGuestConnLost(conn);
      });
    });

    peer.on('error', (err) => {
      if (!isCurrent()) return;
      const type = String((err && (err.type || err.message)) || 'unknown');
      if (type === 'peer-unavailable') {
        // Wrong code / room closed: nobody owns that room id.
        this._failGuest('wrong-code', { code: this.code });
      } else if (this.phase === 'guest-connecting' || this.phase === 'guest-handshaking') {
        this._failGuest('network', { detail: type });
      }
      // Post-connect signalling hiccups don't kill the data channel.
    });
  }

  _onGuestData(conn, msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    const now = this._now();
    this.lastRecvAt = now;
    const N = this.net;

    if (this.phase === 'guest-handshaking') {
      if (msg.t === 'reject') {
        const reason = String(msg.reason || 'rejected');
        const info = { code: this.code, hv: msg.hv, ha: msg.ha, hb: msg.hb, v: msg.v, a: msg.a, b: msg.b, text: msg.msg };
        if (reason === 'full') this._failGuest('full', info);
        else if (reason === 'version') this._failGuest('version', info);
        else if (reason === 'timeout') this._failGuest('handshake-timeout', info);
        else this._failGuest('peer-error', { detail: reason, text: msg.msg });
        return;
      }
      if (msg.t !== 'welcome') return;
      const hostVer = {
        v: Number(msg.v),
        a: String(msg.app == null ? '?' : msg.app),
        b: String(msg.b == null ? '?' : msg.b),
      };
      const myVer = { v: N.protocol, a: N.appVersion, b: N.build };
      // Version check in both directions: even if an older host says "welcome",
      // never try to render a state this build cannot understand. Different
      // release builds (stale caches) are rejected too.
      if (
        !Number.isFinite(hostVer.v) ||
        hostVer.v !== myVer.v ||
        hostVer.a !== myVer.a ||
        hostVer.b !== myVer.b
      ) {
        this._failGuest('version', { hv: hostVer.v || 0, ha: hostVer.a, hb: hostVer.b, v: myVer.v, a: myVer.a, b: myVer.b });
        return;
      }
      this.phase = 'connected';
      this.matchSerial = Number(msg.m) || 1;
      this.map = validMapId(msg.map, this.cfg);
      this.rematch = [false, false];
      this.hostPaused = false;
      this.pauseRequested = false;
      this.snapBuf.length = 0;
      this.lastSnapshotSeq = -1;
      this.lastSnapshotAt = now;
      this.lastRecvAt = now;
      this.ping = 0;
      this._lastPingSentAt = -Infinity;
      this._deadline = 0;
      this.statusText = '';
      this.errorCode = null;
      this.errorText = '';
      if (this.hooks.onGuestMatch) {
        this.hooks.onGuestMatch({ map: this.map, matchSerial: this.matchSerial, hostApp: hostVer.a, hostBuild: hostVer.b });
      }
      return;
    }

    if (this.phase !== 'connected') return;
    switch (msg.t) {
      case 's':
        this._onSnapshot(msg, now);
        break;
      case 'ping':
        try {
          conn.send({ t: 'pong', ts: msg.ts });
        } catch {
          /* ignore */
        }
        break;
      case 'pong':
        this._onPong(msg, now);
        break;
      case 'bye':
        this._handlePeerLeft('host-left');
        break;
      default:
        break;
    }
  }

  _handleGuestConnLost(conn) {
    if (this.conn !== conn) return;
    if (this.phase === 'guest-handshaking') {
      this._failGuest('connect-closed', { code: this.code });
      return;
    }
    if (this.phase === 'connected') this._handlePeerLeft('host-lost');
  }

  _failGuest(code, info = {}) {
    const peer = this.peer;
    const conn = this.conn;
    this.peer = null;
    this.conn = null;
    this.role = null;
    this.phase = 'failed';
    this.lastAction = 'join';
    this.errorCode = code;
    this.errorText = info.text || onlineErrorMessage(code, info, this.cfg);
    this.statusText = '';
    this._deadline = 0;
    this.hostPaused = false;
    this.pauseRequested = false;
    this.rematch = [false, false];
    this.snapBuf.length = 0;
    this._resetGuestInput();
    this._setTimeout(() => {
      try {
        conn && conn.close();
      } catch {
        /* ignore */
      }
      try {
        peer && peer.destroy();
      } catch {
        /* ignore */
      }
    }, 60);
  }

  // ------------------------------------------------------- snapshot handling
  _onSnapshot(msg, now) {
    const m = msg.m | 0;
    const q = msg.q | 0;
    if (!Number.isFinite(m) || !Number.isFinite(q)) return;
    // Ignore malformed packets instead of letting the renderer crash on them.
    if (!Array.isArray(msg.ps) || msg.ps.length !== 8 || !msg.b || !Array.isArray(msg.sc)) return;
    if (m < this.matchSerial) return; // stale match
    if (m > this.matchSerial) {
      // Host started a rematch: reset interpolation + rematch state, then
      // accept this snapshot even if the sequence numbering restarted.
      this.matchSerial = m;
      this.snapBuf.length = 0;
      this.rematch = [false, false];
      this.pauseRequested = false;
      this.lastSnapshotSeq = -1;
      if (this.hooks.onMatchReset) this.hooks.onMatchReset({ matchSerial: m });
    } else if (q <= this.lastSnapshotSeq) {
      return; // old or duplicate snapshot: ignore it
    }
    this.lastSnapshotSeq = q;
    this.lastRecvAt = now;
    this.lastSnapshotAt = now;

    // Host pause flag.
    const paused = !!msg.pz;
    if (paused !== this.hostPaused) {
      this.hostPaused = paused;
      if (paused) {
        this.pauseRequested = false;
        this._resetGuestInput();
      } else {
        // Don't interpolate across the pause gap.
        this.snapBuf.length = 0;
      }
      if (this.hooks.onHostPause) this.hooks.onHostPause(paused);
    }

    // Rematch flags: host is authoritative, but keep our optimistic request
    // until the host acknowledges it (or the new match starts).
    const r0 = !!(msg.rm && msg.rm[0]);
    const r1 = !!(msg.rm && msg.rm[1]) || (this.role === 'guest' && this.rematch[1]);
    if (r0 !== this.rematch[0] || r1 !== this.rematch[1]) {
      this.rematch[0] = r0;
      this.rematch[1] = r1;
      this._notifyRematch();
    }

    // FX descriptors: replay once, in order.
    if (msg.fx && msg.fx.length && this.hooks.onFxEvents) this.hooks.onFxEvents(msg.fx);

    this.snapBuf.push({ t: now, snap: msg });
    const max = this.net.maxSnapshots;
    while (this.snapBuf.length > max) this.snapBuf.shift();
    const cutoff = now - 2.0;
    while (this.snapBuf.length > 2 && this.snapBuf[0].t < cutoff) this.snapBuf.shift();
  }

  /**
   * Pick the two snapshots bracketing (now - interpDelay) and the blend factor.
   * Returns null when no snapshot has arrived yet.
   */
  sample(now) {
    const buf = this.snapBuf;
    if (!buf.length) return null;
    const delay = this.net.interpDelay;
    const t = now - delay;
    const last = buf[buf.length - 1];
    if (t >= last.t) return { a: last.snap, b: last.snap, alpha: 1, paused: this.hostPaused };
    const first = buf[0];
    if (t <= first.t) return { a: first.snap, b: first.snap, alpha: 0, paused: this.hostPaused };
    for (let i = buf.length - 2; i >= 0; i--) {
      const s0 = buf[i];
      const s1 = buf[i + 1];
      if (t >= s0.t && t <= s1.t) {
        const span = s1.t - s0.t;
        let alpha = span > 1e-6 ? (t - s0.t) / span : 1;
        if (alpha < 0) alpha = 0;
        else if (alpha > 1) alpha = 1;
        return { a: s0.snap, b: s1.snap, alpha, paused: this.hostPaused };
      }
    }
    return { a: last.snap, b: last.snap, alpha: 1, paused: this.hostPaused };
  }

  /** Host: send a snapshot built by buildSnapshot(). */
  sendSnapshot(snap) {
    if (this.role !== 'host' || this.phase !== 'connected' || !this.conn) return false;
    try {
      this.conn.send(snap);
      return true;
    } catch {
      return false;
    }
  }

  // ----------------------------------------------------------- guest inputs
  _onGuestInput(msg, now) {
    const mx = Number(msg.mx);
    const my = Number(msg.my);
    const g = this.guestInput;
    g.moveX = Number.isFinite(mx) ? clampN(mx, -1, 1) : 0;
    g.moveY = Number.isFinite(my) ? clampN(my, -1, 1) : 0;
    g.sprintHeld = !!msg.sp;
    g.shootHeld = !!msg.sh;
    if (msg.sk) g.skillDown = true;
    if (msg.tk) g.tackleDown = true;
    if (msg.ps) g.passDown = true;
    this._lastGuestInputAt = now;
  }

  /** Guest: send a raw-actions sample to the host (rate-capped; edges bypass the cap). */
  sendInput(raw, now) {
    if (this.role !== 'guest' || this.phase !== 'connected' || !this.conn) return false;
    const edge = !!(raw.skillDown || raw.tackleDown || raw.passDown);
    if (!edge && now - this.lastInputSentAt < 1 / this.net.inputHz - 0.002) return false;
    this.lastInputSentAt = now;
    const msg = {
      t: 'in',
      q: ++this.inputSeq,
      mx: Number.isFinite(raw.moveX) ? Math.round(clampN(raw.moveX, -1, 1) * 1000) / 1000 : 0,
      my: Number.isFinite(raw.moveY) ? Math.round(clampN(raw.moveY, -1, 1) * 1000) / 1000 : 0,
      sp: raw.sprintHeld ? 1 : 0,
      sh: raw.shootHeld ? 1 : 0,
    };
    if (raw.skillDown) msg.sk = 1;
    if (raw.tackleDown) msg.tk = 1;
    if (raw.passDown) msg.ps = 1;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  /** Host: copy the latest guest raw actions out and clear latched edges. */
  takeGuestInput(out) {
    const g = this.guestInput;
    out.moveX = g.moveX;
    out.moveY = g.moveY;
    out.sprintHeld = g.sprintHeld;
    out.shootHeld = g.shootHeld;
    out.skillDown = g.skillDown;
    out.tackleDown = g.tackleDown;
    out.passDown = g.passDown;
    g.skillDown = false;
    g.tackleDown = false;
    g.passDown = false;
    return out;
  }

  /** Host: zero the guest's raw input (used outside play and when pausing). */
  flushGuestInput() {
    const g = this.guestInput;
    g.moveX = 0;
    g.moveY = 0;
    g.sprintHeld = false;
    g.shootHeld = false;
    g.skillDown = false;
    g.tackleDown = false;
    g.passDown = false;
    this._lastGuestInputAt = -Infinity;
  }

  _resetGuestInput() {
    this.flushGuestInput();
  }

  // --------------------------------------------------------- pause / rematch
  /** Host: Game tells the session whether the authoritative match is paused. */
  setHostPaused(paused) {
    if (this.role !== 'host') return;
    const now = this._now();
    const was = this.hostPaused;
    this.hostPaused = !!paused;
    if (this.hostPaused) {
      this._resetGuestInput();
    } else if (was) {
      // Resuming: give the guest's first packets a fresh timeout window.
      this.lastRecvAt = now;
      this._lastPingSentAt = -Infinity;
    }
  }

  /** Guest: ask the host to pause (the host pauses both sides). */
  requestPause() {
    if (this.role !== 'guest' || this.phase !== 'connected' || !this.conn) return false;
    if (this.hostPaused || this.pauseRequested) return false;
    try {
      this.conn.send({ t: 'pause' });
      this.pauseRequested = true;
      return true;
    } catch {
      return false;
    }
  }

  /** Host: mark this side as ready for a rematch. Fires onBothRematch when both are. */
  requestHostRematch() {
    if (this.role !== 'host' || this.phase !== 'connected') return false;
    if (this.rematch[0]) return false;
    this.rematch[0] = true;
    this._notifyRematch();
    this._checkBothRematch();
    return true;
  }

  /** Guest: send a rematch request to the host. */
  requestGuestRematch() {
    if (this.role !== 'guest' || this.phase !== 'connected' || !this.conn) return false;
    if (this.rematch[1]) return false;
    try {
      this.conn.send({ t: 'rematch' });
      this.rematch[1] = true;
      this._notifyRematch();
      return true;
    } catch {
      return false;
    }
  }

  _notifyRematch() {
    if (this.hooks.onRematch) this.hooks.onRematch([...this.rematch]);
  }

  _checkBothRematch() {
    if (this.role === 'host' && this.phase === 'connected' && this.rematch[0] && this.rematch[1]) {
      if (this.hooks.onBothRematch) this.hooks.onBothRematch();
    }
  }

  /** Host: call after starting the new match; bumps the serial and clears rematch flags. */
  beginHostNewMatch() {
    this.matchSerial++;
    this.rematch = [false, false];
    this.hostPaused = false;
    this.pauseRequested = false;
    this._resetGuestInput();
    this.lastRecvAt = this._now();
    this._lastPingSentAt = -Infinity;
    this._notifyRematch();
    return this.matchSerial;
  }

  // ------------------------------------------------------------------- ping
  _sendPing(now) {
    if (!this.conn) return;
    try {
      this.conn.send({ t: 'ping', ts: Math.round(now * 1000) });
    } catch {
      /* ignore */
    }
  }

  _onPong(msg, now) {
    const ts = Number(msg.ts);
    if (!Number.isFinite(ts)) return;
    const rtt = now * 1000 - ts;
    if (rtt < 0 || rtt > 6000) return;
    this.ping = this.ping > 0 ? Math.round(this.ping * 0.7 + rtt * 0.3) : Math.floor(rtt + 0.5);
  }

  // ------------------------------------------------------------------ leave
  /** Tear down the session. `sendBye` tells the other player when connected. */
  leave(sendBye = true) {
    const wasConnected = this.phase === 'connected';
    const conn = this.conn;
    const peer = this.peer;
    // Detach first so stale connection/peer events are ignored.
    this.peer = null;
    this.conn = null;
    this.role = null;
    this.phase = 'idle';
    this.code = '';
    this.statusText = '';
    this.errorCode = null;
    this.errorText = '';
    this.lastAction = null;
    this._deadline = 0;
    this._codeAttempts = 0;
    this.hostPaused = false;
    this.pauseRequested = false;
    this.rematch = [false, false];
    this.snapBuf.length = 0;
    this.lastSnapshotSeq = -1;
    this.matchSerial = 0;
    this.ping = 0;
    this._lastPingSentAt = -Infinity;
    this.lastInputSentAt = -Infinity;
    this._lastGuestInputAt = -Infinity;
    this.lastRecvAt = 0;
    this.lastSnapshotAt = 0;
    this._resetGuestInput();
    if (sendBye && wasConnected && conn) {
      try {
        conn.send({ t: 'bye' });
      } catch {
        /* ignore */
      }
    }
    if (conn || peer) {
      this._setTimeout(() => {
        try {
          conn && conn.close();
        } catch {
          /* ignore */
        }
        try {
          peer && peer.destroy();
        } catch {
          /* ignore */
        }
      }, 70);
    }
  }

  /** UI "Cancel": leave quietly and clear any error banner. */
  cancel() {
    this.leave(true);
  }

  /** Record a match-level failure (e.g. disconnect) for the menu's error line. */
  setNotice(reason, message) {
    this.phase = 'failed';
    this.lastAction = 'match';
    this.errorCode = reason;
    this.errorText = message || onlineErrorMessage(reason, {}, this.cfg);
    this.statusText = '';
  }

  _handlePeerLeft(reason, info = {}) {
    const wasConnected = this.phase === 'connected';
    const role = this.role;
    if (!wasConnected) return;
    this.leave(false);
    if (!wasConnected) return;
    this.phase = 'failed';
    this.lastAction = 'match';
    this.errorCode = reason;
    this.errorText = onlineErrorMessage(reason, info, this.cfg);
    this.statusText = '';
    if (this.hooks.onClosed) {
      this.hooks.onClosed({ reason, message: this.errorText, role });
    }
  }

  // ------------------------------------------------------------------- poll
  /** Call once per animation frame (now in seconds from performance.now()/1000). */
  poll(now) {
    const N = this.net;
    if (!this.role) return;
    if (this.phase === 'idle' || this.phase === 'failed' || this.phase === 'connected') {
      // handled below
    }
    if (this.role && this.phase !== 'connected' && this._deadline && now > this._deadline) {
      if (this.role === 'host') {
        if (this.phase === 'host-starting') {
          this._failHost('network', {
            text: 'CONNECTION TIMED OUT — could not reach the matchmaking service. Check your connection and try again.',
          });
          return;
        }
        if (this.phase === 'host-handshaking') {
          if (this.conn) {
            try {
              this.conn.send({ t: 'reject', reason: 'timeout' });
            } catch {
              /* ignore */
            }
          }
          this._dropConn();
          this.phase = 'host-waiting';
          this.statusText = 'Waiting for opponent…';
          this._deadline = 0;
          return;
        }
      } else if (this.role === 'guest' && (this.phase === 'guest-connecting' || this.phase === 'guest-handshaking')) {
        this._failGuest(this.phase === 'guest-connecting' ? 'connect-timeout' : 'handshake-timeout', { code: this.code });
        return;
      }
    }
    if (this.phase !== 'connected') return;

    if (now - this._lastPingSentAt >= N.pingInterval) {
      this._lastPingSentAt = now;
      this._sendPing(now);
    }

    if (this.role === 'host') {
      const g = this.guestInput;
      if (
        (g.moveX !== 0 || g.moveY !== 0 || g.shootHeld || g.sprintHeld || g.skillDown || g.tackleDown || g.passDown) &&
        now - this._lastGuestInputAt > N.inputTimeout
      ) {
        this._resetGuestInput();
      }
      if (!this.hostPaused && now - this.lastRecvAt > N.guestTimeout) {
        this._handlePeerLeft('guest-timeout');
        return;
      }
    } else if (this.role === 'guest') {
      if (!this.hostPaused && now - this.lastSnapshotAt > N.hostTimeout) {
        this._handlePeerLeft('host-timeout');
      }
    }
  }

  _dropConn() {
    const conn = this.conn;
    this.conn = null;
    if (conn) {
      this._setTimeout(() => {
        try {
          conn.close();
        } catch {
          /* ignore */
        }
      }, 40);
    }
  }
}

export default OnlineSession;
