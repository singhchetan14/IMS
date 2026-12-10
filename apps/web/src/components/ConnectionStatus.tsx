import { useOffline } from '../offline/OfflineContext';

/** Online/offline indicator with the number of sales waiting on this device. */
export function ConnectionStatus() {
  const { online, counts, syncing, syncNow } = useOffline();
  const waiting = counts.queued;
  return (
    <div
      className={`conn-status${online ? '' : ' offline'}`}
      role="status"
      aria-live="polite"
      aria-label="Connection status"
    >
      <span className="conn-dot" aria-hidden="true" />
      <span>{online ? 'Online' : 'Offline: sales are saved on this device'}</span>
      {waiting > 0 && (
        <span className="badge" title="Sales saved on this device, not yet on the server">
          {waiting} to sync
        </span>
      )}
      {counts.needsAttention > 0 && (
        <a className="badge warn" href="/sales#needs-attention">
          {counts.needsAttention} need attention
        </a>
      )}
      {(waiting > 0 || !online) && (
        <button
          type="button"
          className="btn small ghost"
          disabled={syncing}
          onClick={() => void syncNow()}
        >
          {syncing ? 'Syncing…' : 'Sync now'}
        </button>
      )}
    </div>
  );
}
