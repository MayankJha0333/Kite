// Site permissions: websites must ask before using the camera, microphone,
// location, notifications… "Always allow" and "Always block" are remembered in
// a file and can be reviewed and removed in Settings → Privacy & Security.

import { dialog, shell, systemPreferences, type BrowserWindow, type Session, type WebContents } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostOf } from '../shared/url';
import type { SitePermission } from '../shared/ipc';

// mediaKeySystem: copy-protected video (Netflix), which Chrome also allows without asking.
const ALWAYS_OK = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'window-management', 'mediaKeySystem']);
/** What a camera-or-microphone request asks for, in words. */
const mediaLabel = (types: readonly string[] | undefined) => {
  const video = types?.includes('video');
  const audio = types?.includes('audio');
  return video && !audio ? 'use your camera' : audio && !video ? 'use your microphone' : 'use your camera and microphone';
};
export const PERMISSION_LABELS: Record<string, string> = {
  media: 'use your camera or microphone',
  geolocation: 'know your location',
  notifications: 'show notifications',
  'clipboard-read': 'read your clipboard',
  midi: 'use MIDI devices',
  midiSysex: 'use MIDI devices',
  'display-capture': 'record your screen',
  idleDetection: 'know when you’re idle',
  hid: 'use connected devices',
  serial: 'use serial devices',
  usb: 'use USB devices',
  'storage-access': 'use its saved data on other sites',
  'top-level-storage-access': 'use its saved data on other sites',
  // A website reaching this computer or your home network (a printer, a router, an app on
  // localhost). Electron 45 knows these but keeps Chromium's check switched off, so nothing
  // asks yet; when it is switched on, sites get a question here instead of a silent “no”.
  'local-network': 'connect to devices on your local network',
  'local-network-access': 'connect to devices on your local network',
  'loopback-network': 'connect to apps on this computer',
};

type Device = 'camera' | 'microphone';

/**
 * Which device macOS has switched off for Kite (System Settings → Privacy & Security), if the site asks
 * for it. Only reads the status: Kite asks macOS for nothing here. Tests set KITE_TEST_MEDIA_DENIED.
 */
function blockedByMac(permission: string, mediaTypes: readonly string[] | undefined): Device | null {
  if (permission !== 'media' || process.platform !== 'darwin') return null;
  const denied = (kind: Device) => {
    if (process.env.KITE_TEST && process.env.KITE_TEST_MEDIA_DENIED) return process.env.KITE_TEST_MEDIA_DENIED.split(',').includes(kind);
    const status = systemPreferences.getMediaAccessStatus(kind);
    return status === 'denied' || status === 'restricted';
  };
  if (mediaTypes?.includes('video') && denied('camera')) return 'camera';
  if (mediaTypes?.includes('audio') && denied('microphone')) return 'microphone';
  return null;
}

export interface PermissionDeps {
  dir: string;
  windowFor(wc: WebContents): BrowserWindow | undefined;
  onChange(list: SitePermission[]): void;
}

export function createPermissions(deps: PermissionDeps) {
  const file = join(deps.dir, 'permissions.json');
  /** "site|permission" → allowed? Saved to disk. */
  let saved: Record<string, boolean> = {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (typeof v === 'boolean' && PERMISSION_LABELS[k.split('|')[1]]) saved[k] = v;
  } catch {
    /* nothing remembered yet */
  }
  /** "Allow once" / "Don't allow" answers, kept until Kite quits. */
  const once = new Map<string, boolean>();
  /** One question at a time per site and permission. */
  const asking = new Map<string, Promise<boolean>>();

  const list = (): SitePermission[] =>
    Object.entries(saved)
      .map(([k, allowed]) => ({ site: k.split('|')[0], permission: k.split('|')[1], label: PERMISSION_LABELS[k.split('|')[1]] ?? k.split('|')[1], allowed }))
      .sort((a, b) => a.site.localeCompare(b.site) || a.permission.localeCompare(b.permission));

  function persist() {
    writeFileSync(file, JSON.stringify(saved));
    deps.onChange(list());
  }

  async function ask(wc: WebContents, site: string, permission: string, label: string): Promise<boolean> {
    const key = `${site}|${permission}`;
    const win = deps.windowFor(wc);
    const opts = {
      type: 'question' as const,
      buttons: ['Don’t Allow', 'Allow'],
      defaultId: 0,
      cancelId: 0,
      message: `Allow ${site} to ${label}?`,
      detail: 'You can change this later in Settings → Privacy & Security.',
      checkboxLabel: 'Remember for this site',
      checkboxChecked: false,
    };
    const { response, checkboxChecked } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    const allowed = response === 1;
    if (checkboxChecked) {
      saved[key] = allowed;
      persist();
    } else once.set(key, allowed);
    return allowed;
  }

  /** When each device's macOS alert last showed, so a page that keeps asking doesn't stack alerts. */
  const toldAt = new Map<Device, number>();
  async function explainMacBlock(wc: WebContents, site: string, device: Device) {
    if (Date.now() - (toldAt.get(device) ?? 0) < 30_000) return;
    toldAt.set(device, Date.now());
    const win = deps.windowFor(wc);
    const pane = device === 'camera' ? 'Camera' : 'Microphone';
    const opts = {
      type: 'warning' as const,
      message: `macOS isn’t letting Kite use your ${device}`,
      detail: `To let ${site} use it, turn on Kite in System Settings → Privacy & Security → ${pane}, then reload the page.`,
      buttons: ['Open System Settings', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    };
    const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    if (response === 0 && !process.env.KITE_TEST) void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${pane}`).catch(() => undefined);
  }

  function attach(ses: Session) {
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (ALWAYS_OK.has(permission)) return callback(true);
      const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes;
      const label = permission === 'media' ? mediaLabel(mediaTypes) : PERMISSION_LABELS[permission];
      const site = hostOf(details.requestingUrl || wc.getURL());
      // Unknown permissions, "open another app" (handled elsewhere) and pages without a site are refused.
      if (!label || !site) return callback(false);
      const blocked = blockedByMac(permission, mediaTypes);
      if (blocked) {
        // The site's answer wouldn't help: macOS would still stop the capture. Say where the block is.
        void explainMacBlock(wc, site, blocked).finally(() => callback(false));
        return;
      }
      const key = `${site}|${permission}`;
      if (key in saved) return callback(saved[key]);
      if (once.has(key)) return callback(once.get(key)!);
      let p = asking.get(key);
      if (!p) {
        p = ask(wc, site, permission, label).finally(() => asking.delete(key));
        asking.set(key, p);
      }
      void p.then(callback, () => callback(false));
    });
    ses.setPermissionCheckHandler((wc, permission, origin) => {
      if (ALWAYS_OK.has(permission)) return true;
      const key = `${hostOf(origin) || hostOf(wc?.getURL() ?? '')}|${permission}`;
      return saved[key] ?? once.get(key) ?? false;
    });
    // Devices (USB, serial, HID, Bluetooth) are never handed over silently.
    ses.setDevicePermissionHandler(() => false);
  }

  function forget(site?: string, permission?: string) {
    for (const k of Object.keys(saved)) {
      const [s, p] = k.split('|');
      if ((!site || s === site) && (!permission || p === permission)) delete saved[k];
    }
    for (const k of [...once.keys()]) if (!site || k.startsWith(`${site}|`)) once.delete(k);
    persist();
  }

  return { attach, list, forget };
}

export type Permissions = ReturnType<typeof createPermissions>;
