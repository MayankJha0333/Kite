import { describe, expect, it } from 'vitest';
import { summarizeManifest, VERDICT_LABEL } from '../../src/shared/extensions';

// Minimal manifests with the shapes (permissions, entry points) of five real Chrome Web Store extensions.
const base = { manifest_version: 3, version: '1.0.0', description: 'x' };
const real = {
  ubol: {
    ...base,
    name: 'uBlock Origin Lite',
    permissions: ['activeTab', 'declarativeNetRequest', 'declarativeNetRequestFeedback', 'scripting', 'storage', 'webNavigation', 'alarms', 'offscreen'],
    host_permissions: ['<all_urls>'],
    declarative_net_request: { rule_resources: [{ id: 'ublock-filters', enabled: true, path: '/rulesets/main/ublock-filters.json' }] },
    content_scripts: [{ matches: ['http://*/*', 'https://*/*'], js: ['/js/scripting/css-api.js'], run_at: 'document_start' }],
    action: { default_popup: 'popup.html' },
    options_page: 'dashboard.html',
    background: { service_worker: 'sw.js' },
  },
  darkReader: {
    ...base,
    name: 'Dark Reader',
    permissions: ['alarms', 'contextMenus', 'storage', 'scripting', 'offscreen'],
    host_permissions: ['<all_urls>'],
    action: { default_popup: 'ui/popup/index.html' },
    background: { service_worker: 'background/index.js' },
    content_scripts: [{ matches: ['<all_urls>'], js: ['inject/proxy.js'] }],
  },
  bitwarden: {
    ...base,
    name: 'Bitwarden Password Manager',
    permissions: ['activeTab', 'alarms', 'clipboardRead', 'clipboardWrite', 'contextMenus', 'idle', 'notifications', 'offscreen', 'scripting', 'storage', 'tabs', 'unlimitedStorage', 'webNavigation', 'webRequest', 'webRequestAuthRequired', 'nativeMessaging'],
    host_permissions: ['https://*/*', 'http://*/*'],
    action: { default_popup: 'popup/index.html' },
    options_ui: { page: 'popup/index.html?uilocation=popout' },
    background: { service_worker: 'background.js' },
  },
  translate: {
    ...base,
    name: 'Google Translate',
    permissions: ['contextMenus', 'offscreen', 'storage', 'scripting', 'activeTab'],
    host_permissions: ['<all_urls>'],
    action: { default_popup: 'popup.html' },
    background: { service_worker: 'background.js' },
    content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'] }],
  },
  reactDevTools: {
    ...base,
    name: 'React Developer Tools',
    permissions: ['scripting', 'storage', 'tabs'],
    host_permissions: ['<all_urls>'],
    devtools_page: 'main.html',
    background: { service_worker: 'background.js' },
    content_scripts: [{ matches: ['<all_urls>'], js: ['installHook.js'], run_at: 'document_start' }],
    action: { default_popup: 'popups/disabled.html' },
  },
};
const verdict = (m: object) => summarizeManifest(m).verdict!;

describe('the verdict on an extension', () => {
  it('a content blocker that works through declarativeNetRequest rules works: Kite applies its rules', () => {
    expect(verdict(real.ubol)).toMatchObject({ level: 'works' });
    expect(verdict({ ...real.ubol, declarative_net_request: undefined }).level).toBe('works');
  });

  it('Dark Reader and Google Translate work; Bitwarden works partly, without talking to its desktop app', () => {
    for (const m of [real.darkReader, real.translate]) expect(verdict(m).level).toBe('works');
    expect(verdict(real.bitwarden)).toMatchObject({ level: 'partial', reason: 'Works, but without talking to other apps' });
  });

  it('an extension that adds a developer-tools panel works: the panel shows in Developer Tools', () => {
    expect(verdict(real.reactDevTools).level).toBe('works');
  });

  it('an extension that is only a side panel works: Kite shows it beside the page', () => {
    const panel = { ...base, name: 'Notes', permissions: ['sidePanel', 'storage'], side_panel: { default_path: 'panel.html' }, background: { service_worker: 'sw.js' } };
    expect(verdict(panel).level).toBe('works');
  });

  it('Google account sign-in and keyboard shortcuts are still named as missing', () => {
    expect(verdict({ ...real.darkReader, permissions: ['identity', 'commands'] })).toMatchObject({ level: 'partial', reason: 'Works, but without Google account sign-in and keyboard shortcuts' });
  });

  it('an extension with nothing Kite can run will not work', () => {
    expect(verdict({ ...base, name: 'Empty', permissions: ['storage'] }).level).toBe('wont-work');
  });

  it('an extension using nothing missing works', () => {
    const v = verdict({ ...base, name: 'Plain', permissions: ['storage'], content_scripts: [{ matches: ['https://a.com/*'], js: ['c.js'] }] });
    expect(v.level).toBe('works');
    expect(VERDICT_LABEL[v.level]).toBe('Works');
  });
});

import { extensionUrlOwner } from '../../src/shared/extensions';
describe('which extension an address belongs to', () => {
  const id = 'abcdefghijklmnopabcdefghijklmnop';
  it('reads the id out of a chrome-extension address and nothing else', () => {
    expect(extensionUrlOwner(`chrome-extension://${id}/popup.html?x=1`)).toBe(id);
    expect(extensionUrlOwner(`chrome-extension://${id}`)).toBe(id);
    expect(extensionUrlOwner(`chrome-extension://${id}.evil.com/x`)).toBe('');
    expect(extensionUrlOwner(`https://${id}/x`)).toBe('');
    expect(extensionUrlOwner('chrome-extension://short/x')).toBe('');
  });
});
