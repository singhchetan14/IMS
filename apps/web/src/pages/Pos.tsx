import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useReducer, useRef, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  qs,
  type Customer,
  type Location,
  type PaymentMethod,
  type Receipt as ReceiptData,
  type Sale,
  type Style,
  type VariantSummary,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { Receipt } from '../components/Receipt';
import { Dialog, Empty, ErrorNote, Field } from '../components/ui';
import { basketReducer, basketTotals, buildPayment, PAYMENT_LABELS } from '../lib/basket';
import { formatMoney, parseMoney } from '../lib/money';
import { useOffline } from '../offline/OfflineContext';
import { enqueueSale, newSaleId, queuedQuantities, shouldQueue } from '../offline/queue';
import { provisionalReceipt } from '../offline/receipt';
import {
  findByCode,
  localAvailable,
  readSnapshot,
  refreshSnapshot,
  searchStyles,
  toVariantSummary,
} from '../offline/snapshot';
import type { CatalogSnapshot } from '../offline/db';

const METHODS: PaymentMethod[] = ['cash', 'esewa', 'khalti', 'fonepay', 'card'];

export function Pos() {
  const { can, user } = useAuth();
  const offline = useOffline();
  const queryClient = useQueryClient();
  const [items, dispatch] = useReducer(basketReducer, []);
  const [chosenLocationId, setLocationId] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [scanError, setScanError] = useState<unknown>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [savedOffline, setSavedOffline] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  // One id per basket, made on this device (UUIDv7). It is the Idempotency-Key, so a retried
  // "Complete sale", or a sale replayed after being saved offline, is never recorded twice.
  const [saleKey, setSaleKey] = useState(newSaleId);

  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const defaultStore =
    locations.data?.items.find((l) => l.type === 'store') ?? locations.data?.items[0];
  const locationId = chosenLocationId || defaultStore?.id || '';
  const locationName = locations.data?.items.find((l) => l.id === locationId)?.name ?? null;
  const tenantId = user?.tenantId ?? '';
  const scope = user?.locationIds ?? null;

  // The till's catalog and stock, kept on the device for selling without internet.
  const snapshot = useQuery({
    queryKey: ['pos-snapshot', tenantId, locationId, scope],
    enabled: Boolean(tenantId && locationId),
    queryFn: async (): Promise<CatalogSnapshot | null> => {
      if (navigator.onLine) {
        try {
          return await refreshSnapshot(api, tenantId, locationId, scope);
        } catch {
          // Fall back to the copy on the device.
        }
      }
      return (await readSnapshot(tenantId, locationId, scope).catch(() => undefined)) ?? null;
    },
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const pending = useQuery({
    queryKey: ['pos-pending', tenantId, offline.version],
    enabled: Boolean(tenantId),
    queryFn: () => queuedQuantities(tenantId).catch(() => new Map<string, number>()),
  });

  const totals = basketTotals(items);
  const canDiscount = can('sales:discount');

  function addFromDevice(code: string): boolean {
    const match = snapshot.data ? findByCode(snapshot.data, code) : null;
    if (!match) return false;
    addVariant(match.style, toVariantSummary(match));
    return true;
  }

  async function addByCode(code: string) {
    setScanError(null);
    if (!navigator.onLine) {
      if (!addFromDevice(code))
        setScanError(new Error(`No item with code ${code} on this device.`));
      return;
    }
    try {
      const { variant } = await api.get<{ variant: VariantSummary }>(
        `/v1/catalog/lookup/${encodeURIComponent(code)}`,
      );
      const { style } = await queryClient.fetchQuery({
        queryKey: ['style', variant.styleId],
        queryFn: () => api.get<{ style: Style }>(`/v1/catalog/styles/${variant.styleId}`),
        staleTime: 60_000,
      });
      addVariant(style, variant);
    } catch (err) {
      if (shouldQueue(err) && addFromDevice(code)) return;
      setScanError(err);
    }
  }

  function addVariant(
    style: Style,
    v: Pick<VariantSummary, 'id' | 'sku' | 'color' | 'size' | 'width'>,
  ) {
    if (style.priceMinor === null) {
      setScanError(new Error(`${style.name} has no price yet. Set one in Products.`));
      return;
    }
    dispatch({
      type: 'add',
      item: {
        variantId: v.id,
        sku: v.sku,
        label: [style.name, v.color, v.size, v.width].filter(Boolean).join(' '),
        unitPriceMinor: style.priceMinor,
      },
    });
  }

  const tenderedMinor = parseMoney(tendered);
  const payment = buildPayment(method, totals.totalMinor, tenderedMinor, reference);
  const change = payment.amountMinor - totals.totalMinor;
  const shortCash =
    method === 'cash' && tenderedMinor !== null && tenderedMinor < totals.totalMinor;

  async function saveOnDevice(
    body: CreateSaleBody,
  ): Promise<{ receipt: ReceiptData; queued: true }> {
    if (!user) throw new Error('Sign in again to sell.');
    const r = provisionalReceipt({
      saleId: saleKey,
      shopName: user.tenantSlug,
      locationName,
      customerName: customer?.name ?? null,
      issuedAt: new Date(),
      lines: items.map((i) => ({
        sku: i.sku,
        description: i.label,
        quantity: i.quantity,
        unitPriceMinor: i.unitPriceMinor,
        discountMinor: i.discountMinor,
      })),
      payments: body.payments,
    });
    await enqueueSale({ id: saleKey, tenantId: user.tenantId, userId: user.id, body, receipt: r });
    offline.changed();
    return { receipt: r, queued: true };
  }

  const complete = useMutation({
    mutationFn: async (): Promise<{ receipt: ReceiptData; queued: boolean }> => {
      const body: CreateSaleBody = {
        locationId,
        ...(customer ? { customerId: customer.id } : {}),
        lines: items.map((i) => ({
          variantId: i.variantId,
          quantity: i.quantity,
          unitPriceMinor: i.unitPriceMinor,
          discountMinor: i.discountMinor,
        })),
        payments: [payment],
      };
      if (!navigator.onLine) return saveOnDevice(body);
      let sale: Sale;
      try {
        ({ sale } = await api.post<{ sale: Sale }>('/v1/sales', body, {
          idempotencyKey: saleKey,
        }));
      } catch (err) {
        // No connection (or the server is down): keep selling, sync later with the same key.
        if (shouldQueue(err)) return saveOnDevice(body);
        throw err;
      }
      const { receipt: r } = await api.get<{ receipt: ReceiptData }>(
        `/v1/sales/${sale.id}/receipt`,
      );
      return { receipt: r, queued: false };
    },
    onSuccess: ({ receipt: r, queued }) => {
      setReceipt(r);
      setSavedOffline(queued);
      dispatch({ type: 'clear' });
      setCustomer(null);
      setTendered('');
      setReference('');
      setSaleKey(newSaleId());
      void queryClient.invalidateQueries({ queryKey: ['balances'] });
      void queryClient.invalidateQueries({ queryKey: ['sales'] });
    },
    onError: (err) => {
      // A rejected sale changed nothing, so the next attempt may use a fresh key.
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) setSaleKey(newSaleId());
    },
  });

  return (
    <section className="pos">
      <header className="page-head">
        <h1>Sell</h1>
        <label htmlFor="pos-location" className="sr-only">
          Location
        </label>
        <select
          id="pos-location"
          value={locationId}
          onChange={(e) => setLocationId(e.target.value)}
        >
          {locations.data?.items.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </header>

      <div className="pos-grid">
        <div className="stack">
          <ScanBox onCode={addByCode} />
          <ErrorNote error={scanError} />
          <ItemSearch onPick={addVariant} snapshot={snapshot.data ?? null} />
          {snapshot.data && (
            <p className="muted small" data-testid="device-copy">
              Items on this device: {snapshot.data.styles.length} styles, updated{' '}
              {new Date(snapshot.data.fetchedAt).toLocaleTimeString()}
              {snapshot.data.truncated && ' (large shop: only part of the catalog is saved)'}
            </p>
          )}
        </div>

        <div className="card stack basket" aria-label="Basket">
          <div className="row between">
            <h2>Basket</h2>
            <button type="button" className="btn small ghost" onClick={() => setPickCustomer(true)}>
              {customer ? `👤 ${customer.name}` : 'Add customer'}
            </button>
          </div>
          {items.length === 0 ? (
            <Empty>Scan a barcode or search for an item.</Empty>
          ) : (
            <ul className="list basket-lines">
              {items.map((i) => (
                <li key={i.variantId}>
                  <div>
                    <strong>{i.label}</strong>
                    <div className="muted small">
                      {i.sku} · {formatMoney(i.unitPriceMinor)}
                    </div>
                    <LowLocalStock
                      snapshot={snapshot.data ?? null}
                      variantId={i.variantId}
                      quantity={i.quantity}
                      queued={pending.data?.get(i.variantId) ?? 0}
                    />
                    {canDiscount && (
                      <label className="small discount">
                        Discount Rs{' '}
                        <input
                          inputMode="decimal"
                          aria-label={`Discount for ${i.label}`}
                          defaultValue={i.discountMinor ? String(i.discountMinor / 100) : ''}
                          onBlur={(e) =>
                            dispatch({
                              type: 'setDiscount',
                              variantId: i.variantId,
                              discountMinor: parseMoney(e.target.value) ?? 0,
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                  <div className="qty-stepper">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`One less ${i.label}`}
                      onClick={() =>
                        dispatch({
                          type: 'setQuantity',
                          variantId: i.variantId,
                          quantity: i.quantity - 1,
                        })
                      }
                    >
                      −
                    </button>
                    <span aria-live="polite">{i.quantity}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`One more ${i.label}`}
                      onClick={() =>
                        dispatch({
                          type: 'setQuantity',
                          variantId: i.variantId,
                          quantity: i.quantity + 1,
                        })
                      }
                    >
                      +
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <dl className="totals">
            <dt>VAT 13% (included)</dt>
            <dd>{formatMoney(totals.vatMinor)}</dd>
            {totals.discountMinor > 0 && (
              <>
                <dt>Discount</dt>
                <dd>−{formatMoney(totals.discountMinor)}</dd>
              </>
            )}
            <dt className="grand">Total</dt>
            <dd className="grand">{formatMoney(totals.totalMinor)}</dd>
          </dl>

          <fieldset className="pay-methods">
            <legend>Payment</legend>
            <div className="chips">
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`chip toggle${method === m ? ' on' : ''}`}
                  aria-pressed={method === m}
                  onClick={() => setMethod(m)}
                >
                  {PAYMENT_LABELS[m]}
                </button>
              ))}
            </div>
          </fieldset>
          {method === 'cash' ? (
            <Field
              label="Cash received (Rs)"
              inputMode="decimal"
              placeholder={formatMoney(totals.totalMinor).replace('Rs ', '')}
              value={tendered}
              onChange={(e) => setTendered(e.target.value)}
              hint={
                change > 0 ? `Change: ${formatMoney(change)}` : 'Leave empty for the exact amount'
              }
            />
          ) : (
            <Field
              label="Transaction reference (optional)"
              value={reference}
              maxLength={80}
              onChange={(e) => setReference(e.target.value)}
              hint={method === 'card' ? 'Never type the card number' : undefined}
            />
          )}
          {shortCash && <p className="error">Cash received is less than the total.</p>}
          <ErrorNote error={complete.error} />
          <button
            type="button"
            className="btn primary wide"
            disabled={items.length === 0 || !locationId || shortCash || complete.isPending}
            onClick={() => complete.mutate()}
          >
            {complete.isPending
              ? 'Completing…'
              : `Complete sale · ${formatMoney(totals.totalMinor)}`}
          </button>
        </div>
      </div>

      <Dialog title="Receipt" open={receipt !== null} onClose={() => setReceipt(null)}>
        {receipt && (
          <div className="stack">
            {savedOffline && (
              <p className="notice no-print" role="status">
                Saved on this device, will sync when the internet is back.
              </p>
            )}
            <Receipt receipt={receipt} />
            <div className="row no-print">
              <button type="button" className="btn" onClick={() => window.print()}>
                Print
              </button>
              <button type="button" className="btn primary" onClick={() => setReceipt(null)}>
                New sale
              </button>
            </div>
          </div>
        )}
      </Dialog>

      <CustomerPicker
        open={pickCustomer}
        onClose={() => setPickCustomer(false)}
        onPick={(c) => {
          setCustomer(c);
          setPickCustomer(false);
        }}
        onClear={customer ? () => setCustomer(null) : undefined}
      />
    </section>
  );
}

function ScanBox({ onCode }: { onCode: (code: string) => Promise<void> }) {
  const [code, setCode] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = code.trim();
    if (!value) return;
    setCode('');
    await onCode(value);
    ref.current?.focus();
  }
  return (
    <form className="card row scan" onSubmit={submit}>
      <label htmlFor="scan" className="sr-only">
        Barcode or SKU
      </label>
      <input
        id="scan"
        ref={ref}
        autoFocus
        autoComplete="off"
        placeholder="Scan barcode or type SKU"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <button type="submit" className="btn">
        Add
      </button>
    </form>
  );
}

function ItemSearch({
  onPick,
  snapshot,
}: {
  onPick: (style: Style, v: Style['variants'][number]) => void;
  snapshot: CatalogSnapshot | null;
}) {
  const [q, setQ] = useState('');
  const styles = useQuery({
    queryKey: ['styles', q, navigator.onLine],
    queryFn: async () => {
      const local = () => ({ items: snapshot ? searchStyles(snapshot, q) : [] });
      if (!navigator.onLine) return local();
      try {
        return await api.get<{ items: Style[] }>(`/v1/catalog/styles${qs({ q, limit: 20 })}`);
      } catch (err) {
        if (shouldQueue(err) && snapshot) return local();
        throw err;
      }
    },
    enabled: q.trim().length >= 2,
  });
  return (
    <div className="card stack">
      <label htmlFor="pos-search">Find an item</label>
      <input
        id="pos-search"
        type="search"
        placeholder="Name or style code"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <ErrorNote error={styles.error} />
      {styles.data?.items.map((s) => (
        <div key={s.id}>
          <strong>{s.name}</strong> <span className="muted small">{formatMoney(s.priceMinor)}</span>
          <div className="chips">
            {s.variants
              .filter((v) => v.active)
              .map((v) => (
                <button key={v.id} type="button" className="chip" onClick={() => onPick(s, v)}>
                  {v.color} {v.size}
                  {v.width ? ` ${v.width}` : ''}
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CustomerPicker({
  open,
  onClose,
  onPick,
  onClear,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (c: Customer) => void;
  onClear?: () => void;
}) {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const found = useQuery({
    queryKey: ['customers', q],
    queryFn: () => api.get<{ items: Customer[] }>(`/v1/customers${qs({ q, limit: 10 })}`),
    enabled: open,
  });
  const create = useMutation({
    mutationFn: () =>
      api.post<{ customer: Customer }>('/v1/customers', {
        name,
        ...(phone.trim() ? { phone } : {}),
      }),
    onSuccess: ({ customer }) => {
      setName('');
      setPhone('');
      onPick(customer);
    },
  });
  return (
    <Dialog title="Customer" open={open} onClose={onClose}>
      <div className="stack">
        <Field
          label="Search by name or phone"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <ul className="list">
          {found.data?.items.map((c) => (
            <li key={c.id}>
              <span>
                <strong>{c.name}</strong> <span className="muted small">{c.phone}</span>
              </span>
              <button type="button" className="btn small" onClick={() => onPick(c)}>
                Choose
              </button>
            </li>
          ))}
        </ul>
        {onClear && (
          <button type="button" className="btn ghost" onClick={onClear}>
            Remove customer from sale
          </button>
        )}
        {can('customers:manage') && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <h3>New customer</h3>
            <Field label="Name" required value={name} onChange={(e) => setName(e.target.value)} />
            <Field
              label="Phone (optional)"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              hint="e.g. 98XXXXXXXX"
            />
            <ErrorNote error={create.error} />
            <button type="submit" className="btn primary" disabled={create.isPending}>
              Add and choose
            </button>
          </form>
        )}
      </div>
    </Dialog>
  );
}

type CreateSaleBody = Parameters<typeof enqueueSale>[0]['body'];

/** While offline, warns when the device copy shows less stock than the basket holds. */
function LowLocalStock({
  snapshot,
  variantId,
  quantity,
  queued,
}: {
  snapshot: CatalogSnapshot | null;
  variantId: string;
  quantity: number;
  queued: number;
}) {
  if (!snapshot || navigator.onLine) return null;
  const available = localAvailable(snapshot, variantId, queued);
  if (available === null || available >= quantity) return null;
  return (
    <div className="small warn-text">
      This device shows only {Math.max(0, available)} left. The sale is saved and a manager will
      review it if stock runs short.
    </div>
  );
}
