'use strict';
/* Applied before first paint so a forced light/dark preference never flashes. */
(function () {
  try {
    var t = localStorage.getItem('keyring-theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch (e) { /* ignore */ }
})();
