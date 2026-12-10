import { purchaseTotals, type CreateSupplierInput, type PurchaseOrderLineInput } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  api,
  newIdempotencyKey,
  qs,
  type Location,
  type PurchaseOrder,
  type PurchaseOrderSummary,
  type Style,
  type Supplier,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { Dialog, Empty, ErrorNote, Field, Loading } from '../components/ui';
import { formatMoney } from '../lib/money';
import {
  STATUS_LABEL,
  linesFromSizeRun,
  mergeLines,
  outstandingQuantities,
  receiptLines,
} from './purchasingShared';

type Tab = 'orders' | 'suppliers';

export function Purchasing() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'suppliers' ? 'suppliers' : 'orders';

  return (
    <section>
      <header className="page-head">
        <h1>Purchasing</h1>
      </header>
      <div className="row tabs" role="tablist" aria-label="Purchasing">
        {(['orders', 'suppliers'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={`chip toggle${tab === t ? ' on' : ''}`}
            onClick={() => setParams(t === 'orders' ? {} : { tab: t }, { replace: true })}
          >
            {t === 'orders' ? 'Orders' : 'Suppliers'}
          </button>
        ))}
      </div>
      {tab === 'orders' ? <Orders /> : <Suppliers />}
    </section>
  );
}

// ------------------------------------------------------------------ orders

