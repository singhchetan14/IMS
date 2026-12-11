import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  api,
  newIdempotencyKey,
  qs,
  type Location,
  type Style,
  type Transfer,
  type TransferSummary,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { Dialog, Empty, ErrorNote, Loading } from '../components/ui';
import { TRANSFER_STATUS_LABEL, receiveLines } from './countsShared';

function useLocations() {
  return useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
}

export function Transfers() {
  const { can } = useAuth();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const transfers = useQuery({
    queryKey: ['transfers'],
    queryFn: () => api.get<{ items: TransferSummary[] }>(`/v1/transfers${qs({ limit: 100 })}`),
  });
  const locations = useLocations();
  const name = (id: string) => locations.data?.items.find((l) => l.id === id)?.name ?? '';

  return (
    <section>
      <header className="page-head">
        <h1>Transfers</h1>
        {can('transfers:manage') && (
          <button type="button" className="btn primary" onClick={() => setCreating(true)}>
            New transfer
          </button>
        )}
      </header>
      <ErrorNote error={transfers.error} />
      {transfers.isPending ? (
        <Loading />
      ) : transfers.data?.items.length ? (
        <ul className="list card">
          {transfers.data.items.map((t) => (
            <li key={t.id}>
              <button type="button" className="link-row" onClick={() => setOpenId(t.id)}>
                <span>
                  <strong>{t.number}</strong>
                  <div className="muted small">
                    {name(t.fromLocationId)} → {name(t.toLocationId)}
                  </div>
                </span>
                <span className={`badge${t.status === 'in_transit' ? ' warn' : ''}`}>
                  {TRANSFER_STATUS_LABEL[t.status]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No transfers yet. Move stock between your store and warehouse here.</Empty>
      )}
      <Dialog title="New transfer" open={creating} onClose={() => setCreating(false)}>
        <NewTransferForm
          onDone={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
        />
      </Dialog>
      <Dialog title="Transfer" open={openId !== null} onClose={() => setOpenId(null)}>
        {openId && <TransferDetail id={openId} />}
      </Dialog>
    </section>
  );
}

function NewTransferForm({ onDone }: { onDone: (id: string) => void }) {
  const queryClient = useQueryClient();
  const locations = useLocations();
  const styles = useQuery({
    queryKey: ['styles', ''],
    queryFn: () => api.get<{ items: Style[] }>('/v1/catalog/styles?limit=200'),
  });
  const usable = locations.data?.items.filter((l) => l.type !== 'in_transit') ?? [];
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [styleId, setStyleId] = useState('');
  const fromId = from || usable[0]?.id || '';
  const toId = to || usable.find((l) => l.id !== fromId)?.id || '';
  const style = styles.data?.items.find((s) => s.id === styleId) ?? styles.data?.items[0];
  const labels = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of styles.data?.items ?? [])
      for (const v of s.variants) m.set(v.id, `${s.name} · ${v.color} ${v.size}`);
    return m;
  }, [styles.data]);
  const lines = Object.entries(quantities)
    .map(([variantId, q]) => ({ variantId, quantity: Number(q) }))
    .filter((l) => Number.isInteger(l.quantity) && l.quantity > 0);

  const create = useMutation({
    mutationFn: () =>
      api.post<{ transfer: Transfer }>('/v1/transfers', {
        fromLocationId: fromId,
        toLocationId: toId,
        lines,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['transfers'] });
      onDone(res.transfer.id);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (fromId && toId && lines.length) create.mutate();
  }

  if (locations.data && usable.length < 2) {
    return <Empty>Add a second location (for example a warehouse) first.</Empty>;
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="trf-from">From</label>
          <select id="trf-from" value={fromId} onChange={(e) => setFrom(e.target.value)}>
            {usable.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="trf-to">To</label>
          <select id="trf-to" value={toId} onChange={(e) => setTo(e.target.value)}>
            {usable
              .filter((l) => l.id !== fromId)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="trf-style">Product</label>
        <select id="trf-style" value={style?.id ?? ''} onChange={(e) => setStyleId(e.target.value)}>
          {styles.data?.items.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      {style && (
        <div className="size-grid">
          {style.variants
            .filter((v) => v.active)
            .map((v) => (
              <label key={v.id} className="size-cell">
                <span className="small">
                  {v.color} {v.size}
                </span>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  aria-label={`Pairs of ${v.sku}`}
                  value={quantities[v.id] ?? ''}
                  onChange={(e) => setQuantities((q) => ({ ...q, [v.id]: e.target.value }))}
                />
              </label>
            ))}
        </div>
      )}
      {lines.length > 0 && (
        <ul className="muted small">
          {lines.map((l) => (
            <li key={l.variantId}>
              {l.quantity} × {labels.get(l.variantId)}
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={create.error} />
      <button type="submit" className="btn primary" disabled={!lines.length || create.isPending}>
        Request transfer
      </button>
    </form>
  );
}

function TransferDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const transfer = useQuery({
    queryKey: ['transfer', id],
    queryFn: () => api.get<{ transfer: Transfer }>(`/v1/transfers/${id}`),
  });
  const shipKey = useRef(newIdempotencyKey());
  const receiveKey = useRef(newIdempotencyKey());
  const [received, setReceived] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['transfer', id] });
    void queryClient.invalidateQueries({ queryKey: ['transfers'] });
    void queryClient.invalidateQueries({ queryKey: ['balances'] });
  };
  const action = useMutation({
    mutationFn: (step: 'approve' | 'cancel' | 'ship') =>
      step === 'ship'
        ? api.post(`/v1/transfers/${id}/ship`, {}, { idempotencyKey: shipKey.current })
        : api.post(`/v1/transfers/${id}/${step}`),
    onSuccess: refresh,
  });
  const receive = useMutation({
    mutationFn: (lines: { lineId: string; quantity: number }[]) =>
      api.post(
        `/v1/transfers/${id}/receive`,
        { lines, note: note.trim() || undefined },
        { idempotencyKey: receiveKey.current },
      ),
    onSuccess: refresh,
  });

  if (transfer.isPending) return <Loading />;
  if (!transfer.data) return <ErrorNote error={transfer.error} />;
  const t = transfer.data.transfer;

  function submitReceive(e: FormEvent) {
    e.preventDefault();
    const res = receiveLines(t.lines, received);
    if ('error' in res) {
      setFormError(res.error);
      return;
    }
    setFormError(null);
    receive.mutate(res.lines);
  }

  return (
    <div className="stack">
      <p>
        <strong>{t.number}</strong> <span className="badge">{TRANSFER_STATUS_LABEL[t.status]}</span>
      </p>
      <p className="muted small">
        {t.fromLocationName} → {t.toLocationName}
      </p>
      <form className="stack" onSubmit={submitReceive}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col" className="num">
                  Requested
                </th>
                <th scope="col" className="num">
                  Shipped
                </th>
                <th scope="col" className="num">
                  {t.status === 'in_transit' ? 'Arrived' : 'Received'}
                </th>
              </tr>
            </thead>
            <tbody>
              {t.lines.map((l) => (
                <tr key={l.id}>
                  <td data-label="Item">
                    {l.variant?.styleName} · {l.variant?.color} {l.variant?.size}
                  </td>
                  <td data-label="Requested" className="num">
                    {l.quantityRequested}
                  </td>
                  <td data-label="Shipped" className="num">
                    {l.quantityShipped}
                  </td>
                  <td data-label="Received" className="num">
                    {t.status === 'in_transit' && can('transfers:manage') ? (
                      <input
                        className="qty-input"
                        type="number"
                        min={0}
                        max={l.quantityShipped}
                        inputMode="numeric"
                        placeholder={String(l.quantityShipped)}
                        aria-label={`Arrived for ${l.variant?.sku ?? 'item'}`}
                        value={received[l.id] ?? ''}
                        onChange={(e) => setReceived((r) => ({ ...r, [l.id]: e.target.value }))}
                      />
                    ) : (
                      <>
                        {l.quantityReceived}
                        {l.quantityShort > 0 && (
                          <span className="neg small"> ({l.quantityShort} short)</span>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {t.status === 'in_transit' && can('transfers:manage') && (
          <>
            <div className="field">
              <label htmlFor="trf-note">Note (for anything missing)</label>
              <input id="trf-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <p className="muted small">
              Leave a box empty if everything arrived. Missing pairs are written off.
            </p>
            {formError && (
              <p className="error" role="alert">
                {formError}
              </p>
            )}
            <button type="submit" className="btn primary" disabled={receive.isPending}>
              Receive
            </button>
          </>
        )}
      </form>
      <ErrorNote error={action.error ?? receive.error} />
      <div className="row">
        {t.status === 'requested' && can('transfers:manage') && can('inventory:adjust') && (
          <button type="button" className="btn primary" onClick={() => action.mutate('approve')}>
            Approve
          </button>
        )}
        {t.status === 'approved' && can('transfers:manage') && (
          <button type="button" className="btn primary" onClick={() => action.mutate('ship')}>
            Ship
          </button>
        )}
        {(t.status === 'requested' || t.status === 'approved') && can('transfers:manage') && (
          <button type="button" className="btn danger" onClick={() => action.mutate('cancel')}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
