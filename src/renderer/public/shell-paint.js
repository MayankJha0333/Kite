// The saved Space's frame colour (written by main.tsx), painted before React or any stylesheet, so a
// launch opens on its own paper. A new profile opens in the dark Kite look. The same colour is the
// window's background in main.ts. A file of its own: the built app's policy runs no inline script.
(function () {
  if (/[?&]mode=/.test(location.search)) return; // the little window and the floating video paint their own
  var c = '#252536';
  try {
    var v = localStorage.getItem('kite-shell');
    if (v && /^(#[0-9a-f]{6}|color\(display-p3 [0-9. ]+\))$/i.test(v)) c = v;
  } catch (e) {}
  var s = document.createElement('style');
  s.id = 'kite-shell-paint';
  s.textContent = 'html,body,#root{background:' + c + ' !important}';
  document.head.appendChild(s);
})();
