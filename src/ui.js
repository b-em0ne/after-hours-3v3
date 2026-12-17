// ---------------------------------------------------------------------------
// ui.js — DOM HUD, menus, pause, end screen, F3 debug overlay, and responsive
// scaling of the fixed 1280x720 UI layer. All match rules live in the engine.
// ---------------------------------------------------------------------------

import CONFIG from './config.js';
import { normalizeRoomCode, isValidRoomCode } from './net.js';

const MODE_CYCLE = ['cpu', '2p', 'online'];
const INVALID_CODE_MSG = 'INVALID CODE — enter the 5-character room code (no 0/O or 1/I/L).';
const NOTICE_META = {
  'host-left': ['ROOM CLOSED', 'HOST CLOSED THE ROOM'],
  'host-lost': ['CONNECTION LOST', 'HOST DISCONNECTED'],
  'host-timeout': ['CONNECTION LOST', 'HOST STOPPED RESPONDING'],
  'opponent-left': ['OPPONENT LEFT', 'OPPONENT LEFT THE MATCH'],
  'opponent-lost': ['OPPONENT LEFT', 'OPPONENT DISCONNECTED'],
  'guest-timeout': ['OPPONENT LOST', 'OPPONENT DISCONNECTED'],
  'peer-error': ['CONNECTION ERROR', 'CONNECTION FAILED'],
};

const DIFF_LABEL = { easy: 'EASY', medium: 'MEDIUM', hard: 'HARD' };
const DIFF_DESC = {
  easy: 'Slow reactions, wide shots. Same legs as everyone else.',
  medium: 'Balanced reaction time and shooting accuracy.',
  hard: 'Fast reads, pinpoint finishing. Same speed cap as you.',
};
const DIFF_CYCLE = ['easy', 'medium', 'hard'];
const INPUT_CYCLE = ['desktop', 'mobile'];
const INPUT_DESC = {
  desktop:
    'Keyboard: P1 WASD + F shoot · G pass · H tackle · Space skill · L-Shift sprint · P2 arrows + K / L / J / R-Ctrl / R-Shift.',
  mobile:
    'Touch: left joystick moves & aims · right buttons SHOOT (hold), PASS, SKILL, TACKLE, SPRINT toggle. Pad controls P1; P2 keeps the keys.',
};

function $(id) {
  return document.getElementById(id);
}

export class UI {
  constructor(game) {
    this.game = game;
    this.engine = game.engine;
    this.cfg = game.cfg;
    game.attachUI(this);

    this.stage = $('stage');
    this.root = $('ui');

    // HUD elements.
    this.hud = $('hud');
    this.debugEl = $('debug');
    this.hudMode = $('hud-mode');
    this.score1 = $('score-p1');
    this.score2 = $('score-p2');
    this.role1 = $('p1-role');
    this.role2 = $('p2-role');
    this.clock = $('clock');
    this.clockTime = $('clock-time');
    this.clockLabel = $('clock-label');
    this.stamina1 = $('p1-stamina');
    this.stamina2 = $('p2-stamina');
    this.power1 = $('power-p1');
    this.power2 = $('power-p2');
    this.powerFill1 = $('p1-power-fill');
    this.powerFill2 = $('p2-power-fill');
    this.powerHint1 = $('p1-power-hint');
    this.powerHint2 = $('p2-power-hint');
    this.powerLabel1 = $('p1-power-label');
    this.powerLabel2 = $('p2-power-label');
    this.p1Badge = $('p1-badge');
    this.p2Badge = $('p2-badge');
    this.hudPing = $('hud-ping');
    this.hudPingMs = $('hud-ping-ms');
    this.countdown = $('countdown');
    this.countdownMain = $('countdown-main');
    this.countdownSub = $('countdown-sub');
    this.goalBanner = $('goal-banner');
    this.goalTitle = $('goal-title');
    this.goalSub = $('goal-sub');
    this.announce = $('announce');

    // Screens.
    this.menu = $('menu');
    this.pause = $('pause');
    this.end = $('end');
    this.pauseScore = $('pause-score');
    this.endCard = $('end-card');
    this.endEyebrow = $('end-eyebrow');
    this.endKicker = $('end-kicker');
    this.endWinner = $('end-winner');
    this.endScore1 = $('end-score-p1');
    this.endScore2 = $('end-score-p2');
    this.endTeam1 = $('end-team-p1');
    this.endTeam2 = $('end-team-p2');
    this.endSub = $('end-sub');
    this.statLabels = [$('stat-label-1'), $('stat-label-2'), $('stat-label-3'), $('stat-label-4')];
    this.statValues = [$('stat-value-1'), $('stat-value-2'), $('stat-value-3'), $('stat-value-4')];

    this.modeBtns = Array.from(document.querySelectorAll('[data-mode]'));
    this.diffBtns = Array.from(document.querySelectorAll('[data-difficulty]'));
    this.mapBtns = Array.from(document.querySelectorAll('[data-map]'));
    this.rowMode = $('row-mode');
    this.rowDifficulty = $('row-difficulty');
    this.rowMap = $('row-map');
    this.opponentName = $('opponent-name');
    this.diffDesc = $('difficulty-desc');
    this.mapBlurb = $('map-blurb');
    this.brandKicker = $('brand-kicker');
    this.menuTagline = $('menu-tagline');
    this.inputBtns = Array.from(document.querySelectorAll('[data-input]'));
    this.rowInput = $('row-input');
    this.inputDesc = $('input-desc');
    this.touchPauseBtn = $('btn-touch-pause');
    this._mapMoodCache = null;
    this._classInputMode = null;

    // Online 1v1 UI.
    this.btnStart = $('btn-start');
    this.menuKeyhint = $('menu-keyhint');
    this.onlinePanel = $('online-panel');
    this.onlineIdleEl = $('online-idle');
    this.onlineJoinEl = $('online-join');
    this.onlineHostEl = $('online-host');
    this.onlineConnectingEl = $('online-connecting');
    this.onlineCodeEl = $('online-code');
    this.onlineHostText = $('online-host-text');
    this.onlineConnectingText = $('online-connecting-text');
    this.onlineStatusEl = $('online-status');
    this.codeInput = $('online-code-input');
    this.btnOnlineCreate = $('btn-online-create');
    this.btnOnlineJoinToggle = $('btn-online-join-toggle');
    this.btnOnlineJoin = $('btn-online-join');
    this.btnOnlineJoinBack = $('btn-online-join-back');
    this.btnOnlineCancel = $('btn-online-cancel');
    this.btnOnlineCancel2 = $('btn-online-cancel-2');
    this.onlineJoinOpen = false;
    this.onlineLocalError = '';
    this._onlineUiKey = null;

    // Pause / end / notice online bits.
    this.pauseSection = $('pause');
    this.pauseTitle = this.pause.querySelector('.modal-title');
    this.pauseEyebrow = this.pause.querySelector('.card-eyebrow');
    this.pauseOnlineNote = $('pause-online-note');
    this.pauseKeyhint = this.pause.querySelector('.menu-keyhint');
    this.btnResume = $('btn-resume');
    this.btnRestart = $('btn-restart');
    this.btnPauseMenu = $('btn-pause-menu');
    this._pauseOnlineKey = null;
    this.endOnlineNote = $('end-online-note');
    this.btnAgain = $('btn-again');
    this.btnAgainLabel = $('btn-again-label');
    this.btnAgainKbd = $('btn-again-kbd');
    this.btnEndMenuLabel = $('btn-end-menu-label');
    this._endOnlineKey = null;
    this.netNotice = $('net-notice');
    this.netNoticeEyebrow = $('net-notice-eyebrow');
    this.netNoticeTitle = $('net-notice-title');
    this.netNoticeText = $('net-notice-text');
    this.noticeVisible = false;
    this.mapOrder = Object.keys(this.cfg.theme.maps || { dusk: {} });
    if (this.mapOrder.length === 0) this.mapOrder = ['dusk'];

    // Touch devices default to the mobile gamepad; desktop to the keyboard.
    const prefersTouch =
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        (navigator.maxTouchPoints > 0 && window.innerWidth < 1100));

