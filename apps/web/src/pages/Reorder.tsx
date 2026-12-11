import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  api,
  qs,
  type DefaultRule,
  type Location,
  type ReorderRule,
  type Style,
  type Supplier,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { Empty, ErrorNote, Field, Loading } from '../components/ui';
import { buildRuleRows, parseRule, toStyleRulesBody, type RuleRow } from './reorderShared';

/** Reorder settings: the shop's default rule and per-size rules for one style at one location. */
export function Reorder() {
  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Reorder points</h1>
          <p className="muted">
            An item is low when its available stock reaches the reorder point. Suggested orders fill
            it back up to the maximum.
          </p>
        </div>
      </header>
      <DefaultRuleCard />
      <StyleRules />
    </section>
  );
}

function DefaultRuleCard() {
  const current = useQuery({
    queryKey: ['default-rule'],
    queryFn: () => api.get<{ rule: DefaultRule }>('/v1/replenishment/default-rule'),
  });
  if (current.error) return <ErrorNote error={current.error} />;
  if (!current.data) return <Loading />;
  const { rule } = current.data;
  return <DefaultRuleForm key={`${rule.reorderPoint}:${rule.max}`} initial={rule} />;
}

function DefaultRuleForm({ initial }: { initial: DefaultRule }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [reorderPoint, setReorderPoint] = useState(String(initial.reorderPoint));
  const [max, setMax] = useState(String(initial.max));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (rule: DefaultRule) => api.put('/v1/replenishment/default-rule', rule),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['default-rule'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseRule({ min: '0', max, reorderPoint });
    if (typeof parsed === 'string') return setError(parsed);
    setError(null);
    save.mutate({ reorderPoint: parsed.reorderPoint, max: parsed.max });
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <h2>Default for every item</h2>
      <p className="muted">Used for items that have no rule of their own.</p>
      <div className="row">
        <Field
          label="Reorder at"
          type="number"
          inputMode="numeric"
          min={0}
          value={reorderPoint}
          onChange={(e) => setReorderPoint(e.target.value)}
          disabled={!can('replenishment:manage')}
        />
        <Field
          label="Fill up to"
          type="number"
          inputMode="numeric"
          min={0}
          value={max}
          onChange={(e) => setMax(e.target.value)}
          disabled={!can('replenishment:manage')}
        />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ErrorNote error={save.error} />
      {save.isSuccess && <p role="status">Saved.</p>}
      {can('replenishment:manage') && (
        <button type="submit" className="btn primary" disabled={save.isPending}>
          Save default
        </button>
      )}
    </form>
  );
}

