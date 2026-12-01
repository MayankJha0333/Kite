// Sign-in forms, page side. Runs inside pagePreload (isolated world), gives the page nothing.
// It only reports what the user did (focus a sign-in field, submit a form) and writes values
// into fields when main process tells it to; every decision about saving and filling is made
// in the main process (src/main/passwords/pages.ts).
//
// Nothing is scanned on load: work starts when a field is focused or a form is submitted.

import { passwordOrigin } from '../shared/passwords';

export type FieldKind = 'current' | 'new' | 'username';

export interface FieldAnalysis {
  /** What the focused field is for. */
  kind: FieldKind;
  /** Whether the form is a sign-up / change-password form. */
  isNew: boolean;
  username: HTMLInputElement | null;
  passwords: HTMLInputElement[];
  /** The form, or the nearest container of a formless group. */
  scope: Element;
}

const MIN_SIZE = 4;
const MAX_ANCESTORS = 12;
const MIN_OPACITY = 0.1;
const MAX_GROUP_CLIMB = 8;
const TEXT_TYPES = new Set(['', 'text', 'email', 'tel', 'search']);

/** Rendered, at least 4×4, in the viewport, not hidden or see-through, and editable. */
export function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) return false;
  const view = el.ownerDocument.defaultView;
  if (!view) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < MIN_SIZE || rect.height < MIN_SIZE) return false;
  const vw = view.innerWidth;
  const vh = view.innerHeight;
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) return false;
  if (view.getComputedStyle(el).visibility === 'hidden') return false;
  let node: Element | null = el;
  for (let i = 0; node && i < MAX_ANCESTORS; i++, node = node.parentElement) {
    const s = view.getComputedStyle(node);
    if (s.display === 'none' || Number.parseFloat(s.opacity || '1') <= MIN_OPACITY) return false;
  }
  return true;
}

const tokens = (el: HTMLInputElement) => (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
const isPasswordInput = (el: Element): el is HTMLInputElement => {
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === 'password') return true;
  // A "show password" toggle turns the field into text; the autocomplete hint still says what it is.
  const t = tokens(el);
  return el.type === 'text' && (t.includes('current-password') || t.includes('new-password'));
};
const isTextInput = (el: Element): el is HTMLInputElement => el instanceof HTMLInputElement && TEXT_TYPES.has(el.type) && !isPasswordInput(el);

/** The form, or for a formless page the nearest ancestor that holds the password field(s). */
function scopeOf(input: HTMLInputElement): Element {
  if (input.form) return input.form;
  let node: Element = input;
  for (let i = 0; i < MAX_GROUP_CLIMB && node.parentElement; i++) {
    node = node.parentElement;
    if (node.querySelector('input[type=password], input[autocomplete*=password]') && node.querySelectorAll('input').length >= 2) return node;
    if (node === node.ownerDocument.body) break;
  }
  return node;
}

