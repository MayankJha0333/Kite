// Extensions in the sidebar, picked from the rail: every extension with its on/off switch.
// A click on one opens its pop-up; adding, removing and details stay on the full page.

import { useMemo, useState } from 'react';
import type { ExtensionInfo } from '@shared/extensions';
import { bridge } from '../../platform';
import { setUi } from '../../store';
import { showExtensionPopup, useExtensions } from '../../extensions';
import { ExtIcon } from '../ExtensionParts';
import { SearchField, Toggle } from '../Sheet';
import { OpenFullPage, SideEmpty, SideLabel, SideView } from './SideView';

function ExtRow({ x }: { x: ExtensionInfo }) {
  const opens = x.enabled && x.hasPopup;
  return (
    <div className="list-row sbv-ext" data-testid={`side-ext-${x.id}`} data-enabled={x.enabled || undefined}>
      <button
        className="list-row-main"
        title={opens ? `Open ${x.name}` : `${x.name}: manage in Extensions`}
        onClick={(e) => (opens ? showExtensionPopup(x, e.currentTarget) : setUi({ panel: 'extensions', panelArg: undefined }))}
      >
        <ExtIcon name={x.name} icon={x.icon} size="sm" />
        <span className="list-row-text">
          <span className="list-row-title">{x.name}</span>
          <span className="list-row-meta" title={x.error || undefined}>{x.error ? 'Couldn’t start' : !x.enabled ? 'Off' : x.version}</span>
        </span>
      </button>
      <span className="list-row-trailing">
        <Toggle checked={x.enabled} onChange={(v) => void bridge.extensionEnable(x.id, v)} testId={`side-ext-toggle-${x.id}`} label={`Turn ${x.name} on or off`} />
      </span>
    </div>
  );
}

export function ExtensionsView() {
  const loaded = useExtensions();
  const [q, setQ] = useState('');
  const { on, off } = useMemo(() => {
    const word = q.trim().toLowerCase();
    const shown = (loaded ?? []).filter((x) => !word || x.name.toLowerCase().includes(word)).sort((a, b) => a.name.localeCompare(b.name));
    return { on: shown.filter((x) => x.enabled), off: shown.filter((x) => !x.enabled) };
  }, [loaded, q]);
  const total = loaded?.length ?? 0;
  const enabled = loaded?.filter((x) => x.enabled).length ?? 0;
  const both = on.length > 0 && off.length > 0;
  return (
    <SideView
      title="Extensions"
      testId="side-extensions"
      tools={total > 0 && <SearchField placeholder="Search extensions" value={q} testId="side-ext-search" onChange={setQ} />}
      footer={
        <>
          <span className="sbv-count">{loaded ? `${enabled} on` : ''}</span>
          <OpenFullPage panel="extensions" label="Manage" testId="side-ext-open" />
        </>
      }
    >
      {loaded && total === 0 && <SideEmpty testId="side-ext-empty">No extensions yet. Add one from the Chrome Web Store.</SideEmpty>}
      {loaded && total > 0 && on.length + off.length === 0 && <SideEmpty testId="side-ext-nomatch">No extension matches “{q.trim()}”.</SideEmpty>}
      {both && <SideLabel aside={on.length}>On</SideLabel>}
      {on.map((x) => <ExtRow key={x.id} x={x} />)}
      {both && <SideLabel aside={off.length}>Off</SideLabel>}
      {off.map((x) => <ExtRow key={x.id} x={x} />)}
    </SideView>
  );
}
