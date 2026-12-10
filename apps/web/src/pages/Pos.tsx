import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useReducer, useRef, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  newIdempotencyKey,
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

const METHODS: PaymentMethod[] = ['cash', 'esewa', 'khalti', 'fonepay', 'card'];

export function Pos() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [items, dispatch] = useReducer(basketReducer, []);
  const [chosenLocationId, setLocationId] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [scanError, setScanError] = useState<unknown>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [pickCustomer, setPickCustomer] = useState(false);
  // One key per basket: a retried "Complete sale" never charges twice.
  const [saleKey, setSaleKey] = useState(newIdempotencyKey);

  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const defaultStore =
    locations.data?.items.find((l) => l.type === 'store') ?? locations.data?.items[0];
  const locationId = chosenLocationId || defaultStore?.id || '';

  const totals = basketTotals(items);
  const canDiscount = can('sales:discount');

  async function addByCode(code: string) {
    setScanError(null);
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

  const complete = useMutation({
    mutationFn: async () => {
      const { sale } = await api.post<{ sale: Sale }>(
        '/v1/sales',
        {
          locationId,
          ...(customer ? { customerId: customer.id } : {}),
          lines: items.map((i) => ({
            variantId: i.variantId,
            quantity: i.quantity,
            unitPriceMinor: i.unitPriceMinor,
            discountMinor: i.discountMinor,
          })),
          payments: [payment],
        },
        { idempotencyKey: saleKey },
      );
      return api.get<{ receipt: ReceiptData }>(`/v1/sales/${sale.id}/receipt`);
    },
    onSuccess: ({ receipt: r }) => {
      setReceipt(r);
      dispatch({ type: 'clear' });
      setCustomer(null);
      setTendered('');
      setReference('');
      setSaleKey(newIdempotencyKey());
      void queryClient.invalidateQueries({ queryKey: ['balances'] });
      void queryClient.invalidateQueries({ queryKey: ['sales'] });
    },
    onError: (err) => {
      // A rejected sale changed nothing, so the next attempt may use a fresh key.
      if (err instanceof ApiError && err.status >= 400 && err.status < 500)
        setSaleKey(newIdempotencyKey());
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
          <ItemSearch onPick={addVariant} />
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

function ItemSearch({ onPick }: { onPick: (style: Style, v: Style['variants'][number]) => void }) {
  const [q, setQ] = useState('');
  const styles = useQuery({
    queryKey: ['styles', q],
    queryFn: () => api.get<{ items: Style[] }>(`/v1/catalog/styles${qs({ q, limit: 20 })}`),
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
