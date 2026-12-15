// Downloads in the sidebar, picked from the rail: what is coming in and what has arrived, with
// the same rows as the full page. Pasting a link and "On this page" stay on the full page.

import { useEffect } from 'react';
import { ListX } from 'lucide-react';
import { bridge } from '../../platform';
import { setUi, useKite } from '../../store';
import { Row, run } from '../Downloads';
import { OpenFullPage, SideEmpty, SideView } from './SideView';

export function DownloadsView() {
  const list = useKite((st) => st.ui.downloads);
  // A file can be moved or deleted while Kite is open: look again on opening and when the window is back in front.
  useEffect(() => {
    const look = () => void bridge.downloads().then((downloads) => setUi({ downloads }));
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, []);
  const coming = list.filter((d) => d.state === 'progressing' || d.state === 'paused').length;
  const done = list.length > coming;
  return (
    <SideView
      title="Downloads"
      testId="side-downloads"
      actions={
        done && (
          <button className="icon-btn small" aria-label="Clear finished" title="Clear finished (keeps the files)" data-testid="side-downloads-clear" onClick={() => void run('clear')}>
            <ListX size={14} />
          </button>
        )
      }
      footer={
        <>
          <span className="sbv-count">{coming ? `${coming} coming in` : `${list.length.toLocaleString()} ${list.length === 1 ? 'file' : 'files'}`}</span>
          <OpenFullPage panel="downloads" testId="side-downloads-open" />
        </>
      }
    >
      {list.length === 0 ? (
        <SideEmpty testId="side-downloads-empty">Files you download are listed here. Nothing yet.</SideEmpty>
      ) : (
        <div className="dl-list">{list.map((d) => <Row key={d.id} d={d} />)}</div>
      )}
    </SideView>
  );
}
