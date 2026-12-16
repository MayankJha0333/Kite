import { describe, expect, it } from 'vitest';
import { appSwitchTargets, MEDIA_TRACKER_SCRIPT, PIP_ENTER_SCRIPT, pipMediaScript, pipPopped, planOnSwitch } from '@shared/pip';

const on = { autoPip: true, autoPipOnAppSwitch: true };

describe('auto picture-in-picture', () => {
  it('switching away from a playing tab pops its video out', () => {
    expect(planOnSwitch(['a'], ['b'], { a: true }, [], on)).toEqual({ enter: 'a', exit: [] });
  });

  it('nothing happens for tabs that are not playing', () => {
    expect(planOnSwitch(['a'], ['b'], { a: false }, [], on)).toEqual({ enter: null, exit: [] });
  });

  it('coming back to the tab brings the video back', () => {
    expect(planOnSwitch(['b'], ['a'], { a: true }, ['a'], on)).toEqual({ enter: null, exit: ['a'] });
  });

  it('a playing pane that stays visible (split view) does not pop out', () => {
    expect(planOnSwitch(['a', 'b'], ['a', 'c'], { a: true, b: false }, [], on).enter).toBeNull();
  });

  it('only one video pops out; the focused pane wins', () => {
    expect(planOnSwitch(['a', 'b'], ['c'], { a: true, b: true }, [], on, 'b').enter).toBe('b');
    expect(planOnSwitch(['a', 'b'], ['c'], { a: true, b: true }, [], on, 'z').enter).toBe('a');
  });

  it('can be turned off', () => {
    const off = { autoPip: false, autoPipOnAppSwitch: true };
    expect(planOnSwitch(['a'], ['b'], { a: true }, [], off).enter).toBeNull();
    expect(planOnSwitch(['b'], ['a'], { a: true }, ['a'], off).exit).toEqual(['a']); // still returns videos
    expect(appSwitchTargets(['a'], off, 'a')).toEqual([]);
    expect(appSwitchTargets(['a'], { autoPip: true, autoPipOnAppSwitch: false }, 'a')).toEqual([]);
  });

  it('switching to another app tries the visible pages, focused pane first', () => {
    expect(appSwitchTargets(['a', 'b', 'c'], on, 'b')).toEqual(['b', 'a', 'c']);
    expect(appSwitchTargets(['a'], on, null)).toEqual(['a']);
    expect(appSwitchTargets(['a'], on, 'gone')).toEqual(['a']);
    expect(appSwitchTargets([], on, null)).toEqual([]);
  });
});

/** Runs the in-page pop-out script against a pretend page. */
const lastWindow: Record<string, unknown> = {};
function runEnter(doc: Record<string, unknown>) {
  for (const k of Object.keys(lastWindow)) delete lastWindow[k];
  return new Function('window', 'document', `return ${PIP_ENTER_SCRIPT}`)(lastWindow, doc) as Promise<string>;
}
const video = (o: Record<string, unknown> = {}) => ({
  paused: false, ended: false, readyState: 4, videoWidth: 1280, clientWidth: 800, clientHeight: 450,
  muted: false, volume: 1, disablePictureInPicture: false, requestPictureInPicture: async () => undefined, ...o,
});
const page = (vids: unknown[], o: Record<string, unknown> = {}) => ({
  pictureInPictureEnabled: true, pictureInPictureElement: null, querySelectorAll: () => vids, ...o,
});

describe('pop-out script inside the page', () => {
  it('pops out the largest playing video and says ok', async () => {
    let popped = '';
    const small = video({ clientWidth: 300, clientHeight: 170, requestPictureInPicture: async () => void (popped = 'small') });
    const big = video({ requestPictureInPicture: async () => void (popped = 'big') });
    expect(await runEnter(page([small, big]))).toBe('ok');
    expect(popped).toBe('big');
    expect(lastWindow.__kitePipVideo).toBe(big); // remembered for the floating controls and mini player
  });

  it('pops out a video whose site turned picture-in-picture off', async () => {
    const v = video({ disablePictureInPicture: true });
    v.requestPictureInPicture = async () => {
      if (v.disablePictureInPicture) throw Object.assign(new Error('disabled'), { name: 'InvalidStateError' });
    };
    expect(await runEnter(page([v]))).toBe('ok');
    expect(v.disablePictureInPicture).toBe(false);
  });

  it('a playing video that is still loading (buffering) can pop out', async () => {
    expect(await runEnter(page([video({ readyState: 1 })]))).toBe('ok');
    expect(await runEnter(page([video({ readyState: 0 })]))).toMatch(/^skipped/);
  });

  it('explains why nothing popped out', async () => {
    expect(await runEnter(page([], { pictureInPictureEnabled: false }))).toBe('off');
    expect(await runEnter(page([], { pictureInPictureElement: {} }))).toBe('already');
    expect(await runEnter(page([]))).toBe('none');
    expect(await runEnter(page([video({ paused: true })]))).toMatch(/^skipped paused/);
    // A small muted autoplay clip (an ad) is left alone.
    expect(await runEnter(page([video({ muted: true, clientWidth: 200 })]))).toMatch(/^skipped playing.*muted/);
    const refused = video({ requestPictureInPicture: async () => Promise.reject(Object.assign(new Error('needs a click'), { name: 'NotAllowedError' })) });
    expect(await runEnter(page([refused]))).toBe('error NotAllowedError: needs a click');
  });

  it('a video the system paused a moment ago (you were switching away) pops out and keeps playing', async () => {
    let played = false;
    const v = video({ paused: true, muted: true, __kitePlayedAt: Date.now() - 300, play: async () => void (played = true) });
    expect(await runEnter(page([v]))).toBe('ok (resumed)');
    expect(played).toBe(true);
  });

  it('a video that stopped a split second before the switch pops out, even after a click (swiping right after pressing play)', async () => {
    const v = video({ paused: true, __kitePlayedAt: Date.now() - 300, __kiteUserPause: true, __kitePausedAt: Date.now() - 200, play: async () => undefined });
    expect(await runEnter(page([v]))).toBe('ok (resumed)');
  });

  it('a video you paused yourself, or one stopped long ago, stays put', async () => {
    expect(await runEnter(page([video({ paused: true, __kitePlayedAt: Date.now() - 300, __kiteUserPause: true })]))).toMatch(/^skipped paused-by-you/);
    expect(await runEnter(page([video({ paused: true, __kitePlayedAt: Date.now() - 60_000 })]))).toMatch(/^skipped paused/);
  });

  it('a playing video wins over one that just stopped', async () => {
    let which = '';
    const stopped = video({ paused: true, __kitePlayedAt: Date.now(), clientWidth: 1200, requestPictureInPicture: async () => void (which = 'stopped') });
    const playing = video({ requestPictureInPicture: async () => void (which = 'playing') });
    expect(await runEnter(page([stopped, playing]))).toBe('ok');
    expect(which).toBe('playing');
  });

  it('only ok and already count as popped out', () => {
    expect(pipPopped('ok (resumed)')).toBe(true);
    expect(pipPopped('okay')).toBe(false);
    expect(pipPopped('ok')).toBe(true);
    expect(pipPopped('already')).toBe(true);
    for (const s of ['none', 'off', 'skipped x', 'error y', true, undefined]) expect(pipPopped(s)).toBe(false);
  });
});

