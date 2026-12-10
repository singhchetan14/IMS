import type { UpdateStyleInput, VariantInput } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Style, type Variant } from '../api';
import { ErrorNote, Field, Loading } from '../components/ui';
import { DEFAULT_SHOE_SIZES, splitList } from '../lib/sizeGrid';
import { newSizeVariants, styleChanges, styleToForm } from './productEditShared';

/** Edit, archive and extend one style. Reads a fresh copy so its ETag is current. */
export function ProductEdit({ styleId, onDone }: { styleId: string; onDone: () => void }) {
  const style = useQuery({
    queryKey: ['style', styleId],
    queryFn: () => api.get<{ style: Style }>(`/v1/catalog/styles/${styleId}`),
    staleTime: 0,
  });
  if (style.isPending) return <Loading />;
  if (!style.data) return <ErrorNote error={style.error} />;
  return <EditForm key={style.data.style.etag} style={style.data.style} onDone={onDone} />;
}

function EditForm({ style, onDone }: { style: Style; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(styleToForm(style));
  const [sizes, setSizes] = useState<string[]>([]);
  const [customSize, setCustomSize] = useState('');
  const changes = styleChanges(style, form);
  const additions = newSizeVariants(style, sizes);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['styles'] });
    void queryClient.invalidateQueries({ queryKey: ['style', style.id] });
  };

  const save = useMutation({
    mutationFn: (body: UpdateStyleInput) =>
      api.patch<{ style: Style }>(`/v1/catalog/styles/${style.id}`, body, {
        headers: { 'If-Match': style.etag ?? '' },
      }),
    onSuccess: () => {
      refresh();
      onDone();
    },
  });

  const toggleVariant = useMutation({
    mutationFn: (v: Variant) =>
      api.patch<{ variant: Variant }>(
        `/v1/catalog/variants/${v.id}`,
        { active: !v.active },
        { headers: { 'If-Match': v.etag ?? '' } },
      ),
    onSuccess: refresh,
  });

  const addSizes = useMutation({
    mutationFn: (variants: VariantInput[]) =>
      api.post(`/v1/catalog/styles/${style.id}/variants`, { variants }),
    onSuccess: () => {
      setSizes([]);
      refresh();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (changes && changes !== 'invalid-price') save.mutate(changes);
  }

  const existingSizes = new Set(style.variants.map((v) => v.size));
  const sizeOptions = [...new Set([...DEFAULT_SHOE_SIZES, ...sizes])].filter(
    (s) => !existingSizes.has(s),
  );

  return (
    <div className="stack">
      <form onSubmit={submit} className="stack" aria-label="Product details">
        <Field
          label="Name"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <div className="grid-2">
          <Field
            label="Brand"
            value={form.brand}
            onChange={(e) => setForm({ ...form, brand: e.target.value })}
          />
          <Field
            label="Category"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          />
        </div>
        <Field
          label="Price (Rs)"
          inputMode="decimal"
          value={form.price}
          aria-invalid={changes === 'invalid-price'}
          hint={
            changes === 'invalid-price' ? 'Enter a number like 2499 or 2499.50' : 'Including VAT'
          }
          onChange={(e) => setForm({ ...form, price: e.target.value })}
        />
        <ErrorNote error={save.error} />
        <div className="row">
          <button
            type="submit"
            className="btn primary"
            disabled={!changes || changes === 'invalid-price' || save.isPending}
          >
            {save.isPending ? 'Saving…' : 'Save changes'}
          </button>
          <button
            type="button"
            className={`btn ${style.active ? 'danger' : ''}`}
            disabled={save.isPending}
            onClick={() => save.mutate({ active: !style.active })}
          >
            {style.active ? 'Archive product' : 'Restore product'}
          </button>
        </div>
        {style.active ? (
          <p className="muted small">Archived products and sizes cannot be sold or received.</p>
        ) : (
          <p className="muted small">This product is archived. Restore it to sell it again.</p>
        )}
      </form>

      <fieldset className="field">
        <legend>Sizes and colours</legend>
        <ul className="variant-rows">
          {style.variants.map((v) => (
            <li key={v.id} className="row between">
              <span className={v.active ? '' : 'muted strike'}>
                {v.color} {v.size}
                {v.width ? ` ${v.width}` : ''} <span className="muted small">{v.sku}</span>
              </span>
              <button
                type="button"
                className="btn small"
                disabled={toggleVariant.isPending || (!v.active && !style.active)}
                onClick={() => toggleVariant.mutate(v)}
              >
                {v.active ? 'Archive' : 'Restore'}
              </button>
            </li>
          ))}
        </ul>
        <ErrorNote error={toggleVariant.error} />
      </fieldset>

      {style.active && (
        <fieldset className="field">
          <legend>Add sizes</legend>
          <div className="chips">
            {sizeOptions.map((s) => (
              <button
                type="button"
                key={s}
                className={`chip toggle ${sizes.includes(s) ? 'on' : ''}`}
                aria-pressed={sizes.includes(s)}
                onClick={() =>
                  setSizes((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]))
                }
              >
                {s}
              </button>
            ))}
          </div>
          <div className="row">
            <label htmlFor="edit-custom-size" className="sr-only">
              Other sizes
            </label>
            <input
              id="edit-custom-size"
              placeholder="Other sizes, e.g. 46"
              value={customSize}
              onChange={(e) => setCustomSize(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              onClick={() => {
                setSizes((cur) => [...new Set([...cur, ...splitList(customSize)])]);
                setCustomSize('');
              }}
            >
              Add
            </button>
          </div>
          <p className="muted small" aria-live="polite">
            {additions.length
              ? `${additions.length} new variants, e.g. ${additions[0]?.sku}`
              : 'Pick sizes to add.'}
          </p>
          <ErrorNote error={addSizes.error} />
          <button
            type="button"
            className="btn"
            disabled={additions.length === 0 || addSizes.isPending}
            onClick={() => addSizes.mutate(additions)}
          >
            {addSizes.isPending ? 'Adding…' : 'Add sizes'}
          </button>
        </fieldset>
      )}

      <Link to={`/labels?style=${style.id}`} className="btn ghost">
        Print labels for this product
      </Link>
    </div>
  );
}
