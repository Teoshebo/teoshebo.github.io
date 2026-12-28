// Toggleable session log overlay [v0.10]
// The yellow 💬 button in the corner shows / hides the plain log overlay.
// The overlay itself is rendered by app.js (renderStatusLog) as simple
// "[time] text" lines on a semi-transparent black background, above everything.
(function(RW){
'use strict';
const App = RW.App;

let visible = true;

function overlay() { return App.el('logConsole'); }
function button() { return App.el('logChatBtn'); }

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
  box.classList.remove('hidden');
  syncButton();
  scrollToBottom();
};

App.closeLogChat = function() {
  const box = overlay();
  if (box) box.classList.add('hidden');
  visible = false;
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
syncButton();

})(window.RWEditor = window.RWEditor || {});
