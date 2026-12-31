// A figure whose digits roll: when one changes, the old slides up and out of its line as the
// new one comes in under it. Only the digits that changed move. The old digit is drawn by CSS
// from data-old, so the text in the page is always just the new figure.

import { useState } from 'react';

export function Rolling({ text }: { text: string }) {
  const [shown, setShown] = useState({ now: text, was: text });
  if (shown.now !== text) setShown({ now: text, was: shown.now });
  // Compared from the right, so 9:59 → 10:00 keeps each place with its own.
  const shift = shown.was.length - shown.now.length;
  return (
    <>
      {[...shown.now].map((c, i) => {
        const old = shown.was[i + shift];
        const rolls = old !== c && /\d/.test(c);
        return (
          <span key={`${shown.now.length - i}${c}`} className="roll">
            <span className="roll-in" data-old={rolls ? (old ?? '') : undefined}>
              {c}
            </span>
          </span>
        );
      })}
    </>
  );
}