    // Menu state.
    this.menuMode = 'cpu';
    this.menuDifficulty = 'medium';
    this.menuMap = this.mapOrder[0];
    this.menuInput = prefersTouch ? 'mobile' : 'desktop';
    this.menuRow = 'mode';

    // Render caches.
    this._hudVisible = null;
    this._menuVisible = null;
    this._pauseVisible = null;
    this._endVisible = null;
    this._endDirty = false;
    this._lastGoalSerial = -1;
    this._lastGoldenSerial = -1;
    this._announceTimer = 0;

    this._scoreCache = [-1, -1];
    this._clockTextCache = '';
    this._clockLabelCache = '';
    this._clockGoldenCache = null;
    this._staminaCache = [-1, -1];
    this._staminaLow = [null, null];
    this._roleCache = ['', ''];
    this._powerCache = [-1, -1];
    this._powerActive = [null, null];
    this._hintCache = ['', ''];
    this._label2Cache = '';
    this._label1Cache = '';
    this._badge1Cache = '';
    this._badge2Cache = '';
    this._hudModeCache = '';
    this._hudPingShown = null;
    this._hudPingMsCache = '';
    this._countdownTextCache = '';
    this._countdownSubCache = '';
    this._countdownClassCache = '';
    this._countdownShown = false;
    this._goalBannerKey = null;
    this._debugOn = null;
    this._debugTimer = 0;

