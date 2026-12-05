import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { agentExpression, type AgentOp } from '../../src/main/claude/pageAgent';

const page = (body: string) => {
  const dom = new JSDOM(`<!doctype html><title>Shop</title><body>${body}</body>`, { url: 'https://shop.test/cart', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window as unknown as { eval(s: string): unknown; document: Document };
  const call = (op: AgentOp, arg?: unknown) => win.eval(agentExpression(op, arg)) as any;
  return { call, doc: win.document, snapshot: () => call('snapshot') as string };
};

describe('the page agent: snapshot', () => {
  it('reads title, url, headings, text and numbers what you can use', () => {
    const { snapshot } = page(`
      <h1>Your cart</h1><p>Two items, <b>free</b> shipping.</p>
      <label for="e">Email</label><input id="e" type="email" value="a@b.c">
      <input type="password" aria-label="Password" value="hunter2">
      <button>Sign in</button><a href="/help">Help</a>
      <input type="checkbox" id="k" checked><label for="k">Remember me</label>
      <select aria-label="Size"><option>S</option><option selected>M</option></select>`);
    const s = snapshot();
    expect(s).toContain('Title: Shop\nURL: https://shop.test/cart');
    expect(s).toContain('# Your cart');
    expect(s).toContain('Two items, free shipping.');
    expect(s).toMatch(/\[\d+\] textbox "Email" type=email value="a@b.c"/);
    expect(s).toMatch(/\[\d+\] textbox "Password" type=password value=\(hidden\)/);
    expect(s).not.toContain('hunter2');
    expect(s).toMatch(/\[\d+\] button "Sign in"/);
    expect(s).toMatch(/\[\d+\] link "Help" href=https:\/\/shop.test\/help/);
    expect(s).toMatch(/\[\d+\] checkbox "Remember me" checked/);
    expect(s).toMatch(/\[\d+\] combobox "Size" value="M" options=\[S \| M\]/);
  });

  it('leaves out hidden things and scripts', () => {
    const { snapshot } = page(`<div hidden>secret</div><div style="display:none">gone</div><script>var x = 1;</script><div aria-hidden="true">decor</div><p>seen</p><button style="display:none">no</button>`);
    const s = snapshot();
    expect(s).toContain('seen');
    for (const w of ['secret', 'gone', 'var x', 'decor', 'no"']) expect(s).not.toContain(w);
  });

  it('keeps a ref on the same element across snapshots, and gives new elements new refs', () => {
    const { snapshot, doc } = page('<button id="a">A</button><button id="b">B</button>');
    const refs = (s: string) => Object.fromEntries([...s.matchAll(/\[(\d+)\] button "(.)"/g)].map((m) => [m[2], Number(m[1])]));
    const first = refs(snapshot());
    doc.body.insertAdjacentHTML('afterbegin', '<button id="c">C</button>');
    const second = refs(snapshot());
    expect(second.A).toBe(first.A);
    expect(second.B).toBe(first.B);
    expect(second.C).not.toBe(first.C);
    expect(new Set(Object.values(second)).size).toBe(3);
  });

  it('cuts very long pages and says so', () => {
    const { call } = page(`<p>${'word '.repeat(5000)}</p>`);
    const s = call('snapshot', 1000) as string;
    expect(s).toContain('cut here');
    expect(s.length).toBeLessThan(1400);
  });
});

describe('the page agent: refs', () => {
  it('a ref for an element that left the page is refused with a hint to look again', () => {
    const { call, doc, snapshot } = page('<button id="a">A</button>');
    const ref = Number(/\[(\d+)\] button/.exec(snapshot())![1]);
    doc.getElementById('a')!.remove();
    expect(() => call('target', ref)).toThrow(/not on the page any more/);
    expect(() => call('target', 999)).toThrow(/not on the page any more/);
  });

  it('focus clears a text field so typing replaces it, and refuses what cannot take text', () => {
    const { call, doc, snapshot } = page('<input id="t" value="old"><button id="b">Go</button>');
    const s = snapshot();
    const t = Number(/\[(\d+)\] textbox/.exec(s)![1]);
    const b = Number(/\[(\d+)\] button/.exec(s)![1]);
    const input = doc.getElementById('t') as HTMLInputElement;
    call('focus', t);
    expect(doc.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(3);
    expect(() => call('focus', b)).toThrow(/not something you can type into/);
  });

  it('hasText looks for text on the page without minding case or spacing', () => {
    const { call } = page('<p>Order   placed</p>');
    expect(call('hasText', 'order PLACED')).toBe(true);
    expect(call('hasText', 'refund')).toBe(false);
  });
});
