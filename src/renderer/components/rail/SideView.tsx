// One view of the sidebar, picked from the rail (History, Downloads, Archive, Extensions,
// Notes, Boosts): the way back to your tabs, a title with its actions, tools that stay in view (search), a list that
// scrolls by itself, and a footer for the count and the way to the full page.

import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { setUi, type Panel } from '../../store';
import { DownloadStatus } from './downloadStatus';

export function SideView({ title, actions, tools, footer, children, testId }: { title: string; /** Icon buttons at the right of the title. */ actions?: ReactNode; tools?: ReactNode; footer?: ReactNode; children: ReactNode; testId: string }) {
  return (
    <section className="sbv" aria-label={title} data-testid={testId}>
      <header className="sbv-head">
        <button className="icon-btn small sbv-back" aria-label="Back to tabs" title="Back to tabs" data-testid="side-back" onClick={() => setUi({ sidebarView: 'tabs' })}>
          <ChevronLeft size={16} />
        </button>
        <h2 className="sbv-title">{title}</h2>
        {actions && <div className="sbv-actions">{actions}</div>}
      </header>
      {tools && <div className="sbv-tools">{tools}</div>}
      <div className="sbv-scroll">{children}</div>
      {footer ? (
        <footer className="sbv-foot">
          <DownloadStatus />
          {footer}
        </footer>
      ) : (
        <DownloadStatus />
      )}
    </section>
  );
}

/** A small heading over a group of rows (a day, "On this page"). */
export function SideLabel({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <h3 className="sbv-label">
      <span>{children}</span>
      {aside !== undefined && <span className="sbv-label-aside">{aside}</span>}
    </h3>
  );
}

/** One calm sentence for a view with nothing in it yet. */
export function SideEmpty({ children, testId }: { children: ReactNode; testId?: string }) {
  return <p className="sbv-empty" data-testid={testId}>{children}</p>;
}

/** The footer's way to the full page of the Library (or any other panel). */
export function OpenFullPage({ panel, label = 'Full page', testId }: { panel: NonNullable<Panel>; label?: string; testId?: string }) {
  return (
    <button className="btn small ghost sbv-open" data-testid={testId} onClick={() => setUi({ panel, panelArg: undefined })}>
      {label}
    </button>
  );
}
