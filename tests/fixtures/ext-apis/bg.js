const events = [];
const plain = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (x === undefined ? null : x)));
const note = (name, args) => {
  events.push({ name, args: plain(args) });
  if (events.length > 500) events.shift();
};
const NAMESPACES = ['alarms', 'tabs', 'tabGroups', 'history', 'bookmarks', 'sessions', 'downloads', 'idle', 'commands', 'omnibox', 'debugger', 'tts', 'contextMenus', 'action', 'runtime'];
for (const ns of NAMESPACES) {
  const api = chrome[ns];
  if (!api) continue;
  for (const key of Object.keys(api)) {
    if (!/^on[A-Z]/.test(key) || !api[key] || typeof api[key].addListener !== 'function') continue;
    if (ns === 'runtime' && key === 'onMessage') continue;
    if (ns === 'omnibox' && key === 'onInputChanged') continue;
    try {
      api[key].addListener((...args) => note(`${ns}.${key}`, args.filter((a) => typeof a !== 'function')));
    } catch {}
  }
}
chrome.privacy.network.webRTCIPHandlingPolicy.onChange.addListener((d) => note('settings.onChange.privacy.network.webRTCIPHandlingPolicy', [d]));
chrome.omnibox.onInputChanged.addListener((text, suggest) => {
  note('omnibox.onInputChanged', [text]);
  suggest([{ content: `${text} one`, description: `First for <match>${text}</match>` }, { content: `${text} two`, description: 'Second' }]);
});
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.events) return reply(events), undefined;
  if (msg && msg.clear) return (events.length = 0), reply(true), undefined;
  if (msg && msg.api) {
    const path = msg.api.split('.');
    const fn = path.pop();
    const owner = path.reduce((o, k) => o && o[k], chrome);
    Promise.resolve()
      .then(() => owner[fn](...(msg.args || [])))
      .then((value) => reply({ value: value === undefined ? null : plain(value) }), (err) => reply({ error: String((err && err.message) || err) }));
    return true;
  }
  if (msg && msg.native) {
    const port = chrome.runtime.connectNative(msg.native);
    const got = [];
    let done = false;
    const finish = (extra) => !done && ((done = true), reply({ got, ...extra }));
    port.onMessage.addListener((m) => {
      got.push(m);
      if (msg.expect && got.length === msg.expect) (port.disconnect(), finish({ disconnected: null }));
    });
    port.onDisconnect.addListener(() => finish({ disconnected: chrome.runtime.lastError ? chrome.runtime.lastError.message : 'no lastError' }));
    for (const m of msg.send || []) port.postMessage(m);
    return true;
  }
  if (msg && msg.callback) {
    const path = msg.callback.split('.');
    const fn = path.pop();
    const owner = path.reduce((o, k) => o && o[k], chrome);
    owner[fn](...(msg.args || []), (value) => reply({ value: value === undefined ? null : plain(value), lastError: chrome.runtime.lastError ? chrome.runtime.lastError.message : null }));
    return true;
  }
});
