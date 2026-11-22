// Inline in the document head: module loading can fail before React mounts.
export const MODULE_RECOVERY_SCRIPT = String.raw`(function () {
  var key = 'pos-chunk-reload';
  var attempted = false;
  var pattern = /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Loading chunk .+ failed/i;
  function recover(error) {
    var message = error && error.message ? error.message : String(error || '');
    if (!pattern.test(message) || attempted || navigator.onLine === false) return false;
    var now = Date.now();
    try {
      var previous = Number(sessionStorage.getItem(key) || 0);
      if (previous && now - previous < 60000) return false;
      sessionStorage.setItem(key, String(now));
    } catch (_) {
      // The URL also prevents loops when this browser blocks session storage.
    }
    var url = new URL(window.location.href);
    var last = Number(url.searchParams.get('_pos_reload') || 0);
    if (last && now - last < 60000) return false;
    attempted = true;
    url.searchParams.set('_pos_reload', String(now));
    window.location.replace(url.href);
    return true;
  }
  window.addEventListener('vite:preloadError', function (event) {
    if (recover(event.payload)) event.preventDefault();
  });
  window.addEventListener('unhandledrejection', function (event) {
    if (recover(event.reason)) event.preventDefault();
  });
  window.addEventListener('error', function (event) { recover(event.error || event.message); });
  // Router boundaries consume errors instead of emitting unhandledrejection.
  window.addEventListener('pos:module-error', function (event) { recover(event.detail); });
})();`;