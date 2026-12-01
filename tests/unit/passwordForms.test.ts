// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { analyzeField, isVisible, submittedCredentials } from '../../src/main/pageForms';
import { generatePassword, offerKind } from '../../src/main/passwords/pages';

const seen = () => true;
function page(html: string) {
  document.body.innerHTML = html;
  return (id: string) => document.getElementById(id) as HTMLInputElement;
}

describe('which fields are a sign-in form', () => {
  it('finds the username and password of a login form', () => {
    const $ = page('<form><input id="u" type="text"><input id="p" type="password"><button>Go</button></form>');
    const a = analyzeField($('p'), seen)!;
    expect(a.kind).toBe('current');
    expect(a.isNew).toBe(false);
    expect(a.username).toBe($('u'));
    expect(a.passwords).toEqual([$('p')]);
    expect(analyzeField($('u'), seen)!.kind).toBe('username');
  });

  it('treats two password fields, or autocomplete=new-password, as a sign-up', () => {
    let $ = page('<form><input id="u" type="email"><input id="p" type="password"><input id="c" type="password"></form>');
    expect(analyzeField($('p'), seen)).toMatchObject({ kind: 'new', isNew: true });
    $ = page('<form><input id="u"><input id="p" type="password" autocomplete="new-password"></form>');
    expect(analyzeField($('p'), seen)).toMatchObject({ kind: 'new', isNew: true });
  });

  it('treats a lone account-name field marked username as the first page of a two-page sign-in', () => {
    const $ = page('<form><input id="e" type="email" autocomplete="username webauthn"><button>Next</button></form><input id="q" type="search">');
    expect(analyzeField($('e'), seen)).toMatchObject({ kind: 'username', passwords: [], username: $('e') });
    expect(analyzeField($('q'), seen)).toBeNull();
  });

  it('prefers a username marked with autocomplete', () => {
    const $ = page('<form><input id="a" type="text"><input id="u" autocomplete="email"><input id="m" type="text"><input id="p" type="password"></form>');
    expect(analyzeField($('p'), seen)!.username).toBe($('u'));
  });

  it('otherwise takes the last text field before the password', () => {
    const $ = page('<form><input id="a"><input id="b"><input id="p" type="password"><input id="after"></form>');
    expect(analyzeField($('p'), seen)!.username).toBe($('b'));
  });

  it('groups a page with no form by its nearest container', () => {
    const $ = page('<div><div id="login"><input id="u"><input id="p" type="password"><button>Go</button></div><div id="other"><input id="q"></div></div>');
    const a = analyzeField($('p'), seen)!;
    expect(a.username).toBe($('u'));
    expect(analyzeField($('u'), seen)!.kind).toBe('username');
    expect(analyzeField($('q'), seen)).toBeNull();
  });

  it('knows a password field that was toggled to text', () => {
    const $ = page('<form><input id="u"><input id="p" type="text" autocomplete="current-password"></form>');
    expect(analyzeField($('p'), seen)!.kind).toBe('current');
  });

  it('ignores a text field with no password field', () => {
    const $ = page('<form><input id="u"><input id="v"></form>');
    expect(analyzeField($('u'), seen)).toBeNull();
    expect(analyzeField($('v'), seen)).toBeNull();
  });

  it('ignores a form whose password field is not visible', () => {
    const $ = page('<form><input id="u"><input id="p" type="password"></form>');
    expect(analyzeField($('p'), (el) => el.id !== 'p')).toBeNull();
    expect(analyzeField($('u'), (el) => el.id !== 'p')).toBeNull();
  });
});

describe('what a submitted form offers to save', () => {
  it('takes the typed password and the username', () => {
    const $ = page('<form><input id="u"><input id="p" type="password"></form>');
    $('u').value = 'ann';
    $('p').value = 'pw1';
    expect(submittedCredentials(analyzeField($('p'), seen)!)).toEqual({ username: 'ann', password: 'pw1', kind: 'current' });
  });

  it('ignores a form where nothing was typed', () => {
    const $ = page('<form><input id="u"><input id="p" type="password"></form>');
    expect(submittedCredentials(analyzeField($('p'), seen)!)).toBeNull();
  });

  it('takes the new password of a sign-up, and refuses one that does not match its confirmation', () => {
    const $ = page('<form><input id="u"><input id="p" type="password"><input id="c" type="password"></form>');
    $('p').value = 'abc';
    $('c').value = 'abc';
    expect(submittedCredentials(analyzeField($('p'), seen)!)).toMatchObject({ password: 'abc', kind: 'new' });
    $('c').value = 'abd';
    expect(submittedCredentials(analyzeField($('p'), seen)!)).toBeNull();
  });

  it('skips the current password of a change-password form', () => {
    const $ = page('<form><input id="o" type="password"><input id="n" type="password"><input id="c" type="password"></form>');
    $('o').value = 'old';
    $('n').value = 'new';
    $('c').value = 'new';
    expect(submittedCredentials(analyzeField($('n'), seen)!)!.password).toBe('new');
  });
});

describe('which fields count as visible', () => {
  function stubbed(html: string, rect: Partial<DOMRect> = { left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 }) {
    const $ = page(html);
    const el = $('p');
    el.getBoundingClientRect = () => rect as DOMRect;
    return el;
  }

  it('accepts an ordinary field', () => {
    expect(isVisible(stubbed('<input id="p" type="password">'))).toBe(true);
  });

  it('rejects tiny, off-screen, hidden, see-through, disabled and read-only fields', () => {
    expect(isVisible(stubbed('<input id="p" type="password">', { left: 0, top: 0, right: 3, bottom: 3, width: 3, height: 3 }))).toBe(false);
    expect(isVisible(stubbed('<input id="p" type="password">', { left: -300, top: 0, right: -100, bottom: 30, width: 200, height: 30 }))).toBe(false);
    expect(isVisible(stubbed('<input id="p" type="password" style="visibility:hidden">'))).toBe(false);
    expect(isVisible(stubbed('<input id="p" type="password" style="opacity:0.05">'))).toBe(false);
    expect(isVisible(stubbed('<div style="opacity:0"><input id="p" type="password"></div>'))).toBe(false);
    expect(isVisible(stubbed('<div style="display:none"><input id="p" type="password"></div>'))).toBe(false);
    expect(isVisible(stubbed('<input id="p" type="password" disabled>'))).toBe(false);
    expect(isVisible(stubbed('<input id="p" type="password" readonly>'))).toBe(false);
  });

  it('rejects a field that is no longer in the page', () => {
    const el = stubbed('<input id="p" type="password">');
    el.remove();
    expect(isVisible(el)).toBe(false);
  });
});

describe('what to do with a sign-in', () => {
  const saved = [{ username: 'ann', password: 'pw' }];
  it('offers nothing for a sign-in that is already saved', () => expect(offerKind(saved, 'ann', 'pw')).toBe('none'));
  it('offers to update a changed password', () => expect(offerKind(saved, 'ann', 'new')).toBe('update'));
  it('offers to save a new account', () => {
    expect(offerKind(saved, 'bob', 'pw')).toBe('save');
    expect(offerKind([], 'ann', 'pw')).toBe('save');
  });
});

describe('generated passwords', () => {
  it('are 20 characters with every kind of character, and differ each time', () => {
    const a = generatePassword();
    const b = generatePassword();
    expect(a).toHaveLength(20);
    expect(a).toMatch(/[a-z]/);
    expect(a).toMatch(/[A-Z]/);
    expect(a).toMatch(/[0-9]/);
    expect(a).toMatch(/[-_.!@#]/);
    expect(a).not.toBe(b);
  });
});
