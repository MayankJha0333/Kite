import { isLibrary } from './components/Sheet';
import { useMemo } from 'react';
import { activeSpace } from '@shared/tree';
import { ARC_FLOAT_INSET, ARC_TRAFFIC_LIGHTS } from '@shared/arcLayout';
import { useKite, setUi } from './store';
import { useBoot } from './boot';
import { themeVars, resolveDark } from './theme';
import { Sidebar } from './components/Sidebar';
import { Stage } from './components/Stage';
import { CommandBar } from './components/CommandBar';
import { ContextMenuHost } from './components/ContextMenu';
import { Toasts } from './components/Toasts';
import { Panels } from './components/Panels';
import { ZapHint } from './components/Boosts';
import { bridge, desktopChrome, isMac } from './platform';
import { useEffect, useState } from 'react';
import type { AuthRequest } from '@shared/ipc';
import { AuthPrompt } from './components/AuthPrompt';
import { useSystemDark } from './systemDark';
import { pruneImages, useImageUrl } from './images';
import { playsIntro } from './motion';

export { useSystemDark };

export function App() {
  useBoot();
  const ready = useKite((st) => st.ui.ready);
  if (!ready) return <div className="boot" />;
  return <Shell />;
}

function Shell() {
  const settings = useKite((st) => st.s.settings);
  const theme = useKite((st) => activeSpace(st.s).theme);
  const spaceId = useKite((st) => st.s.activeSpaceId);
  const sidebarPeek = useKite((st) => st.ui.sidebarPeek);
  const systemDark = useSystemDark();
  const photoUrl = useImageUrl(theme.photo?.id);
  const vars = useMemo(() => themeVars(theme, settings, systemDark, { photoUrl }), [theme, settings, systemDark, photoUrl]);
  // Once at start: delete stored pictures no Space uses any more.
  useEffect(() => {
    const t = window.setTimeout(() => void pruneImages(useKite.getState().s.spaces.map((sp) => sp.theme.photo?.id).filter((x): x is string => !!x)), 4000);
    return () => window.clearTimeout(t);
  }, []);
  const dark = resolveDark(theme, systemDark);
  const collapsed = settings.sidebarCollapsed;
  const fullscreen = useKite((st) => st.ui.fullscreen);
  const onSettings = useKite((st) => st.ui.panel === 'settings' || st.ui.panel === 'shortcuts');
  const onLibrary = useKite((st) => isLibrary(st.ui.panel));
  const customizing = useKite((st) => st.ui.panel === 'customize');
  useEffect(() => bridge.onWindowState((v) => setUi({ fullscreen: v.fullscreen })), []);
  // The window's entrance, once: the mark comes off when the page card (the last to move) has landed.
  const [intro, setIntro] = useState(playsIntro);
  // Sites that ask for a name and password: one sheet at a time, the oldest request first.
  const [signIns, setSignIns] = useState<AuthRequest[]>([]);
  useEffect(() => {
    const offAsk = bridge.onAuthRequest((r) => setSignIns((q) => [...q, r]));
    const offGone = bridge.onAuthClosed((id) => setSignIns((q) => q.filter((r) => r.id !== id)));
    return () => {
      offAsk();
      offGone();
    };
  }, []);
  // macOS: the window's close/minimise/zoom buttons live in the sidebar's top corner,
  // wherever the sidebar is, and hide with it. No empty band is kept above the page.
  useEffect(() => {
    if (!desktopChrome || !isMac) return;
    const place = () => {
      const peek = collapsed && sidebarPeek;
      const inset = peek ? ARC_FLOAT_INSET : 0;
      const x = settings.sidebarSide === 'left' ? inset + ARC_TRAFFIC_LIGHTS.x : window.innerWidth - inset - settings.sidebarWidth + 14;
      // Full screen: macOS shows the buttons itself when you move to the top edge, like
      // every other app, so they are left on and nothing in Kite is reserved for them.
      if (fullscreen) return bridge.setWindowButtons({ visible: true, x: 16, y: 16 });
      bridge.setWindowButtons({ visible: !collapsed || peek, x, y: inset + ARC_TRAFFIC_LIGHTS.y });
    };
    place();
    if (settings.sidebarSide !== 'right') return;
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [collapsed, sidebarPeek, fullscreen, settings.sidebarSide, settings.sidebarWidth]);

  return (
    <div
      className="app"
      style={vars as React.CSSProperties}
      data-testid="app"
      data-theme={dark ? 'dark' : 'light'}
      data-look={(theme.arc && theme.gradient && dark && 'kite') || undefined}
      data-side={settings.sidebarSide}
      data-density={settings.density}
      data-style={settings.uiStyle}
      data-collapsed={collapsed || undefined}
      data-sidebar-peek={(collapsed && sidebarPeek) || undefined}
      data-motion={settings.reduceMotion ? 'reduced' : 'full'}
      data-electron={desktopChrome || undefined}
      data-fullscreen={fullscreen || undefined}
      data-mac={isMac || undefined}
      data-space={spaceId}
      data-page={onSettings ? 'settings' : onLibrary ? 'library' : undefined}
      data-customizing={customizing || undefined}
      data-backdrop={theme.photo && photoUrl ? 'photo' : theme.backdrop}
      data-intro={intro || undefined}
      onAnimationEnd={intro ? (e) => e.animationName === 'intro-card' && setIntro(false) : undefined}
    >
      <div className="grain" aria-hidden="true" />
      <Sidebar />
      {collapsed && <EdgeHotzone side={settings.sidebarSide} />}
      {collapsed && sidebarPeek && <div className="sidebar-peek-catcher" onMouseEnter={() => !document.body.classList.contains('resizing') && setUi({ sidebarPeek: false })} />}
      <Stage />
      <CommandBar />
      <Panels />
      {signIns[0] && (
        <AuthPrompt
          key={signIns[0].id}
          request={signIns[0]}
          onAnswer={(a) => {
            bridge.answerAuth(signIns[0].id, a);
            setSignIns((q) => q.slice(1));
          }}
        />
      )}
      <ZapHint />
      <ContextMenuHost />
      <Toasts />
    </div>
  );
}

/**
 * Brings the hidden sidebar out when you move the pointer to its side of the window.
 *
 * Two ways in, because a normal flick to the side is fast:
 * - the pointer moving inside the thin strip along the edge, and
 * - the pointer leaving the window through that side (when the window doesn't touch
 *   the screen edge, the pointer flies past the strip without ever landing in it).
 * It never reacts to the pointer merely resting there when the sidebar hides.
 * In the desktop app the strip is "no-drag" (see app.css): the margin around the page
 * moves the window, and macOS sends no mouse events to the app there.
 */
/** Where the pointer last was (updated after React's handlers, so they can compare against it). */
const lastPointer = { x: -1, y: -1 };
if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', (e) => {
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
  });
}

function EdgeHotzone({ side }: { side: 'left' | 'right' }) {
  useEffect(() => {
    const open = () => !useKite.getState().ui.sidebarPeek && setUi({ sidebarPeek: true });
    const out = (e: MouseEvent) => {
      if (e.relatedTarget) return; // still inside the window
      const h = window.innerHeight;
      if (e.clientY <= 4 || e.clientY >= h - 4) return; // left through the top or bottom
      const nearSide = side === 'left' ? e.clientX <= 24 : e.clientX >= window.innerWidth - 24;
      if (nearSide) open();
    };
    document.addEventListener('mouseout', out);
    return () => document.removeEventListener('mouseout', out);
  }, [side]);
  return (
    <div
      className="edge-hotzone"
      data-testid="edge-hotzone"
      onPointerMove={(e) => {
        // Chromium re-sends the pointer's position when layout changes under a resting
        // pointer (for instance the moment the sidebar hides): that is not a move.
        if (e.clientX === lastPointer.x && e.clientY === lastPointer.y) return;
        if (!useKite.getState().ui.sidebarPeek) setUi({ sidebarPeek: true });
      }}
    />
  );
}