    this._bind();
    this._fit();
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this.stage);
    } else {
      window.addEventListener('resize', () => this._fit());
    }
    this._refreshMenu();
  }

  _fit() {
    const scale = this.stage.clientWidth / CONFIG.view.width;
    this.root.style.transform = `scale(${scale})`;
  }

  _bind() {
    for (const btn of this.modeBtns) {
      btn.addEventListener('click', () => {
        this._setMenuMode(btn.dataset.mode);
        this.menuRow = 'mode';
        this._refreshMenu();
        btn.blur();
      });
    }
    for (const btn of this.diffBtns) {
      btn.addEventListener('click', () => {
        this.menuDifficulty = btn.dataset.difficulty;
        this.menuRow = 'difficulty';
        this._refreshMenu();
        btn.blur();
      });
    }
    for (const btn of this.mapBtns) {
      btn.addEventListener('click', () => {
        this.menuMap = btn.dataset.map;
        this.menuRow = 'map';
        this._refreshMenu();
        btn.blur();
      });
    }
    for (const btn of this.inputBtns) {
      btn.addEventListener('click', () => {
        this.menuInput = btn.dataset.input;
        this.menuRow = 'input';
        this._refreshMenu();
        btn.blur();
      });
    }
    this.rowMode.addEventListener('click', () => {
      this.menuRow = 'mode';
      this._refreshMenu();
    });
    this.rowDifficulty.addEventListener('click', () => {
      this.menuRow = 'difficulty';
      this._refreshMenu();
    });
    this.rowMap.addEventListener('click', () => {
      this.menuRow = 'map';
      this._refreshMenu();
    });
    if (this.rowInput) {
      this.rowInput.addEventListener('click', () => {
        this.menuRow = 'input';
        this._refreshMenu();
      });
    }
    if (this.touchPauseBtn) {
      this.touchPauseBtn.addEventListener('click', () => {
        this.game.togglePause();
        this.touchPauseBtn.blur();
      });
    }
    this.btnStart.addEventListener('click', () => this._start());
    this.btnResume.addEventListener('click', () => this.game.resume());
    this.btnRestart.addEventListener('click', () => this.game.restartMatch());
    this.btnPauseMenu.addEventListener('click', () => this.game.toMenu());
    this.btnAgain.addEventListener('click', () => this.game.restartMatch());
    $('btn-end-menu').addEventListener('click', () => this.game.toMenu());

    // ---- Online 1v1 menu controls ----
    this.btnOnlineCreate.addEventListener('click', () => this._onlineCreate());
    this.btnOnlineJoinToggle.addEventListener('click', () => {
      this.onlineJoinOpen = true;
      this.onlineLocalError = '';
      this.game.net.clearError();
      this._onlineUiKey = null;
      this._refreshOnlineUI();
      this.codeInput.value = '';
      this.codeInput.focus({ preventScroll: true });
    });
    this.btnOnlineJoinBack.addEventListener('click', () => {
      this.onlineJoinOpen = false;
      this.onlineLocalError = '';
      if (this.game.net.phase === 'failed') this.game.net.clearError();
      this._onlineUiKey = null;
      this.codeInput.blur();
    });
    this.btnOnlineJoin.addEventListener('click', () => this._onlineSubmitJoin());
    for (const b of [this.btnOnlineCancel, this.btnOnlineCancel2]) {
      b.addEventListener('click', () => this._onlineCancel());
    }
    this.codeInput.addEventListener('input', () => {
      const clean = normalizeRoomCode(this.codeInput.value);
      if (this.codeInput.value !== clean) this.codeInput.value = clean;
      if (this.onlineLocalError || this.game.net.errorCode) {
        this.onlineLocalError = '';
        this.game.net.clearError();
        this._onlineUiKey = null;
      }
    });
    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._onlineSubmitJoin();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.codeInput.blur();
        this.onlineJoinOpen = false;
        this.onlineLocalError = '';
        if (this.game.net.phase === 'failed') this.game.net.clearError();
        this._onlineUiKey = null;
      }
    });
    $('btn-net-notice-ok').addEventListener('click', () => this.dismissNotice());

    // Buttons are mouse controls; keyboard input is handled globally.
    for (const b of this.root.querySelectorAll('button')) {
      b.addEventListener('mouseup', () => b.blur());
    }
  }

  /** Switch the menu mode; leaving ONLINE cancels any pending room/join. */
  _setMenuMode(mode) {
    if (mode === this.menuMode) return;
    if (this.game.net.isActive() || this.game.net.phase === 'failed') {
      this.game.net.cancel();
    }
    this.menuMode = mode;
    this.onlineJoinOpen = false;
    this.onlineLocalError = '';
    this._onlineUiKey = null;
    this._classInputMode = null;
  }

  _start() {
    if (this.menuMode === 'online') {
      if (this.game.net.isActive() || this.game.net.phase === 'failed') return; // wait / cancel first
      this._onlineCreate();
      return;
    }
    this.game.startMatch(this.menuMode, this.menuDifficulty, this.menuMap, this.menuInput);
  }

  // ------------------------------------------------------------ online menu
  _onlineCreate() {
    if (this.game.net.isActive()) return;
    this.onlineJoinOpen = false;
    this.onlineLocalError = '';
    this.game.net.clearError();
    this.game.createRoom(this.menuMap);
    this._onlineUiKey = null;
    this._refreshOnlineUI();
  }

  _onlineSubmitJoin() {
    const code = normalizeRoomCode(this.codeInput.value);
    this.codeInput.value = code;
    if (!isValidRoomCode(code)) {
      this.onlineLocalError = INVALID_CODE_MSG;
      this._onlineUiKey = null;
      this._refreshOnlineUI();
      this.codeInput.focus({ preventScroll: true });
      return;
    }
    this.onlineLocalError = '';
    this.game.net.clearError();
    this.game.joinRoom(code);
    this._onlineUiKey = null;
    this._refreshOnlineUI();
    this.codeInput.blur();
  }

  _onlineCancel() {
    this.game.cancelOnline();
    this.onlineJoinOpen = false;
    this.onlineLocalError = '';
    this._onlineUiKey = null;
    this._refreshOnlineUI();
  }

  /** Polled every frame from update(); only touches the DOM when something changed. */
  _refreshOnlineUI() {
    const net = this.game.net;
    let view = 'idle';
    if (net.phase === 'host-starting' || net.phase === 'host-waiting' || net.phase === 'host-handshaking') view = 'host';
    else if (net.phase === 'guest-connecting' || net.phase === 'guest-handshaking') view = 'connecting';
    else if (this.onlineJoinOpen) view = 'join';

    let err = this.onlineLocalError;
    if (!err && net.errorText && (net.phase === 'failed' || view === 'host')) err = net.errorText;
    if (view === 'connecting') err = '';
    const hostText =
      net.phase === 'host-handshaking' ? 'Opponent connecting…' : net.statusText || 'Waiting for an opponent…';
    const connText =
      net.phase === 'guest-handshaking'
        ? `Joining room ${net.code}… verifying game version`
        : net.statusText || `Connecting to room ${net.code}…`;
    const code = net.code || '-----';
    const key = `${view}|${code}|${hostText}|${connText}|${err}`;
    if (key === this._onlineUiKey) return;
    this._onlineUiKey = key;

    this.onlineIdleEl.classList.toggle('hidden', view !== 'idle');
    this.onlineJoinEl.classList.toggle('hidden', view !== 'join');
    this.onlineHostEl.classList.toggle('hidden', view !== 'host');
    this.onlineConnectingEl.classList.toggle('hidden', view !== 'connecting');
    this.onlineCodeEl.textContent = code;
    this.onlineHostText.textContent = hostText;
    this.onlineConnectingText.textContent = connText;
    this.onlinePanel.classList.toggle('has-error', !!err);
    this.onlineStatusEl.classList.toggle('hidden', !err);
    this.onlineStatusEl.classList.toggle('error', !!err);
    if (this.onlineStatusEl.textContent !== err) this.onlineStatusEl.textContent = err;
  }

  /** Disconnect / opponent-left dialog (shown over the menu after returning). */
  showOnlineNotice(reason, message) {
    const meta = NOTICE_META[reason] || ['CONNECTION LOST', 'MATCH ABANDONED'];
    this.netNoticeEyebrow.textContent = meta[0];
    this.netNoticeTitle.textContent = meta[1];
    this.netNoticeText.textContent = message || '';
    this.noticeVisible = true;
    this.netNotice.classList.remove('hidden');
  }

  dismissNotice() {
    this.noticeVisible = false;
    this.netNotice.classList.add('hidden');
    if (this.game.input) this.game.input.endFrame();
    this._classInputMode = null;
  }

  _applyInputMode(mode) {
    const mobile = mode === 'mobile';
    document.body.classList.toggle('mobile-mode', mobile);
    this.root.classList.toggle('mobile-mode', mobile);
  }

  _refreshMenu() {
    if (!this.mapOrder.includes(this.menuMap)) this.menuMap = this.mapOrder[0];
    if (!INPUT_CYCLE.includes(this.menuInput)) this.menuInput = 'desktop';
    for (const btn of this.modeBtns) {
      const sel = btn.dataset.mode === this.menuMode;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    }
    for (const btn of this.diffBtns) {
      const sel = btn.dataset.difficulty === this.menuDifficulty;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    }
    for (const btn of this.mapBtns) {
      const sel = btn.dataset.map === this.menuMap;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    }
    for (const btn of this.inputBtns) {
      const sel = btn.dataset.input === this.menuInput;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    }
    this.rowMode.classList.toggle('active', this.menuRow === 'mode');
    this.rowDifficulty.classList.toggle('active', this.menuRow === 'difficulty');
    this.rowMap.classList.toggle('active', this.menuRow === 'map');
    if (this.rowInput) this.rowInput.classList.toggle('active', this.menuRow === 'input');
    this.rowDifficulty.classList.toggle('is-muted', this.menuMode !== 'cpu');
    this.opponentName.textContent =
      this.menuMode === 'cpu'
        ? 'NIGHT OWLS · CPU'
        : this.menuMode === 'online'
          ? 'NIGHT OWLS · ONLINE 1v1'
          : 'NIGHT OWLS · PLAYER 2';
    const online = this.menuMode === 'online';
    this.btnStart.classList.toggle('hidden', online);
    this.menuKeyhint.classList.toggle('hidden', online);
    this.onlinePanel.classList.toggle('hidden', !online);
    this.diffDesc.textContent = DIFF_DESC[this.menuDifficulty];
    if (this.inputDesc) this.inputDesc.textContent = INPUT_DESC[this.menuInput];
    this._applyInputMode(this.menuInput);
    this._classInputMode = this.menuInput;
    const mapInfo = (this.cfg.theme.maps || {})[this.menuMap];
    if (this.mapBlurb && mapInfo) this.mapBlurb.textContent = mapInfo.blurb || mapInfo.name;
    // The menu's time-of-day / tagline follows the selected pitch.
    if (this._mapMoodCache !== this.menuMap) {
      this._mapMoodCache = this.menuMap;
      const morning = this.menuMap === 'morning';
      if (this.brandKicker) {
        this.brandKicker.innerHTML = morning
          ? '<span class="live-dot"></span> NEIGHBOURHOOD PITCH <span>·</span> 06:30 <span>·</span> 3v3 + GK'
          : '<span class="live-dot"></span> NEIGHBOURHOOD PITCH <span>·</span> 20:45 <span>·</span> 3v3 + GK';
      }
      if (this.menuTagline) {
        this.menuTagline.innerHTML = morning
          ? 'Three-a-side as the street wakes up.<br><span>Cars rolling by, bikes on the road, boombox on the sideline.</span>'
          : 'Three-a-side under the floodlights.<br><span>One cage, two goals, no refs — own the asphalt.</span>';
      }
    }
    // Live-preview the selected pitch/backdrop behind the menu.
    this.engine.setMap(this.menuMap);
    this._refreshOnlineUI();
  }

  /** Keyboard navigation for the main menu (called once per frame). */
  handleMenuKeys() {
    const input = this.game.input;
    // Typing a room code or waiting on a room uses its own keys/buttons.
    if (document.activeElement === this.codeInput) return;
    if (this.noticeVisible) return;
    if (this.game.net.isActive()) return;
    const up = input.anyPressed('ArrowUp', 'KeyW');
    const down = input.anyPressed('ArrowDown', 'KeyS');
    const left = input.anyPressed('ArrowLeft', 'KeyA');
    const right = input.anyPressed('ArrowRight', 'KeyD');
    const confirm = input.anyPressed('Enter', 'NumpadEnter', 'Space');
    const rows = ['mode', 'difficulty', 'map', 'input'];

    if (up || down) {
      const idx = Math.max(0, rows.indexOf(this.menuRow));
      this.menuRow = rows[(idx + (down ? 1 : -1) + rows.length) % rows.length];
      this._refreshMenu();
    }
    if (left || right) {
      const dir = right ? 1 : -1;
      if (this.menuRow === 'mode') {
        const idx = Math.max(0, MODE_CYCLE.indexOf(this.menuMode));
        this._setMenuMode(MODE_CYCLE[(idx + dir + MODE_CYCLE.length) % MODE_CYCLE.length]);
        if (this.game.net.phase === 'failed') this.game.net.clearError();
      } else if (this.menuRow === 'difficulty') {
        const idx = DIFF_CYCLE.indexOf(this.menuDifficulty);
        this.menuDifficulty = DIFF_CYCLE[(idx + dir + DIFF_CYCLE.length) % DIFF_CYCLE.length];
      } else if (this.menuRow === 'input') {
        const idx = INPUT_CYCLE.indexOf(this.menuInput);
        this.menuInput = INPUT_CYCLE[(idx + dir + INPUT_CYCLE.length) % INPUT_CYCLE.length];
      } else {
        const idx = this.mapOrder.indexOf(this.menuMap);
        this.menuMap = this.mapOrder[(idx + dir + this.mapOrder.length) % this.mapOrder.length];
      }
      this._refreshMenu();
    }
    if (confirm) {
      if (this.menuMode === 'online') {
        this.onlineJoinOpen = false;
        this.onlineLocalError = '';
        this.game.net.clearError();
        this._onlineCreate();
      } else {
        this._start();
      }
    }
  }

  onMatchEnd() {
    this._endDirty = true;
  }

  // ------------------------------------------------------------------ update
  update(game, delta) {
    // F3 overlay.
    if (game.debugVisible !== this._debugOn) {
      this._debugOn = game.debugVisible;
      this.debugEl.classList.toggle('hidden', !this._debugOn);
      this._debugTimer = 0;
    }
    if (this._debugOn) {
      this._debugTimer -= delta;
      if (this._debugTimer <= 0) {
        this._debugTimer = 0.08;
        this._renderDebug(game);
      }
    }

    const eng = this.engine;
    const st = eng.state;
    const menuVisible = st === 'menu';
    const hudVisible = st === 'countdown' || st === 'play' || st === 'celebrate';
    const pauseVisible = !!game.paused && st !== 'menu' && st !== 'ended';
    const endVisible = st === 'ended';

    // Body/#ui theme for the effective control scheme (menu selection in the
    // menu, active match input mode during play).
    const effectiveInput = st === 'menu' ? this.menuInput : game.inputMode;
    if (effectiveInput !== this._classInputMode) {
      this._classInputMode = effectiveInput;
      this._applyInputMode(effectiveInput);
    }

    if (this._menuVisible !== menuVisible) {
      this._menuVisible = menuVisible;
      this.menu.classList.toggle('hidden', !menuVisible);
      if (menuVisible) {
        this.onlineJoinOpen = false;
        this.onlineLocalError = '';
        this._onlineUiKey = null;
        this._classInputMode = null;
        this.menuMap = eng.map;
        this._refreshMenu();
      }
    }
    // Online panel mirrors the network session state (room code, waiting, errors).
    if (menuVisible) this._refreshOnlineUI();
    if (this._hudVisible !== hudVisible) {
      this._hudVisible = hudVisible;
      this.hud.classList.toggle('hidden', !hudVisible);
      if (!hudVisible) {
        this._countdownTextCache = '';
        this._countdownShown = false;
        this.countdown.classList.add('hidden');
        this.goalBanner.classList.add('hidden');
        this.goalBanner.classList.remove('show');
        this._goalBannerKey = null;
      }
    }
    if (this._pauseVisible !== pauseVisible) {
      this._pauseVisible = pauseVisible;
      this.pause.classList.toggle('hidden', !pauseVisible);
      if (pauseVisible) {
        this.pauseScore.textContent = `${eng.score[0]} — ${eng.score[1]}`;
      }
    }
    if (pauseVisible) this._refreshOnlinePause(game);
    if (this._endVisible !== endVisible) {
      this._endVisible = endVisible;
      this.end.classList.toggle('hidden', !endVisible);
      if (endVisible) {
        this._endDirty = true;
        this._endOnlineKey = null;
      }
    }
    if (endVisible) {
      if (this._endDirty) this._fillEnd(game);
      this._refreshOnlineEnd(game);
    }
    this._endDirty = false;

    if (hudVisible) this._updateHud(game, delta);
  }

  /** Online-specific pause card: host can resume; guest sees "waiting for host". */
  _refreshOnlinePause(game) {
    const net = game.net;
    const eng = this.engine;
    const online = eng.mode === 'online' && (net.role === 'host' || net.role === 'guest') && net.phase === 'connected';
    let key;
    let eyebrow = 'MATCH PAUSED';
    let title = 'TAKE A BREATHER';
    let note = '';
    let showResume = true;
    let showRestart = true;
    let menuLabel = 'MAIN MENU';
    let guestCls = false;
    let hostCls = false;
    if (online && net.role === 'guest') {
      guestCls = true;
      showResume = false;
      showRestart = false;
      menuLabel = 'LEAVE MATCH';
      eyebrow = 'ONLINE 1V1 · GUEST';
      if (net.hostPaused) {
        title = 'HOST PAUSED';
        note = 'The host paused the match. It will continue when the host resumes — leaving ends the online match.';
      } else {
        title = 'PAUSE REQUESTED';
        note = 'Pause requested — waiting for the host to pause the match. You can leave the match below.';
      }
    } else if (online) {
      hostCls = true;
      showRestart = false;
      eyebrow = 'ONLINE 1V1 · HOST';
      note = 'You are hosting. Pausing stops the match for both players — resume when you are ready.';
    }
    key = `${online ? net.role : 'local'}|${net.hostPaused ? 1 : 0}|${title}|${note}`;
    if (key === this._pauseOnlineKey) return;
    this._pauseOnlineKey = key;
    this.pauseEyebrow.textContent = eyebrow;
    this.pauseTitle.textContent = title;
    this.pauseOnlineNote.classList.toggle('hidden', !note);
    this.pauseOnlineNote.textContent = note;
    this.pauseSection.classList.toggle('online-guest', guestCls);
    this.pauseSection.classList.toggle('online-host', hostCls);
    this.btnResume.classList.toggle('hidden', !showResume);
    this.btnRestart.classList.toggle('hidden', !showRestart);
    const menuLabelEl = this.btnPauseMenu.querySelector('span');
    if (menuLabelEl && menuLabelEl.textContent !== menuLabel) menuLabelEl.textContent = menuLabel;
    if (this.pauseKeyhint) {
      const hintHtml = guestCls ? 'the host resumes the match' : '<kbd>ESC</kbd> resume match';
      if (this._pauseKeyhintCache !== hintHtml) {
        this._pauseKeyhintCache = hintHtml;
        this.pauseKeyhint.innerHTML = hintHtml;
      }
    }
  }

  /** Online end screen: rematch requires both players; show who has accepted. */
  _refreshOnlineEnd(game) {
    const net = game.net;
    const online = this.engine.mode === 'online' && net.isConnected();
    let key;
    if (!online) {
      key = 'local';
      if (key !== this._endOnlineKey) {
        this._endOnlineKey = key;
        this.endOnlineNote.classList.add('hidden');
        this.btnAgain.disabled = false;
        this.btnAgainLabel.textContent = 'PLAY AGAIN';
        this.btnAgainKbd.classList.remove('hidden');
        this.btnEndMenuLabel.textContent = 'MAIN MENU';
      }
      return;
    }
    const host = net.role === 'host';
    const me = host ? net.rematch[0] : net.rematch[1];
    const opp = host ? net.rematch[1] : net.rematch[0];
    const both = me && opp;
    const label = both ? 'STARTING REMATCH…' : me ? 'WAITING FOR OPPONENT…' : 'REMATCH';
    let note;
    if (both) note = 'Both players are ready — starting the rematch…';
    else if (me) note = 'Rematch requested. Waiting for your opponent to accept…';
    else if (opp) note = `${host ? 'OPPONENT' : 'HOST'} WANTS A REMATCH — hit REMATCH to accept.`;
    else note = 'Rematch needs both players — each side has to hit REMATCH.';
    key = `${net.role}|${me ? 1 : 0}|${opp ? 1 : 0}|${label}|${note}`;
    if (key === this._endOnlineKey) return;
    this._endOnlineKey = key;
    this.endOnlineNote.classList.remove('hidden');
    this.endOnlineNote.textContent = note;
    this.btnAgainLabel.textContent = label;
    this.btnAgain.disabled = !!me;
    this.btnAgainKbd.classList.toggle('hidden', !!me);
    this.btnEndMenuLabel.textContent = 'LEAVE MATCH';
  }

  _updateHud(game, delta) {
    const eng = this.engine;
    const cfg = this.cfg;
    const players = eng.players;

    // Scores.
    if (this._scoreCache[0] !== eng.score[0]) {
      this._scoreCache[0] = eng.score[0];
      this.score1.textContent = String(eng.score[0]);
    }
    if (this._scoreCache[1] !== eng.score[1]) {
      this._scoreCache[1] = eng.score[1];
      this.score2.textContent = String(eng.score[1]);
    }

    // Static-ish labels per mode (+ live ping in online matches).
    const net = game.net;
    const online = eng.mode === 'online';
    const pingMs = Math.round(net.ping || 0);
    const modeKey = online ? `online:${game.localTeam}:${Math.round(pingMs / 5)}` : `${eng.mode}:${eng.difficulty}`;
    if (this._hudModeCache !== modeKey) {
      this._hudModeCache = modeKey;
      let badge1 = 'P1';
      let badge2 = 'CPU';
      let label1 = 'P1 · CORNER KINGS';
      let label2 = 'CPU · NIGHT OWLS';
      if (eng.mode === 'cpu') {
        this.hudMode.textContent = `1P vs CPU · ${DIFF_LABEL[eng.difficulty]}`;
        badge2 = 'CPU';
        label2 = 'CPU · NIGHT OWLS';
      } else if (eng.mode === 'online') {
        const host = game.localTeam === 0;
        this.hudMode.textContent = `ONLINE 1v1 · ${host ? 'HOST / P1' : 'GUEST / P2'} · PING ${pingMs} ms`;
        badge1 = host ? 'P1' : 'HOST';
        badge2 = host ? 'GUEST' : 'P2';
        label1 = host ? 'P1 · CORNER KINGS' : 'HOST · CORNER KINGS';
        label2 = host ? 'GUEST · NIGHT OWLS' : 'P2 · NIGHT OWLS';
      } else {
        this.hudMode.textContent = '2P LOCAL · STREET DERBY';
        badge2 = 'P2';
        label2 = 'P2 · NIGHT OWLS';
      }
      if (this._badge1Cache !== badge1) {
        this._badge1Cache = badge1;
        this.p1Badge.textContent = badge1;
      }
      if (this._badge2Cache !== badge2) {
        this._badge2Cache = badge2;
        this.p2Badge.textContent = badge2;
      }
      if (this._label1Cache !== label1) {
        this._label1Cache = label1;
        this.powerLabel1.textContent = label1;
      }
      if (this._label2Cache !== label2) {
        this._label2Cache = label2;
        this.powerLabel2.textContent = label2;
      }
      this._hintCache[0] = '';
      this._hintCache[1] = '';
    }

    // Ping chip (visible in online matches on every input mode, including mobile).
    if (this._hudPingShown !== online) {
      this._hudPingShown = online;
      this.hudPing.classList.toggle('hidden', !online);
    }
    if (online) {
      const pingTxt = String(pingMs);
      if (pingTxt !== this._hudPingMsCache) {
        this._hudPingMsCache = pingTxt;
        this.hudPingMs.textContent = pingTxt;
      }
    }

    // Clock.
    let clockText;
    if (eng.goldenGoal) {
      const t = Math.max(0, Math.floor(eng.goldenTime + 1e-6));
      clockText = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    } else {
      const t = Math.max(0, Math.ceil(eng.timeLeft - 1e-6));
      clockText = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    }
    if (clockText !== this._clockTextCache) {
      this._clockTextCache = clockText;
      this.clockTime.textContent = clockText;
    }
    let label;
    if (eng.goldenGoal) label = 'GOLDEN GOAL';
    else if (eng.state === 'countdown') label = eng.countdownMode === 'start' ? 'KICKOFF SOON' : 'KICKOFF';
    else if (eng.state === 'celebrate') label = 'GOAL!';
    else label = '2 MINUTE MATCH';
    if (label !== this._clockLabelCache) {
      this._clockLabelCache = label;
      this.clockLabel.textContent = label;
    }
    if (this._clockGoldenCache !== eng.goldenGoal) {
      this._clockGoldenCache = eng.goldenGoal;
      this.clock.classList.toggle('golden', eng.goldenGoal);
    }

    // Active player role chips + stamina bars (outfield player being controlled).
    for (let team = 0; team < 2; team++) {
      const p = eng.activePlayer(team) || players[team * 4];
      const el = team === 0 ? this.stamina1 : this.stamina2;
      const pct = Math.round((p.stamina / cfg.player.staminaMax) * 200) / 2;
      if (pct !== this._staminaCache[team]) {
        this._staminaCache[team] = pct;
        el.style.transform = `scaleX(${Math.max(0, Math.min(1, pct / 100))})`;
      }
      const low = pct < 22;
      if (low !== this._staminaLow[team]) {
        this._staminaLow[team] = low;
        el.classList.toggle('low', low);
      }
      const role = p.role + (p.charging ? ' ●' : '');
      if (role !== this._roleCache[team]) {
        this._roleCache[team] = role;
        (team === 0 ? this.role1 : this.role2).textContent = role;
      }
    }

    // Shot power meters + contextual hints.
    for (let i = 0; i < 2; i++) {
      const p = eng.activePlayer(i) || players[i * 4];
      const meter = i === 0 ? this.power1 : this.power2;
      const fill = i === 0 ? this.powerFill1 : this.powerFill2;
      const hintEl = i === 0 ? this.powerHint1 : this.powerHint2;
      const active = !!p.charging;
      const val = Math.round((active ? p.charge : 0) * 200) / 200;
      if (val !== this._powerCache[i]) {
        this._powerCache[i] = val;
        fill.style.transform = `scaleX(${val})`;
      }
      if (active !== this._powerActive[i]) {
        this._powerActive[i] = active;
        meter.classList.toggle('active', active);
      }
      let hint;
      if (online) {
        const isLocal = i === game.localTeam;
        if (isLocal) {
          hint =
            i === 0
              ? active ? 'AIM WITH WASD · RELEASE F' : 'HOLD F TO SHOOT · G PASS'
              : active ? 'AIM WITH ARROWS · RELEASE K' : 'HOLD K TO SHOOT · L PASS';
        } else {
          hint = active ? 'OPPONENT LINING UP A SHOT…' : i === 0 ? 'HOST · CORNER KINGS' : 'GUEST · NIGHT OWLS';
        }
      } else if (i === 0) {
        hint = active ? 'AIM WITH WASD · RELEASE F' : 'HOLD F TO SHOOT · G PASS';
      } else if (eng.mode === 'cpu') {
        hint = active ? 'CPU LINING UP A SHOT…' : 'CPU CONTROLLED';
      } else {
        hint = active ? 'AIM WITH ARROWS · RELEASE K' : 'HOLD K TO SHOOT · L PASS';
      }
      if (hint !== this._hintCache[i]) {
        this._hintCache[i] = hint;
        hintEl.textContent = hint;
      }
    }

    // Countdown / GO! overlay.
    let cdText = '';
    let cdSub = '';
    let cdClass = '';
    if (eng.state === 'countdown') {
      if (eng.countdownMode === 'start') {
        const stepLen = eng.countdownTotal / 3;
        const n = Math.max(1, Math.min(3, Math.ceil(eng.countdownRemaining / stepLen - 1e-9)));
        cdText = String(n);
        cdSub = 'GET READY';
      } else {
        cdText = 'KICKOFF';
        cdSub = 'BACK TO THE CENTRE SPOT';
        cdClass = ' small';
      }
    } else if (eng.state === 'play' && eng.goFlashTimer > 0) {
      cdText = 'GO!';
      cdSub = '';
      cdClass = ' go';
    }
    if (cdText === '') {
      if (this._countdownShown) {
        this._countdownShown = false;
        this._countdownTextCache = '';
        this._countdownSubCache = '';
        this._countdownClassCache = '';
        this.countdown.classList.add('hidden');
      }
    } else if (
      cdText !== this._countdownTextCache ||
      cdSub !== this._countdownSubCache ||
      cdClass !== this._countdownClassCache
    ) {
      this._countdownTextCache = cdText;
      this._countdownSubCache = cdSub;
      this._countdownClassCache = cdClass;
      this._countdownShown = true;
      this.countdown.classList.remove('hidden');
      this.countdownMain.className = `countdown-main${cdClass}`;
      this.countdownMain.textContent = cdText;
      this.countdownSub.textContent = cdSub;
      // Restart the pop animation.
      void this.countdownMain.offsetWidth;
      this.countdownMain.classList.add('pop');
    }

    // Goal banner.
    if (eng.state === 'celebrate' && eng.goalInfo) {
      const key = `${eng.goalSerial}`;
      if (this._goalBannerKey !== key) {
        this._goalBannerKey = key;
        const info = eng.goalInfo;
        const teamIdx = info.scoringTeam;
        const team = cfg.theme.teams[teamIdx];
        const scorer = info.scorerId >= 0 ? players[info.scorerId] : null;
        this.goalTitle.textContent = info.golden
          ? 'GOLDEN GOAL!'
          : info.skill === 'COOL!'
            ? 'WHAT A GOAL!'
            : 'GOAL!';
        if (info.ownGoal) {
          this.goalSub.textContent = `OWN GOAL · ${team.name}`;
        } else if (scorer) {
          const diffTag = eng.mode === 'cpu' && teamIdx === 1 ? ` · ${DIFF_LABEL[eng.difficulty]}` : '';
          this.goalSub.textContent = `${team.name} · #${scorer.palette.number} ${scorer.role}${diffTag}`;
        } else {
          this.goalSub.textContent = team.name;
        }
        this.goalBanner.classList.remove('hidden', 'show', 'team-p1', 'team-p2', 'golden');
        this.goalBanner.classList.add(teamIdx === 0 ? 'team-p1' : 'team-p2');
        if (info.golden) this.goalBanner.classList.add('golden');
        void this.goalBanner.offsetWidth;
        this.goalBanner.classList.add('show');
      }
    } else if (this._goalBannerKey !== null) {
      this._goalBannerKey = null;
      this.goalBanner.classList.add('hidden');
      this.goalBanner.classList.remove('show');
    }

    // Golden goal announcement.
    if (eng.state === 'play' && eng.goldenGoal && eng.goldenSerial !== this._lastGoldenSerial) {
      this._lastGoldenSerial = eng.goldenSerial;
      this._announceTimer = 2.0;
      this.announce.classList.remove('hidden', 'show');
      void this.announce.offsetWidth;
      this.announce.classList.add('show');
    }
    if (this._announceTimer > 0) {
      if (eng.state === 'play' && !game.paused) this._announceTimer -= delta;
      if (this._announceTimer <= 0 || eng.state !== 'play') {
        this._announceTimer = 0;
        this.announce.classList.add('hidden');
        this.announce.classList.remove('show');
      }
    }
  }

  _fillEnd(game) {
    const eng = this.engine;
    const cfg = this.cfg;
    const w = eng.winner;
    const winner = cfg.theme.teams[w];
    const loser = cfg.theme.teams[1 - w];
    const info = eng.goalInfo;
    const diff = DIFF_LABEL[eng.difficulty];

    this.endCard.classList.remove('winner-p1', 'winner-p2');
    this.endCard.classList.add(w === 0 ? 'winner-p1' : 'winner-p2');

    const online = eng.mode === 'online';
    const net = game.net;
    this.endEyebrow.textContent = eng.goldenGoal ? 'GOLDEN GOAL · FULL TIME' : 'FULL TIME';
    this.endKicker.textContent = online
      ? `STREET 3v3 · ONLINE 1v1 · ${net.role === 'host' ? 'HOST' : 'GUEST'}`
      : eng.mode === 'cpu'
        ? `STREET 3v3 · 1 PLAYER VS CPU (${diff})`
        : 'STREET 3v3 · TWO PLAYERS · ONE KEYBOARD';
    this.endWinner.textContent = `${winner.name} WIN`;
    this.endTeam1.textContent = cfg.theme.teams[0].name;
    this.endTeam2.textContent = cfg.theme.teams[1].name;
    this.endScore1.textContent = String(eng.score[0]);
    this.endScore2.textContent = String(eng.score[1]);

    const margin = Math.abs(eng.score[0] - eng.score[1]);
    if (eng.goldenGoal) {
      this.endSub.textContent =
        info && info.ownGoal
          ? `An own goal in golden goal hands ${winner.name} the bragging rights.`
          : `A golden goal settles it under the floodlights. ${winner.name} own the street tonight.`;
    } else if (margin >= 3) {
      this.endSub.textContent = `A statement performance. ${loser.name} will want a rematch.`;
    } else if (margin === 1) {
      this.endSub.textContent = 'A proper street nail-biter that went right down to the final whistle.';
    } else {
      this.endSub.textContent = `End-to-end 3v3 chaos under the lights, and ${winner.name} take the bragging rights.`;
    }

    // Aggregate team stats across the 3 outfield players + keeper.
    const agg = [0, 1].map((t) => {
      const acc = { goals: 0, shots: 0, passes: 0, tackles: 0, saves: 0, assists: 0 };
      for (let idx = 0; idx < 4; idx++) {
        const s = eng.players[t * 4 + idx].stats;
        acc.goals += s.goals;
        acc.shots += s.shots;
        acc.passes += s.passes;
        acc.tackles += s.tackles;
        acc.saves += s.saves;
        acc.assists += s.assists;
      }
      return acc;
    });
    this.statLabels[0].textContent = 'SHOTS · KINGS';
    this.statLabels[1].textContent = 'SHOTS · OWLS';
    this.statLabels[2].textContent = 'SAVES · K—O';
    this.statLabels[3].textContent = 'MATCH';
    this.statValues[0].textContent = String(agg[0].shots);
    this.statValues[1].textContent = String(agg[1].shots);
    this.statValues[2].textContent = `${agg[0].saves} — ${agg[1].saves}`;
    this.statValues[3].textContent = online
      ? `ONLINE · ${Math.round(net.ping || 0)} ms`
      : eng.mode === 'cpu'
        ? `1P · ${diff}`
        : '2P · LOCAL';
  }

  _renderDebug(game) {
    const eng = this.engine;
    const cfg = this.cfg;
    const budget = 1000 / 120;
    const aiCfg = cfg.ai[eng.difficulty];
    const online = eng.mode === 'online';
    const net = game.net;
    const aiLine = online
      ? 'ONLINE 1v1 · teammate AI + keeper AI on the host; guest renders snapshots'
      : eng.mode === 'cpu'
        ? `CPU ${aiCfg.label} · reaction ${Math.round(aiCfg.reaction * 1000)} ms · aim ±${aiCfg.aimError.toFixed(3)} rad`
        : 'LOCAL 2P · teammate AI + keeper AI';
    const modeLabel = online ? `ONLINE 1v1 (${net.role || 'offline'})` : eng.mode === 'cpu' ? '1P vs CPU' : '2P local';
    const ball = eng.ball;
    const ballSpeed = Math.round(Math.hypot(ball.vx, ball.vy / cfg.projection.depthFactor));
    const stateLabel = game.paused ? 'paused' : eng.state;
    const c1 = eng.activePlayer(0);
    const c2 = eng.activePlayer(1);
    const lines = [
      `FPS      ${game.fps.toFixed(1).padStart(5)}   FRAME ${game.frameMsAvg.toFixed(2).padStart(5)} ms (peak ${game.frameMsPeak.toFixed(1)})  120 Hz budget ${budget.toFixed(2)} ms`,
      `WORK     ${game.workMsAvg.toFixed(2).padStart(5)} ms avg · ${game.workMsPeak.toFixed(2)} ms peak   STEPS ${game.stepsLastFrame} · α ${game.renderAlpha.toFixed(2)}`,
      `STATE    ${stateLabel} · ${modeLabel} · map ${eng.map} · input ${game.inputMode} · build ${cfg.net.appVersion}+${cfg.net.build} · clock ${eng.timeLeft.toFixed(1)}s${eng.goldenGoal ? ' · GOLDEN ' + eng.goldenTime.toFixed(1) + 's' : ''} · tick ${eng.tick}`,
      `SCORE    ${eng.score[0]} — ${eng.score[1]} · crowd ${eng.crowdExcite.toFixed(2)} · particles ${game.fx.activeCount}/${game.fx.max}`,
      `CAM      x ${eng.camX.toFixed(0)} → target ${eng._cameraTargetX().toFixed(0)} · scroll ${((eng.camX - cfg.projection.camMinX) * cfg.projection.scaleX).toFixed(0)} px`,
      `BALL     x ${ball.x.toFixed(0)} y ${ball.y.toFixed(0)} z ${Math.round(ball.z)} · ${String(ballSpeed).padStart(4)} px/s · ${ball.holder ? 'held #' + ball.holder.id : ball.emitTrail ? 'trail on' : 'loose'}`,
      `CONTROL  P1 #${c1 ? c1.id : '-'} ${c1 ? c1.role : '--'} · P2 #${c2 ? c2.id : '-'} ${c2 ? c2.role : '--'} · pass chain ${eng.passChain[0]}/${eng.passChain[1]}`,
      `AI       ${aiLine}`,
      `RENDER   640×360 logical ×2 → ${game.renderer.canvas.width}×${game.renderer.canvas.height} · ${game.renderer.bank.playerSets.length} player sets · fixed 120 Hz interpolated`,
    ];
    if (online) {
      const role = net.role === 'host' ? `HOST · snapshots seq ${game._snapSeq} @ ${cfg.net.snapshotHz} Hz` : `GUEST · last snapshot seq ${net.lastSnapshotSeq} · buffer ${net.snapBuf.length}`;
      lines.push(
        `NET      ${role} · ping ${Math.round(net.ping || 0)} ms · rematch ${net.rematch[0] ? 'Y' : '-'}${net.rematch[1] ? 'Y' : '-'}${net.hostPaused ? ' · HOST PAUSED' : ''}${net.pauseRequested ? ' · PAUSE REQ' : ''}`,
      );
    }
    this.debugEl.textContent = lines.join('\n');
  }
}

export default UI;
