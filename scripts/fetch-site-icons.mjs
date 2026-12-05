// Fetches the icons Kite ships for the most popular sites. Run by hand, never at build or start-up:
//   node scripts/fetch-site-icons.mjs [--list scripts/site-icons.txt] [--out src/renderer/assets/site-icons] [--manifest src/shared/siteIconManifest.ts|none]
//
// For each host in the list it finds the icon the way Kite does at run time (src/main/siteIcons.ts:
// the home page's declared icon, else /favicon.ico), falls back to the site's Apple touch icon
// when that is tiny or missing, downloads it, and normalises it to a 64x64 PNG with macOS `sips`
// (it reads ICO, PNG, GIF, JPEG, WebP and SVG; an SVG is drawn, never kept, so nothing in it runs).
// Blank, placeholder and unreadable icons are reported and left out: replace that host in the list.
// It then writes the manifest, the one place that knows which sites have an icon and how each sits
// on the window (see src/shared/iconTone.ts). Only the listed sites are contacted, with a generic user agent.

import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const LIST = resolve(arg('list', 'scripts/site-icons.txt'));
const OUT = resolve(arg('out', 'src/renderer/assets/site-icons'));
const MANIFEST = arg('manifest', 'src/shared/siteIconManifest.ts');
const SIZE = 64;
const MAX_BYTES = 2_000_000;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// Kite's own lookup and tone rule, bundled so the script uses the very code the app runs.
const bundled = await build({
  stdin: {
    contents: "export { findSiteIcon } from './src/main/siteIcons.ts'; export { toneOfPixels } from './src/shared/iconTone.ts';",
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'error',
});
const { findSiteIcon, toneOfPixels } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

// One host per line, optionally followed by the icon's address for a site that blocks automated
// requests to its home page (the icon then comes from the site's own icon host).
const entries = readFileSync(LIST, 'utf8')
  .split('\n')
  .map((l) => l.replace(/^\s*#.*/, '').trim().split(/\s+/))
  .filter(([h]) => h);
const hosts = [...new Set(entries.map(([h]) => h.toLowerCase()))];
const given = new Map(entries.filter(([, u]) => u).map(([h, u]) => [h.toLowerCase(), u]));
const work = mkdtempSync(join(tmpdir(), 'kite-icons-'));

// ---- network ---------------------------------------------------------------------------------

const iconFetch = (url, _kind, signal) => fetch(url, { signal, redirect: 'follow', headers: { 'user-agent': UA, accept: '*/*' } });

async function download(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await iconFetch(url, 'image', ctl.signal);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length <= MAX_BYTES ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const extOf = (b) => {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.readUInt32BE(0) === 0x00000100) return 'ico';
  if (b.subarray(0, 3).toString() === 'GIF') return 'gif';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'webp';
  if (/<svg[\s>]/i.test(b.subarray(0, 2000).toString('utf8'))) return 'svg';
  return null; // HTML error pages and the like
};

// ---- PNG -------------------------------------------------------------------------------------

/** RGBA pixels of an 8-bit, non-interlaced PNG (what sips writes). */
function decodePng(buf) {
  let pos = 8;
  let w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const name = buf.subarray(pos + 4, pos + 8).toString();
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') [w, h, depth, type, interlace] = [data.readUInt32BE(0), data.readUInt32BE(4), data[8], data[9], data[12]];
    else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') trns = data;
    else if (name === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  if (depth !== 8 || interlace !== 0) throw new Error(`unsupported PNG (depth ${depth}, interlace ${interlace})`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const rows = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? rows[y * stride + x - channels] : 0;
      const b = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? rows[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      rows[y * stride + x] = (v + pred) & 255;
    }
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const s = i * channels;
    let px;
    if (type === 6) px = [rows[s], rows[s + 1], rows[s + 2], rows[s + 3]];
    else if (type === 2) px = [rows[s], rows[s + 1], rows[s + 2], 255];
    else if (type === 0) px = [rows[s], rows[s], rows[s], 255];
    else if (type === 4) px = [rows[s], rows[s], rows[s], rows[s + 1]];
    else px = [palette[rows[s] * 3], palette[rows[s] * 3 + 1], palette[rows[s] * 3 + 2], trns && rows[s] < trns.length ? trns[rows[s]] : 255];
    rgba.set(px, i * 4);
  }
  return { w, h, rgba };
}

function encodePng(w, h, rgba) {
  const chunk = (name, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(name, 4);
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Centre a smaller or non-square image on a transparent SIZE x SIZE canvas. */
function square(img) {
  if (img.w === SIZE && img.h === SIZE) return img;
  const rgba = Buffer.alloc(SIZE * SIZE * 4);
  const ox = Math.floor((SIZE - img.w) / 2), oy = Math.floor((SIZE - img.h) / 2);
  for (let y = 0; y < img.h; y++) img.rgba.copy(rgba, ((y + oy) * SIZE + ox) * 4, y * img.w * 4, (y + 1) * img.w * 4);
  return { w: SIZE, h: SIZE, rgba };
}

/** The 16x16 box-averaged copy iconTone was tuned on (the app measures icons at that size). */
function at16(img) {
  const k = SIZE / 16;
  const out = new Uint8ClampedArray(16 * 16 * 4);
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const sum = [0, 0, 0, 0];
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++) {
          const p = ((y * k + j) * SIZE + x * k + i) * 4;
          const a = img.rgba[p + 3];
          sum[0] += img.rgba[p] * a; sum[1] += img.rgba[p + 1] * a; sum[2] += img.rgba[p + 2] * a; sum[3] += a;
        }
      const o = (y * 16 + x) * 4;
      if (sum[3]) out.set([sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], sum[3] / (k * k)], o);
    }
  return out;
}

/** Why an icon is not worth shipping, or null. */
function blank(img) {
  let drawn = 0, n = 0, sum = 0, sq = 0;
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] < 40) continue;
    drawn++;
    const lum = 0.2126 * img.rgba[i] + 0.7152 * img.rgba[i + 1] + 0.0722 * img.rgba[i + 2];
    n++; sum += lum; sq += lum * lum;
  }
  if (drawn < SIZE * SIZE * 0.04) return 'almost nothing drawn';
  const sd = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
  return sd < 3 && drawn > SIZE * SIZE * 0.9 ? 'one flat colour' : null;
}

