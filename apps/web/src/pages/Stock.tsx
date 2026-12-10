import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api, newIdempotencyKey, qs, type BalanceRow, type Location, type Style } from '../api';
import { useAuth } from '../auth/AuthContext';
import { Dialog, Empty, ErrorNote, Loading } from '../components/ui';
import { LOW_STOCK_THRESHOLD, toMovement, type QuickAction } from './stockShared';

interface Target {
  variantId: string;
  locationId: string;
  label: string;
}

export function Stock() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const lowOnly = params.get('filter') === 'low';
  const locationId = params.get('location') ?? '';
  const [action, setAction] = useState<{ kind: QuickAction; target?: Target } | null>(null);

  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const balances = useQuery({
    queryKey: ['balances', locationId],
    queryFn: () =>
      api.get<{ items: BalanceRow[] }>(`/v1/inventory/balances${qs({ locationId, limit: 500 })}`),
  });
  const locName = new Map((locations.data?.items ?? []).map((l) => [l.id, l.name]));
  const rows = (balances.data?.items ?? [])
    .filter((b) => !lowOnly || b.available <= LOW_STOCK_THRESHOLD)
    .sort((a, b) => (a.variant?.sku ?? '').localeCompare(b.variant?.sku ?? ''));

  const canReceive = can('inventory:receive');
  const canSell = can('inventory:sell');
  const canAdjust = can('inventory:adjust');

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  return (
    <section>
      <header className="page-head">
        <h1>Stock</h1>
        {canReceive && (
          <button
            type="button"
            className="btn primary"
            onClick={() => setAction({ kind: 'receive' })}
          >
            Receive stock
          </button>
        )}
      </header>

      <div className="row filters">
        <label htmlFor="loc-filter" className="sr-only">
          Location
        </label>
        <select
          id="loc-filter"
          value={locationId}
          onChange={(e) => setParam('location', e.target.value)}
        >
          <option value="">All locations</option>
          {locations.data?.items.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <label className="check">
          <input
            type="checkbox"
            checked={lowOnly}
            onChange={(e) => setParam('filter', e.target.checked ? 'low' : '')}
          />
          Low stock only
        </label>
      </div>

      <ErrorNote error={balances.error} />
      {balances.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty>
          {lowOnly ? 'Nothing is running low.' : 'No stock yet. Use "Receive stock" to add some.'}
        </Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Colour</th>
                <th scope="col">Size</th>
                <th scope="col">Location</th>
                <th scope="col" className="num">
                  On hand
                </th>
                <th scope="col" className="num">
                  Available
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => {
                const target: Target = {
                  variantId: b.variantId,
                  locationId: b.locationId,
                  label: `${b.variant?.styleName ?? 'Item'} · ${b.variant?.color ?? ''} ${b.variant?.size ?? ''}`,
                };
                return (
                  <tr key={`${b.variantId}:${b.locationId}`}>
                    <td data-label="Item">
                      <strong>{b.variant?.styleName}</strong>
                      <div className="muted small">{b.variant?.sku}</div>
                    </td>
                    <td data-label="Colour">{b.variant?.color}</td>
                    <td data-label="Size">
                      {b.variant?.size}
                      {b.variant?.width ? ` ${b.variant.width}` : ''}
                    </td>
                    <td data-label="Location">{locName.get(b.locationId) ?? '—'}</td>
                    <td data-label="On hand" className="num">
                      {b.onHand}
                    </td>
                    <td data-label="Available" className="num">
                      <span className={b.available <= LOW_STOCK_THRESHOLD ? 'badge warn' : ''}>
                        {b.available}
                      </span>
                    </td>
                    <td className="actions">
                      {canReceive && (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setAction({ kind: 'receive', target })}
                        >
                          Receive
                        </button>
                      )}
                      {canSell && (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setAction({ kind: 'sell', target })}
                        >
                          Sell
                        </button>
                      )}
                      {canAdjust && (
                        <button
                          type="button"
                          className="btn small ghost"
                          onClick={() => setAction({ kind: 'adjust', target })}
                        >
                          Adjust
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        title={action ? TITLES[action.kind] : ''}
        open={action !== null}
        onClose={() => setAction(null)}
      >
        {action && (
          <MovementForm
            kind={action.kind}
            target={action.target}
            locations={locations.data?.items ?? []}
            onDone={() => setAction(null)}
          />
        )}
      </Dialog>
    </section>
  );
}

const TITLES: Record<QuickAction, string> = {
  receive: 'Receive stock',
  sell: 'Record a sale',
  adjust: 'Adjust stock',
};

function MovementForm({
  kind,
  target,
  locations,
  onDone,
}: {
  kind: QuickAction;
  target?: Target;
  locations: Location[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('1');
  const [direction, setDirection] = useState<'add' | 'remove'>('remove');
  const [note, setNote] = useState('');
  const [variantId, setVariantId] = useState(target?.variantId ?? '');
  const [locationId, setLocationId] = useState(target?.locationId ?? locations[0]?.id ?? '');
  // One key per dialog: a double tap or a retry after a timeout is applied only once.
  const [idempotencyKey] = useState(newIdempotencyKey);

  const styles = useQuery({
    queryKey: ['styles', ''],
    queryFn: () => api.get<{ items: Style[] }>('/v1/catalog/styles?limit=200'),
    enabled: !target,
  });

  const save = useMutation({
    mutationFn: () => {
      const n = Number(amount);
      const { quantity, reason } = toMovement(kind, n, direction);
      return api.post(
        '/v1/inventory/movements',
        { variantId, locationId, quantity, reason, note: note.trim() || undefined },
        { idempotencyKey },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['balances'] });
      void queryClient.invalidateQueries({ queryKey: ['movements'] });
      onDone();
    },
  });

  const n = Number(amount);
  const valid = Number.isInteger(n) && n > 0 && n <= 100000 && variantId && locationId;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) save.mutate();
  }

  return (
    <form onSubmit={submit} className="stack">
      {target ? (
        <p>
          <strong>{target.label}</strong>
        </p>
      ) : (
        <>
          <div className="field">
            <label htmlFor="mv-variant">Item</label>
            <select
              id="mv-variant"
              required
              value={variantId}
              onChange={(e) => setVariantId(e.target.value)}
            >
              <option value="">Choose an item…</option>
              {styles.data?.items.map((s) => (
                <optgroup key={s.id} label={s.name}>
                  {s.variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.color} {v.size}
                      {v.width ? ` ${v.width}` : ''} ({v.sku})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="mv-location">Location</label>
            <select
              id="mv-location"
              required
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      {kind === 'adjust' && (
        <fieldset className="field">
          <legend>Change</legend>
          <div className="row">
            <label className="check">
              <input
                type="radio"
                name="dir"
                checked={direction === 'add'}
                onChange={() => setDirection('add')}
              />{' '}
              Add
            </label>
            <label className="check">
              <input
                type="radio"
                name="dir"
                checked={direction === 'remove'}
                onChange={() => setDirection('remove')}
              />{' '}
              Remove
            </label>
          </div>
        </fieldset>
      )}
      <div className="field">
        <label htmlFor="mv-qty">Quantity</label>
        <input
          id="mv-qty"
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="mv-note">Note (optional)</label>
        <input
          id="mv-note"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <ErrorNote error={save.error} />
      <button className="btn primary wide" type="submit" disabled={!valid || save.isPending}>
        {save.isPending ? 'Saving…' : 'Save'}
      </button>
    </form>
  );
}
