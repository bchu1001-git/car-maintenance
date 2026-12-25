// Runs before anything is drawn, so the page never flashes the wrong colors.
// The look is 'auto' (match the device), 'light' or 'dark', kept on this device only.
(function () {
  var KEY = 'car.look';
  var BAR = { light: '#ffffff', dark: '#14171a' };
  function get() {
    try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch (e) { return 'auto'; }
  }
  function shown(look) {
    if (look !== 'auto') return look;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function paint(look) {
    var root = document.documentElement;
    if (look === 'auto') root.removeAttribute('data-look'); else root.setAttribute('data-look', look);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', BAR[shown(look)]);
  }
  function set(look) {
    try { if (look === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, look); } catch (e) { /* private browsing: the choice lasts until the page closes */ }
    paint(look);
  }
  paint(get());
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var again = function () { paint(get()); };
    if (mq.addEventListener) mq.addEventListener('change', again); else if (mq.addListener) mq.addListener(again);
  }
  window.carLook = { get: get, set: set };
})();
