// Kite's floating video controls, laid out the way Arc's floating video is: a top bar
// with Back to Tab on the left, the site in the middle, and Minimize and Close on the
// right; a bare play/pause with 15-second skips whose arrows turn when pressed in the
// middle; and a slim scrubber along the bottom with the time riding above the knob and
// a speaker button. Small videos drop the skips, the total time and the buttons' words
// (Arc's size classes).
// Drag the video to move it; drag an edge or corner to resize it.
// Mini: a compact card in the corner (the video keeps playing in its tab) with a
// snapshot of the video, play/pause, Show video, Close and a slim slider.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowUpLeft, Maximize2, Minus, Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX, X } from 'lucide-react';
import { formatTime } from '@shared/pip';
import { RESIZE_EDGES, type PipFrameState, type ResizeEdge } from '@shared/pipFrame';
import { bridge } from './platform';

/** Seconds the skip buttons and the arrow keys jump. */
const SKIP_SECONDS = 15;
const HIDE_AFTER_MS = 2200;
/** Below this width (or height) the controls switch to their compact layout. */
const COMPACT = { width: 340, height: 190 } as const;
const EMPTY: PipFrameState = { mode: 'full', t: 0, d: 0, paused: false, title: '', host: '' };

export function PipFrameApp() {
  const [st, setSt] = useState<PipFrameState>(EMPTY);
  const [awake, setAwake] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  // Keyboard focus inside the frame keeps its controls on screen, so Tab never lands on one you can't see.
  const [focusWithin, setFocusWithin] = useState(false);
  const sleepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = useRef(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<'regular' | 'compact'>('regular');

  // Size class follows the window as you resize the video.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => setSize(el.clientWidth < COMPACT.width || el.clientHeight < COMPACT.height ? 'compact' : 'regular');
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [st.mode]);

  useEffect(() => {
    document.documentElement.classList.add('pip-frame-doc');
    return bridge.onPipFrameState((v) => setSt(v));
  }, []);

  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    bridge.pipFrameDrag('end');
  };
  const beginDrag = (e: React.PointerEvent<HTMLElement>, edge?: ResizeEdge) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = true;
    bridge.pipFrameDrag('start', edge);
  };

  // Controls show while the mouse moves over the video, and fade after a moment.
  const wake = () => {
    setAwake(true);
    if (sleepTimer.current) clearTimeout(sleepTimer.current);
    sleepTimer.current = setTimeout(() => setAwake(false), HIDE_AFTER_MS);
  };

  const media = (cmd: Parameters<typeof bridge.pipFrameMedia>[0]) => {
    bridge.pipFrameMedia(cmd);
    if (cmd.cmd === 'toggle') setSt((s) => ({ ...s, paused: !s.paused }));
    if (cmd.cmd === 'skip') setSt((s) => ({ ...s, t: Math.max(0, Math.min(s.d || Infinity, s.t + cmd.by)) }));
    if (cmd.cmd === 'seek') setSt((s) => ({ ...s, t: cmd.t }));
    if (cmd.cmd === 'mute') setSt((s) => ({ ...s, muted: !s.muted }));
  };

  // Kite's own Reduce Motion, speed and feel settings, which this window has no way to read itself.
  const motion = st.reduceMotion ? 'reduced' : 'full';
  const speed = { '--speed': String(st.motionScale ?? 1 / (st.motionSpeed || 1)) } as CSSProperties;
  const time = scrub ?? st.t;
  const shown = awake || st.paused || scrub !== null || focusWithin;
  const playLabel = st.paused ? 'Play' : 'Pause';
  const PlayIcon = st.paused ? Play : Pause;
  const muteLabel = st.muted ? 'Unmute' : 'Mute';

  if (st.mode === 'mini') {
    const pct = st.d > 0 ? Math.min(100, (time / st.d) * 100) : 0;
    return (
      <div className="pipm-wrap" data-testid="pip-frame" data-mode="mini" data-motion={motion} style={speed}>
        <div className="pipm" data-scrubbing={scrub !== null || undefined}>
          <div className="pipm-thumb" aria-hidden="true">
            {st.thumb ? <img src={st.thumb} alt="" draggable={false} /> : <div className="pipm-thumb-blank" />}
            {!st.paused && (
              <span className="pipm-eq">
                <i />
                <i />
                <i />
              </span>
            )}
          </div>
          <div className="pipm-text">
            <div className="pipm-title" title={st.title}>
              {st.title || st.host || 'Video'}
            </div>
            <div className="pipm-sub">
              <span data-testid="pip-time">{formatTime(time)}</span>
              {st.d > 0 && <span className="pipm-dim"> / {formatTime(st.d)}</span>}
              {st.host && <span className="pipm-dim"> · {st.host}</span>}
            </div>
          </div>
          <div className="pipm-actions">
            <button className="pipm-play" data-testid="pip-play" aria-label={playLabel} title={playLabel} onClick={() => media({ cmd: 'toggle' })}>
              <PlayIcon size={14} fill="currentColor" strokeWidth={0} />
            </button>
            <button className="pipm-btn" data-testid="pip-frame-show" aria-label="Show video" title="Show video" onClick={() => bridge.pipFrameAction('show')}>
              <Maximize2 size={14} />
            </button>
            <button className="pipm-btn" data-testid="pip-frame-close" aria-label="Close" title="Close" onClick={() => bridge.pipFrameAction('close')}>
              <X size={15} />
            </button>
          </div>
          {st.d > 0 && (
            <div className="pipm-progress">
              <Seek t={time} d={st.d} pct={pct} onScrub={setScrub} onSeek={(t) => media({ cmd: 'seek', t })} />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={frameRef}
      className="pipd"
      data-testid="pip-frame"
      data-mode="full"
      data-motion={motion}
      style={speed}
      data-size={size}
      data-shown={shown || undefined}
      data-rounded={st.rounded || undefined}
      tabIndex={-1}
      onMouseMove={wake}
      onMouseLeave={() => setAwake(false)}
      onFocus={(e) => setFocusWithin(e.target.matches(':focus-visible'))}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFocusWithin(false)}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (e.metaKey || e.ctrlKey || e.altKey || target.closest('input')) return;
        if (e.key === ' ' && !target.closest('button')) {
          e.preventDefault();
          media({ cmd: 'toggle' });
        } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && st.d > 0) {
          e.preventDefault();
          media({ cmd: 'skip', by: e.key === 'ArrowLeft' ? -SKIP_SECONDS : SKIP_SECONDS });
        }
      }}
      onPointerDown={(e) => {
        // Drag anywhere that isn't a control: move the video.
        if ((e.target as HTMLElement).closest('button, input, .pipd-edge')) return;
        beginDrag(e);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      <div className="pipd-ring" />

      {/* Top bar: Back to Tab on the left, the site in the middle, Minimize and Close on the right. */}
      <div className="pipd-top">
        <button className="pipd-chip" data-testid="pip-frame-back" aria-label="Back to Tab" title="Back to Tab" onClick={() => bridge.pipFrameAction('back')}>
          <ArrowUpLeft size={14} strokeWidth={2.4} />
          <span className="pipd-chip-label">Back to Tab</span>
        </button>
        {st.host && (
          <span className="pipd-host" data-testid="pip-host">
            {st.host}
          </span>
        )}
        <div className="pipd-top-end">
          <button className="pipd-chip" data-testid="pip-frame-minimize" aria-label="Minimize to mini player" title="Minimize to mini player" onClick={() => bridge.pipFrameAction('minimize')}>
            <Minus size={14} strokeWidth={2.4} />
            <span className="pipd-chip-label">Minimize</span>
          </button>
          <button className="pipd-chip" data-testid="pip-frame-close" aria-label="Close" title="Close" onClick={() => bridge.pipFrameAction('close')}>
            <X size={14} strokeWidth={2.4} />
            <span className="pipd-chip-label">Close</span>
          </button>
        </div>
      </div>

      <div className="pipd-center">
        {st.d > 0 && (
          <SkipButton by={-SKIP_SECONDS} testId="pip-skip-back" label={`Back ${SKIP_SECONDS} seconds`} onSkip={() => media({ cmd: 'skip', by: -SKIP_SECONDS })} />
        )}
        <button className="pipd-play" data-testid="pip-play" aria-label={playLabel} title={playLabel} onClick={() => media({ cmd: 'toggle' })}>
          <svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
            {st.paused ? (
              <path d="M20 9 L20 55 L54 32 Z" stroke="currentColor" strokeWidth="8" strokeLinejoin="round" />
            ) : (
              <>
                <rect x="13" y="0" width="11" height="64" rx="5.5" />
                <rect x="40" y="0" width="11" height="64" rx="5.5" />
              </>
            )}
          </svg>
        </button>
        {st.d > 0 && (
          <SkipButton by={SKIP_SECONDS} testId="pip-skip-fwd" label={`Forward ${SKIP_SECONDS} seconds`} onSkip={() => media({ cmd: 'skip', by: SKIP_SECONDS })} />
        )}
      </div>

      <div className="pipd-bottom">
        {st.d > 0 ? (
          <Seek t={time} d={st.d} pct={Math.min(100, (time / st.d) * 100)} scrubbing={scrub !== null} label onScrub={setScrub} onSeek={(t) => media({ cmd: 'seek', t })} />
        ) : (
          <span className="pipd-live">Live</span>
        )}
        <button className="pipd-mute" data-testid="pip-mute" aria-label={muteLabel} title={muteLabel} aria-pressed={!!st.muted} onClick={() => media({ cmd: 'mute' })}>
          {st.muted ? <VolumeX size={15} strokeWidth={2.2} /> : <Volume2 size={15} strokeWidth={2.2} />}
        </button>
      </div>

      {/* Drag an edge or corner to resize (Chromium's own window doesn't take the mouse). */}
      {RESIZE_EDGES.map((edge) => (
        <div key={edge} className="pipd-edge" data-edge={edge} data-testid={`pip-edge-${edge}`} onPointerDown={(e) => beginDrag(e, edge)} />
      ))}
    </div>
  );
}

