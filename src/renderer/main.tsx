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
import { shellHex } from '@shared/shellColor';
import { flushSave, useKite } from './store';
import { installSpringTokens, themeVars } from './theme';

installSpringTokens();

/**
 * Remember the active Space's frame colour, so the next launch paints it before React
 * (index.html) and the window opens on it (main.ts), not on a pale flash.
 */
function keepShell() {
  let last = '';
  const apply = () => {
    const st = useKite.getState();
    if (!st.ui.ready) return;
    const frame = themeVars(activeSpace(st.s).theme, st.s.settings, window.matchMedia('(prefers-color-scheme: dark)').matches)['--chrome-mid'];
    if (frame === last) return;
    last = frame;
    let paint = document.getElementById('kite-shell-paint');
    if (!paint) {
      paint = document.createElement('style');
      paint.id = 'kite-shell-paint';
      document.head.appendChild(paint);
    }
    paint.textContent = `html,body,#root{background:${frame} !important}`;
    try {
      localStorage.setItem('kite-shell', frame);
    } catch {
      /* storage unavailable: the next launch opens on the default frame */
    }
    const hex = shellHex(frame);
    if (hex) bridge.setWindowShell(hex);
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
