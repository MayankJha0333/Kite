import { useEffect, useState } from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown, ArrowRight, Check } from 'lucide-react';
import { addRoute, deleteRoute, MATCH_LABELS, moveRoute, routeFor, updateRoute } from '@shared/routing';
import { siteKey } from '@shared/shields';
import type { RouteMatchType, RouteTarget } from '@shared/types';
import { act, setUi, toast, useKite } from '../store';
import { undoable } from '../commands';
import { bridge } from '../platform';
import { Sheet, Field, Segmented, Toggle, closePanel } from './Sheet';

function targetValue(t: RouteTarget) {
  return t.type === 'space' ? `space:${t.spaceId}` : t.type;
}

function parseTarget(v: string): RouteTarget {
  if (v.startsWith('space:')) return { type: 'space', spaceId: v.slice(6) };
  return v === 'little' ? { type: 'little' } : { type: 'active' };
}

export function RoutingPanel() {
  const routes = useKite((st) => st.s.routes);
  const spaces = useKite((st) => st.s.spaces);
  const fallback = useKite((st) => st.s.settings.externalLinksTarget);
  const s = useKite((st) => st.s);
  const [test, setTest] = useState('');
  // Opened from a Settings row: closing goes back to that row.
  const back = useKite((st) => st.ui.panelArg === 'from-settings');
  const toSettings = () => setUi({ panel: 'settings', panelArg: 'links' });
  // Rules whose site box was left empty or malformed when you moved away from it.
  const [bad, setBad] = useState<Set<string>>(new Set());
  const mark = (id: string, on: boolean) => setBad((b) => { const n = new Set(b); if (on) n.add(id); else n.delete(id); return n; });
  const [isDefault, setIsDefault] = useState<boolean | null>(null);
  useEffect(() => {
    void bridge.isDefaultBrowser().then(setIsDefault);
  }, []);

  const testResult = (() => {
    if (!test.trim()) return null;
    const url = /^[a-z]+:\/\//i.test(test) ? test : `https://${test}`;
    const { target, rule } = routeFor(s, url);
    const where = target.type === 'little' ? 'a little window' : target.type === 'active' ? 'the current Space' : (() => {
      const sp = spaces.find((x) => x.id === (target as { spaceId: string }).spaceId);
      return sp ? `${sp.icon} ${sp.name}` : 'the current Space';
    })();
    return { where, rule };
  })();

  return (
    <Sheet
      size="large"
      title="Link routing"
      subtitle="Choose where links from other apps, such as Mail, Slack or Notes, open in Kite."
      testId="routing-panel"
      onClose={back ? toSettings : undefined}
      footer={
        <>
          {isDefault === null ? (
            <span className="spacer" />
          ) : isDefault ? (
            <span className="field-inline">
              <Check size={14} aria-hidden="true" /> Kite is your default browser
            </span>
          ) : (
            <button
              className="btn"
              data-testid="make-default"
              onClick={async () => {
                const ok = await bridge.setDefaultBrowser();
                setIsDefault(ok);
                toast(ok ? 'Kite is now your default browser' : 'Your system wants to confirm the change. Look for its question, or open System Settings.');
              }}
            >
              Make default
            </button>
          )}
          <span className="spacer" />
          <button className="btn primary" onClick={back ? toSettings : closePanel}>Done</button>
        </>
      }
    >
      <Field label="Links that match no rule open in">
        <Segmented
          testId="route-fallback"
          label="Links that match no rule open in"
          value={fallback}
          onChange={(v) => act((d) => void (d.settings.externalLinksTarget = v))}
          options={[
            { value: 'little', label: 'A little window' },
            { value: 'active', label: 'The current Space' },
          ]}
        />
      </Field>

      <section className="list-group routes" data-testid="route-list">
        <header className="list-head">
          <h3 className="section-label">Rules</h3>
          <span className="muted">Checked top to bottom. The first match wins.</span>
        </header>
        {routes.length === 0 && (
          <div className="empty">
            <p>No rules yet. Add one to send, say, every spotify.com link to the Space you keep music in.</p>
          </div>
        )}
        {routes.map((r, i) => (
          <div key={r.id}>
          <div className="route-row" data-testid="route-row" data-enabled={r.enabled || undefined}>
            <select className="select" aria-label="How to match" value={r.matchType} data-testid="route-match" onChange={(e) => act((d) => updateRoute(d, r.id, { matchType: e.target.value as RouteMatchType }))}>
              {Object.entries(MATCH_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <input className="input" aria-label="What to match" placeholder={r.matchType === 'host' ? 'e.g. spotify.com' : r.matchType === 'contains' ? 'e.g. meet.google' : 'e.g. github.com/my-team'} value={r.value} data-testid="route-value" aria-invalid={bad.has(r.id) || undefined} aria-describedby={bad.has(r.id) ? `route-problem-${r.id}` : undefined} onBlur={() => mark(r.id, r.matchType === 'host' && !siteKey(r.value))} onChange={(e) => { mark(r.id, false); act((d) => updateRoute(d, r.id, { value: e.target.value })); }} />
            <ArrowRight size={14} className="route-arrow" aria-label="opens in" />
            <select className="select" aria-label="Where it opens" value={targetValue(r.target)} data-testid="route-target" onChange={(e) => act((d) => updateRoute(d, r.id, { target: parseTarget(e.target.value) }))}>
              {spaces.map((sp) => (
                <option key={sp.id} value={`space:${sp.id}`}>{sp.icon} {sp.name}</option>
              ))}
              <option value="little">Little window</option>
              <option value="active">Current Space</option>
            </select>
            <Toggle checked={r.enabled} onChange={(v) => act((d) => updateRoute(d, r.id, { enabled: v }))} label="Rule on" testId="route-enabled" />
            <span className="route-btns">
              <button className="icon-btn small" aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => act((d) => moveRoute(d, r.id, -1))}><ArrowUp size={14} /></button>
              <button className="icon-btn small" aria-label="Move down" title="Move down" disabled={i === routes.length - 1} onClick={() => act((d) => moveRoute(d, r.id, 1))}><ArrowDown size={14} /></button>
              <button className="icon-btn small" aria-label="Delete rule" title="Delete rule" data-testid="route-delete" onClick={() => undoable('Rule deleted', (d) => deleteRoute(d, r.id))}><Trash2 size={14} /></button>
            </span>
          </div>
          {bad.has(r.id) && <p className="field-error" id={`route-problem-${r.id}`} role="alert" data-testid="route-problem">Type a site, like spotify.com</p>}
          </div>
        ))}
        <div className="route-add">
          <button className="btn small" data-testid="route-add" onClick={() => act((d) => void addRoute(d))}>
            <Plus size={12} /> Add rule
          </button>
        </div>
      </section>

      <Field label="Try a link">
        <input className="input" placeholder="Paste a link to see where it would open" value={test} data-testid="route-test" onChange={(e) => setTest(e.target.value)} />
        {testResult && (
          <span className="route-result" role="status" data-testid="route-result">
            Opens in <b>{testResult.where}</b> {testResult.rule ? `(rule: ${MATCH_LABELS[testResult.rule.matchType].toLowerCase()} “${testResult.rule.value}”)` : '(no rule matched)'}
          </span>
        )}
      </Field>
    </Sheet>
  );
}