function StyleRules() {
  const { can } = useAuth();
  const [styleId, setStyleId] = useState('');
  const [pickedLocation, setPickedLocation] = useState('');

  const styles = useQuery({
    queryKey: ['styles', ''],
    queryFn: () => api.get<{ items: Style[] }>('/v1/catalog/styles?limit=200'),
  });
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get<{ items: Supplier[] }>('/v1/purchasing/suppliers?limit=200'),
    enabled: can('purchasing:read'),
  });
  const locationId = pickedLocation || locations.data?.items[0]?.id || '';
  const rules = useQuery({
    queryKey: ['reorder-rules', styleId, locationId],
    queryFn: () =>
      api.get<{ items: ReorderRule[] }>(`/v1/replenishment/rules${qs({ styleId, locationId })}`),
    enabled: Boolean(styleId && locationId),
  });
  const style = styles.data?.items.find((s) => s.id === styleId);

  return (
    <div className="card stack">
      <h2>Rules by size</h2>
      <div className="row">
        <div className="field">
          <label htmlFor="rule-style">Product</label>
          <select id="rule-style" value={styleId} onChange={(e) => setStyleId(e.target.value)}>
            <option value="">Choose a product…</option>
            {styles.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="rule-location">Location</label>
          <select
            id="rule-location"
            value={locationId}
            onChange={(e) => setPickedLocation(e.target.value)}
          >
            {locations.data?.items.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <ErrorNote error={styles.error ?? locations.error ?? rules.error} />
      {!style ? (
        <Empty>Choose a product to set reorder points for each size.</Empty>
      ) : !rules.data ? (
        <Loading />
      ) : (
        <RuleEditor
          key={`${style.id}:${locationId}`}
          style={style}
          locationId={locationId}
          rules={rules.data.items}
          suppliers={can('purchasing:read') ? (suppliers.data?.items ?? []) : null}
        />
      )}
    </div>
  );
}

const START_RULE = { min: 0, max: 6, reorderPoint: 2 };

function RuleEditor({
  style,
  locationId,
  rules,
  suppliers,
}: {
  style: Style;
  locationId: string;
  rules: ReorderRule[];
  suppliers: Supplier[] | null;
}) {
  const { can } = useAuth();
  const canManage = can('replenishment:manage');
  const queryClient = useQueryClient();
  const [base, setBase] = useState({
    min: String(START_RULE.min),
    max: String(START_RULE.max),
    reorderPoint: String(START_RULE.reorderPoint),
  });
  const [rows, setRows] = useState<RuleRow[]>(() =>
    buildRuleRows(
      style.variants.filter((v) => v.active),
      rules,
      START_RULE,
    ),
  );
  const [supplierId, setSupplierId] = useState(
    () => rules.find((r) => r.preferredSupplierId)?.preferredSupplierId ?? '',
  );
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (body: unknown) => api.put('/v1/replenishment/rules/style', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['reorder-rules'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  function setCell(variantId: string, field: 'min' | 'max' | 'reorderPoint', value: string) {
    setRows((rs) => rs.map((r) => (r.variantId === variantId ? { ...r, [field]: value } : r)));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const baseRule = parseRule(base);
    if (typeof baseRule === 'string') return setError(`All sizes: ${baseRule}`);
    const body = toStyleRulesBody(rows, baseRule);
    if (typeof body === 'string') return setError(body);
    setError(null);
    const preferredSupplierId = supplierId || null;
    save.mutate({
      styleId: style.id,
      locationId,
      rule: { ...body.rule, preferredSupplierId },
      overrides: body.overrides.map((o) => ({ ...o, rule: { ...o.rule, preferredSupplierId } })),
    });
  }

  return (
    <form className="stack" onSubmit={submit}>
      {suppliers && (
        <div className="field">
          <label htmlFor="rule-supplier">Preferred supplier</label>
          <select
            id="rule-supplier"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            disabled={!canManage}
          >
            <option value="">None</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <fieldset className="stack" disabled={!canManage}>
        <legend>All sizes</legend>
        <div className="row">
          <Field
            label="Min"
            type="number"
            inputMode="numeric"
            min={0}
            value={base.min}
            onChange={(e) => setBase({ ...base, min: e.target.value })}
          />
          <Field
            label="Reorder at"
            type="number"
            inputMode="numeric"
            min={0}
            value={base.reorderPoint}
            onChange={(e) => setBase({ ...base, reorderPoint: e.target.value })}
          />
          <Field
            label="Fill up to"
            type="number"
            inputMode="numeric"
            min={0}
            value={base.max}
            onChange={(e) => setBase({ ...base, max: e.target.value })}
          />
        </div>
        <button
          type="button"
          className="btn small"
          onClick={() => setRows((rs) => rs.map((r) => ({ ...r, ...base })))}
        >
          Apply to all sizes
        </button>
      </fieldset>

      <div className="table-wrap">
        <table className="rule-grid">
          <caption className="sr-only">Reorder rule per size</caption>
          <thead>
            <tr>
              <th scope="col">Size</th>
              <th scope="col">Min</th>
              <th scope="col">Reorder at</th>
              <th scope="col">Fill up to</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.variantId}>
                <th scope="row">{r.label}</th>
                {(['min', 'reorderPoint', 'max'] as const).map((f) => (
                  <td key={f}>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      aria-label={`${r.label} ${FIELD_LABEL[f]}`}
                      value={r[f]}
                      onChange={(e) => setCell(r.variantId, f, e.target.value)}
                      disabled={!canManage}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ErrorNote error={save.error} />
      {save.isSuccess && <p role="status">Saved rules for {rows.length} sizes.</p>}
      {canManage && (
        <button type="submit" className="btn primary wide" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save rules'}
        </button>
      )}
    </form>
  );
}

const FIELD_LABEL = { min: 'min', reorderPoint: 'reorder at', max: 'fill up to' } as const;
