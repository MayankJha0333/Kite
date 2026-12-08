import { useState } from 'react';
import type { ID } from '@shared/types';
import { storeListingUrl } from '@shared/extensions';
import { bridge } from '../platform';
import { closeItemCmd, openUrl } from '../commands';
import { setUi } from '../store';
import type { stoppedExtensionOf } from '../extensions';

type Stopped = NonNullable<ReturnType<typeof stoppedExtensionOf>>;

/**
 * What an extension's tab shows while its extension is not running, in place of a blank page:
 * turned off (turn it back on), removed (close the tab, or find it again), or failed to start.
 */
export function ExtensionNotice({ id, stopped }: { id: ID; stopped: Stopped }) {
  const [busy, setBusy] = useState(false);
  const { name } = stopped;
  const icon = 'icon' in stopped ? stopped.icon : undefined;
  const title = stopped.state === 'off' ? `${name} is turned off` : stopped.state === 'removed' ? `${name} was removed` : `${name} couldn’t start`;
  const close = (
    <button className={stopped.state === 'off' ? 'btn' : 'btn primary'} data-testid="ext-notice-close" onClick={() => closeItemCmd(id)}>
      Close tab
    </button>
  );
  return (
    <div className="load-error ext-notice" data-testid="ext-notice" data-state={stopped.state} role="status">
      <div className="contour-field" aria-hidden="true" />
      {icon && <img className="ext-notice-icon" src={icon} alt="" draggable={false} />}
      <h2 data-testid="ext-notice-title">{title}</h2>
      {stopped.state === 'off' && <p>Its pages stay closed until you turn it back on.</p>}
      {stopped.state === 'removed' && <p>Its pages are no longer available.</p>}
      {stopped.state === 'failed' && <p>{stopped.error}</p>}
      <div className="load-error-actions">
        {stopped.state === 'off' && (
          <button
            className="btn primary"
            data-testid="ext-notice-on"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await bridge.extensionEnable(stopped.id, true);
              setBusy(false);
            }}
          >
            Turn on
          </button>
        )}
        {stopped.state === 'failed' && (
          <button className="btn" data-testid="ext-notice-manage" onClick={() => setUi({ panel: 'extensions' })}>
            Manage extensions
          </button>
        )}
        {close}
      </div>
      {stopped.state === 'removed' && stopped.storeId && (
        <button className="ext-notice-link" data-testid="ext-notice-store" onClick={() => openUrl(storeListingUrl(stopped.storeId!), 'new')}>
          Find it in the Chrome Web Store
        </button>
      )}
    </div>
  );
}
