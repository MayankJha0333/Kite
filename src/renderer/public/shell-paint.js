// The saved Space's frame colour (written by main.tsx), painted before React or any stylesheet, so a
// launch opens on its own paper. The saved value is the frame for a light and for a dark Mac and, for a
// Space with a picture, the picture's average colour; an older Kite saved one colour. A new profile opens
// in the dark Kite look. The same colour is the window's background in main.ts. A file of its own: the
// built app's policy runs no inline script. Nothing saved is trusted: each colour is checked before it
// goes near a style rule.
(function () {
  if (/[?&]mode=/.test(location.search)) return; // the little window and the floating video paint their own
  var c = '#252536';
  var ok = /^(#[0-9a-f]{6}|color\(display-p3 [0-9. ]+\))$/i;
  var good = function (x) {
    return typeof x === 'string' && ok.test(x);
  };
  try {
    var v = localStorage.getItem('kite-shell');
    if (good(v)) {
      c = v;
    } else if (typeof v === 'string' && v.charAt(0) === '{') {
      var o = JSON.parse(v);
      if (o && typeof o === 'object') {
        var dark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
        var p = good(o.image) ? o.image : dark ? o.dark : o.light;
        if (good(p)) c = p;
      }
    }
  } catch (e) {}
  var s = document.createElement('style');
  s.id = 'kite-shell-paint';
  s.textContent = 'html,body,#root{background:' + c + ' !important}';
  document.head.appendChild(s);
})();
