import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isLocalPage } from '../../src/main/localPage';
import { LITTLE_ACTIONS } from '../../src/shared/ipc';

describe('which local files may open in a Little window', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kite-local-'));
  const html = join(dir, 'page.html');
  const txt = join(dir, 'notes.txt');
  writeFileSync(html, '<p>hi</p>');
  writeFileSync(txt, 'hi');

  it('accepts a saved page that exists', () => {
    expect(isLocalPage(pathToFileURL(html).href)).toBe(true);
  });
  it('refuses other files, missing files, other schemes and malformed addresses', () => {
    expect(isLocalPage(pathToFileURL(txt).href)).toBe(false);
    expect(isLocalPage(pathToFileURL(join(dir, 'gone.html')).href)).toBe(false);
    expect(isLocalPage('file:///etc/passwd')).toBe(false);
    expect(isLocalPage('https://example.com/a.html')).toBe(false);
    expect(isLocalPage('file://remote-host/share/a.html')).toBe(false);
    expect(isLocalPage('file:///%')).toBe(false);
  });
});

describe('Little window actions', () => {
  it('handles page actions itself and leaves Kite-wide ones to the main window', () => {
    for (const a of ['findInPage', 'zoomIn', 'print', 'copyUrl', 'reload']) expect(LITTLE_ACTIONS.has(a)).toBe(true);
    for (const a of ['settings', 'downloadsPanel', 'newNote']) expect(LITTLE_ACTIONS.has(a)).toBe(false);
  });
});
