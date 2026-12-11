import type { CreateStyleInput } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, qs, type Style } from '../api';
import { useAuth } from '../auth/AuthContext';
import { Dialog, Empty, ErrorNote, Field, Loading } from '../components/ui';
import { formatMoney, parseMoney } from '../lib/money';
import { useI18n } from '../lib/i18n';
import { DEFAULT_SHOE_SIZES, splitList, variantsFromForm } from '../lib/sizeGrid';
import { ProductEdit } from './ProductEdit';

export function Products() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const { t } = useI18n();
  const styles = useQuery({
    queryKey: ['styles', query],
    queryFn: () => api.get<{ items: Style[] }>(`/v1/catalog/styles${qs({ q: query, limit: 100 })}`),
  });

  return (
    <section>
      <header className="page-head">
        <h1>{t('page.products')}</h1>
        {can('catalog:write') && (
          <div className="row">
            <Link className="btn" to="/products/import">
              Import
            </Link>
            <button type="button" className="btn primary" onClick={() => setAdding(true)}>
              Add product
            </button>
          </div>
        )}
      </header>
      <div className="field">
        <label htmlFor="product-search" className="sr-only">
          Search products
        </label>
        <input
          id="product-search"
          type="search"
          placeholder="Search by name or code"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <ErrorNote error={styles.error} />
      {styles.isPending ? (
        <Loading />
      ) : styles.data?.items.length ? (
        <ul className="product-list">
          {styles.data.items.map((s) => (
            <li key={s.id} className={`card${s.active ? '' : ' archived'}`}>
              <div className="row between">
                <div>
                  <strong>{s.name}</strong>
                  {!s.active && <span className="badge">Archived</span>}
                  <div className="muted small">
                    {s.code}
                    {s.brand ? ` · ${s.brand}` : ''}
                    {s.category ? ` · ${s.category}` : ''}
                  </div>
                </div>
                <div className="row">
                  <span className="price">{formatMoney(s.priceMinor, s.currency)}</span>
                  {can('catalog:write') && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setEditing(s.id)}
                      aria-label={`Edit ${s.name}`}
                    >
                      Edit
                    </button>
                  )}
                </div>
              </div>
              <div className="chips" aria-label="Variants">
                {s.variants.map((v) => (
                  <span key={v.id} className={`chip${v.active ? '' : ' strike'}`} title={v.sku}>
                    {v.color} {v.size}
                    {v.width ? ` ${v.width}` : ''}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>
          {query ? 'No products match your search.' : 'No products yet. Add your first one.'}
        </Empty>
      )}
      <Dialog title="Add product" open={adding} onClose={() => setAdding(false)}>
        <AddProductForm onDone={() => setAdding(false)} />
      </Dialog>
      <Dialog title="Edit product" open={editing !== null} onClose={() => setEditing(null)}>
        {editing && <ProductEdit styleId={editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </section>
  );
}

function AddProductForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: '',
    code: '',
    brand: '',
    category: '',
    price: '',
    colors: '',
    widths: '',
    sizes: [] as string[],
    customSize: '',
  });
  const variants = variantsFromForm(form);
  const priceMinor = parseMoney(form.price);
  const priceInvalid = form.price.trim() !== '' && priceMinor === null;

  const create = useMutation({
    mutationFn: (body: CreateStyleInput) => api.post<{ style: Style }>('/v1/catalog/styles', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['styles'] });
      onDone();
    },
  });

  function toggleSize(size: string) {
    setForm((f) => ({
      ...f,
      sizes: f.sizes.includes(size) ? f.sizes.filter((s) => s !== size) : [...f.sizes, size],
    }));
  }

  function addCustomSizes() {
    const extra = splitList(form.customSize).filter((s) => !form.sizes.includes(s));
    setForm((f) => ({ ...f, sizes: [...f.sizes, ...extra], customSize: '' }));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (variants.length === 0 || priceInvalid) return;
    create.mutate({
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      brand: form.brand.trim() || undefined,
      category: form.category.trim() || undefined,
      sizeSystem: 'EU',
      currency: 'NPR',
      priceMinor: priceMinor ?? undefined,
      variants,
    });
  }

  const sizeOptions = [...new Set([...DEFAULT_SHOE_SIZES, ...form.sizes])];

  return (
    <form onSubmit={submit} className="stack">
      <Field
        label="Name"
        required
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
      />
      <Field
        label="Code"
        required
        pattern="[A-Za-z0-9._\-]+"
        value={form.code}
        onChange={(e) => setForm({ ...form, code: e.target.value })}
        hint="Short code used in SKUs, e.g. RUN100"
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
        onChange={(e) => setForm({ ...form, price: e.target.value })}
        aria-invalid={priceInvalid}
        hint={priceInvalid ? 'Enter a number like 2499 or 2499.50' : 'Selling price including VAT'}
      />
      <Field
        label="Colours"
        required
        value={form.colors}
        onChange={(e) => setForm({ ...form, colors: e.target.value })}
        hint="Separate with commas, e.g. Black, White"
      />
      <fieldset className="field">
        <legend>Sizes (EU)</legend>
        <div className="chips">
          {sizeOptions.map((s) => (
            <button
              type="button"
              key={s}
              className={`chip toggle ${form.sizes.includes(s) ? 'on' : ''}`}
              aria-pressed={form.sizes.includes(s)}
              onClick={() => toggleSize(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="row">
          <label htmlFor="custom-size" className="sr-only">
            Other sizes
          </label>
          <input
            id="custom-size"
            placeholder="Other sizes, e.g. 46, 47"
            value={form.customSize}
            onChange={(e) => setForm({ ...form, customSize: e.target.value })}
          />
          <button type="button" className="btn" onClick={addCustomSizes}>
            Add
          </button>
        </div>
      </fieldset>
      <Field
        label="Widths (optional)"
        value={form.widths}
        onChange={(e) => setForm({ ...form, widths: e.target.value })}
        hint="e.g. M, W. Leave empty if the shoe comes in one width."
      />
      <p className="muted small" aria-live="polite">
        {variants.length
          ? `${variants.length} variants will be created, e.g. ${variants[0]?.sku}`
          : 'Pick a code, at least one colour and one size.'}
      </p>
      <ErrorNote error={create.error} />
      <button
        className="btn primary wide"
        type="submit"
        disabled={create.isPending || variants.length === 0}
      >
        {create.isPending ? 'Saving…' : 'Save product'}
      </button>
    </form>
  );
}