/** Decides whether a focused input belongs to a sign-in form. Null when it doesn't. */
export function analyzeField(input: Element, visible: (el: HTMLElement) => boolean = isVisible): FieldAnalysis | null {
  const win = input.ownerDocument.defaultView;
  if (!win || !(input instanceof HTMLInputElement)) return null;
  const scope = scopeOf(input);
  const all = [...scope.querySelectorAll('input')].filter((el) => !(el.form && el.form !== input.form));
  const passwords = all.filter(isPasswordInput).filter((el) => visible(el));
  if (!passwords.length) {
    // The first step of a two-page sign-in (Google, Microsoft, Apple): only the account name, marked so.
    return isTextInput(input) && tokens(input).includes('username') && visible(input) ? { kind: 'username', isNew: false, username: input, passwords: [], scope } : null;
  }
  const isNew = passwords.some((p) => tokens(p).includes('new-password')) || passwords.length >= 2;
  const first = passwords[0]!;
  let username = all.find((el) => isTextInput(el) && tokens(el).some((t) => t === 'username' || t === 'email') && visible(el)) ?? null;
  if (!username) {
    const before = all.filter((el) => isTextInput(el) && visible(el) && el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
    username = before[before.length - 1] ?? null;
  }
  if (isPasswordInput(input)) {
    if (!passwords.includes(input)) return null;
    const kind: FieldKind = tokens(input).includes('new-password') || (isNew && !tokens(input).includes('current-password')) ? 'new' : 'current';
    return { kind, isNew, username, passwords, scope };
  }
  if (input === username) return { kind: 'username', isNew, username, passwords, scope };
  return null;
}

/** The boxes that take the new password: the ones marked so, else the last two (a change form starts with the current one). */
function newPasswordFields(passwords: HTMLInputElement[]): HTMLInputElement[] {
  const hinted = passwords.filter((p) => tokens(p).includes('new-password'));
  return hinted.length ? hinted : passwords.slice(-2);
}

/** The value to offer to save from a submitted form. */
export function submittedCredentials(a: FieldAnalysis): { username: string; password: string; kind: 'current' | 'new' } | null {
  const filled = a.passwords.filter((p) => p.value);
  if (!filled.length) return null;
  let password: string;
  if (a.isNew) {
    const pool = newPasswordFields(filled);
    const last = pool[pool.length - 1]!;
    // Two boxes that disagree are a typo, not a password worth saving.
    if (pool.length >= 2 && pool[pool.length - 2]!.value !== last.value) return null;
    password = last.value;
  } else {
    password = filled[0]!.value;
  }
  return { username: a.username?.value ?? '', password, kind: a.isNew ? 'new' : 'current' };
}

/** The field's box in the top page's CSS pixels, or null when an ancestor frame can't be read. */
export function rectInTop(el: HTMLElement): { x: number; y: number; w: number; h: number } | null {
  const r = el.getBoundingClientRect();
  let x = r.left;
  let y = r.top;
  let win: Window = el.ownerDocument.defaultView!;
  while (win !== win.top) {
    let frame: Element | null;
    try {
      frame = win.frameElement;
    } catch {
      return null;
    }
    if (!frame) return null;
    const fr = frame.getBoundingClientRect();
    x += fr.left + frame.clientLeft;
    y += fr.top + frame.clientTop;
    win = win.parent;
  }
  return { x, y, w: r.width, h: r.height };
}

export interface FormsIpc {
  send(channel: string, ...args: unknown[]): void;
  on(channel: string, cb: (e: unknown, ...args: any[]) => void): unknown;
}

function setValue(el: HTMLInputElement, value: string) {
  // The native setter, so React and Vue (which wrap `value`) still see the change.
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  if (set) set.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export function startPageForms(ipc: FormsIpc, win: Window & typeof globalThis = window): void {
  if (!passwordOrigin(win.location.href)) return;
  const doc = win.document;
  let field: HTMLInputElement | null = null;
  let picker = false;
  let arrowed = false;
  let frame = 0;
  let lastReport = '';
  let lastReportAt = 0;

  const report = () => {
    frame = 0;
    if (!field) return;
    const a = analyzeField(field);
    const rect = a && rectInTop(field);
    if (!a || !rect) return stop();
    ipc.send('passwords:focus', { rect, kind: a.kind, hasUsername: !!a.username });
  };
  const stop = () => {
    if (!field) return;
    field = null;
    picker = false;
    arrowed = false;
    ipc.send('passwords:blur');
  };
  const later = () => {
    if (field && !frame) frame = win.requestAnimationFrame(report);
  };

  doc.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!(t instanceof win.HTMLInputElement)) return stop();
    if (t === field) return;
    if (field) stop();
    if (!isVisible(t) || !analyzeField(t)) return;
    field = t;
    picker = false;
    arrowed = false;
    report();
  }, true);
  doc.addEventListener('focusout', (e) => {
    if (e.target === field) stop();
  }, true);
  win.addEventListener('scroll', later, { capture: true, passive: true });
  win.addEventListener('resize', later, { capture: true, passive: true });
  win.addEventListener('pagehide', stop);

  ipc.on('passwords:picker-open', () => {
    if (!field || picker) return;
    picker = true;
    arrowed = false;
  });
  ipc.on('passwords:picker-closed', () => {
    picker = false;
    arrowed = false;
  });

  win.addEventListener('keydown', (e) => {
    // Only a real key press from the user; a page can dispatch fake ones.
    if (!e.isTrusted || !picker || !field || e.target !== field) return;
    const k = e.key;
    if (k === 'ArrowUp' || k === 'ArrowDown') arrowed = true;
    else if (k === 'Escape') picker = false;
    else if (!(k === 'Enter' && arrowed)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    ipc.send('passwords:key', k);
  }, true);

  ipc.on('passwords:fill', (_e, p: { origin: string; username: string; password: string; nonce: string }) => {
    if (!field || win.location.origin !== p.origin || !field.isConnected) return;
    const a = analyzeField(field);
    if (!a || !isVisible(field)) return;
    const targets = a.isNew ? newPasswordFields(a.passwords) : a.passwords.slice(0, 1);
    if (a.username && p.username && isVisible(a.username)) setValue(a.username, p.username);
    for (const t of targets) if (isVisible(t)) setValue(t, p.password);
    ipc.send('passwords:filled', { nonce: p.nonce, username: a.username?.value ?? '' });
    picker = false;
  });

  // A submission counts only when the user did something (a page can call requestSubmit()).
  const userDid = (e: Event) => e.isTrusted && (win.navigator.userActivation?.isActive ?? true);
  /** The account name typed on the first page of a two-page sign-in, so the password page can be saved with it. */
  const nameStep = (from: Element) => {
    const inputs = from instanceof win.HTMLInputElement ? [from] : [...from.querySelectorAll('input')];
    const name = inputs.find((el) => el.value && analyzeField(el)?.passwords.length === 0);
    if (name) ipc.send('passwords:username', name.value);
  };
  const submitted = (from: Element) => {
    const input = from instanceof win.HTMLInputElement && isPasswordInput(from) ? from : [...from.querySelectorAll('input')].find((el) => isPasswordInput(el) && el.value);
    if (!input) return nameStep(from);
    const a = analyzeField(input);
    const c = a && submittedCredentials(a);
    if (!c) return;
    // The form's submit and its button's click both land here for one press.
    const key = `${c.username}\0${c.password}`;
    const now = Date.now();
    if (key === lastReport && now - lastReportAt < 1000) return;
    lastReport = key;
    lastReportAt = now;
    ipc.send('passwords:submitted', c);
  };
  doc.addEventListener('submit', (e) => {
    if (userDid(e) && e.target instanceof win.HTMLFormElement) submitted(e.target);
  }, true);
  // Pages with no <form>: a click on their button, or Enter in the password box.
  doc.addEventListener('click', (e) => {
    if (!userDid(e) || !(e.target instanceof win.Element)) return;
    const b = e.target.closest('button, input[type=submit], input[type=button], [role=button]');
    if (!b || b.closest('form')) return;
    let node: Element | null = b;
    for (let i = 0; node && i < MAX_GROUP_CLIMB; i++, node = node.parentElement) {
      const pw = [...node.querySelectorAll('input')].find((el) => isPasswordInput(el) && el.value);
      if (pw) return submitted(pw);
      const name = [...node.querySelectorAll('input')].find((el) => el.value && analyzeField(el)?.passwords.length === 0);
      if (name) return nameStep(name);
    }
  }, true);
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && userDid(e) && e.target instanceof win.HTMLInputElement && !e.target.form) submitted(e.target);
  }, true);
}
