import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  api,
  qs,
  type BrokenRunRow,
  type Location,
  type SellThroughRow,
  type StockAgingReport,
} from '../api';
import { Empty, ErrorNote, Loading } from '../components/ui';
import { bsOfIsoDate, dateTimeBoth, nepalToday } from '../lib/dates';
import { useI18n } from '../lib/i18n';
import { csvHref, monthStart, percent, rowLabel, type ReportTab } from './reportsShared';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
const TABS: { id: ReportTab; label: string }[] = [
  { id: 'sell-through', label: 'Sell-through' },
  { id: 'stock-aging', label: 'Stock aging' },
  { id: 'broken-size-runs', label: 'Broken size runs' },
];

export function Reports() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((x) => x.id === params.get('tab'))?.id ?? 'sell-through') as ReportTab;
  const [locationId, setLocationId] = useState('');
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });

  return (
    <section>
      <header className="page-head">
        <h1>{t('page.reports')}</h1>
      </header>
      <div className="row tabs" role="tablist" aria-label="Reports">
        {TABS.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            className={`chip toggle${tab === x.id ? ' on' : ''}`}
            onClick={() =>
              setParams(x.id === 'sell-through' ? {} : { tab: x.id }, { replace: true })
            }
          >
            {x.label}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor="report-location">Location</label>
        <select
          id="report-location"
          value={locationId}
          onChange={(e) => setLocationId(e.target.value)}
        >
          <option value="">All locations</option>
          {locations.data?.items.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.code})
            </option>
          ))}
        </select>
      </div>
      {tab === 'sell-through' && <SellThrough locationId={locationId} />}
      {tab === 'stock-aging' && <StockAging locationId={locationId} />}
      {tab === 'broken-size-runs' && <BrokenRuns locationId={locationId} />}
    </section>
  );
}

function DateField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { lang } = useI18n();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} />
      <small className="hint">BS {bsOfIsoDate(value, lang) || '—'}</small>
    </div>
  );
}

function SellThrough({ locationId }: { locationId: string }) {
  const today = nepalToday();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [groupBy, setGroupBy] = useState('variant');
  const filters = { from, to, groupBy, locationId: locationId || undefined };
  const report = useQuery({
    queryKey: ['report', 'sell-through', filters],
    queryFn: () => api.get<{ items: SellThroughRow[] }>(`/v1/reports/sell-through${qs(filters)}`),
    enabled: from <= to,
  });
  return (
    <div className="stack">
      <div className="grid-2">
        <DateField id="st-from" label="From" value={from} onChange={setFrom} />
        <DateField id="st-to" label="To" value={to} onChange={setTo} />
      </div>
      <div className="field">
        <label htmlFor="st-group">Group by</label>
        <select id="st-group" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
          <option value="variant">Each size and colour</option>
          <option value="style">Style</option>
          <option value="color">Style and colour</option>
          <option value="size">Size (all styles)</option>
        </select>
      </div>
      <a className="btn" href={csvHref(BASE, '/v1/reports/sell-through', filters)} download>
        Download CSV
      </a>
      <ErrorNote error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : report.data?.items.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col" className="num">
                  Opening
                </th>
                <th scope="col" className="num">
                  Received
                </th>
                <th scope="col" className="num">
                  Sold
                </th>
                <th scope="col" className="num">
                  Closing
                </th>
                <th scope="col" className="num">
                  Sell-through
                </th>
              </tr>
            </thead>
            <tbody>
              {report.data.items.map((r) => (
                <tr key={r.key}>
                  <td>{rowLabel(r)}</td>
                  <td className="num">{r.opening}</td>
                  <td className="num">{r.received}</td>
                  <td className="num">{r.sold}</td>
                  <td className="num">{r.closing}</td>
                  <td className="num">{percent(r.sellThroughPercent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>No stock movements in this period.</Empty>
      )}
    </div>
  );
}

function StockAging({ locationId }: { locationId: string }) {
  const { lang } = useI18n();
  const [asOf, setAsOf] = useState(nepalToday());
  const filters = { asOf, locationId: locationId || undefined };
  const report = useQuery({
    queryKey: ['report', 'stock-aging', filters],
    queryFn: () => api.get<StockAgingReport>(`/v1/reports/stock-aging${qs(filters)}`),
  });
  return (
    <div className="stack">
      <DateField id="aging-asof" label="As of" value={asOf} onChange={setAsOf} />
      <a className="btn" href={csvHref(BASE, '/v1/reports/stock-aging', filters)} download>
        Download CSV
      </a>
      <ErrorNote error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : report.data ? (
        <>
          <dl className="aging-totals">
            {Object.entries(report.data.totals).map(([bucket, units]) => (
              <div key={bucket} className="card">
                <dt>{bucket} days</dt>
                <dd>{units} pairs</dd>
              </div>
            ))}
          </dl>
          {report.data.rows.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col">Location</th>
                    <th scope="col" className="num">
                      On hand
                    </th>
                    <th scope="col">Last received</th>
                    <th scope="col" className="num">
                      Age
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.data.rows.map((r) => (
                    <tr key={`${r.variantId}-${r.locationId}`}>
                      <td>
                        {r.styleName} · {r.color} {r.size}
                        <div className="muted small">{r.sku}</div>
                      </td>
                      <td>{r.locationCode}</td>
                      <td className="num">{r.onHand}</td>
                      <td className="small">
                        {r.lastReceivedAt ? dateTimeBoth(r.lastReceivedAt, lang) : '—'}
                      </td>
                      <td className="num">
                        {r.ageDays} d <span className="badge">{r.bucket}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>No stock on hand.</Empty>
          )}
        </>
      ) : null}
    </div>
  );
}

function BrokenRuns({ locationId }: { locationId: string }) {
  const [coreSizes, setCoreSizes] = useState('');
  const filters = { coreSizes: coreSizes.trim() || undefined, locationId: locationId || undefined };
  const report = useQuery({
    queryKey: ['report', 'broken-size-runs', filters],
    queryFn: () => api.get<{ items: BrokenRunRow[] }>(`/v1/reports/broken-size-runs${qs(filters)}`),
  });
  return (
    <div className="stack">
      <div className="field">
        <label htmlFor="core-sizes">Core sizes (optional)</label>
        <input
          id="core-sizes"
          placeholder="e.g. 39, 40, 41, 42, 43"
          value={coreSizes}
          onChange={(e) => setCoreSizes(e.target.value)}
        />
        <small className="hint">
          Leave empty to use each style's sizes except the smallest and largest.
        </small>
      </div>
      <a className="btn" href={csvHref(BASE, '/v1/reports/broken-size-runs', filters)} download>
        Download CSV
      </a>
      <ErrorNote error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : report.data?.items.length ? (
        <ul className="product-list">
          {report.data.items.map((r) => (
            <li key={`${r.styleId}-${r.color}`} className="card">
              <strong>
                {r.styleName} · {r.color}
              </strong>
              <div className="chips" aria-label="Core sizes">
                {r.coreSizes.map((s) => (
                  <span key={s} className={`chip${r.missing.includes(s) ? ' missing' : ''}`}>
                    {s}
                    {r.missing.includes(s) ? ' (out)' : ''}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No broken size runs. Every style has its core sizes, or is fully sold out.</Empty>
      )}
    </div>
  );
}
