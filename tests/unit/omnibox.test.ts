import { describe, expect, it } from 'vitest';
import { omniboxEvent, omniboxInput, omniboxParts, omniboxRows, omniboxSuggestions } from '@shared/omnibox';

const keywords = [{ id: 'fixture', keyword: 'fx' }];

describe('an extension’s keyword in the command bar', () => {
  it('takes over once the keyword is followed by a space', () => {
    expect(omniboxInput('fx', keywords)).toBeNull();
    expect(omniboxInput('fx ', keywords)).toEqual({ id: 'fixture', keyword: 'fx', text: '' });
    expect(omniboxInput('FX hello world', keywords)).toEqual({ id: 'fixture', keyword: 'fx', text: 'hello world' });
    expect(omniboxInput('fxx hello', keywords)).toBeNull();
    expect(omniboxInput(' fx hello', keywords)).toBeNull();
  });

  it('shows Chrome’s description markup as styled runs, and drops tags it does not know', () => {
    expect(omniboxParts('Find <match>cats</match> in <url>docs.example</url> <dim>(3)</dim>')).toEqual([
      { text: 'Find ' },
      { text: 'cats', style: 'match' },
      { text: ' in ' },
      { text: 'docs.example', style: 'url' },
      { text: ' ' },
      { text: '(3)', style: 'dim' },
    ]);
    expect(omniboxParts('<b>bold</b> &lt;tag&gt; &amp; <match>x</match>')).toEqual([{ text: 'bold <tag> & ' }, { text: 'x', style: 'match' }]);
  });

  it('runs the default row on the text as typed, then lists the extension’s own suggestions once each', () => {
    const rows = omniboxRows({ id: 'fixture', keyword: 'fx', text: 'a<b' }, { name: 'Fixture' }, {
      defaultDescription: 'Look up <match>%s</match>',
      suggestions: [
        { content: 'a<b', description: 'same as typed' },
        { content: 'one', description: 'One' },
        { content: 'one', description: 'One again' },
      ],
    });
    expect(rows.map((r) => r.kind === 'extension' && [r.title, r.content, r.typed])).toEqual([
      ['Look up <match>a&lt;b</match>', 'a<b', 'fx a<b'],
      ['One', 'one', 'fx one'],
    ]);
    const plain = omniboxRows({ id: 'fixture', keyword: 'fx', text: 'x & y' }, { name: 'Fixture' }, { defaultDescription: '', suggestions: [] });
    expect(omniboxParts(plain[0].title)).toEqual([{ text: 'x & y' }]);
  });

  it('keeps only well-formed suggestions and checks what the window sends', () => {
    expect(omniboxSuggestions([{ content: 'a', description: 'A' }, { content: 1 }, null, 'x'])).toEqual([{ content: 'a', description: 'A' }]);
    expect(omniboxSuggestions('nope')).toEqual([]);
    expect(omniboxEvent({ type: 'change', text: 'hi' })).toEqual({ type: 'change', text: 'hi' });
    expect(omniboxEvent({ type: 'enter', text: 'hi', disposition: 'newForegroundTab' })).toEqual({ type: 'enter', text: 'hi', disposition: 'newForegroundTab' });
    expect(omniboxEvent({ type: 'enter', text: 'hi', disposition: 'elsewhere' })).toBeNull();
    expect(omniboxEvent({ type: 'start', text: 5 })).toEqual({ type: 'start' });
    expect(omniboxEvent({ type: 'remove' })).toBeNull();
  });
});
