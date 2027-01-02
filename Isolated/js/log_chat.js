// Toggleable session log overlay [v0.10]
// The yellow 💬 button in the corner shows / hides the plain log overlay.
// The overlay itself is rendered by app.js (renderStatusLog) as simple
// "[time] text" lines on a semi-transparent black background, above everything.
(function(RW){
'use strict';
const App = RW.App;

// Состояние лога (включён/выключен) запоминается в localStorage,
// чтобы не переключать его заново при каждом запуске.
const LOG_VISIBLE_KEY = 'webtiled.logVisible';

function readVisible() {
  try {
    const raw = localStorage.getItem(LOG_VISIBLE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch (_) {}
  return true;
}

function writeVisible(v) {
  try { localStorage.setItem(LOG_VISIBLE_KEY, v ? '1' : '0'); } catch (_) {}
}

let visible = readVisible();

function overlay() { return App.el('logConsole'); }
function button() { return App.el('logChatBtn'); }

function applyVisibility() {
  const box = overlay();
  if (box) box.classList.toggle('hidden', !visible);
  syncButton();
}

function syncButton() {
  const btn = button();
  if (!btn) return;
  btn.classList.toggle('logs-on', visible);
  btn.classList.toggle('logs-off', !visible);
  btn.setAttribute('aria-pressed', visible ? 'true' : 'false');
}

function scrollToBottom() {
  const box = overlay();
  if (box && visible) box.scrollTop = box.scrollHeight;
}

// Called by renderStatusLog in app.js after every entry / language switch.
App.onStatusLogUpdated = function() {
  syncButton();
  scrollToBottom();
};

App.openLogChat = function() {
  const box = overlay();
  if (!box) return;
  visible = true;
  writeVisible(true);
  box.classList.remove('hidden');
  syncButton();
  scrollToBottom();
};

App.closeLogChat = function() {
  const box = overlay();
  if (box) box.classList.add('hidden');
  visible = false;
  writeVisible(false);
  syncButton();
};

App.toggleLogChat = function() {
  if (visible) App.closeLogChat(); else App.openLogChat();
};

App.refreshLogChat = function() {
  syncButton();
  scrollToBottom();
};

App.on('logChatBtn', 'click', App.toggleLogChat);
applyVisibility();

})(window.RWEditor = window.RWEditor || {});
