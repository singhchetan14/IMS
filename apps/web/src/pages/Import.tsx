import type { ImportIssue, ImportMapping, ImportRow, ImportSummary } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router';
import { api, type Location } from '../api';
import { useAuth } from '../auth/AuthContext';
import { ErrorNote } from '../components/ui';
import { formatMoney } from '../lib/money';
import {
  csvDataUrl,
  errorReportCsv,
  fileProblem,
  remap,
  STATUS_LABEL,
  type RowStatus,
} from './importShared';

interface Preview {
  headers: string[];
  mapping: ImportMapping;
  fields: { field: string; label: string }[];
  totalRows: number;
  validRows: number;
  errors: ImportIssue[];
  rows: (ImportRow & { status: RowStatus })[];
  summary: ImportSummary;
}

const SAMPLE = [
  'Style Code,Product Name,Brand,Category,Colour,Size,Barcode,MRP,Qty',
  'HT1,Himal Trek,Himal,Hiking,Black,40,,"Rs 4,500",3',
  'HT1,Himal Trek,Himal,Hiking,Black,41,,4500,2',
].join('\n');

/** Products → Import: upload or paste a CSV, check the columns, preview, then import. */
export function Import() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [csv, setCsv] = useState('');
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ImportMapping | undefined>(undefined);
  const [locationId, setLocationId] = useState('');
  const [updateExisting, setUpdateExisting] = useState(true);
  // One key per preview, so a retried click never imports twice.
  const key = useRef(crypto.randomUUID());

  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const preview = useMutation({
    mutationFn: (m: ImportMapping | undefined) =>
      api.post<Preview>('/v1/catalog/import/preview', { csv, ...(m ? { mapping: m } : {}) }),
    onSuccess: (p) => {
      setMapping(p.mapping);
      key.current = crypto.randomUUID();
      commit.reset();
    },
  });
  const commit = useMutation({
    mutationFn: () =>
      api.post<{ summary: ImportSummary; replayed: boolean }>(
        '/v1/catalog/import/commit',
        {
          csv,
          mapping,
          updateExisting,
          ...(locationId ? { locationId } : {}),
        },
        { idempotencyKey: key.current },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['styles'] });
      void queryClient.invalidateQueries({ queryKey: ['balances'] });
    },
  });

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const problem = fileProblem(file);
    setFileNote(problem);
    if (problem) return;
    setCsv(await file.text());
    setMapping(undefined);
    preview.reset();
  }

  const p = preview.data;
  const hasStock = (p?.summary.stockLines ?? 0) > 0;
  const storeLocations = (locations.data?.items ?? []).filter((l) => l.type !== 'in_transit');
  const canCommit =
    !!p &&
    p.errors.length === 0 &&
    p.validRows > 0 &&
    (!hasStock || !!locationId) &&
    !commit.isPending;

  if (!can('catalog:write')) return <p>You do not have permission to import products.</p>;

  return (
    <section>
      <header className="page-head">
        <h1>Import products</h1>
        <Link className="btn" to="/products">
          Back to products
        </Link>
      </header>

      <div className="card stack">
        <h2>1. Choose a file</h2>
        <p className="muted small">
          Save your spreadsheet as CSV. One row per size. Columns can be in English or Nepali, for
          example Style Code, Name, Colour (रङ), Size (साइज), Price (मूल्य), Qty. Prices like
          &ldquo;Rs 2,499&rdquo; or &ldquo;रु २४९९&rdquo; work.{' '}
          <a href={csvDataUrl(SAMPLE)} download="ims-import-sample.csv">
            Download a sample
          </a>
        </p>
        <label className="field">
          <span>CSV file</span>
          <input type="file" accept=".csv,text/csv,.txt" onChange={(e) => void onFile(e)} />
        </label>
        {fileNote && <p className="error">{fileNote}</p>}
        <label className="field">
          <span>Or paste the rows</span>
          <textarea
            rows={5}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value);
              setMapping(undefined);
            }}
            placeholder={SAMPLE}
          />
        </label>
        <button
          type="button"
          className="btn primary"
          disabled={!csv.trim() || preview.isPending}
          onClick={() => preview.mutate(undefined)}
        >
          {preview.isPending ? 'Checking…' : 'Check the file'}
        </button>
        <ErrorNote error={preview.error} />
      </div>

      {p && mapping && (
        <div className="card stack">
          <h2>2. Match the columns</h2>
          <div className="grid-2">
            {p.fields.map(({ field, label }) => (
              <label key={field} className="field">
                <span>{label}</span>
                <select
                  value={mapping[field as keyof ImportMapping] ?? ''}
                  onChange={(e) => {
                    const next = remap(
                      mapping,
                      field,
                      e.target.value === '' ? null : Number(e.target.value),
                    );
                    setMapping(next);
                    preview.mutate(next);
                  }}
                >
                  <option value="">— not in file —</option>
                  {p.headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {p && (
        <div className="card stack">
          <h2>3. Check and import</h2>
          <p>
            {p.validRows} of {p.totalRows} rows are ready: {p.summary.stylesCreated} new products,{' '}
            {p.summary.variantsCreated} new sizes, {p.summary.variantsExisting} already there
            {hasStock ? `, ${p.summary.stockUnits} pairs of opening stock` : ''}.
          </p>
          {p.errors.length > 0 && (
            <div className="stack">
              <p className="error">
                Fix {p.errors.length} problem{p.errors.length === 1 ? '' : 's'} in the file, then
                check it again.{' '}
                <a href={csvDataUrl(errorReportCsv(p.errors))} download="import-problems.csv">
                  Download the list
                </a>
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th>Column</th>
                      <th>Problem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.errors.slice(0, 50).map((e, i) => (
                      <tr key={i}>
                        <td>{e.line}</td>
                        <td>{e.field ?? ''}</td>
                        <td>{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {p.rows.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>SKU</th>
                    <th>Product</th>
                    <th>Colour</th>
                    <th>Size</th>
                    <th>Price</th>
                    <th>Qty</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {p.rows.slice(0, 50).map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td>{r.sku}</td>
                      <td>{r.name}</td>
                      <td>{r.color}</td>
                      <td>{r.size}</td>
                      <td>{r.priceMinor !== undefined ? formatMoney(r.priceMinor) : ''}</td>
                      <td>{r.quantity ?? ''}</td>
                      <td>
                        <span className="badge">{STATUS_LABEL[r.status]}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {p.rows.length > 50 && <p className="muted small">Showing the first 50 rows.</p>}
            </div>
          )}
          {hasStock && (
            <label className="field">
              <span>Put the opening stock in</span>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)} required>
                <option value="">Choose a location</option>
                {storeLocations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="row">
            <input
              type="checkbox"
              checked={updateExisting}
              onChange={(e) => setUpdateExisting(e.target.checked)}
            />
            <span>Update name, brand, category and price of products that already exist</span>
          </label>
          <button
            type="button"
            className="btn primary"
            disabled={!canCommit}
            onClick={() => commit.mutate()}
          >
            {commit.isPending ? 'Importing…' : `Import ${p.validRows} rows`}
          </button>
          <ErrorNote error={commit.error} />
          {commit.data && (
            <p className="notice ok" role="status">
              Done: {commit.data.summary.stylesCreated} new products,{' '}
              {commit.data.summary.variantsCreated} new sizes
              {commit.data.summary.stockUnits
                ? `, ${commit.data.summary.stockUnits} pairs added to stock`
                : ''}
              .{commit.data.replayed ? ' (This import had already been applied.)' : ''}{' '}
              <Link to="/products">See products</Link>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
