// Test fixture: a service worker that runs any chrome.* call it is sent, and records events.
const events = [];
const note = (name, ...args) => {
  events.push({ name, args: JSON.parse(JSON.stringify(args, (_k, v) => (v === undefined ? null : v))) });
  chrome.storage.local.set({ events });
};
chrome.runtime.onInstalled.addListener((d) => {
  note('runtime.onInstalled', d && d.reason);
  chrome.contextMenus.create({ id: 'fixture-page', title: 'Fixture page item', contexts: ['page'] });
  chrome.contextMenus.create({ id: 'fixture-link', title: 'Fixture link item', contexts: ['link'] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => note('contextMenus.onClicked', info.menuItemId, tab && tab.url));
chrome.action.onClicked.addListener((tab) => note('action.onClicked', tab && tab.url));
chrome.notifications.onClicked.addListener((id) => note('notifications.onClicked', id));
chrome.tabs.onCreated.addListener((t) => note('tabs.onCreated', t.url || t.pendingUrl || ''));
chrome.tabs.onRemoved.addListener((id) => note('tabs.onRemoved', id));
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.events) return reply(events), undefined;
  if (msg && msg.api) {
    const [ns, fn] = msg.api.split('.');
    Promise.resolve()
      .then(() => chrome[ns][fn](...(msg.args || [])))
      .then((value) => reply({ value: value === undefined ? null : value }), (err) => reply({ error: String((err && err.message) || err) }));
    return true;
  }
});
