// ---------------------------------------------------------------------------
// AFTER HOURS 3v3 — single source of truth for every gameplay, camera, AI and
// visual tuning value. Gameplay modules read from this file only.
//
// World coordinates are 3D:
//   x = along the pitch (left goal -> right goal)
//   y = depth across the pitch (0 = far touchline, depth = near touchline)
//   z = height above the asphalt
// The camera is an elevated side camera (not isometric): pitch x projects to
// horizontal screen x, depth projects to vertical screen y, height lifts up.
// ---------------------------------------------------------------------------

export const CONFIG = {
  view: {
    width: 1280,
    height: 720,
    logicalW: 640,
    logicalH: 360,
    pixelScale: 2,
    backgroundColor: '#090d20',
  },

  loop: {
    fixedStep: 1 / 120,
    maxFrameDelta: 0.1,
    maxStepsPerFrame: 8,
    fpsWindow: 0.5,
  },

  // Online 1v1 (PeerJS / WebRTC data channel, no game server). The host runs
  // the authoritative simulation; the guest streams raw inputs up and renders
  // interpolated state snapshots sent back down.
  net: {
    peerjsVersion: '1.5.5', // vendored UMD build: vendor/peerjs-1.5.5.min.js
    protocol: 1, // wire protocol version — both peers must match
    appVersion: '3.2.0', // shown to the other player + checked on connect
    // Release build id. MUST be bumped together with version.json, sw.js
    // (APP_VERSION + BUILD_ID) and package.json on every deploy; peers on a
    // different build refuse each other with VERSION MISMATCH. Verified by tests.
    build: '2026-12-18.2',
    roomPrefix: 'ah3v3-', // PeerJS peer id = roomPrefix + 5-char room code
    codeLength: 5,
    codeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', // no look-alikes (no 0/O, 1/I/L)
    snapshotHz: 25, // host → guest state snapshots per second (20–30)
    pausedSnapshotHz: 5, // host → guest snapshots per second while paused
    inputHz: 60, // guest → host input packets per second (cap)
    inputTimeout: 0.25, // host: zero held guest input after this long without a packet
    interpDelay: 0.075, // guest interpolation buffer (~1.9 snapshots)
    pingInterval: 1.0, // seconds between ping messages
    connectTimeout: 10, // guest: peer open + data connection deadline (s)
    handshakeTimeout: 6, // hello / welcome exchange deadline (s)
    hostTimeout: 6, // guest: no snapshot for this long (while unpaused) → lost
    guestTimeout: 6, // host: no message from guest for this long → lost
    maxCodeRetries: 6, // host: room-code collisions retried before giving up
    maxSnapshots: 12, // guest interpolation buffer (snapshots)
    // Extra PeerJS options passed straight through, e.g. to plug in a TURN
    // server: { config: { iceServers: [{ urls: 'turn:…', username: '…', credential: '…' }] } }
    peerOptions: {},
  },

  // Mobile touch gamepad: left floating joystick + right action buttons.
  // The pad drives the local player (P1 in local modes; host = P1, guest = P2
  // in online mode); the other player keeps their keyboard half.
  touch: {
    team: 0,
    deadzone: 0.22, // joystick deadzone (fraction of the stick's travel)
    stickRadius: 62, // max knob travel in logical design pixels
    zoneW: 360, // logical size of the joystick touch zone (must match styles.css)
    zoneH: 300,
    baseSize: 176, // logical diameter of the joystick base ring
    baseRestX: 44, // default base top-left inside the zone
    baseRestY: 78,
  },

  // Logical-pixel projection of the 3D pitch onto the 640x360 canvas.
  projection: {
    scaleX: 0.625, // logical px per world x unit -> 1024 world units per screen
    scaleY: 234 / 900, // 0.26 logical px per world y unit: the wider 900 pitch spans 234 logical px (far touchline y=118 → near y=352)
    farY: 118, // logical screen y of the far touchline (ground starts here; backdrop art is squashed to fit above it)
    nearY: 352, // logical screen y of the near touchline (118 + 900 * 0.26)
    heightScale: 0.42, // logical px of lift per world z unit
    depthFactor: 0.625 / (234 / 900), // 2.4038: world-y velocity per screen-y speed
    camMinX: -70, // left goal net back is visible at the left camera limit
    camMaxX: 326, // = length - visibleWidth + goalDepth = 1280 - 1024 + 70
    lookAheadTime: 0.24,
    lookAheadMax: 150,
    followStiffness: 13,
    followDamping: 7.6,
    menuCamX: 120, // kickoffCamX - 8: centred menu preview
    kickoffCamX: 128, // length / 2 - visibleWidth / 2
  },

  pitch: {
    length: 1280, // goal-to-goal distance (depth/length stays 2/3 of the old 1920 = 1.25 screens)
    depth: 900, // touchline-to-touchline width (was 760): wider up/down the screen, ~+18%
    goalCenterY: 450,
    goalHalfWidth: 200, // wider mouth spans y 250..650 (400 world units = 104 logical px, was 280 / 81 px)
    goalHeight: 140, // crossbar height in world z
    goalDepth: 70, // net extends 70 world units behind each goal line
    postRadius: 5,
    postHitRadius: 8,
    crossbarRadius: 5,
    ballRadius: 8, // smaller street ball (was 12); sprite is 10x10 logical px
    penaltyBoxDepth: 250,
    penaltyBoxHalfWidth: 305,
    goalAreaDepth: 100,
    goalAreaHalfWidth: 235,
    centerCircleRadius: 155,
    penaltySpotDepth: 180,
  },

  ball: {
    gravity: 1050,
    airDrag: 0.16,
    rollFriction: 190, // world-x-speed units/s^2, applied to screen-equivalent speed
    bounceFriction: 0.12,
    groundRestitution: 0.56,
    minBounceSpeed: 55,
    wallRestitution: 0.62,
    endFenceRestitution: 0.58,
    netRestitution: 0.24,
    postRestitution: 0.55,
    crossbarRestitution: 0.48,
    maxSpeed: 1100, // cap on screen-equivalent horizontal speed
    maxVz: 560,
    stopSpeed: 9,
    trailMinSpeed: 700,
    trailTime: 0.32,
    trailPoints: 10,
  },

  player: {
    // Slower, more deliberate pace: no sprint button at all — everyone moves at
    // one readable speed and the ball is a little calmer too.
    runSpeed: 200, // world x units/s (≈125 logical px/s on screen; was 280)
    groundAccel: 2300,
    groundDecel: 3200,
    airAccel: 1500, // horizontal control deceleration while stumbling (knocked off feet)
    airDecel: 600,
    gravity: 1650, // vertical physics for slide-stumble knock-ups
    maxFallSpeed: 820,

    // Freestyle skill moves (Skill button). A plain press cycles the basic
    // tricks (stepover → spin → flick). Tapping two directions quickly and then
    // pressing Skill performs one of three combo tricks. Players never jump.
    skill: {
      duration: 0.42,
      cooldown: 0.62,
      speedBoost: 1.17,
      accelBoost: 2.2,
      dribblePush: 1.55,
      dribbleLead: 1.45,
      comboWindow: 0.65, // max gap between the two direction taps (seconds)
      comboPressWindow: 0.62, // max time from the second tap to the Skill press
      combos: {
        // Left → Right → Skill: scoops the ball up and over in a rainbow arc
        // (the ball becomes loose so you can run onto it — or a defender can read it).
        rainbow: { id: 'rainbow', label: 'RAINBOW!', duration: 0.46, boost: 1.14, ballVx: 330, ballVz: 400, lock: 0.26 },
        // Right → Left → Skill: snakebite burst with a whipped, close-controlled touch.
        elastico: { id: 'elastico', label: 'ELASTICO!', duration: 0.38, boost: 1.32, ballVx: 430, ballVz: 30, lock: 0.07 },
        // Up → Down (or Down → Up) → Skill: wraps a foot around the ball and flicks it onward.
        hocus: { id: 'hocus', label: 'HOCUS POCUS!', duration: 0.42, boost: 1.2, ballVy: 350, ballVz: 200, lock: 0.06 },
      },
    },

    // (Sprint + stamina were removed: there is no sprint key/button anymore.)
    staminaMax: 100, // kept as a constant legacy field for snapshots/debug
    chargeMoveMultiplier: 0.8,
    chargeTime: 0.75,
    chargeMin: 0.12,
    shotMinSpeed: 430, // calmer ball than before (was 500..1060)
    shotMaxSpeed: 930,
    shotPowerCurve: 0.85,
    // Shot loft (vz = base + charge*chargeLift + upness*lift + distance*farLift)
    shotLiftBase: 18,
    shotLiftCharge: 52,
    shotLiftAim: 46,
    shotLiftFarMax: 52,
    shotLiftFarDivisor: 24,
    maxKickZ: 155,
    kickWhiffTime: 0.14,
    kickAnimTime: 0.22,
    passAnimTime: 0.16,

    // Slide tackle (all distances in logical screen pixels unless noted)
    slideSpeed: 490,
    slideDecel: 560,
    slideDuration: 0.36,
    slideCooldown: 0.85,
    slideStunTime: 0.56,
    slideHitPush: 110,
    slideHitLift: 52,
    slideHitRadius: 12.5,
    slideHitMaxZ: 42,
    slideBallSpeed: 490,
    slideBallLift: 56,
    slideBallRadius: 20,
    slideBallMaxZ: 78,

    // Contact / control (logical screen ground pixels)
    playerSpacing: 9.6,
    playerSeparationZ: 58,
    controlRadius: 17,
    humanControlBonus: 2.4,
    gkControlRadius: 19,
    controlMaxRelSpeed: 560, // logical px/s: faster than this (a shot) can't be trapped
    shotChargeRadiusBonus: 2.5,
    blockRadius: 10.5,
    blockMaxZ: 74,
    blockRestitution: 0.38,

    // Post-kick lockouts (seconds)
    kickLock: 0.28,
    kickControlCooldown: 0.16,

    // Goalkeeper (slower with the calmer game; wide mouth still leaves corners open)
    gkMoveSpeed: 112,
    gkAccel: 1350,
    gkCatchRadius: 8, // standing catch reach; keepers dive for anything wider
    gkDiveCatchRadius: 17, // catching reach while diving (they hold onto these)
    gkCatchHeight: 136,
    gkHoldTimeAi: 0.85,
    gkHoldTimeHuman: 1.6,
    gkDiveDuration: 0.42,
    gkDiveSpeed: 250,
    gkDiveDecelFactor: 0.42, // fraction of gkAccel used to slow a dive
    gkMaxRushX: 80,
    gkHoldProtectRadius: 30,
    gkFollowDepth: 0.62,

    marginX: 22,
    marginY: 26,
    gkMarginFromLine: 24,

    // Goal celebration: scoring outfielders run to the wire fence along the
    // far touchline, then celebrate; camera zooms in on them.
    celebrationRunSpeed: 1.35, // multiple of runSpeed while sprinting to the fence
    celebrationZoom: 1.28, // camera zoom during the goal celebration
    celebrationPanY: 30, // logical px the celebration camera shifts down (towards the far fence)
  },

  pass: {
    travelTimeMin: 0.19,
    travelTimeMax: 0.56,
    travelTimeDivisor: 280, // logical px / divisor -> seconds (slightly calmer passes)
    groundSpeedMin: 360,
    groundSpeedMax: 760,
    groundFrictionCompensation: 1.1,
    leadScale: 0.8,
    groundLift: 34,
    loftedLiftMin: 220,
    loftedLiftMax: 400,
    loftedTimeMin: 0.46,
    loftedTimeMax: 0.78,
    gkHoldPassSpeed: 540,
    minDistance: 16, // logical px
    maxDistance: 310,
  },

  match: {
    duration: 120,
    startCountdown: 1.8,
    kickoffCountdown: 0.9,
    celebrateTime: 2.05,
    goFlashTime: 0.45,
  },

  ai: {
    historySize: 40,
    // Difficulty changes ONLY reaction time and accuracy.
    easy: { reaction: 0.34, aimError: 0.2, passError: 0.1, label: 'EASY' },
    medium: { reaction: 0.18, aimError: 0.095, passError: 0.055, label: 'MEDIUM' },
    hard: { reaction: 0.075, aimError: 0.035, passError: 0.025, label: 'HARD' },
    teammate: { reaction: 0.18, aimError: 0.0, passError: 0.0, label: 'TEAMMATE' },

    // Shared decision values (identical for every difficulty). Long-range
    // values were retuned for the shorter 1280 pitch: a naive 2/3 scale made
    // the AI pass around the box and get swept up by the keeper, so shooting
    // and passing ranges are slightly more eager so the CPU still shoots from
    // range. Local radii (pressure/tackle/lane) are unchanged.
    shotRange: 190, // logical px from goal centre (retuned for 1280 pitch)
    longShotRange: 230, // (retuned for 1280 pitch)
    closeShotRange: 100, // (retuned for 1280 pitch)
    pressureRadius: 32, // logical px (local)
    passCooldownMin: 0.85,
    passCooldownMax: 1.4,
    passMinDistance: 22,
    passMaxDistance: 177, // (pitch-scaled)
    dribbleLead: 6,
    tackleRange: 15.5, // logical px to ball/opponent when tackling
    tackleThreatRange: 26,
    tackleCooldown: 1.05,
    tackleAggression: 0.55,
    keeperDiveMargin: 12,
    keeperRushMargin: 8,
    shot: {
      chargeBase: 0.5,
      chargePerLogical: 0.0028, // retuned with shotRange so a max-range shot still reaches ~full charge
      chargeMax: 0.98,
      pressureChargePenalty: 0.1,
      laneBlockDist: 26, // logical px an opponent must be from the shot line to count as blocking
    },
    // X ranges are world units from the team's own goal line and were scaled
    // by 2/3 (1920 → 1280) with the shorter pitch; depth (y) values unchanged.
    formation: {
      defMin: 123,
      defMax: 553,
      midMin: 233,
      midMax: 800,
      fwdMin: 367,
      fwdMax: 1033,
      defYCenterPull: 0.38,
      fwdYOffset: 109, // y offsets scaled with the wider 900 pitch (was 92 on 760)
      midYSwitch: 160, // (was 135 on 760)
      midYPull: 0.16,
      fwdYPull: 0.22,
      attackPushDef: 20,
      attackPushMid: 50,
      attackPushFwd: 80,
      defendDropDef: 40,
      defendDropMid: 43,
      defendDropFwd: 23,
      spacingMin: 62, // logical px between teammates' formation targets (local, unchanged)
      maxRunDistance: 10,
    },
  },

  fx: {
    maxParticles: 160,
    maxPopups: 6,
    dustColor: '#ecd9b8',
    sparkColor: '#ffe6a3',
    confettiColors: ['#ff8a2a', '#ffd166', '#27d3e6', '#ff5f8f', '#7c5cff', '#fff3d6'],
    shake: {
      shotChargeThreshold: 0.62,
      shotMagnitude: 1.5,
      shotTime: 0.12,
      goalMagnitude: 3.2,
      goalTime: 0.34,
      tackleMagnitude: 1.7,
      tackleTime: 0.12,
      postMagnitude: 1.1,
      postTime: 0.09,
    },
    dust: {
      speedMin: 8,
      speedMax: 46,
      upMin: 4,
      upMax: 28,
      lifeMin: 0.2,
      lifeMax: 0.48,
      sizeMin: 1.2,
      sizeMax: 3.2,
      gravity: -4,
      drag: 2.2,
    },
    confetti: {
      count: 92,
      speedXMin: -80,
      speedXMax: 80,
      speedYMin: -160,
      speedYMax: -50,
      lifeMin: 1.2,
      lifeMax: 2.2,
      sizeMin: 1.5,
      sizeMax: 3.2,
      gravity: 190,
      drag: 1.0,
    },
    sparks: {
      speedMin: 24,
      speedMax: 110,
      lifeMin: 0.14,
      lifeMax: 0.3,
      sizeMin: 1.2,
      sizeMax: 2.4,
      gravity: 150,
      drag: 1.6,
    },
    popupDuration: 1.15,
    popupRise: 15, // logical px
  },

  theme: {
    outline: '#14102a',
    sky: ['#0d1030', '#191b48', '#342862', '#6d3a70', '#c25a67', '#f28f5c', '#ffcf85'],
    skinTones: [
      ['#f2c39a', '#d79a72', '#b17754'],
      ['#d99a6c', '#b97a52', '#8f5a3c'],
      ['#8f5d43', '#704533', '#563226'],
      ['#6b4534', '#533427', '#3c251d'],
      ['#c58a62', '#a36b49', '#805136'],
    ],
    hairColors: ['#1e1528', '#2d1a2b', '#47281e', '#16121c', '#5a3728', '#2f2a45'],
    teams: [
      {
        id: 'kings',
        name: 'CORNER KINGS',
        short: 'KINGS',
        abbr: 'KGS',
        primary: '#ff8a2a',
        primaryLight: '#ffc45c',
        primaryDark: '#b34812',
        secondary: '#fff0c2',
        shorts: '#1b2450',
        shortsDark: '#111737',
        socks: '#ff8a2a',
        sockBand: '#fff0c2',
        boots: '#f5edd8',
        bootAccent: '#ff8a2a',
        accent: '#ffd166',
        gk: {
          primary: '#b8ef4a',
          primaryLight: '#e6ff8a',
          primaryDark: '#5d9318',
          secondary: '#1b2450',
          shorts: '#1b2450',
          shortsDark: '#111737',
          socks: '#b8ef4a',
          sockBand: '#1b2450',
          boots: '#f5edd8',
          bootAccent: '#1b2450',
          accent: '#1b2450',
        },
      },
      {
        id: 'owls',
        name: 'NIGHT OWLS',
        short: 'OWLS',
        abbr: 'OWL',
        primary: '#27d3e6',
        primaryLight: '#9af5ff',
        primaryDark: '#0f7f95',
        secondary: '#6c4cff',
        shorts: '#2b1d62',
        shortsDark: '#1b1242',
        socks: '#27d3e6',
        sockBand: '#fff3d6',
        boots: '#ffd54a',
        bootAccent: '#6c4cff',
        accent: '#8bf4ff',
        gk: {
          primary: '#ff5f8f',
          primaryLight: '#ffb3cb',
          primaryDark: '#a32554',
          secondary: '#fff3d6',
          shorts: '#2b1d62',
          shortsDark: '#1b1242',
          socks: '#ff5f8f',
          sockBand: '#fff3d6',
          boots: '#fff3d6',
          bootAccent: '#ff5f8f',
          accent: '#fff3d6',
        },
      },
    ],
    crowd: {
      shirts: ['#ff8a2a', '#27d3e6', '#ffd166', '#ff5f8f', '#7c5cff', '#f4efe2', '#62c76b', '#e55b4d', '#3b6fd4', '#c7d2e8'],
      pants: ['#1b2144', '#2c2f4a', '#3a2f5c', '#23283f', '#4b3a2e'],
      skins: ['#f2c39a', '#d79a72', '#b97a52', '#8f5d43', '#6b4534', '#c58a62'],
      hairs: ['#1e1528', '#2d1a2b', '#5a3728', '#d9b35a', '#392c45', '#17131f'],
    },
    // Selectable pitches/backdrops. The ids drive the renderer's layer sets.
    maps: {
      dusk: {
        id: 'dusk',
        name: 'DUSK',
        sub: 'AFTER HOURS',
        blurb: 'AFTER HOURS · FLOODLIT CAGE',
        emblem: ['AFTER HOURS', 'STREET 3V3'],
      },
      morning: {
        id: 'morning',
        name: 'MORNING',
        sub: 'STREET SUNRISE',
        blurb: 'STREET SUNRISE · TRAFFIC, BIKES & BOOMBOX VIBES',
        emblem: ['MORNING CREW', 'STREET 3V3'],
      },
    },
  },
};

export default CONFIG;
