// The small "Download video" button Kite lays on a video while the pointer is on it (as a
// download manager's browser add-on does). The page script that draws it is in
// main/pagePreload.ts; what is decided here has no page in it, so it can be tested.

import { formatBytes, type HlsVariant, type MediaItem } from './downloads';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A video smaller than this is a preview, an avatar or an ad tile: no button. */
export const MIN_VIDEO_WIDTH = 240;
export const MIN_VIDEO_HEIGHT = 135;
/** The button's distance from the video's top right corner. */
export const BAR_INSET = 10;

/** Is this video worth a button, and is the pointer on it? */
export function videoWants(video: Box, pointer: { x: number; y: number }, viewport: { width: number; height: number }): boolean {
  if (video.width < MIN_VIDEO_WIDTH || video.height < MIN_VIDEO_HEIGHT) return false;
  // Part of it must be on screen.
  if (video.left >= viewport.width || video.top >= viewport.height || video.left + video.width <= 0 || video.top + video.height <= 0) return false;
  return pointer.x >= video.left && pointer.x <= video.left + video.width && pointer.y >= video.top && pointer.y <= video.top + video.height;
}

/** Of the videos under the pointer, the one to offer: the largest (a player's main video, not a preview over it). */
export function pickVideo<T extends { box: Box }>(videos: T[], pointer: { x: number; y: number }, viewport: { width: number; height: number }): T | null {
  let best: T | null = null;
  for (const v of videos) {
    if (!videoWants(v.box, pointer, viewport)) continue;
    if (!best || v.box.width * v.box.height > best.box.width * best.box.height) best = v;
  }
  return best;
}

/** Where the button goes: the video's top right corner, kept inside the window. */
export function barPlace(video: Box, bar: { width: number; height: number }, viewport: { width: number; height: number }): { left: number; top: number } {
  const left = Math.min(video.left + video.width, viewport.width) - bar.width - BAR_INSET;
  const top = Math.max(video.top, 0) + BAR_INSET;
  return { left: Math.max(BAR_INSET, Math.round(left)), top: Math.max(BAR_INSET, Math.min(Math.round(top), viewport.height - bar.height - BAR_INSET)) };
}

/**
 * What the button can hand to Downloads at once: the address of a plain video file. A video
 * the page assembles itself (blob:, as streaming sites do) or a stream's playlist has no file
 * to name, so Kite opens Downloads, which lists what the page has loaded.
 */
export function directVideoUrl(src: string): string {
  if (!/^https?:\/\//i.test(src) || src.length > 4096) return '';
  if (/\.(m3u8|mpd)(\?|#|$)/i.test(src)) return '';
  return src;
}

/** One line of the button's menu: something the page has that can be saved. */
export interface VideoChoice {
  url: string;
  /** A stream is put together from its pieces; a file is downloaded as it is. */
  hls: boolean;
  /** "MP4 file", "Stream". */
  label: string;
  /** "1080p", "12.4 MB" or ''. */
  detail: string;
}

/** The most lines the menu shows. */
export const MAX_CHOICES = 8;

const fileKind = (m: MediaItem): string => {
  const ext = /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(m.url)?.[1] ?? /\/([a-z0-9]+)/i.exec(m.mime)?.[1] ?? '';
  const name = ext.toLowerCase() === 'mpeg' ? 'MP3' : ext.toUpperCase();
  return name ? `${name} file` : m.kind === 'audio' ? 'Sound file' : 'Video file';
};

/**
 * What the menu offers, best first: the video under the pointer when it is a plain file, each
 * quality of every stream the page has loaded (highest first), then the page's other video
 * files, largest first. Sounds are left to the Downloads page.
 */
export function videoChoices(src: string, media: MediaItem[], variants: Record<string, HlsVariant[]>): VideoChoice[] {
  const out: VideoChoice[] = [];
  const seen = new Set<string>();
  const add = (c: VideoChoice) => {
    if (seen.has(c.url) || out.length >= MAX_CHOICES) return;
    seen.add(c.url);
    out.push(c);
  };
  const file = (m: MediaItem) => add({ url: m.url, hls: false, label: fileKind(m), detail: m.size ? formatBytes(m.size) : '' });
  const direct = directVideoUrl(src);
  if (direct) file(media.find((m) => m.url === direct) ?? { url: direct, kind: 'video', mime: '', size: 0, label: '' });
  for (const m of media) {
    if (m.kind !== 'stream') continue;
    const list = [...(variants[m.url] ?? [])].sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    if (!list.length) add({ url: m.url, hls: true, label: 'Stream', detail: '' });
    for (const v of list) add({ url: v.url, hls: true, label: 'MP4 file', detail: v.label });
  }
  for (const m of [...media].filter((x) => x.kind === 'video').sort((a, b) => b.size - a.size)) file(m);
  return out;
}
