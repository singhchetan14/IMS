import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import {
  api,
  newIdempotencyKey,
  qs,
  type CountSummary,
  type Location,
  type StockCount,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { Dialog, Empty, ErrorNote, Field, Loading } from '../components/ui';
import { COUNT_STATUS_LABEL, formatVariance, sortForReview } from './countsShared';

export function Counts() {
  const { can } = useAuth();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const counts = useQuery({
    queryKey: ['counts'],
    queryFn: () => api.get<{ items: CountSummary[] }>(`/v1/counts${qs({ limit: 100 })}`),
  });
  const locations = useLocations();
  const locationName = (id: string) => locations.data?.items.find((l) => l.id === id)?.name ?? '';

  return (
    <section>
      <header className="page-head">
        <h1>Stock counts</h1>
        {can('counts:manage') && (
          <button type="button" className="btn primary" onClick={() => setCreating(true)}>
            New count
          </button>
        )}
      </header>
      <ErrorNote error={counts.error} />
      {counts.isPending ? (
        <Loading />
      ) : counts.data?.items.length ? (
        <ul className="list card">
          {counts.data.items.map((c) => (
            <li key={c.id}>
              <button type="button" className="link-row" onClick={() => setOpenId(c.id)}>
                <span>
                  <strong>{c.number}</strong>{' '}
                  <span className="muted small">{locationName(c.locationId)}</span>
                  <div className="muted small">
                    {c.scope === 'all'
                      ? 'All items'
                      : c.scope === 'category'
                        ? c.category
                        : 'Chosen items'}
                    {c.blind ? ' · blind' : ''}
                  </div>
                </span>
                <span
                  className={`badge${c.status === 'counting' || c.status === 'review' ? ' warn' : ''}`}
                >
                  {COUNT_STATUS_LABEL[c.status]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No counts yet. Start one to check what is really on the shelves.</Empty>
      )}

      <Dialog title="New count" open={creating} onClose={() => setCreating(false)}>
        <NewCountForm
          onDone={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
        />
      </Dialog>
      <Dialog title="Count" open={openId !== null} onClose={() => setOpenId(null)}>
        {openId && <CountDetail id={openId} />}
      </Dialog>
    </section>
  );
}

function useLocations() {
  return useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
}

function NewCountForm({ onDone }: { onDone: (id: string) => void }) {
  const queryClient = useQueryClient();
  const locations = useLocations();
  const [locationId, setLocationId] = useState('');
  const [category, setCategory] = useState('');
  const [blind, setBlind] = useState(true);
  const usable = locations.data?.items.filter((l) => l.type !== 'in_transit') ?? [];
  const effectiveLocation = locationId || usable[0]?.id || '';

  const create = useMutation({
    mutationFn: async () => {
      const res = await api.post<{ count: StockCount }>('/v1/counts', {
        locationId: effectiveLocation,
        scope: category.trim() ? 'category' : 'all',
        category: category.trim() || undefined,
        blind,
      });
      await api.post(`/v1/counts/${res.count.id}/start`);
      return res.count;
    },
    onSuccess: (count) => {
      void queryClient.invalidateQueries({ queryKey: ['counts'] });
      onDone(count.id);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (effectiveLocation) create.mutate();
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="field">
        <label htmlFor="count-location">Location</label>
        <select
          id="count-location"
          value={effectiveLocation}
          onChange={(e) => setLocationId(e.target.value)}
        >
          {usable.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <Field
        label="Category (optional)"
        hint="Leave empty to count everything"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
      />
      <label className="check">
        <input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} /> Blind
        count (counters do not see the expected numbers)
      </label>
      <ErrorNote error={create.error} />
      <button type="submit" className="btn primary" disabled={create.isPending}>
        {create.isPending ? 'Starting…' : 'Start counting'}
      </button>
    </form>
  );
}

function CountDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const count = useQuery({
    queryKey: ['count', id],
    queryFn: () => api.get<{ count: StockCount }>(`/v1/counts/${id}`),
  });
  const [code, setCode] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [zeroUncounted, setZeroUncounted] = useState(false);
  const postKey = useRef(newIdempotencyKey());
  const codeInput = useRef<HTMLInputElement>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['count', id] });
    void queryClient.invalidateQueries({ queryKey: ['counts'] });
  };

  const scan = useMutation({
    // One key per scan, made before the first attempt: a retried request is not counted twice.
    mutationFn: ({
      key,
      ...body
    }: {
      code?: string;
      variantId?: string;
      quantity: number;
      mode: 'add' | 'set';
      key: string;
    }) => api.post(`/v1/counts/${id}/lines`, body, { idempotencyKey: key }),
    onSuccess: () => {
      setCode('');
      setQuantity('1');
      refresh();
      codeInput.current?.focus();
    },
  });
  const step = useMutation({
    mutationFn: (action: 'submit' | 'reopen' | 'cancel') => api.post(`/v1/counts/${id}/${action}`),
    onSuccess: refresh,
  });
  const post = useMutation({
    mutationFn: () =>
      api.post(`/v1/counts/${id}/post`, { zeroUncounted }, { idempotencyKey: postKey.current }),
    onSuccess: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['balances'] });
    },
  });

  if (count.isPending) return <Loading />;
  if (!count.data) return <ErrorNote error={count.error} />;
  const c = count.data.count;
  const lines = c.status === 'counting' ? c.lines : sortForReview(c.lines);

  function submitScan(e: FormEvent) {
    e.preventDefault();
    const q = Number(quantity);
    if (code.trim() && Number.isInteger(q) && q >= 0)
      scan.mutate({ code: code.trim(), quantity: q, mode: 'add', key: newIdempotencyKey() });
  }

  return (
    <div className="stack">
      <p>
        <strong>{c.number}</strong> <span className="badge">{COUNT_STATUS_LABEL[c.status]}</span>
      </p>
      <p className="muted small">
        {c.summary.counted} of {c.summary.lines} items counted
        {c.summary.netVariance !== null &&
          ` · net difference ${formatVariance(c.summary.netVariance)}`}
      </p>

      {c.status === 'counting' && can('counts:count') && (
        <form className="row" onSubmit={submitScan}>
          <div className="field grow">
            <label htmlFor="count-code">Scan barcode or type SKU</label>
            <input
              id="count-code"
              ref={codeInput}
              autoFocus
              autoComplete="off"
              inputMode="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          <div className="field narrow">
            <label htmlFor="count-qty">Pairs</label>
            <input
              id="count-qty"
              type="number"
              min={0}
              inputMode="numeric"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </div>
          <button type="submit" className="btn primary" disabled={scan.isPending}>
            Add
          </button>
        </form>
      )}
      <ErrorNote error={scan.error ?? step.error ?? post.error} />

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="num">
                Counted
              </th>
              {c.showsExpected && (
                <>
                  <th scope="col" className="num">
                    Expected
                  </th>
                  <th scope="col" className="num">
                    Difference
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td data-label="Item">
                  {l.variant?.styleName} · {l.variant?.color} {l.variant?.size}
                  <div className="muted small">{l.variant?.sku}</div>
                </td>
                <td data-label="Counted" className="num">
                  {c.status === 'counting' && can('counts:count') ? (
                    <input
                      aria-label={`Counted for ${l.variant?.sku ?? 'item'}`}
                      className="qty-input"
                      type="number"
                      min={0}
                      inputMode="numeric"
                      defaultValue={l.countedQuantity ?? ''}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v === '' || Number(v) === l.countedQuantity) return;
                        const q = Number(v);
                        if (Number.isInteger(q) && q >= 0)
                          scan.mutate({
                            variantId: l.variantId,
                            quantity: q,
                            mode: 'set',
                            key: newIdempotencyKey(),
                          });
                      }}
                    />
                  ) : (
                    (l.countedQuantity ?? '–')
                  )}
                </td>
                {c.showsExpected && (
                  <>
                    <td data-label="Expected" className="num">
                      {l.expectedQuantity ?? '–'}
                    </td>
                    <td
                      data-label="Difference"
                      className={`num${l.variance ? (l.variance < 0 ? ' neg' : ' pos') : ''}`}
                    >
                      {formatVariance(c.status === 'posted' ? l.postedVariance : l.variance)}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="row">
        {c.status === 'counting' && can('counts:count') && (
          <button type="button" className="btn primary" onClick={() => step.mutate('submit')}>
            Finish counting
          </button>
        )}
        {c.status === 'review' && can('counts:manage') && can('inventory:adjust') && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={zeroUncounted}
                onChange={(e) => setZeroUncounted(e.target.checked)}
              />{' '}
              Treat uncounted items as zero
            </label>
            <button
              type="button"
              className="btn primary"
              disabled={post.isPending}
              onClick={() => post.mutate()}
            >
              {post.isPending ? 'Posting…' : 'Post to stock'}
            </button>
            <button type="button" className="btn" onClick={() => step.mutate('reopen')}>
              Count more
            </button>
          </>
        )}
        {(c.status === 'draft' || c.status === 'counting' || c.status === 'review') &&
          can('counts:manage') && (
            <button type="button" className="btn danger" onClick={() => step.mutate('cancel')}>
              Cancel count
            </button>
          )}
      </div>
    </div>
  );
}