describe('seeking from the floating controls', () => {
  /** Runs a command's script on a page of `hostname` with a 100-second video at 40 seconds. */
  async function run(hostname: string, cmd: Parameters<typeof pipMediaScript>[0]) {
    const writes: number[] = [];
    const playerSeeks: number[] = [];
    const v = { duration: 100, play: async () => undefined, get currentTime() { return 40; }, set currentTime(t: number) { writes.push(t); } };
    const videoPlayer = {
      getAllPlayerSessionIds: () => ['motion-billboard-1', 'watch-2'],
      getVideoPlayerBySessionId: (id: string) => ({ seek: (ms: number) => void (id === 'watch-2' && playerSeeks.push(ms)) }),
    };
    const win = { netflix: { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer }) } } } } };
    await new Function('window', 'document', 'location', `return ${pipMediaScript(cmd)}`)(win, { pictureInPictureElement: v }, { hostname });
    return { writes, playerSeeks };
  }

  it('sets the video’s time on an ordinary site', async () => {
    expect(await run('www.youtube.com', { cmd: 'seek', t: 70 })).toEqual({ writes: [70], playerSeeks: [] });
    expect(await run('notnetflix.com', { cmd: 'skip', by: 15 })).toEqual({ writes: [55], playerSeeks: [] });
  });

  it('never touches the video’s time on Netflix (error M7375): its player does the jump, in milliseconds', async () => {
    expect(await run('www.netflix.com', { cmd: 'seek', t: 70 })).toEqual({ writes: [], playerSeeks: [70_000] });
    expect(await run('www.netflix.com', { cmd: 'seek', t: 500 })).toEqual({ writes: [], playerSeeks: [100_000] });
    expect(await run('www.netflix.com', { cmd: 'skip', by: -15 })).toEqual({ writes: [], playerSeeks: [25_000] });
    expect(await run('www.netflix.com', { cmd: 'replay' })).toEqual({ writes: [], playerSeeks: [0] });
  });
});

describe('media tracker inside the page', () => {
  function fakePage() {
    const handlers: Record<string, (e: { target: unknown }) => void> = {};
    const doc = { visibilityState: 'visible', hasFocus: () => true, addEventListener: (t: string, f: (e: { target: unknown }) => void) => (handlers[t] = f) };
    const win = { addEventListener: (t: string, f: (e: { target: unknown }) => void) => (handlers[t] = f) } as Record<string, unknown>;
    new Function('window', 'document', MEDIA_TRACKER_SCRIPT)(win, doc);
    new Function('window', 'document', MEDIA_TRACKER_SCRIPT)(win, doc); // safe to run twice
    const v: Record<string, unknown> = { paused: false, play() {} };
    const fire = (t: string) => handlers[t]({ target: v });
    return { doc, v, fire };
  }

  it('remembers when a video last played', () => {
    const { v, fire } = fakePage();
    fire('timeupdate');
    expect(Date.now() - (v.__kitePlayedAt as number)).toBeLessThan(1000);
  });

  it('a pause right after you click or press a key is yours', () => {
    for (const t of ['pointerdown', 'keydown']) {
      const p = fakePage();
      p.fire(t);
      p.v.paused = true;
      p.fire('pause');
      expect(p.v.__kiteUserPause).toBe(true);
    }
  });

  it('a pause with no click or key just before is the system’s — even with Kite in front (swiping desktops)', () => {
    const p = fakePage();
    p.v.paused = true;
    p.fire('pause');
    expect(p.v.__kiteUserPause).toBe(false);
    expect(Date.now() - (p.v.__kitePausedAt as number)).toBeLessThan(1000); // when it stopped
    p.fire('play');
    expect(p.v.__kiteUserPause).toBe(false);
  });

  it('a click while the page is hidden does not count', () => {
    const p = fakePage();
    p.fire('pointerdown');
    p.doc.visibilityState = 'hidden';
    p.v.paused = true;
    p.fire('pause');
    expect(p.v.__kiteUserPause).toBe(false);
  });
});
