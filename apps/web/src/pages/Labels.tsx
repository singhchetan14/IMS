import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, qs, type LabelData, type Style } from '../api';
import { useAuth } from '../auth/AuthContext';
import { Barcode } from '../components/Barcode';
import { Empty, ErrorNote, Loading } from '../components/ui';
import { useI18n } from '../lib/i18n';
import { formatMoney } from '../lib/money';

/** Pick sizes, give them barcodes if needed, and print 38 × 25 mm labels. */
export function Labels() {
  const { can } = useAuth();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const focusStyle = params.get('style');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [copies, setCopies] = useState(1);
  const [sheet, setSheet] = useState<LabelData[] | null>(null);

  const styles = useQuery({
    queryKey: ['styles', query],
    queryFn: () => api.get<{ items: Style[] }>(`/v1/catalog/styles${qs({ q: query, limit: 100 })}`),
  });
  const list = (styles.data?.items ?? [])
    .filter((s) => s.active && (!focusStyle || s.id === focusStyle || query))
    .map((s) => ({ ...s, variants: s.variants.filter((v) => v.active) }));

  const assign = useMutation({
    mutationFn: () =>
      api.post<{ assigned: { variantId: string; barcode: string }[] }>(
        '/v1/catalog/barcodes/assign',
        {
          variantIds: picked.size ? [...picked] : undefined,
        },
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['styles'] }),
  });

  const build = useMutation({
    mutationFn: () =>
      api.get<{ items: LabelData[] }>(
        `/v1/catalog/labels${qs({ variantIds: [...picked].join(','), copies })}`,
      ),
    onSuccess: (data) => setSheet(data.items),
  });

  function toggle(ids: string[], on: boolean) {
    setPicked((cur) => {
      const next = new Set(cur);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  const missingBarcodes = list
    .flatMap((s) => s.variants)
    .filter((v) => picked.has(v.id) && !v.barcode).length;

  return (
    <section>
      <header className="page-head no-print">
        <h1>{t('page.labels')}</h1>
      </header>
      <div className="stack no-print">
        <div className="field">
          <label htmlFor="label-search" className="sr-only">
            Search products
          </label>
          <input
            id="label-search"
            type="search"
            placeholder="Search by name or code"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <ErrorNote error={styles.error} />
        {styles.isPending ? (
          <Loading />
        ) : list.length === 0 ? (
          <Empty>No products to label.</Empty>
        ) : (
          <ul className="product-list">
            {list.map((s) => {
              const ids = s.variants.map((v) => v.id);
              const all = ids.length > 0 && ids.every((id) => picked.has(id));
              return (
                <li key={s.id} className="card">
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={all}
                      onChange={(e) => toggle(ids, e.target.checked)}
                    />
                    <strong>{s.name}</strong>
                    <span className="muted small">{s.code}</span>
                  </label>
                  <div className="chips">
                    {s.variants.map((v) => (
                      <label key={v.id} className={`chip toggle${picked.has(v.id) ? ' on' : ''}`}>
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={picked.has(v.id)}
                          onChange={(e) => toggle([v.id], e.target.checked)}
                        />
                        {v.color} {v.size}
                        {v.width ? ` ${v.width}` : ''}
                        {!v.barcode && <span aria-label="no barcode"> •</span>}
                      </label>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="row">
          <label htmlFor="copies">Copies of each</label>
          <input
            id="copies"
            type="number"
            min={1}
            max={50}
            value={copies}
            onChange={(e) => setCopies(Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
            style={{ width: '5em' }}
          />
        </div>
        {missingBarcodes > 0 && can('catalog:write') && (
          <p className="muted small">
            {missingBarcodes} picked sizes have no barcode (marked •).{' '}
            <button
              type="button"
              className="btn small"
              onClick={() => assign.mutate()}
              disabled={assign.isPending}
            >
              Give them barcodes
            </button>
          </p>
        )}
        <ErrorNote error={assign.error ?? build.error} />
        <div className="row">
          <button
            type="button"
            className="btn primary"
            disabled={picked.size === 0 || build.isPending}
            onClick={() => build.mutate()}
          >
            {build.isPending ? 'Preparing…' : `Preview ${picked.size * copies} labels`}
          </button>
          {sheet && (
            <button type="button" className="btn" onClick={() => window.print()}>
              Print
            </button>
          )}
        </div>
      </div>
      {sheet && (
        <div className="label-sheet" aria-label="Labels">
          {sheet.map((l, i) => (
            <div key={`${l.variantId}-${i}`} className="label">
              <div className="label-name">{l.styleName}</div>
              <div className="label-meta">
                {l.color} · {l.size}
                {l.width ? ` ${l.width}` : ''}
              </div>
              <div className="label-price">{formatMoney(l.priceMinor, l.currency)}</div>
              <Barcode code={l.barcode} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
