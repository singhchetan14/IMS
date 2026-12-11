import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';
import { formatMoney } from '../lib/money';
import { useOffline } from '../offline/OfflineContext';
import type { QueuedSale } from '../offline/db';
import { discardSale, listSales, retrySale } from '../offline/queue';
import { Receipt } from './Receipt';
import { Dialog } from './ui';

/**
 * Sales saved on this device: waiting to sync, and those the server refused (for example not
 * enough stock), which a manager must review. Refused sales are never dropped automatically.
 */
export function DeviceSales() {
  const { user, can } = useAuth();
  const offline = useOffline();
  const [open, setOpen] = useState<QueuedSale | null>(null);
  const tenantId = user?.tenantId ?? '';
  const rows = useQuery({
    queryKey: ['device-sales', tenantId, offline.version],
    enabled: Boolean(tenantId),
    queryFn: () => listSales(tenantId).catch(() => [] as QueuedSale[]),
  });
  const waiting = rows.data?.filter((s) => s.status === 'queued') ?? [];
  const attention = rows.data?.filter((s) => s.status === 'needs_attention') ?? [];
  if (waiting.length === 0 && attention.length === 0) return null;
  const manager = can('sales:return');

  return (
    <div className="stack">
      {waiting.length > 0 && (
        <section className="card stack" aria-labelledby="waiting-title">
          <div className="row between">
            <h2 id="waiting-title">Saved on this device ({waiting.length})</h2>
            <button
              type="button"
              className="btn small"
              disabled={offline.syncing}
              onClick={() => void offline.syncNow()}
            >
              {offline.syncing ? 'Syncing…' : 'Sync now'}
            </button>
          </div>
          <ul className="list">
            {waiting.map((s) => (
              <Row key={s.id} sale={s} onOpen={() => setOpen(s)} />
            ))}
          </ul>
        </section>
      )}
      {attention.length > 0 && (
        <section id="needs-attention" className="card stack attention" aria-labelledby="att-title">
          <h2 id="att-title">Needs attention ({attention.length})</h2>
          <p className="muted small">
            These sales were made offline but the server refused them. The customer already has the
            goods: receive or correct the stock, then send again, or handle it another way and
            remove it from this device.
          </p>
          <ul className="list">
            {attention.map((s) => (
              <Row key={s.id} sale={s} onOpen={() => setOpen(s)}>
                <span className="error small">{s.lastError?.message}</span>
                {manager && (
                  <span className="row">
                    <button
                      type="button"
                      className="btn small"
                      onClick={async () => {
                        await retrySale(s.id);
                        offline.changed();
                        void offline.syncNow();
                      }}
                    >
                      Send again
                    </button>
                    <button
                      type="button"
                      className="btn small ghost"
                      onClick={async () => {
                        if (
                          !window.confirm(
                            'Remove this sale from the device? It is not on the server.',
                          )
                        )
                          return;
                        await discardSale(s.id);
                        offline.changed();
                      }}
                    >
                      Remove
                    </button>
                  </span>
                )}
              </Row>
            ))}
          </ul>
        </section>
      )}
      <Dialog title="Provisional receipt" open={open !== null} onClose={() => setOpen(null)}>
        {open && <Receipt receipt={open.receipt} />}
      </Dialog>
    </div>
  );
}

function Row({
  sale,
  onOpen,
  children,
}: {
  sale: QueuedSale;
  onOpen: () => void;
  children?: ReactNode;
}) {
  return (
    <li>
      <span className="stack tight">
        <strong>{sale.receipt.number}</strong>
        <span className="muted small">{new Date(sale.createdAt).toLocaleString()}</span>
        {children}
      </span>
      <span className="row">
        <span className="price">{formatMoney(sale.receipt.totals.totalMinor)}</span>
        <button type="button" className="btn small" onClick={onOpen}>
          Open
        </button>
      </span>
    </li>
  );
}
