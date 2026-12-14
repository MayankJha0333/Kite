import { formatShortcut, parseShortcut } from './shortcuts';

export interface ManifestCommand {
  name: string;
  description: string;
  suggested: string;
}

export const ACTION_COMMANDS = ['_execute_action', '_execute_browser_action', '_execute_page_action'];

const KEYS: Record<string, string> = {
  comma: ',',
  period: '.',
  space: 'space',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pagedown: 'pagedown',
  insert: 'insert',
  delete: 'delete',
};

/**
 * Chrome's "Ctrl+Shift+Y" in Kite's form. On a Mac, Ctrl means ⌘ and MacCtrl means Control, as in
 * Chrome. '' for keys Chrome would refuse: no Ctrl, Alt or ⌘, more than one key, or an unknown key.
 */
export function chromeKeys(s: unknown, isMac: boolean): string {
  if (typeof s !== 'string' || !s.trim()) return '';
  const mods = new Set<string>();
  let key = '';
  for (const raw of s.split('+').map((p) => p.trim())) {
    const p = raw.toLowerCase();
    if (p === 'ctrl') mods.add('mod');
    else if (p === 'command' && isMac) mods.add('mod');
    else if (p === 'macctrl' && isMac) mods.add('ctrl');
    else if (p === 'alt') mods.add('alt');
    else if (p === 'shift') mods.add('shift');
    else if (key) return '';
    else if (/^[a-z0-9]$/.test(p)) key = p;
    else if (/^f([1-9]|1[0-2])$/.test(p)) key = p;
    else if (KEYS[p]) key = KEYS[p];
    else return '';
  }
  if (!key || !(mods.has('mod') || mods.has('ctrl') || mods.has('alt'))) return '';
  return [...['mod', 'ctrl', 'alt', 'shift'].filter((m) => mods.has(m)), key].join('+');
}

export function manifestCommands(manifest: Record<string, unknown>, isMac: boolean): ManifestCommand[] {
  const commands = manifest.commands;
  if (!commands || typeof commands !== 'object') return [];
  const platform = isMac ? 'mac' : process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : 'default';
  return Object.entries(commands as Record<string, { description?: unknown; suggested_key?: unknown }>)
    .filter(([name, c]) => name && c && typeof c === 'object')
    .map(([name, c]) => {
      const sk = c.suggested_key;
      const raw = typeof sk === 'string' ? sk : sk && typeof sk === 'object' ? ((sk as Record<string, unknown>)[platform] ?? (sk as Record<string, unknown>).default) : '';
      const description = typeof c.description === 'string' ? c.description : ACTION_COMMANDS.includes(name) ? 'Activate the extension' : '';
      return { name, description, suggested: chromeKeys(raw, isMac) };
    });
}

export function sameKeys(a: string, b: string): boolean {
  const pa = parseShortcut(a);
  const pb = parseShortcut(b);
  return !!pa && !!pb && JSON.stringify(pa) === JSON.stringify(pb);
}

/** Chrome gives at most four suggested keys on install. */
export function assignShortcuts(commands: ManifestCommand[], current: Record<string, string> | undefined, taken: (keys: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  let given = 0;
  for (const c of commands) {
    if (current && Object.hasOwn(current, c.name)) out[c.name] = current[c.name];
    else if (c.suggested && given < 4 && !taken(c.suggested) && !Object.values(out).some((k) => k && sameKeys(k, c.suggested))) {
      out[c.name] = c.suggested;
      given++;
    } else out[c.name] = '';
  }
  return out;
}

export const shortcutText = (keys: string, isMac: boolean) => (keys ? formatShortcut(keys, isMac) : '');
