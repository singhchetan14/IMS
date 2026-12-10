import type { Receipt as ReceiptData } from '../api';
import { PAYMENT_LABELS } from '../lib/basket';
import { formatMoney } from '../lib/money';
import { dateTimeBoth } from '../lib/dates';

/** Printable receipt. Print styles in styles.css hide everything else on the page. */
export function Receipt({ receipt }: { receipt: ReceiptData }) {
  const t = receipt.totals;
  return (
    <article className="receipt" aria-label={`Receipt ${receipt.number}`}>
      <header className="receipt-head">
        {receipt.provisional && (
          <div className="provisional">PROVISIONAL: saved offline, not yet confirmed</div>
        )}
        <strong>{receipt.shop.name}</strong>
        {receipt.shop.location && <div>{receipt.shop.location}</div>}
        {receipt.shop.panNumber && <div>PAN/VAT: {receipt.shop.panNumber}</div>}
        <div>
          {receipt.number} · {dateTimeBoth(receipt.issuedAt)}
        </div>
        {receipt.customer && <div>Customer: {receipt.customer.name}</div>}
      </header>
      <table className="receipt-lines">
        <tbody>
          {receipt.lines.map((l) => (
            <tr key={l.lineNo}>
              <td>
                {l.description}
                <div className="small">
                  {l.quantity} × {formatMoney(l.unitPriceMinor)}
                  {l.discountMinor > 0 && ` − ${formatMoney(l.discountMinor)}`}
                  {l.returnedQuantity > 0 && ` (${l.returnedQuantity} returned)`}
                </div>
              </td>
              <td className="num">{formatMoney(l.lineTotalMinor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="receipt-totals">
        {t.discountMinor > 0 && (
          <>
            <dt>Discount</dt>
            <dd>−{formatMoney(t.discountMinor)}</dd>
          </>
        )}
        <dt>Taxable amount</dt>
        <dd>{formatMoney(t.taxableMinor)}</dd>
        <dt>VAT {t.vatRatePercent}%</dt>
        <dd>{formatMoney(t.vatMinor)}</dd>
        <dt className="grand">Total</dt>
        <dd className="grand">{formatMoney(t.totalMinor)}</dd>
        {receipt.payments.map((p, i) => (
          <PaymentRow key={i} label={PAYMENT_LABELS[p.method]} amountMinor={p.amountMinor} />
        ))}
        {t.changeMinor > 0 && (
          <>
            <dt>Change</dt>
            <dd>{formatMoney(t.changeMinor)}</dd>
          </>
        )}
      </dl>
      <footer className="receipt-foot small">
        Prices include {t.vatRatePercent}% VAT. Thank you!
      </footer>
    </article>
  );
}

function PaymentRow({ label, amountMinor }: { label: string; amountMinor: number }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{formatMoney(amountMinor)}</dd>
    </>
  );
}
