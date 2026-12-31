// The home page's widgets: clock, weather, note, to-do, calendar, focus timer.
// Each gets its saved data and a `set` that patches it (saved with everything else).

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSun, ListChecks, Pause, Play, Plus, RotateCcw, Snowflake, StickyNote, Sun, Timer, Wind, X, type LucideIcon } from 'lucide-react';
import type { Widget, WeatherReport, WidgetKind } from '@shared/home';
import { toF, updateWidget, weatherText } from '@shared/home';
import { bridge } from '../../platform';
import { undoable } from '../../commands';
import { useListMotion } from './useListMotion';
import { Rolling } from './Rolling';

export interface WidgetProps {
  widget: Widget;
  data: Record<string, unknown>;
  set(patch: Record<string, unknown>): void;
}

/** The small icon that stands for each kind of widget in Customize. */
export const WIDGET_ICON: Record<WidgetKind, LucideIcon> = { clock: Clock, weather: CloudSun, note: StickyNote, todo: ListChecks, calendar: CalendarDays, timer: Timer };

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const bool = (v: unknown, d = false) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

// ---- Clock ----------------------------------------------------------------------

/** The time (the greeting above already gives the date). Seconds and 24-hour time are chosen from the widget's menu. */
export function ClockWidget({ data, set }: WidgetProps) {
  const h24 = bool(data.h24, false);
  const seconds = bool(data.seconds, false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), seconds ? 1000 : 10_000);
    return () => clearInterval(t);
  }, [seconds]);
  const time = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: seconds ? '2-digit' : undefined, hour12: !h24 });
  return (
    <div className="wg-clock">
      <button className="wg-figure" title={h24 ? 'Show 12-hour time' : 'Show 24-hour time'} onClick={() => set({ h24: !h24 })} data-testid="wg-clock-time" aria-label={time}>
        <Rolling text={time} />
      </button>
    </div>
  );
}

// ---- Weather --------------------------------------------------------------------

const ICONS = { sun: Sun, 'cloud-sun': CloudSun, cloud: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, snow: Snowflake, storm: CloudLightning } as const;

