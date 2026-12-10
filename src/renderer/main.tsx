import { createRoot } from 'react-dom/client';
import { Component, type ReactNode } from 'react';
// Kite's text is San Francisco on a Mac. Everywhere else it is Figtree, bundled in the three
// weights the design uses (regular, medium, semibold); see FONT in theme.ts.
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/500.css';
import '@fontsource/figtree/600.css';
import './styles/app.css';
import { App } from './App';
import { LittleApp } from './LittleApp';
import { PipFrameApp } from './PipFrameApp';
import { bridge, mode } from './platform';
import { activeSpace } from '@shared/tree';
import { BACKDROP_MEAN, encodeShell } from '@shared/shellColor';
import type { SpaceTheme } from '@shared/types';
import { imageUrl } from './images';
import { flushSave, useKite } from './store';
import { installSpringTokens, themeVars } from './theme';

installSpringTokens();

/** The average colour of a picture (a 16 by 16 sample, which is steadier than letting the browser shrink it to one pixel), or null if it cannot be read. */
function pictureColour(url: string): Promise<string | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => {
      try {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 16;
        const cx = cv.getContext('2d');
        if (!cx) return done(null);
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(img, 0, 0, 16, 16);
        const px = cx.getImageData(0, 0, 16, 16).data;
        const sum = [0, 0, 0];
        for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += px[i + c];
        done(`#${sum.map((n) => Math.round(n / 256).toString(16).padStart(2, '0')).join('')}`);
      } catch {
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = url;
  });
}

/** The Space's picture's average colour: a built-in one is looked up, an upload is measured. */
const pictureMean = (theme: SpaceTheme): Promise<string | null> => (theme.photo ? imageUrl(theme.photo.id).then((url) => url && pictureColour(url)) : Promise.resolve((theme.backdrop && BACKDROP_MEAN[theme.backdrop]) || null));

/**
 * Remember the active Space's frame colour, so the next launch paints it before React
 * (index.html) and the window opens on it (main.ts), not on a pale flash. Both appearances are
 * kept (a Space set to Auto opens in whichever the Mac is in then), and a picture Space keeps the
 * picture's average, so the picture arrives over its own colour and not over a pale frame.
 */
function keepShell() {
  let last = '';
  const means = new Map<string, string>();
  const apply = () => {
    const st = useKite.getState();
    if (!st.ui.ready) return;
    const theme = activeSpace(st.s).theme;
    const light = themeVars(theme, st.s.settings, false)['--chrome-mid'];
    const dark = themeVars(theme, st.s.settings, true)['--chrome-mid'];
    const picture = theme.photo ? `photo:${theme.photo.id}` : theme.backdrop ? `backdrop:${theme.backdrop}` : '';
    const key = `${light}|${dark}|${picture}`;
    if (key === last) return;
    last = key;
    const frame = window.matchMedia('(prefers-color-scheme: dark)').matches ? dark : light;
    let paint = document.getElementById('kite-shell-paint');
    if (!paint) {
      paint = document.createElement('style');
      paint.id = 'kite-shell-paint';
      document.head.appendChild(paint);
    }
    paint.textContent = `html,body,#root{background:${frame} !important}`;
    const save = (image?: string) => {
      const saved = encodeShell(image ? { light, dark, image } : { light, dark });
      try {
        localStorage.setItem('kite-shell', saved);
      } catch {
        /* storage unavailable: the next launch opens on the default frame */
      }
      bridge.setWindowShell(saved);
    };
    save(means.get(picture));
    if (picture && !means.has(picture)) {
      void pictureMean(theme)
        .then((mean) => {
          if (!mean) return;
          means.set(picture, mean);
          if (last === key) save(mean);
        })
        .catch(() => undefined);
    }
  };
  useKite.subscribe(apply);
  apply();
}
if (mode === 'main') keepShell();

/**
 * The last line of defence: if Kite's own UI throws, show what happened and a way
 * back instead of a blank window. Tabs are already saved to disk; Reload restores them.
 */
class AppGuard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: { componentStack?: string }) {
    console.error('Kite UI failed:', error, info.componentStack);
    try {
      bridge.debugLog(`ui error: ${error.message}\n${error.stack ?? ''}\n${info.componentStack ?? ''}`.slice(0, 2000));
      flushSave(true);
    } catch {
      /* best effort */
    }
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="app-crash" role="alert" data-testid="app-crash">
        <div className="app-crash-card">
          <h1>Kite hit a problem</h1>
          <p>Something in Kite’s window stopped working. Your tabs, notes and settings are saved on disk.</p>
          <pre className="app-crash-detail">{error.message}</pre>
          <div className="inline-form">
            <button className="btn primary" onClick={() => location.reload()}>Reload Kite</button>
            <button className="btn" onClick={() => this.setState({ error: null })}>Try to continue</button>
          </div>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(<AppGuard>{mode === 'little' ? <LittleApp /> : mode === 'pip' ? <PipFrameApp /> : <App />}</AppGuard>);
