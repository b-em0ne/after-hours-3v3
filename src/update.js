// ---------------------------------------------------------------------------
// update.js — service-worker registration + guaranteed update delivery.
//
// The game is a no-build static app, so "don't leave players on an old cached
// version" is handled in three layers:
//   1. sw.js is network-first (fetch cache:"no-cache") and versioned caches;
//      a new worker skips waiting and claims clients.
//   2. This module registers the worker with updateViaCache:'none', listens
//      for a new worker / controllerchange and polls ./version.json (no-store)
//      on load, on tab focus/visibility and every few minutes.
//   3. When an update is detected it shows a banner. In the menu (not typing,
//      not hosting/joining/connected, no dialog open) it reloads automatically
//      after a short beat; during a match it waits and auto-applies as soon as
//      the player is back in the menu, or immediately if they tap RELOAD.
// ---------------------------------------------------------------------------

import CONFIG from './config.js';

const POLL_MS = 5 * 60 * 1000;
const AUTO_APPLY_DELAY_MS = 900;
const TICK_MS = 400;

export function initUpdates(game, ui = null) {
  const banner = typeof document !== 'undefined' ? document.getElementById('update-banner') : null;
  const textEl = typeof document !== 'undefined' ? document.getElementById('update-text') : null;
  const btn = typeof document !== 'undefined' ? document.getElementById('btn-update-reload') : null;

  const current = { version: CONFIG.net.appVersion, build: CONFIG.net.build };
  const state = {
    currentVersion: current.version,
    currentBuild: current.build,
    latestVersion: null,
    latestBuild: null,
    updateReady: false,
    reason: null, // 'version' | 'sw-installed' | 'sw-controller'
    autoApply: false,
    reloading: false,
    serviceWorkerSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    swRegistered: false,
    swScope: null,
    offlineCapable: false,
    lastCheckAt: 0,
    checks: 0,
  };

  let reg = null;
  let hadController = false;
  let autoTimer = 0;
  let reloading = false;
  let swCheckTimer = 0;

  function isoNow() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  function targetLabel() {
    if (state.latestVersion && state.latestBuild) return `v${state.latestVersion} · ${state.latestBuild}`;
    return 'a new version';
  }

  function renderBanner() {
    if (!banner || !textEl) return;
    const show = state.updateReady && !reloading;
    banner.classList.toggle('hidden', !show);
    banner.classList.toggle('applying', !!state.autoApply);
    if (!show) return;
    const label = state.autoApply
      ? `UPDATING TO ${targetLabel()}…`
      : `NEW VERSION AVAILABLE (${targetLabel()})`;
    if (textEl.textContent !== label) textEl.textContent = label;
  }

  function markUpdateReady(reason, info = {}) {
    let changed = false;
    if (!state.updateReady || state.reason !== reason) {
      state.updateReady = true;
      state.reason = reason;
      changed = true;
    }
    if (info.version && info.version !== state.latestVersion) {
      state.latestVersion = info.version;
      changed = true;
    }
    if (info.build && info.build !== state.latestBuild) {
      state.latestBuild = info.build;
      changed = true;
    }
    if (changed) renderBanner();
  }

  /** Auto-reload only when it is safe and unsurprising. */
  function canAutoApply() {
    if (!state.updateReady || reloading) return false;
    if (typeof document === 'undefined') return false;
    if (document.hidden) return false;
    if (!game || game.state !== 'menu') return false;
    if (game.net && game.net.isActive && game.net.isActive()) return false;
    if (ui && ui.noticeVisible) return false;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return false;
    return true;
  }

  function applyUpdate() {
    if (reloading) return;
    reloading = true;
    state.reloading = true;
    state.autoApply = false;
    renderBanner();
    try {
      if (reg && reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      /* ignore */
    }
    try {
      window.location.reload();
    } catch {
      reloading = false;
      state.reloading = false;
    }
  }

  function tick() {
    if (reloading) return;
    if (!state.updateReady) {
      if (state.autoApply) {
        state.autoApply = false;
        renderBanner();
      }
      return;
    }
    if (canAutoApply()) {
      if (!autoTimer) {
        autoTimer = window.setTimeout(() => {
          autoTimer = 0;
          if (canAutoApply()) applyUpdate();
          else {
            state.autoApply = false;
            renderBanner();
          }
        }, AUTO_APPLY_DELAY_MS);
      }
      if (!state.autoApply) {
        state.autoApply = true;
        renderBanner();
      }
    } else if (state.autoApply && !autoTimer) {
      state.autoApply = false;
      renderBanner();
    }
  }

  async function checkVersion(manual = false) {
    state.checks++;
    state.lastCheckAt = isoNow();
    if (typeof fetch !== 'function') return false;
    try {
      const url = new URL('./version.json', document.baseURI).href;
      const res = await fetch(url, { cache: 'no-store' });
      if (res && res.ok) {
        const data = await res.json();
        if (data && typeof data.version === 'string' && typeof data.build === 'string') {
          if (data.version !== current.version || data.build !== current.build) {
            markUpdateReady('version', { version: data.version, build: data.build });
            // Pull a fresh sw.js as well so the new cache generation installs too.
            if (reg) reg.update().catch(() => {});
          }
        }
      }
    } catch {
      /* offline: keep using the cached build */
    }
    if (manual && reg) {
      try {
        await reg.update();
      } catch {
        /* ignore */
      }
    }
    tick();
    return state.updateReady;
  }

  async function registerSw() {
    if (!state.serviceWorkerSupported) return;
    // Service workers need a secure context (HTTPS or localhost).
    if (typeof window !== 'undefined' && window.isSecureContext === false) return;
    try {
      hadController = !!navigator.serviceWorker.controller;
      reg = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
      state.swRegistered = true;
      state.swScope = reg.scope;
      state.offlineCapable = true;

      const track = (worker) => {
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            markUpdateReady('sw-installed');
            // Our worker calls skipWaiting() itself; nudge it in case it is an older one.
            if (reg && reg.waiting) {
              try {
                reg.waiting.postMessage({ type: 'SKIP_WAITING' });
              } catch {
                /* ignore */
              }
            }
          }
        });
      };
      if (reg.installing) track(reg.installing);
      if (reg.waiting && navigator.serviceWorker.controller) {
        markUpdateReady('sw-installed');
        try {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        } catch {
          /* ignore */
        }
      }
      reg.addEventListener('updatefound', () => track(reg.installing));
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) {
          markUpdateReady('sw-controller');
        } else {
          // First install claiming this page: no reload needed.
          hadController = true;
        }
        tick();
      });
      // Ask the browser to check sw.js now and on tab visibility.
      reg.update().catch(() => {});
    } catch {
      state.swRegistered = false;
    }
  }

  if (btn) btn.addEventListener('click', () => applyUpdate());
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        checkVersion();
        if (reg) reg.update().catch(() => {});
      }
    });
    window.addEventListener('focus', () => checkVersion());
    window.addEventListener('online', () => checkVersion());
  }

  // Startup checks (non-blocking).
  checkVersion();
  registerSw();
  window.setInterval(() => checkVersion(), POLL_MS);
  window.setInterval(tick, TICK_MS);
  // Re-check sw.js occasionally while open (throttle-friendly).
  window.setInterval(() => {
    if (!document.hidden && reg) reg.update().catch(() => {});
  }, 15 * 60 * 1000);

  const api = {
    state,
    checkNow: () => checkVersion(true),
    applyUpdate,
    canAutoApply,
    getRegistration: () => reg,
  };
  if (typeof window !== 'undefined') window.__updates = api;
  return api;
}

export default initUpdates;
