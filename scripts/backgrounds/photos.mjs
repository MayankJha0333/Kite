// Kite's photographic theme pictures, downloaded from Unsplash (free under the Unsplash
// License: use in an app is allowed, credit is kind but not required; we credit below and
// in src/shared/backdrops.ts). Each is cropped by Unsplash's image service to 2560×1600
// for the window and 400×250 for the thumbnail, the sizes make.mjs renders its scenes at.
//
//   node scripts/backgrounds/photos.mjs           → src/renderer/assets/backgrounds/<id>.jpg (+ -thumb.jpg)
//   node scripts/backgrounds/photos.mjs ocean     → just one
//
// The catalogue (names, tone, the two theme colours) lives in src/shared/backdrops.ts;
// the ids here must match it.

import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../src/renderer/assets/backgrounds');

export const PHOTOS = {
  dunes: { photo: '1488197047962-b48492212cda', by: 'Keith Hardy', page: 'https://unsplash.com/photos/PP8Escz15d8' },
  meadow: { photo: '1787707268357-865bbd03aea9', by: 'T Y', page: 'https://unsplash.com/photos/fJbYlg4NGFw' },
  forest: { photo: '1418065460487-3e41a6c84dc5', by: 'Jay Mantri', page: 'https://unsplash.com/photos/TFyi0QOx08c' },
  aurora: { photo: '1504858700536-882c978a3464', by: 'Jonatan Pie', page: 'https://unsplash.com/photos/e2MnKlEFcTg' },
  ocean: { photo: '1530053969600-caed2596d242', by: 'Cristian Palmer', page: 'https://unsplash.com/photos/XexawgzYOBc' },
};

const SIZES = [
  ['', 2560, 1600, 78],
  ['-thumb', 400, 250, 72],
];

const only = process.argv.slice(2);
for (const id of only.length ? only : Object.keys(PHOTOS)) {
  const p = PHOTOS[id];
  if (!p) throw new Error(`No photo called ${id}`);
  for (const [suffix, w, h, q] of SIZES) {
    const url = `https://images.unsplash.com/photo-${p.photo}?w=${w}&h=${h}&fit=crop&crop=entropy&fm=jpg&q=${q}`;
    const res = await fetch(url);
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/jpeg')) throw new Error(`${id}: ${res.status} ${url}`);
    writeFileSync(join(OUT, `${id}${suffix}.jpg`), Buffer.from(await res.arrayBuffer()));
  }
  console.log(`✓ ${id} (${p.by})`);
}
