// The sidebar's Boosts view (picked from the rail): the Boosts for the site you are on
// first, then the rest. Switch one on or off, open it in the editor, or boost this site.

import { Plus, Wand2 } from 'lucide-react';
import { updateBoost } from '@shared/boosts';
import * as ops from '@shared/ops';
import type { Boost } from '@shared/types';
import { hostMatches, hostOf } from '@shared/url';
import { act, setUi, useKite } from '../../store';
import { actions } from '../../commands';
import { now } from '../../platform';
import { Toggle } from '../Sheet';
import { OpenFullPage, SideEmpty, SideLabel, SideView } from './SideView';

/** What a Boost changes, in a few words (the same line the Boosts list shows). */
const changes = (b: Boost) => [b.zaps.length && `${b.zaps.length} hidden`, b.css.trim() && 'CSS', b.font && 'font', b.js.trim() && 'script'].filter(Boolean).join(' · ') || 'nothing changed yet';

function Row({ b }: { b: Boost }) {
  return (
    <div className="list-row" data-testid="side-boost-row" data-domain={b.domain}>
      <button className="list-row-main" title={`Edit the Boost for ${b.domain}`} data-testid="side-boost-edit" onClick={() => setUi({ panel: 'boost', panelArg: b.id })}>
        <Wand2 size={16} />
        <span className="list-row-text">
          <span className="list-row-title">{b.name}</span>
          <span className="list-row-meta">{b.domain} · {changes(b)}</span>
        </span>
      </button>
      <span className="list-row-trailing">
        <Toggle checked={b.enabled} onChange={(v) => act((d) => updateBoost(d, b.id, { enabled: v }, now()))} testId={`side-boost-toggle-${b.id}`} label={`${b.name} on`} />
      </span>
    </div>
  );
}

export function BoostsView() {
  const boosts = useKite((st) => st.s.boosts);
  // The site of the page that is open; '' on the start page, a note, or nothing.
  const host = useKite((st) => {
    const tab = ops.activeTab(st.s);
    return tab ? hostOf(tab.url) : '';
  });
  const here = host ? boosts.filter((b) => hostMatches(host, b.domain)) : [];
  const rest = boosts.filter((b) => !here.includes(b));
  const labels = here.length > 0 && rest.length > 0;

  return (
    <SideView
      title="Boosts"
      testId="side-boosts"
      actions={
        // With no page open there is no site to boost: the same command would only open the list.
        <button className="icon-btn small" aria-label="New Boost for this site" title={host ? `Boost ${host}` : 'Open a page to boost its site'} data-testid="side-boosts-new" disabled={!host} onClick={() => actions.boostEditor()}>
          <Plus size={14} />
        </button>
      }
      footer={
        <>
          {boosts.length > 0 && <span className="sbv-count" data-testid="side-boosts-count">{boosts.length.toLocaleString()} {boosts.length === 1 ? 'Boost' : 'Boosts'}</span>}
          <OpenFullPage panel="boosts" label="All Boosts" testId="side-boosts-open" />
        </>
      }
    >
      {boosts.length === 0 && <SideEmpty testId="side-boosts-empty">Boosts restyle the sites you use. Nothing yet.</SideEmpty>}
      {labels && <SideLabel aside={here.length}>On this site</SideLabel>}
      {here.map((b) => <Row key={b.id} b={b} />)}
      {labels && <SideLabel aside={rest.length}>Other sites</SideLabel>}
      {rest.map((b) => <Row key={b.id} b={b} />)}
    </SideView>
  );
}
