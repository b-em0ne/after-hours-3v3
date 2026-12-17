// ---------------------------------------------------------------------------
// main.js — bootstraps the game and UI, and wires tab-visibility pausing.
// ---------------------------------------------------------------------------
import { Game } from './game.js';
import { UI } from './ui.js';

const canvas = document.getElementById('game');
const game = new Game(canvas);
const ui = new UI(game);

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state !== 'menu' && game.state !== 'ended' && !game.paused) {
    game.togglePause();
  }
});

// Handy for manual debugging from DevTools (and used by the automated checks).
window.__game = game;
window.__engine = game.engine;
window.__ui = ui;
window.__net = game.net;
