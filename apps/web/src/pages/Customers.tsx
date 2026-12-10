import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, qs, type Customer } from '../api';
import { useAuth } from '../auth/AuthContext';
import { Empty, ErrorNote, Field, Loading } from '../components/ui';

export function Customers() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const customers = useQuery({
    queryKey: ['customers', q],
    queryFn: () => api.get<{ items: Customer[] }>(`/v1/customers${qs({ q, limit: 100 })}`),
  });
  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    footNotes: '',
    marketingConsent: false,
  });
  const create = useMutation({
    mutationFn: () =>
      api.post('/v1/customers', {
        name: form.name,
        marketingConsent: form.marketingConsent,
        ...(form.phone.trim() ? { phone: form.phone } : {}),
        ...(form.email.trim() ? { email: form.email } : {}),
        ...(form.footNotes.trim() ? { footNotes: form.footNotes } : {}),
      }),
    onSuccess: () => {
      setForm({ name: '', phone: '', email: '', footNotes: '', marketingConsent: false });
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
  });
  const consent = useMutation({
    mutationFn: (c: Customer) =>
      api.patch(`/v1/customers/${c.id}`, { marketingConsent: !c.marketingConsent }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['customers'] }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <section>
      <header className="page-head">
        <h1>Customers</h1>
      </header>
      <div className="row filters">
        <label htmlFor="cust-search" className="sr-only">
          Search customers
        </label>
        <input
          id="cust-search"
          type="search"
          placeholder="Search by name, phone or email"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <ErrorNote error={customers.error ?? consent.error} />
      {customers.isPending ? (
        <Loading />
      ) : customers.data?.items.length ? (
        <ul className="list card">
          {customers.data.items.map((c) => (
            <li key={c.id}>
              <span>
                <strong>{c.name}</strong>
                <div className="muted small">
                  {[c.phone, c.email].filter(Boolean).join(' · ') || 'No contact details'}
                  {c.footNotes ? ` · ${c.footNotes}` : ''}
                </div>
              </span>
              {can('customers:manage') ? (
                <label className="check small">
                  <input
                    type="checkbox"
                    checked={c.marketingConsent}
                    onChange={() => consent.mutate(c)}
                  />
                  Offers OK
                </label>
              ) : (
                c.marketingConsent && <span className="badge">Offers OK</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{q ? 'No customers match.' : 'No customers yet.'}</Empty>
      )}

      {can('customers:manage') && (
        <form className="card stack" onSubmit={submit}>
          <h2>Add a customer</h2>
          <div className="grid-2">
            <Field
              label="Name"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Field
              label="Phone"
              inputMode="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              hint="e.g. 98XXXXXXXX or 01-4XXXXXX"
            />
            <Field
              label="Email"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <Field
              label="Foot size notes"
              value={form.footNotes}
              maxLength={500}
              onChange={(e) => setForm({ ...form, footNotes: e.target.value })}
              hint="e.g. EU 42, wide"
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={form.marketingConsent}
              onChange={(e) => setForm({ ...form, marketingConsent: e.target.checked })}
            />
            Customer agrees to receive offers
          </label>
          <ErrorNote error={create.error} />
          <button className="btn primary" type="submit" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add customer'}
          </button>
        </form>
      )}
    </section>
  );
}
