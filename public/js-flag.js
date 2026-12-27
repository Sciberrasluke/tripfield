/* Runs before first paint so CSS can hide the SEO/no-JS fallback while the app boots.
   If a script fails to load, remove the flag so the readable fallback returns. */
document.documentElement.classList.add('js');
window.addEventListener('error', function (event) {
  var target = event.target;
  if (target && target.tagName === 'SCRIPT') document.documentElement.classList.remove('js');
}, true);
