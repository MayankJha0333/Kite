// The quiet note above the sidebar's footer when a newer Kite is waiting. Kite downloads an
// update itself and says so only once it is ready to install; an update it can't install
// itself offers the installer instead.

import { ArrowDownToLine, RotateCw, X } from 'lucide-react';
import { setUi, useKite } from '../store';
import { openUpdate, restartToUpdate } from '../updateRuntime';
import { useExit } from './Sheet';

export function UpdateBanner() {
  const status = useKite((st) => st.ui.update);
  const dismissed = useKite((st) => st.ui.updateDismissed);
  // Dismissed, it goes the way it came instead of vanishing.
  const [drawn, leaving] = useExit((status.kind === 'ready' || status.kind === 'available') && dismissed !== status.update.version);
  if (!drawn || (status.kind !== 'ready' && status.kind !== 'available')) return null;
  const { kind, update } = status;
  const ready = kind === 'ready';
  const click = () => {
    if (ready) return restartToUpdate();
    openUpdate(update);
    setUi({ updateDismissed: update.version });
  };
  return (
    <div className="sb-update" data-testid="update-banner" data-kind={kind} data-leaving={leaving || undefined} {...(leaving ? ({ inert: '' } as object) : {})} role="status" aria-live="polite">
      <button className="sb-update-main" data-testid="update-banner-action" onClick={click}>
        <span className="sb-update-icon" aria-hidden>
          {ready ? <RotateCw size={16} /> : <ArrowDownToLine size={16} />}
        </span>
        <span className="sb-update-text">
          <span className="sb-update-title">{ready ? 'Kite is ready to update' : `Kite ${update.version} is available`}</span>
          <span className="sb-update-sub">{ready ? `Click to restart · ${update.version}` : 'Click to download'}</span>
        </span>
      </button>
      <button className="icon-btn small sb-update-close" aria-label="Not now" title="Not now" data-testid="update-banner-dismiss" onClick={() => setUi({ updateDismissed: update.version })}>
        <X size={12} />
      </button>
    </div>
  );
}