/** Skip back or forward: the arrow turns a little each time you press it. */
function SkipButton({ by, testId, label, onSkip }: { by: number; testId: string; label: string; onSkip: () => void }) {
  const [turns, setTurns] = useState(0);
  return (
    <button
      className="pipd-skip"
      data-testid={testId}
      aria-label={label}
      title={label}
      onClick={() => {
        setTurns((n) => n + 1);
        onSkip();
      }}
    >
      <span className="pipd-skip-arrow" key={turns} data-spin={turns > 0 ? (by < 0 ? 'back' : 'fwd') : undefined}>
        {by < 0 ? <RotateCcw strokeWidth={2.25} /> : <RotateCw strokeWidth={2.25} />}
      </span>
      <span className="pipd-skip-n">{Math.abs(by)}</span>
    </button>
  );
}

/** The slider: drag (or click) to jump to any moment — e.g. back to where you were. */
function Seek({ t, d, pct, scrubbing, label, onScrub, onSeek }: { t: number; d: number; pct: number; scrubbing?: boolean; label?: boolean; onScrub: (t: number | null) => void; onSeek: (t: number) => void }) {
  const lastSent = useRef(0);
  const dragging = useRef(false);
  const end = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    onSeek(Number(e.currentTarget.value));
    onScrub(null);
  };
  const at = Math.max(0, Math.min(100, pct));
  return (
    <div className="pipd-seek" data-scrubbing={scrubbing || undefined}>
      <div className="pipd-track">
        <div className="pipd-fill" style={{ width: `${Math.max(0, pct)}%` }} />
      </div>
      {/* Full mode: the time (and total) rides above the knob while you hover or drag. */}
      {label && (
        <span className="pipd-scrub-label" style={{ left: `${at}%`, translate: `-${at}% 0` }}>
          <span data-testid="pip-time">{formatTime(t)}</span>
          <span className="pipd-total"> / {formatTime(d)}</span>
        </span>
      )}
      <input
        type="range"
        min={0}
        max={Math.max(1, Math.floor(d))}
        step={1}
        value={Math.floor(t)}
        aria-label="Video position"
        aria-valuetext={`${formatTime(t)} of ${formatTime(d)}`}
        data-testid="pip-seek"
        onPointerDown={(e) => {
          e.stopPropagation();
          dragging.current = true;
        }}
        onChange={(e) => {
          const v = Number(e.target.value);
          onScrub(v);
          // While dragging, move the video along (a few times a second); keyboard changes apply at once.
          const now = Date.now();
          if (!dragging.current || now - lastSent.current > 120) {
            lastSent.current = now;
            onSeek(v);
          }
          if (!dragging.current) onScrub(null);
        }}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </div>
  );
}
