import { describe, expect, it } from 'vitest';
import { BAR_INSET, MAX_CHOICES, barPlace, directVideoUrl, pickVideo, videoChoices, videoWants } from '@shared/videoBar';
import type { MediaItem } from '@shared/downloads';

const vp = { width: 1280, height: 800 };
const big = { left: 100, top: 100, width: 800, height: 450 };

describe('the Download button on a video', () => {
  it('shows only while the pointer is on a video large enough to be the thing you are watching', () => {
    expect(videoWants(big, { x: 500, y: 300 }, vp)).toBe(true);
    expect(videoWants(big, { x: 50, y: 300 }, vp)).toBe(false);
    // A preview tile or an avatar loop.
    expect(videoWants({ left: 0, top: 0, width: 200, height: 112 }, { x: 10, y: 10 }, vp)).toBe(false);
    // Scrolled out of the window.
    expect(videoWants({ ...big, top: 900 }, { x: 500, y: 950 }, vp)).toBe(false);
  });

  it('offers the largest video under the pointer', () => {
    const preview = { id: 'preview', box: { left: 600, top: 300, width: 260, height: 150 } };
    const main = { id: 'main', box: big };
    expect(pickVideo([preview, main], { x: 650, y: 350 }, vp)?.id).toBe('main');
    expect(pickVideo([preview, main], { x: 10, y: 10 }, vp)).toBeNull();
  });

  it('sits in the top right corner of the video and stays inside the window', () => {
    const bar = { width: 150, height: 32 };
    expect(barPlace(big, bar, vp)).toEqual({ left: 900 - 150 - BAR_INSET, top: 100 + BAR_INSET });
    // A video wider than the window, scrolled partly off the top.
    expect(barPlace({ left: -100, top: -200, width: 1600, height: 900 }, bar, vp)).toEqual({ left: 1280 - 150 - BAR_INSET, top: BAR_INSET });
  });

  it('hands over only the address of a plain video file', () => {
    expect(directVideoUrl('https://cdn.example.com/a/clip.mp4?x=1')).toBe('https://cdn.example.com/a/clip.mp4?x=1');
    expect(directVideoUrl('blob:https://video.example.com/1234')).toBe('');
    expect(directVideoUrl('https://cdn.example.com/live/master.m3u8')).toBe('');
    expect(directVideoUrl('https://cdn.example.com/live/manifest.mpd?t=1')).toBe('');
    expect(directVideoUrl('')).toBe('');
  });
});

describe('the menu under the Download button', () => {
  const mp4: MediaItem = { url: 'https://cdn.example.com/a/clip.mp4', kind: 'video', mime: 'video/mp4', size: 13_000_000, label: 'clip.mp4' };
  const small: MediaItem = { url: 'https://cdn.example.com/a/teaser.webm', kind: 'video', mime: 'video/webm', size: 2_000_000, label: 'teaser.webm' };
  const stream: MediaItem = { url: 'https://cdn.example.com/live/master.m3u8', kind: 'stream', mime: 'application/x-mpegurl', size: 0, label: 'master.m3u8' };
  const sound: MediaItem = { url: 'https://cdn.example.com/a/song.mp3', kind: 'audio', mime: 'audio/mpeg', size: 4_000_000, label: 'song.mp3' };

  it('offers the video under the pointer first, with its kind and size', () => {
    const list = videoChoices(mp4.url, [small, mp4, sound], {});
    expect(list.map((c) => [c.label, c.detail, c.hls])).toEqual([['MP4 file', '12 MB', false], ['WEBM file', '1.9 MB', false]]);
    expect(list[0].url).toBe(mp4.url);
  });

  it('lists each quality of a stream, highest first', () => {
    const variants = { [stream.url]: [{ url: 'https://cdn.example.com/live/360.m3u8', label: '360p', height: 360, bandwidth: 800_000 }, { url: 'https://cdn.example.com/live/1080.m3u8', label: '1080p', height: 1080, bandwidth: 5_000_000 }] };
    const list = videoChoices('blob:https://video.example.com/1', [stream], variants);
    expect(list.map((c) => c.detail)).toEqual(['1080p', '360p']);
    expect(list.every((c) => c.hls)).toBe(true);
  });

  it('offers a stream whose qualities could not be read as one line, and nothing where the page has nothing', () => {
    expect(videoChoices('', [stream], {})).toEqual([{ url: stream.url, hls: true, label: 'Stream', detail: '' }]);
    expect(videoChoices('blob:https://video.example.com/1', [sound], {})).toEqual([]);
  });

  it('never lists a file twice and stops at a screenful', () => {
    expect(videoChoices(mp4.url, [mp4, mp4], {})).toHaveLength(1);
    const many = Array.from({ length: 30 }, (_, i) => ({ ...mp4, url: `https://cdn.example.com/a/${i}.mp4` }));
    expect(videoChoices('', many, {})).toHaveLength(MAX_CHOICES);
  });
});
