import { describe, expect, it } from 'vitest';
import { assignShortcuts, chromeKeys, manifestCommands, sameKeys, shortcutText } from '../../src/shared/extensionCommands';
import { matchesShortcut } from '../../src/shared/shortcuts';

describe('chromeKeys: a manifest’s suggested keys in Kite’s form', () => {
  it('reads Chrome’s modifiers the way Chrome does on each platform', () => {
    expect(chromeKeys('Ctrl+Shift+Y', false)).toBe('mod+shift+y');
    expect(chromeKeys('Ctrl+Shift+Y', true)).toBe('mod+shift+y');
    expect(chromeKeys('Command+Shift+Y', true)).toBe('mod+shift+y');
    expect(chromeKeys('MacCtrl+Shift+Y', true)).toBe('ctrl+shift+y');
    expect(chromeKeys('Shift+Alt+7', false)).toBe('alt+shift+7');
    expect(chromeKeys('Alt+F5', false)).toBe('alt+f5');
    expect(chromeKeys('Ctrl+Comma', false)).toBe('mod+,');
  });

  it('refuses what Chrome refuses', () => {
    expect(chromeKeys('Shift+Y', false)).toBe('');
    expect(chromeKeys('Ctrl+Y+U', false)).toBe('');
    expect(chromeKeys('Ctrl+Tab', false)).toBe('');
    expect(chromeKeys('Command+Y', false)).toBe('');
    expect(chromeKeys(42, false)).toBe('');
  });

  it('gives keys a key press can match', () => {
    const press = (key: string, code: string, mods: { altKey?: boolean; shiftKey?: boolean }) => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
    expect(matchesShortcut(press('ArrowUp', 'ArrowUp', { altKey: true }), chromeKeys('Alt+Up', false), false)).toBe(true);
    expect(matchesShortcut(press(' ', 'Space', { altKey: true }), chromeKeys('Alt+Space', false), false)).toBe(true);
    // ⌥⇧U on a Mac types "¨": the key's code still says U.
    expect(matchesShortcut(press('¨', 'KeyU', { altKey: true, shiftKey: true }), chromeKeys('Alt+Shift+U', true), true)).toBe(true);
  });
});

describe('manifestCommands', () => {
  const manifest = {
    commands: {
      _execute_action: { suggested_key: { default: 'Ctrl+Shift+Y', mac: 'MacCtrl+Shift+Y' } },
      open: { suggested_key: 'Alt+O', description: 'Open it' },
      quiet: { description: 'No keys' },
    },
  };

  it('takes the platform’s keys, else the default, and names the toolbar command', () => {
    expect(manifestCommands(manifest, true)).toEqual([
      { name: '_execute_action', description: 'Activate the extension', suggested: 'ctrl+shift+y' },
      { name: 'open', description: 'Open it', suggested: 'alt+o' },
      { name: 'quiet', description: 'No keys', suggested: '' },
    ]);
    expect(manifestCommands({}, true)).toEqual([]);
  });
});

describe('assignShortcuts', () => {
  const commands = [
    { name: 'a', description: '', suggested: 'alt+a' },
    { name: 'b', description: '', suggested: 'alt+b' },
    { name: 'c', description: '', suggested: 'alt+a' },
  ];

  it('gives suggested keys that are free, once each', () => {
    expect(assignShortcuts(commands, undefined, (k) => k === 'alt+b')).toEqual({ a: 'alt+a', b: '', c: '' });
  });

  it('keeps the user’s choices, even a cleared one', () => {
    expect(assignShortcuts(commands, { a: '', b: 'alt+x' }, () => false)).toEqual({ a: '', b: 'alt+x', c: 'alt+a' });
  });

  it('gives at most four on install', () => {
    const many = 'abcdef'.split('').map((n) => ({ name: n, description: '', suggested: `alt+${n}` }));
    expect(Object.values(assignShortcuts(many, undefined, () => false)).filter(Boolean)).toHaveLength(4);
  });
});

describe('sameKeys and shortcutText', () => {
  it('matches keys however they are written', () => {
    expect(sameKeys('shift+alt+Y', 'alt+shift+y')).toBe(true);
    expect(sameKeys('alt+y', 'alt+shift+y')).toBe(false);
  });

  it('shows keys the way chrome.commands.getAll does', () => {
    expect(shortcutText('alt+shift+u', true)).toBe('⌥⇧U');
    expect(shortcutText('mod+shift+u', false)).toBe('Ctrl+Shift+U');
    expect(shortcutText('', true)).toBe('');
  });
});
