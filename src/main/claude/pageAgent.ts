// The script Claude's tools run inside a page: it reads the page as text with numbered refs for
// everything you can click or type into, and finds where a ref is on screen. The refs are kept in
// the page by element, so a ref keeps meaning the same element until that element leaves the page.
// It is plain JavaScript in a string (not a bundled function) so it runs the same in a page and in jsdom tests.

const SOURCE = String.raw`function (op, arg) {
  var KEY = Symbol.for('kite.claude.agent');
  var K = window[KEY];
  if (!K) {
    K = window[KEY] = (function () {
      var byRef = new Map();
      var refOf = new WeakMap();
      var next = 1;
      var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1, SVG: 1, CANVAS: 1, IFRAME: 0 };
      var BLOCK = { ADDRESS: 1, ARTICLE: 1, ASIDE: 1, BLOCKQUOTE: 1, DETAILS: 1, DIV: 1, DL: 1, DT: 1, DD: 1, FIELDSET: 1, FIGCAPTION: 1, FIGURE: 1, FOOTER: 1, FORM: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, HEADER: 1, HR: 1, LI: 1, MAIN: 1, NAV: 1, OL: 1, P: 1, PRE: 1, SECTION: 1, TABLE: 1, TR: 1, UL: 1, BODY: 1, BR: 1 };
      var ROLES = { button: 1, link: 1, checkbox: 1, radio: 1, tab: 1, menuitem: 1, menuitemcheckbox: 1, menuitemradio: 1, switch: 1, textbox: 1, searchbox: 1, combobox: 1, option: 1, slider: 1, spinbutton: 1 };
      var MAX_NODES = 30000;

      function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
      function clip(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

      function roleOf(el) {
        var tag = el.tagName;
        var explicit = (el.getAttribute('role') || '').split(' ')[0];
        if (explicit && ROLES[explicit]) return explicit;
        if (tag === 'A') return el.hasAttribute('href') ? 'link' : null;
        if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
        if (tag === 'SELECT') return 'combobox';
        if (tag === 'TEXTAREA') return 'textbox';
        if (tag === 'INPUT') {
          var t = (el.getAttribute('type') || 'text').toLowerCase();
          if (t === 'hidden') return null;
          if (t === 'checkbox' || t === 'radio') return t;
          if (t === 'submit' || t === 'button' || t === 'reset' || t === 'image') return 'button';
          if (t === 'range') return 'slider';
          if (t === 'file') return 'file';
          return 'textbox';
        }
        var ce = el.getAttribute('contenteditable');
        if (ce !== null && ce !== 'false') return 'textbox';
        return null;
      }

      function nameOf(el) {
        var v = el.getAttribute('aria-label');
        if (clean(v)) return clean(v);
        var by = el.getAttribute('aria-labelledby');
        if (by) {
          var parts = by.split(/\s+/).map(function (id) { var n = el.ownerDocument.getElementById(id); return n ? clean(n.textContent) : ''; }).filter(Boolean);
          if (parts.length) return parts.join(' ');
        }
        if (el.labels && el.labels.length) {
          var l = clean(Array.prototype.map.call(el.labels, function (x) { return x.textContent; }).join(' '));
          if (l) return l;
        }
        var tag = el.tagName;
        if (tag === 'INPUT') {
          var t = (el.getAttribute('type') || 'text').toLowerCase();
          if (t === 'submit' || t === 'button' || t === 'reset') return clean(el.value) || clean(t);
          if (t === 'image') return clean(el.getAttribute('alt'));
        }
        var inner = clean(el.textContent);
        if (inner && tag !== 'SELECT' && tag !== 'TEXTAREA') return inner;
        var img = el.querySelector && el.querySelector('img[alt]');
        if (img && clean(img.getAttribute('alt'))) return clean(img.getAttribute('alt'));
        return clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder')) || clean(el.getAttribute('name'));
      }

      function refFor(el) {
        var r = refOf.get(el);
        if (!r) {
          r = next++;
          refOf.set(el, r);
          byRef.set(r, new WeakRef(el));
        }
        return r;
      }

      function describe(el, role) {
        var out = '[' + refFor(el) + '] ' + role + ' "' + clip(nameOf(el), 80).replace(/"/g, "'") + '"';
        var tag = el.tagName;
        if (role === 'link' && el.href) out += ' href=' + clip(el.href, 120);
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
          var type = (el.getAttribute('type') || 'text').toLowerCase();
          if (role === 'textbox' && type !== 'text' && tag === 'INPUT') out += ' type=' + type;
          if (role === 'checkbox' || role === 'radio') { if (el.checked) out += ' checked'; }
          else if (type === 'password') { if (el.value) out += ' value=(hidden)'; }
          else if (role === 'textbox' && el.value) out += ' value="' + clip(clean(el.value), 100).replace(/"/g, "'") + '"';
        } else if (tag === 'SELECT') {
          var chosen = Array.prototype.filter.call(el.options, function (o) { return o.selected; }).map(function (o) { return clean(o.text); });
          out += ' value="' + clip(chosen.join(', '), 100).replace(/"/g, "'") + '"';
          out += ' options=[' + clip(Array.prototype.map.call(el.options, function (o) { return clean(o.text); }).join(' | '), 200) + ']';
        } else if (role === 'textbox' && clean(el.textContent)) {
          out += ' value="' + clip(clean(el.textContent), 100).replace(/"/g, "'") + '"';
        }
        if (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true') out += ' checked';
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') out += ' disabled';
        return out;
      }

      function snapshot(limit) {
        var lines = [];
        var line = '';
        var count = 0;
        function flush() {
          var t = line.replace(/\s+/g, ' ').trim();
          if (t) lines.push(t);
          line = '';
        }
        function hiddenBy(el) {
          if (el.hidden || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) return true;
          var cs = el.ownerDocument.defaultView.getComputedStyle(el);
          return cs.display === 'none';
        }
        function walk(node, prefix) {
          if (++count > MAX_NODES) return;
          if (node.nodeType === 3) { line += node.data.replace(/\s+/g, ' '); return; }
          if (node.nodeType !== 1) return;
          var el = node;
          var tag = el.tagName.toUpperCase();
          if (SKIP[tag] || hiddenBy(el)) return;
          var cs = el.ownerDocument.defaultView.getComputedStyle(el);
          var invisible = cs.visibility === 'hidden' || cs.visibility === 'collapse';
          var role = invisible ? null : roleOf(el);
          if (role) {
            flush();
            lines.push(describe(el, role));
            return;
          }
          var block = BLOCK[tag] === 1 || /^(block|flex|grid|list-item|table)/.test(cs.display);
          if (block) flush();
          if (/^H[1-6]$/.test(tag) && !invisible) line += '#'.repeat(Number(tag[1])) + ' ';
          else if (tag === 'LI' && !invisible) line += '- ';
          if (tag === 'IFRAME' && !invisible) {
            flush();
            lines.push('(frame' + (el.getAttribute('src') ? ' ' + clip(el.getAttribute('src'), 100) : '') + ')');
            return;
          }
          if (tag === 'IMG' && !invisible && clean(el.getAttribute('alt'))) line += '(image: ' + clip(clean(el.getAttribute('alt')), 80) + ') ';
          var kids = el.shadowRoot ? el.shadowRoot.childNodes : el.childNodes;
          for (var i = 0; i < kids.length; i++) {
            if (invisible && kids[i].nodeType === 3) continue;
            walk(kids[i]);
          }
          if (block) flush();
        }
        walk(document.body || document.documentElement);
        flush();
        var text = lines.join('\n');
        var max = limit || 60000;
        if (text.length > max) text = text.slice(0, max) + '\n… (cut here: ' + (text.length - max) + ' more characters. Scroll and take another snapshot, or use evaluate to read the rest.)';
        return 'Title: ' + clean(document.title) + '\nURL: ' + location.href + '\n\n' + text;
      }

      function find(ref) {
        var el = byRef.get(Number(ref));
        el = el && el.deref();
        if (!el || !el.isConnected) throw new Error('Ref ' + ref + ' is not on the page any more. Take a new snapshot.');
        return el;
      }

      function target(ref) {
        var el = find(ref);
        if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
        var r = el.getBoundingClientRect();
        if (!r.width && !r.height) throw new Error('Ref ' + ref + ' has no size on screen (it may be hidden).');
        var x = r.left + r.width / 2, y = r.top + r.height / 2;
        var hit = document.elementFromPoint(x, y);
        var covered = hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !(el.labels && Array.prototype.indexOf.call(el.labels, hit.closest('label')) >= 0);
        return { x: x, y: y, covered: covered ? (hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '')) : null, width: window.innerWidth, height: window.innerHeight };
      }

      function focus(ref) {
        var el = find(ref);
        if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
        el.focus();
        var tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
          try { el.select(); } catch (e) { /* types without a selection (email, number) are cleared below */ }
          if (el.value && el.selectionStart === el.selectionEnd && el.type !== 'file') { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
        } else if (el.isContentEditable) {
          var range = document.createRange();
          range.selectNodeContents(el);
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } else {
          throw new Error('Ref ' + ref + ' is not something you can type into.');
        }
        return true;
      }

      function hasText(text) {
        var body = document.body;
        var all = body ? (body.innerText != null ? body.innerText : body.textContent) : '';
        return clean(all).toLowerCase().indexOf(clean(text).toLowerCase()) >= 0;
      }

      function scrollInfo(el) {
        el = el || document.scrollingElement || document.documentElement;
        return { y: Math.round(el.scrollTop), max: Math.max(0, Math.round(el.scrollHeight - el.clientHeight)), width: window.innerWidth, height: window.innerHeight };
      }

      // About a screen in a direction, by the scrollable thing under the middle of the page (else the page itself).
      // Done in the page rather than with a mouse wheel, which waits for a frame a tab nobody sees never draws.
      function scrollBy(a) {
        var el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
        for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
          var cs = window.getComputedStyle(el);
          var y = a.dy && /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight;
          var x = a.dx && /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth;
          if (x || y) {
            el.scrollBy({ left: a.dx * el.clientWidth * 0.8, top: a.dy * el.clientHeight * 0.8, behavior: 'instant' });
            return scrollInfo(el);
          }
        }
        window.scrollBy({ left: a.dx * window.innerWidth * 0.8, top: a.dy * window.innerHeight * 0.8, behavior: 'instant' });
        return scrollInfo();
      }

      return { snapshot: snapshot, target: target, focus: focus, hasText: hasText, scrollInfo: scrollInfo, scrollBy: scrollBy };
    })();
  }
  return K[op](arg);
}`;

export type AgentOp = 'snapshot' | 'target' | 'focus' | 'hasText' | 'scrollInfo' | 'scrollBy';

/** JavaScript for one call into the page script; its value is what the call returns. */
export function agentExpression(op: AgentOp, arg?: unknown): string {
  return `(${SOURCE})(${JSON.stringify(op)}, ${JSON.stringify(arg ?? null)})`;
}