// ---- one host --------------------------------------------------------------------------------

function sips(args) {
  return execFileSync('/usr/bin/sips', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
}

/** Convert a downloaded file to a 64x64 RGBA image, with the width it was drawn at. */
function normalise(buf, host, tag) {
  const ext = extOf(buf);
  if (!ext) return null;
  const src = join(work, `${host}.${tag}.${ext}`);
  const dst = join(work, `${host}.${tag}.png`);
  writeFileSync(src, buf);
  try {
    // A vector is drawn at the target size, so it is never a "tiny" source.
    const srcWidth = ext === 'svg' ? SIZE : Number(sips(['-g', 'pixelWidth', src]).match(/pixelWidth: (\d+)/)?.[1] ?? 0);
    sips(['-s', 'format', 'png', '--resampleHeightWidthMax', String(SIZE), src, '--out', dst]);
    return { ...square(decodePng(readFileSync(dst))), srcWidth };
  } catch {
    return null;
  }
}

async function fromUrl(url, host, tag) {
  const buf = await download(url);
  if (!buf) return { why: `could not download ${url}` };
  const img = normalise(buf, host, tag);
  if (!img) return { why: `not a readable image: ${url}` };
  const why = blank(img);
  return why ? { why: `${why}: ${url}` } : { img, url };
}

async function iconFor(host) {
  const origin = `https://${host}`;
  const found = given.get(host) ?? (await findSiteIcon(origin, iconFetch).catch(() => null));
  const tries = [];
  if (found) tries.push(await fromUrl(found, host, 'a'));
  // A tiny icon (a 16px .ico) looks soft at 64px: a site's touch icon is a better source.
  if (!tries[0]?.img || tries[0].img.srcWidth < 32) tries.push(await fromUrl(`${origin}/apple-touch-icon.png`, host, 'b'));
  if (!tries.some((t) => t.img)) tries.push(await fromUrl(`${origin}/favicon.ico`, host, 'c'));
  const good = tries.filter((t) => t.img).sort((a, b) => b.img.srcWidth - a.img.srcWidth)[0];
  return good ?? { why: tries.map((t) => t.why).join('; ') || 'no icon found' };
}

// ---- run -------------------------------------------------------------------------------------

mkdirSync(OUT, { recursive: true });
const results = new Map();
let next = 0;
await Promise.all(
  Array.from({ length: 12 }, async () => {
    while (next < hosts.length) {
      const host = hosts[next++];
      const r = await iconFor(host).catch((e) => ({ why: String(e) }));
      results.set(host, r);
      process.stderr.write(r.img ? '.' : 'x');
    }
  }),
);
process.stderr.write('\n');

const keep = [];
const failed = [];
for (const host of hosts) {
  const r = results.get(host);
  if (r.img) {
    writeFileSync(join(OUT, `${host}.png`), encodePng(SIZE, SIZE, r.img.rgba));
    keep.push({ host, tone: toneOfPixels(at16(r.img)), url: r.url, srcWidth: r.img.srcWidth });
  } else failed.push({ host, why: r.why });
}
// A list edit that drops a host drops its file.
for (const f of readdirSync(OUT)) if (f.endsWith('.png') && !keep.some((k) => `${k.host}.png` === f)) rmSync(join(OUT, f));

const bytes = keep.reduce((n, k) => n + readFileSync(join(OUT, `${k.host}.png`)).length, 0);
const byHash = new Map();
for (const k of keep) {
  const h = createHash('sha1').update(readFileSync(join(OUT, `${k.host}.png`))).digest('hex');
  byHash.set(h, [...(byHash.get(h) ?? []), k.host]);
}

if (MANIFEST !== 'none') {
  const sorted = [...keep].sort((a, b) => a.host.localeCompare(b.host));
  writeFileSync(
    resolve(MANIFEST),
    `// Generated by scripts/fetch-site-icons.mjs from scripts/site-icons.txt. Do not edit by hand:\n// edit the list and run the script again.\n//\n// Every site Kite ships an icon for, and how its icon sits on the window (see iconTone.ts).\n// The icon itself is src/renderer/assets/site-icons/<host>.png.\n\nimport type { IconTone } from './iconTone';\n\nexport const SITE_ICONS = {\n${sorted.map((k) => `  '${k.host}': ${k.tone === null ? 'null' : `'${k.tone}'`},`).join('\n')}\n} as const satisfies Record<string, IconTone>;\n\nexport type SiteIconHost = keyof typeof SITE_ICONS;\n`,
  );
}

console.log(`${keep.length} icons, ${bytes} bytes (${(bytes / 1024).toFixed(0)} KiB), ${keep.filter((k) => k.tone).length} on a plate`);
for (const f of failed) console.log(`FAILED ${f.host}: ${f.why}`);
for (const [, hs] of byHash) if (hs.length > 1) console.log(`SAME ICON ${hs.join(' ')}`);
for (const k of keep) if (k.srcWidth < 32) console.log(`SMALL SOURCE ${k.host}: ${k.srcWidth}px from ${k.url}`);
rmSync(work, { recursive: true, force: true });
