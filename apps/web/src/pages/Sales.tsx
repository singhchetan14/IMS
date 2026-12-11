import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  api,
  newIdempotencyKey,
  type PaymentMethod,
  type Receipt as ReceiptData,
  type Sale,
  type Style,
  type VariantSummary,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { DeviceSales } from '../components/DeviceSales';
import { Receipt } from '../components/Receipt';
import { Dialog, Empty, ErrorNote, Loading } from '../components/ui';
import { PAYMENT_LABELS } from '../lib/basket';
import { formatMoney } from '../lib/money';
import { returnDifference, type ExchangeItem, type ReturnPick } from './salesShared';
import { dateTimeBoth } from '../lib/dates';
import { useI18n } from '../lib/i18n';

const STATUS_LABEL: Record<Sale['status'], string> = {
  completed: 'Completed',
  partially_returned: 'Part returned',
  returned: 'Returned',
};

export function Sales() {
  const { lang } = useI18n();
  const { can } = useAuth();
  const [openId, setOpenId] = useState<string | null>(null);
  const sales = useQuery({
    queryKey: ['sales'],
    queryFn: () => api.get<{ items: Sale[] }>('/v1/sales?limit=100'),
  });

  return (
    <section>
      <header className="page-head">
        <h1>Sales</h1>
      </header>
      <DeviceSales />
      <ErrorNote error={sales.error} />
      {sales.isPending ? (
        <Loading />
      ) : sales.data?.items.length ? (
        <ul className="list card">
          {sales.data.items.map((s) => (
            <li key={s.id}>
              <span>
                <strong>{s.number}</strong>{' '}
                <span className="muted small">{dateTimeBoth(s.createdAt, lang)}</span>
              </span>
              <span className="row">
                {s.status !== 'completed' && (
                  <span className="badge warn">{STATUS_LABEL[s.status]}</span>
                )}
                <span className="price">{formatMoney(s.totalMinor)}</span>
                <button type="button" className="btn small" onClick={() => setOpenId(s.id)}>
                  Open
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No sales yet.</Empty>
      )}
      <SaleDialog saleId={openId} canReturn={can('sales:return')} onClose={() => setOpenId(null)} />
    </section>
  );
}

function SaleDialog({
  saleId,
  canReturn,
  onClose,
}: {
  saleId: string | null;
  canReturn: boolean;
  onClose: () => void;
}) {
  const [returning, setReturning] = useState(false);
  const receipt = useQuery({
    queryKey: ['receipt', saleId],
    queryFn: () => api.get<{ receipt: ReceiptData }>(`/v1/sales/${saleId}/receipt`),
    enabled: saleId !== null,
  });
  const sale = useQuery({
    queryKey: ['sale', saleId],
    queryFn: () => api.get<{ sale: Sale }>(`/v1/sales/${saleId}`),
    enabled: saleId !== null,
  });
  function close() {
    setReturning(false);
    onClose();
  }
  return (
    <Dialog
      title={returning ? 'Return or exchange' : 'Sale'}
      open={saleId !== null}
      onClose={close}
    >
      <ErrorNote error={receipt.error ?? sale.error} />
      {returning && sale.data ? (
        <ReturnForm sale={sale.data.sale} onDone={() => setReturning(false)} />
      ) : receipt.data ? (
        <div className="stack">
          <Receipt receipt={receipt.data.receipt} />
          <div className="row no-print">
            <button type="button" className="btn" onClick={() => window.print()}>
              Print
            </button>
            {canReturn && receipt.data.receipt.status !== 'returned' && (
              <button type="button" className="btn primary" onClick={() => setReturning(true)}>
                Return or exchange
              </button>
            )}
          </div>
        </div>
      ) : (
        <Loading />
      )}
    </Dialog>
  );
}

function ReturnForm({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [picks, setPicks] = useState<Record<string, ReturnPick>>({});
  const [exchange, setExchange] = useState<ExchangeItem[]>([]);
  const [code, setCode] = useState('');
  const [lookupError, setLookupError] = useState<unknown>(null);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [key] = useState(newIdempotencyKey);
  const lines = sale.lines ?? [];
  const diff = returnDifference(lines, picks, exchange);

  async function addExchange() {
    setLookupError(null);
    try {
      const { variant } = await api.get<{ variant: VariantSummary }>(
        `/v1/catalog/lookup/${encodeURIComponent(code.trim())}`,
      );
      const { style } = await api.get<{ style: Style }>(`/v1/catalog/styles/${variant.styleId}`);
      if (style.priceMinor === null) throw new Error(`${style.name} has no price yet`);
      setExchange((x) => [
        ...x,
        {
          variantId: variant.id,
          label: `${style.name} ${variant.color} ${variant.size}`,
          unitPriceMinor: style.priceMinor!,
          quantity: 1,
        },
      ]);
      setCode('');
    } catch (err) {
      setLookupError(err);
    }
  }

  const submit = useMutation({
    mutationFn: () =>
      api.post(
        `/v1/sales/${sale.id}/returns`,
        {
          lines: Object.entries(picks)
            .filter(([, p]) => p.quantity > 0)
            .map(([orderLineId, p]) => ({ orderLineId, quantity: p.quantity, restock: p.restock })),
          exchangeLines: exchange.map((x) => ({
            variantId: x.variantId,
            quantity: x.quantity,
            unitPriceMinor: x.unitPriceMinor,
          })),
          ...(diff.owedMinor > 0
            ? { payments: [{ method, amountMinor: diff.owedMinor }] }
            : { refundMethod: method }),
        },
        { idempotencyKey: key },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sales'] });
      void queryClient.invalidateQueries({ queryKey: ['sale', sale.id] });
      void queryClient.invalidateQueries({ queryKey: ['receipt', sale.id] });
      void queryClient.invalidateQueries({ queryKey: ['balances'] });
      onDone();
    },
  });

  const anything = Object.values(picks).some((p) => p.quantity > 0);

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <p className="muted small">{sale.number}: choose what comes back.</p>
      <ul className="list">
        {lines.map((l) => {
          const left = l.quantity - l.returnedQuantity;
          const pick = picks[l.id] ?? { quantity: 0, restock: true };
          return (
            <li key={l.id}>
              <div>
                <strong>{l.description}</strong>
                <div className="muted small">
                  Sold {l.quantity}, {left} can come back · {formatMoney(l.lineTotalMinor)}
                </div>
                <label className="check small">
                  <input
                    type="checkbox"
                    checked={pick.restock}
                    onChange={(e) =>
                      setPicks({ ...picks, [l.id]: { ...pick, restock: e.target.checked } })
                    }
                  />
                  Put back in stock (untick if damaged)
                </label>
              </div>
              <label>
                <span className="sr-only">Quantity to return for {l.description}</span>
                <input
                  type="number"
                  min={0}
                  max={left}
                  className="qty-input"
                  value={pick.quantity}
                  disabled={left === 0}
                  onChange={(e) =>
                    setPicks({
                      ...picks,
                      [l.id]: {
                        ...pick,
                        quantity: Math.max(0, Math.min(left, Number(e.target.value) || 0)),
                      },
                    })
                  }
                />
              </label>
            </li>
          );
        })}
      </ul>

      <fieldset className="stack">
        <legend>Exchange for (optional)</legend>
        <div className="row">
          <label htmlFor="exch-code" className="sr-only">
            Barcode or SKU of the new item
          </label>
          <input
            id="exch-code"
            placeholder="Scan or type SKU, e.g. a size up"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={!code.trim()}
            onClick={() => void addExchange()}
          >
            Add
          </button>
        </div>
        <ErrorNote error={lookupError} />
        {exchange.map((x, i) => (
          <div key={`${x.variantId}-${i}`} className="row between">
            <span>
              {x.label} · {formatMoney(x.unitPriceMinor)}
            </span>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => setExchange(exchange.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
        ))}
      </fieldset>

      <p className="notice">
        {diff.owedMinor > 0
          ? `Customer pays ${formatMoney(diff.owedMinor)}`
          : `Refund ${formatMoney(diff.refundMinor)}`}
        <span className="muted small"> (estimate; the server works out the exact amount)</span>
      </p>
      <div className="chips">
        {(['cash', 'esewa', 'khalti', 'fonepay', 'card'] as PaymentMethod[]).map((m) => (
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
      <ErrorNote error={submit.error} />
      <button type="submit" className="btn primary" disabled={!anything || submit.isPending}>
        {submit.isPending ? 'Saving…' : 'Confirm'}
      </button>
    </form>
  );
}