export function WeatherWidget({ data, set, widget }: WidgetProps) {
  const place = str(data.place);
  const unit = str(data.unit, 'c') === 'f' ? 'f' : 'c';
  const [draft, setDraft] = useState('');
  const [report, setReport] = useState<WeatherReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const deg = (c: number) => `${unit === 'f' ? toF(c) : Math.round(c)}°`;

  useEffect(() => {
    if (!place) return;
    let live = true;
    const load = async () => {
      setBusy(true);
      const r = await bridge.weather(place).catch((e: Error) => ({ error: e.message }) as { error: string; value?: undefined });
      if (!live) return;
      setBusy(false);
      if (r.error || !r.value) {
        setError(r.error ?? 'No answer');
        return;
      }
      setError('');
      setReport(r.value);
    };
    void load();
    const t = setInterval(load, 30 * 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [place]);

  if (!place) {
    return (
      <form
        className="wg-weather-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) set({ place: draft.trim() });
        }}
      >
        <p className="muted">Which place? Only its name is sent, to open-meteo.com.</p>
        <span className="inline-form">
          <input className="input" autoFocus placeholder="City, e.g. Lisbon" aria-label="Place" value={draft} data-testid={`wg-weather-place-${widget.id}`} onChange={(e) => setDraft(e.target.value)} />
          <button className="btn" disabled={!draft.trim()}>Show</button>
        </span>
      </form>
    );
  }
  const wide = widget.size === 'wide' || widget.size === 'large';
  const cur = report ? weatherText(report.current.code) : null;
  const Icon = cur ? ICONS[cur.icon] : Cloud;
  return (
    <div className="wg-weather" data-testid="wg-weather">
      {error && !report && (
        <div className="wg-weather-err">
          <span className="muted">{error}</span>
          <button className="btn small" onClick={() => set({ place: '' })}>Change place</button>
        </div>
      )}
      {!report && !error && busy && <span className="muted">Getting the forecast…</span>}
      {report && (
        <>
          <div className="wg-weather-now">
            <Icon size={28} className="wg-weather-icon" aria-hidden="true" />
            <div className="wg-weather-main">
              <div className="wg-weather-top">
                <button className="wg-figure" title={unit === 'c' ? 'Show Fahrenheit' : 'Show Celsius'} onClick={() => set({ unit: unit === 'c' ? 'f' : 'c' })} aria-label={deg(report.current.temp)} data-testid="wg-weather-temp"><Rolling text={deg(report.current.temp)} /></button>
                <span className="wg-sub wg-weather-wind"><Wind size={12} aria-label="Wind" /> {unit === 'f' ? `${Math.round(report.current.wind * 0.621)} mph` : `${report.current.wind} km/h`}</span>
              </div>
              <div className="wg-sub">{cur!.label}</div>
              <button className="wg-weather-place" title="Change place" onClick={() => set({ place: '' })} data-testid="wg-weather-placename">{report.place}</button>
            </div>
          </div>
          {wide && (
            <div className="wg-weather-days">
              {report.daily.slice(1, 5).map((d) => {
                const t = weatherText(d.code);
                const DayIcon = ICONS[t.icon];
                return (
                  <div key={d.date} className="wg-weather-day" title={t.label}>
                    <span className="wg-weather-dow">{new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}</span>
                    <DayIcon size={16} aria-hidden="true" />
                    <span>{deg(d.max)} <span className="wg-weather-low">{deg(d.min)}</span></span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---- Note -----------------------------------------------------------------------

export function NoteWidget({ data, set, widget }: WidgetProps) {
  return <textarea className="wg-note" placeholder="Write a note" aria-label="Note" value={str(data.text)} data-testid={`wg-note-${widget.id}`} onChange={(e) => set({ text: e.target.value })} spellCheck />;
}

// ---- To-do ----------------------------------------------------------------------

interface Todo {
  id: string;
  text: string;
  done: boolean;
}

export function TodoWidget({ data, set, widget }: WidgetProps) {
  const items = useMemo(() => (Array.isArray(data.items) ? (data.items as Todo[]).filter((t) => t && typeof t.text === 'string') : []), [data.items]);
  const [draft, setDraft] = useState('');
  const save = (next: Todo[]) => set({ items: next });
  // Taking things away offers Undo (as everywhere else).
  const drop = (label: string, next: Todo[]) => undoable(label, (d) => updateWidget(d.home, widget.id, { items: next }));
  const left = items.filter((t) => !t.done).length;
  // The list fades at its foot only while there is more below it: a short list is never faded.
  const list = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  // A new to-do arrives, a removed one fades, and the rest close up.
  useListMotion(list, 'li', widget.id, true);
  const measure = () => {
    const el = list.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 1);
  };
  useLayoutEffect(() => {
    measure();
    const el = list.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [items]);
  return (
    <div className="wg-todo">
      <form
        className="wg-todo-add"
        onSubmit={(e) => {
          e.preventDefault();
          const t = draft.trim();
          if (!t) return;
          save([...items, { id: `${Date.now().toString(36)}${items.length}`, text: t, done: false }]);
          setDraft('');
        }}
      >
        <input className="input" placeholder="Add a to-do" aria-label="New to-do" value={draft} data-testid={`wg-todo-input-${widget.id}`} onChange={(e) => setDraft(e.target.value)} />
        <button className="icon-btn" aria-label="Add to-do" disabled={!draft.trim()}><Plus size={16} /></button>
      </form>
      <ul className="wg-todo-list" ref={list} data-more={more || undefined} onScroll={measure}>
        {items.map((t) => (
          <li key={t.id} data-key={t.id} data-done={t.done || undefined} data-testid="wg-todo-item">
            {/* The tick is a path of its own, so it can be drawn as it is made. */}
            <span className="wg-todo-check">
              <input type="checkbox" className="checkbox" checked={t.done} aria-label={t.done ? 'Mark not done' : 'Mark done'} onChange={() => save(items.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))} />
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 8.4 6.8 11 12 5.4" pathLength={1} />
              </svg>
            </span>
            <span className="wg-todo-text" title={t.text}>
              <span className="wg-todo-word">{t.text}</span>
            </span>
            <button className="icon-btn small wg-todo-x" aria-label={`Remove “${t.text}”`} onClick={() => drop('Removed a to-do', items.filter((x) => x.id !== t.id))}><X size={14} /></button>
          </li>
        ))}
      </ul>
      {items.length > 0 && (
        <div className="wg-todo-foot">
          <span className="muted"><Rolling text={`${left} left`} /></span>
          {items.some((t) => t.done) && <button className="btn small ghost" onClick={() => drop('Cleared done to-dos', items.filter((t) => !t.done))}>Clear done</button>}
        </div>
      )}
    </div>
  );
}

// ---- Calendar -------------------------------------------------------------------

export function CalendarWidget({ data, set }: WidgetProps) {
  const offset = Math.round(num(data.offset, 0));
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  // Weeks start where the locale says (Monday for most of the world).
  const startsMonday = !/^(en-US|en-CA|ja|zh|ko|he|ar)/.test(navigator.language);
  const lead = (first.getDay() - (startsMonday ? 1 : 0) + 7) % 7;
  const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, (startsMonday ? 1 : 0) + i).toLocaleDateString(undefined, { weekday: 'narrow' }));
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const isToday = (d: number) => offset === 0 && d === today.getDate();
  // Which way the month was turned, so the new one comes in from that side (none as it first appears).
  const [month, setMonth] = useState({ offset, from: undefined as 'next' | 'prev' | undefined });
  if (month.offset !== offset) setMonth({ offset, from: offset > month.offset ? 'next' : 'prev' });
  return (
    <div className="wg-cal" data-testid="wg-calendar">
      <div className="wg-cal-head">
        <button className="icon-btn small" aria-label="Previous month" onClick={() => set({ offset: offset - 1 })}><ChevronLeft size={14} /></button>
        <button className="wg-cal-month" title="Back to this month" onClick={() => set({ offset: 0 })}>{first.toLocaleDateString(undefined, { month: 'long', year: offset ? 'numeric' : undefined })}</button>
        <button className="icon-btn small" aria-label="Next month" onClick={() => set({ offset: offset + 1 })}><ChevronRight size={14} /></button>
      </div>
      <div className="wg-cal-grid" key={offset} data-from={month.from}>
        {names.map((n, i) => <span key={`n${i}`} className="wg-cal-dow">{n}</span>)}
        {cells.map((d, i) => (d === null ? <span key={`e${i}`} /> : <span key={d} className="wg-cal-day" data-today={isToday(d) || undefined}>{d}</span>))}
      </div>
    </div>
  );
}

// ---- Focus timer ----------------------------------------------------------------

export function TimerWidget({ data, set }: WidgetProps) {
  const minutes = Math.round(num(data.minutes, 25));
  // The countdown is saved with the widget (endAt while it runs, pausedLeft while paused), so it
  // keeps going while another page is open. watchHome (firstRun.ts) rings it when it ends.
  const endAt = typeof data.endAt === 'number' ? data.endAt : null;
  const pausedLeft = typeof data.pausedLeft === 'number' ? data.pausedLeft : null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (endAt === null) return;
    const t = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [endAt]);
  const running = endAt !== null;
  const left = running ? Math.max(0, Math.round((endAt - Date.now()) / 1000)) : (pausedLeft ?? minutes * 60);
  const start = () => set({ endAt: Date.now() + left * 1000, pausedLeft: null });
  const pause = () => set({ endAt: null, pausedLeft: left });
  const reset = () => set({ endAt: null, pausedLeft: null });
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');
  const total = minutes * 60;
  const idle = !running && pausedLeft === null;
  return (
    <div className="wg-timer" data-running={running || undefined} data-testid="wg-timer">
      <div className="wg-timer-top">
        <div className="wg-figure" role="timer">{mm}:{ss}</div>
        {running ? (
          <button className="icon-btn" onClick={pause} aria-label="Pause" title="Pause"><Pause size={16} /></button>
        ) : (
          <button className="icon-btn" onClick={start} aria-label={idle ? 'Start' : 'Resume'} title={idle ? 'Start' : 'Resume'} data-testid="wg-timer-start"><Play size={16} /></button>
        )}
        <button className="icon-btn" aria-label="Reset" title="Reset" disabled={idle} onClick={reset}><RotateCcw size={16} /></button>
      </div>
      {/* The string: how far through the countdown it is. */}
      <div className="wg-timer-track">
        <span className="thread" style={{ '--p': total ? 1 - left / total : 0 } as React.CSSProperties} />
      </div>
      {idle && (
        <div className="wg-timer-length">
          <div className="segmented fill" role="radiogroup" aria-label="Minutes">
            {[5, 15, 25, 50].map((m) => (
              <button key={m} type="button" role="radio" aria-checked={m === minutes} data-on={m === minutes || undefined} onClick={() => set({ minutes: m })}>
                {m}
              </button>
            ))}
          </div>
          <span className="muted" aria-hidden="true">min</span>
        </div>
      )}
    </div>
  );
}