function Orders() {
  const { can } = useAuth();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState('');
  const orders = useQuery({
    queryKey: ['purchase-orders', status],
    queryFn: () =>
      api.get<{ items: PurchaseOrderSummary[] }>(
        `/v1/purchasing/orders${qs({ status: status || undefined, limit: 100 })}`,
      ),
  });

  return (
    <>
      <div className="row filters">
        <label htmlFor="po-status" className="sr-only">
          Status
        </label>
        <select id="po-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All orders</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {can('purchasing:manage') && (
          <button type="button" className="btn primary" onClick={() => setCreating(true)}>
            New order
          </button>
        )}
      </div>
      <ErrorNote error={orders.error} />
      {orders.isPending ? (
        <Loading />
      ) : orders.data?.items.length ? (
        <ul className="list card">
          {orders.data.items.map((o) => (
            <li key={o.id}>
              <button type="button" className="link-row" onClick={() => setOpenId(o.id)}>
                <span>
                  <strong>{o.number}</strong> <span className="muted small">{o.supplierName}</span>
                  {o.expectedDate && <div className="muted small">Expected {o.expectedDate}</div>}
                </span>
                <span className="stack-right">
                  <span className={`badge${o.status === 'ordered' ? ' warn' : ''}`}>
                    {STATUS_LABEL[o.status]}
                  </span>
                  <span className="small">{formatMoney(o.totalMinor)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No purchase orders yet.</Empty>
      )}

      <Dialog title="New purchase order" open={creating} onClose={() => setCreating(false)}>
        <NewOrderForm
          onDone={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
        />
      </Dialog>
      <Dialog title="Purchase order" open={openId !== null} onClose={() => setOpenId(null)}>
        {openId && <OrderDetail id={openId} />}
      </Dialog>
    </>
  );
}

function NewOrderForm({ onDone }: { onDone: (orderId: string) => void }) {
  const queryClient = useQueryClient();
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get<{ items: Supplier[] }>('/v1/purchasing/suppliers'),
  });
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const styles = useQuery({
    queryKey: ['styles', ''],
    queryFn: () => api.get<{ items: Style[] }>('/v1/catalog/styles?limit=200'),
  });

  const [supplierId, setSupplierId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [lines, setLines] = useState<PurchaseOrderLineInput[]>([]);
  const [styleId, setStyleId] = useState('');
  const [color, setColor] = useState('');
  const [sizes, setSizes] = useState<string[]>([]);
  const [perSize, setPerSize] = useState('2');
  const [unitCost, setUnitCost] = useState('');
  const [runError, setRunError] = useState<string | null>(null);

  const style = styles.data?.items.find((s) => s.id === styleId);
  const colors = useMemo(() => [...new Set(style?.variants.map((v) => v.color) ?? [])], [style]);
  const styleSizes = useMemo(
    () => [
      ...new Set(style?.variants.filter((v) => !color || v.color === color).map((v) => v.size)),
    ],
    [style, color],
  );
  const variantById = useMemo(() => {
    const m = new Map<string, { label: string }>();
    for (const s of styles.data?.items ?? []) {
      for (const v of s.variants) m.set(v.id, { label: `${s.name} · ${v.color} ${v.size}` });
    }
    return m;
  }, [styles.data]);

  const effectiveSupplier = supplierId || suppliers.data?.items[0]?.id || '';
  const effectiveLocation = locationId || locations.data?.items[0]?.id || '';
  const totals = purchaseTotals(lines);

  const create = useMutation({
    mutationFn: () =>
      api.post<{ order: PurchaseOrder }>('/v1/purchasing/orders', {
        supplierId: effectiveSupplier,
        locationId: effectiveLocation,
        expectedDate: expectedDate || undefined,
        lines,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
      onDone(res.order.id);
    },
  });

  function addRun() {
    if (!style) {
      setRunError('Choose a product');
      return;
    }
    const res = linesFromSizeRun(style.variants, {
      color,
      sizes,
      quantityPerSize: perSize,
      unitCost,
    });
    if ('error' in res) {
      setRunError(res.error);
      return;
    }
    setRunError(null);
    setLines((current) => mergeLines(current, res.lines));
    setSizes([]);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (lines.length && effectiveSupplier && effectiveLocation) create.mutate();
  }

  if (suppliers.data && suppliers.data.items.length === 0) {
    return <Empty>Add a supplier first (Suppliers tab).</Empty>;
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="po-supplier">Supplier</label>
          <select
            id="po-supplier"
            required
            value={effectiveSupplier}
            onChange={(e) => setSupplierId(e.target.value)}
          >
            {suppliers.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="po-location">Deliver to</label>
          <select
            id="po-location"
            required
            value={effectiveLocation}
            onChange={(e) => setLocationId(e.target.value)}
          >
            {locations.data?.items.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <Field
        label="Expected delivery (optional)"
        type="date"
        value={expectedDate}
        onChange={(e) => setExpectedDate(e.target.value)}
      />

      <fieldset className="card stack">
        <legend>Add a size run</legend>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="po-style">Product</label>
            <select
              id="po-style"
              value={styleId}
              onChange={(e) => {
                setStyleId(e.target.value);
                setColor('');
                setSizes([]);
              }}
            >
              <option value="">Choose a product…</option>
              {styles.data?.items.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="po-color">Colour</label>
            <select
              id="po-color"
              value={color}
              onChange={(e) => {
                setColor(e.target.value);
                setSizes([]);
              }}
              disabled={!style}
            >
              <option value="">All colours</option>
              {colors.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        {style && (
          <div className="field">
            <span id="po-sizes-label">Sizes</span>
            <div className="chips" role="group" aria-labelledby="po-sizes-label">
              {styleSizes.map((s) => {
                const on = sizes.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    className={`chip toggle${on ? ' on' : ''}`}
                    aria-pressed={on}
                    onClick={() => setSizes(on ? sizes.filter((x) => x !== s) : [...sizes, s])}
                  >
                    {s}
                  </button>
                );
              })}
              <button
                type="button"
                className="chip toggle"
                onClick={() => setSizes(sizes.length === styleSizes.length ? [] : styleSizes)}
              >
                {sizes.length === styleSizes.length ? 'None' : 'All'}
              </button>
            </div>
          </div>
        )}
        <div className="grid-2">
          <Field
            label="Pairs per size"
            type="number"
            inputMode="numeric"
            min={1}
            value={perSize}
            onChange={(e) => setPerSize(e.target.value)}
          />
          <Field
            label="Cost per pair (Rs, before VAT)"
            inputMode="decimal"
            placeholder="1500"
            value={unitCost}
            onChange={(e) => setUnitCost(e.target.value)}
          />
        </div>
        {runError && (
          <p className="error" role="alert">
            {runError}
          </p>
        )}
        <button type="button" className="btn" onClick={addRun}>
          Add to order
        </button>
      </fieldset>

      {lines.length > 0 && (
        <div className="stack">
          <ul className="list card">
            {lines.map((l) => (
              <li key={l.variantId}>
                <span>
                  {variantById.get(l.variantId)?.label ?? 'Item'}
                  <div className="muted small">
                    {l.quantity} × {formatMoney(l.unitCostMinor)}
                  </div>
                </span>
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => setLines(lines.filter((x) => x.variantId !== l.variantId))}
                  aria-label="Remove line"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <Totals {...totals} />
        </div>
      )}

      <ErrorNote error={create.error} />
      <button
        className="btn primary wide"
        type="submit"
        disabled={lines.length === 0 || create.isPending}
      >
        {create.isPending ? 'Saving…' : 'Save draft order'}
      </button>
    </form>
  );
}

function Totals({
  subtotalMinor,
  vatMinor,
  totalMinor,
}: {
  subtotalMinor: number;
  vatMinor: number;
  totalMinor: number;
}) {
  return (
    <dl className="totals">
      <dt>Subtotal</dt>
      <dd>{formatMoney(subtotalMinor)}</dd>
      <dt>VAT 13%</dt>
      <dd>{formatMoney(vatMinor)}</dd>
      <dt>Total</dt>
      <dd>
        <strong>{formatMoney(totalMinor)}</strong>
      </dd>
    </dl>
  );
}

function OrderDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [receiving, setReceiving] = useState(false);
  const order = useQuery({
    queryKey: ['purchase-order', id],
    queryFn: () => api.get<{ order: PurchaseOrder }>(`/v1/purchasing/orders/${id}`),
  });

  function refresh(next: PurchaseOrder) {
    queryClient.setQueryData(['purchase-order', id], { order: next });
    void queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
  }

  const action = useMutation({
    mutationFn: (kind: 'place' | 'cancel') =>
      api.post<{ order: PurchaseOrder }>(`/v1/purchasing/orders/${id}/${kind}`),
    onSuccess: (res) => refresh(res.order),
  });

  if (order.isPending) return <Loading />;
  if (!order.data) return <ErrorNote error={order.error} />;
  const o = order.data.order;
  const canManage = can('purchasing:manage');
  const canReceive =
    can('inventory:receive') && (o.status === 'ordered' || o.status === 'partially_received');

  return (
    <div className="stack">
      <p>
        <strong>{o.number}</strong> · {o.supplierName}{' '}
        <span className="badge">{STATUS_LABEL[o.status]}</span>
      </p>
      {receiving ? (
        <ReceiveForm
          order={o}
          onDone={(next) => {
            refresh(next);
            void queryClient.invalidateQueries({ queryKey: ['balances'] });
            void queryClient.invalidateQueries({ queryKey: ['movements'] });
            setReceiving(false);
          }}
          onCancel={() => setReceiving(false)}
        />
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col" className="num">
                    Ordered
                  </th>
                  <th scope="col" className="num">
                    Received
                  </th>
                  <th scope="col" className="num">
                    Cost
                  </th>
                </tr>
              </thead>
              <tbody>
                {o.lines.map((l) => (
                  <tr key={l.id}>
                    <td data-label="Item">
                      {l.variant?.styleName} · {l.variant?.color} {l.variant?.size}
                      <div className="muted small">{l.variant?.sku}</div>
                    </td>
                    <td data-label="Ordered" className="num">
                      {l.quantityOrdered}
                    </td>
                    <td data-label="Received" className="num">
                      {l.quantityReceived}
                    </td>
                    <td data-label="Cost" className="num">
                      {formatMoney(l.unitCostMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Totals {...o} />
          <ErrorNote error={action.error} />
          <div className="row">
            {canManage && o.status === 'draft' && (
              <button
                type="button"
                className="btn primary"
                disabled={action.isPending}
                onClick={() => action.mutate('place')}
              >
                Mark as ordered
              </button>
            )}
            {canReceive && (
              <button type="button" className="btn primary" onClick={() => setReceiving(true)}>
                Receive delivery
              </button>
            )}
            {canManage && (o.status === 'draft' || o.status === 'ordered') && (
              <button
                type="button"
                className="btn ghost"
                disabled={action.isPending}
                onClick={() => action.mutate('cancel')}
              >
                Cancel order
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ReceiveForm({
  order,
  onDone,
  onCancel,
}: {
  order: PurchaseOrder;
  onDone: (order: PurchaseOrder) => void;
  onCancel: () => void;
}) {
  const open = order.lines.filter((l) => l.quantityOutstanding > 0);
  const [entered, setEntered] = useState(() => outstandingQuantities(open));
  const [formError, setFormError] = useState<string | null>(null);
  // One key per delivery: a double tap or a retry after a timeout adds the stock only once.
  const [idempotencyKey] = useState(newIdempotencyKey);
  const save = useMutation({
    mutationFn: (lines: { lineId: string; quantity: number }[]) =>
      api.post<{ order: PurchaseOrder }>(
        `/v1/purchasing/orders/${order.id}/receipts`,
        { lines },
        { idempotencyKey },
      ),
    onSuccess: (res) => onDone(res.order),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const res = receiptLines(open, entered);
    if ('error' in res) {
      setFormError(res.error);
      return;
    }
    setFormError(null);
    save.mutate(res.lines);
  }

  return (
    <form className="stack" onSubmit={submit}>
      <p className="muted small">Enter what arrived. Leave a size blank if it did not come.</p>
      {open.map((l) => (
        <Field
          key={l.id}
          label={`${l.variant?.color ?? ''} ${l.variant?.size ?? ''} (${l.quantityOutstanding} due)`}
          type="number"
          inputMode="numeric"
          min={0}
          max={l.quantityOutstanding}
          value={entered[l.id] ?? ''}
          onChange={(e) => setEntered({ ...entered, [l.id]: e.target.value })}
        />
      ))}
      {formError && (
        <p className="error" role="alert">
          {formError}
        </p>
      )}
      <ErrorNote error={save.error} />
      <div className="row">
        <button className="btn primary" type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Receive into stock'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Back
        </button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ suppliers

const EMPTY_SUPPLIER = {
  code: '',
  name: '',
  contactName: '',
  phone: '',
  panNumber: '',
  leadTimeDays: '7',
};

function Suppliers() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get<{ items: Supplier[] }>('/v1/purchasing/suppliers'),
  });
  const [form, setForm] = useState(EMPTY_SUPPLIER);
  const create = useMutation({
    mutationFn: () => {
      const body: CreateSupplierInput = {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        leadTimeDays: Number(form.leadTimeDays) || 0,
        ...(form.contactName.trim() ? { contactName: form.contactName.trim() } : {}),
        ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
        ...(form.panNumber.trim() ? { panNumber: form.panNumber.trim() } : {}),
      };
      return api.post('/v1/purchasing/suppliers', body);
    },
    onSuccess: () => {
      setForm(EMPTY_SUPPLIER);
      void queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <>
      <ErrorNote error={suppliers.error} />
      {suppliers.isPending ? (
        <Loading />
      ) : suppliers.data?.items.length ? (
        <ul className="list card">
          {suppliers.data.items.map((s) => (
            <li key={s.id}>
              <span>
                <strong>{s.name}</strong> <span className="muted small">{s.code}</span>
                <div className="muted small">
                  {[s.contactName, s.phone, s.panNumber && `PAN ${s.panNumber}`]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </span>
              <span className="badge">{s.leadTimeDays} days</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No suppliers yet.</Empty>
      )}

      {can('purchasing:manage') && (
        <form className="card stack" onSubmit={submit}>
          <h2>Add a supplier</h2>
          <div className="grid-2">
            <Field
              label="Name"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Field
              label="Code"
              required
              maxLength={32}
              pattern="[A-Za-z0-9_\-]+"
              hint="e.g. HIMAL"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
            <Field
              label="Contact person (optional)"
              value={form.contactName}
              onChange={(e) => setForm({ ...form, contactName: e.target.value })}
            />
            <Field
              label="Phone (optional)"
              type="tel"
              inputMode="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
            <Field
              label="PAN/VAT number (optional)"
              inputMode="numeric"
              pattern="[0-9]{9}"
              hint="9 digits"
              value={form.panNumber}
              onChange={(e) => setForm({ ...form, panNumber: e.target.value })}
            />
            <Field
              label="Lead time (days)"
              type="number"
              min={0}
              max={365}
              value={form.leadTimeDays}
              onChange={(e) => setForm({ ...form, leadTimeDays: e.target.value })}
            />
          </div>
          <ErrorNote error={create.error} />
          <button className="btn primary" type="submit" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add supplier'}
          </button>
        </form>
      )}
    </>
  );
}
