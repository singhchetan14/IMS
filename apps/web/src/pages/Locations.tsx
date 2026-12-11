import { LOCATION_TYPES, type CreateLocationInput } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, type Location } from '../api';
import { useAuth } from '../auth/AuthContext';
import { Empty, ErrorNote, Field, Loading } from '../components/ui';

const TYPE_LABEL: Record<string, string> = {
  store: 'Store',
  warehouse: 'Warehouse',
  display: 'Display',
  in_transit: 'In transit',
};

export function Locations() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const [form, setForm] = useState<CreateLocationInput>({ code: '', name: '', type: 'store' });
  const create = useMutation({
    mutationFn: () =>
      api.post('/v1/inventory/locations', { ...form, code: form.code.toUpperCase() }),
    onSuccess: () => {
      setForm({ code: '', name: '', type: 'store' });
      void queryClient.invalidateQueries({ queryKey: ['locations'] });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <section>
      <header className="page-head">
        <h1>Locations</h1>
      </header>
      <ErrorNote error={locations.error} />
      {locations.isPending ? (
        <Loading />
      ) : locations.data?.items.length ? (
        <ul className="list card">
          {locations.data.items.map((l) => (
            <li key={l.id}>
              <span>
                <strong>{l.name}</strong> <span className="muted small">{l.code}</span>
              </span>
              <span className="badge">{TYPE_LABEL[l.type] ?? l.type}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No locations yet.</Empty>
      )}

      {can('locations:manage') && (
        <form className="card stack" onSubmit={submit}>
          <h2>Add a location</h2>
          <div className="grid-2">
            <Field
              label="Name"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Field
              label="Code"
              required
              maxLength={32}
              pattern="[A-Za-z0-9_\-]+"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              hint="e.g. WH1"
            />
          </div>
          <div className="field">
            <label htmlFor="loc-type">Type</label>
            <select
              id="loc-type"
              value={form.type}
              onChange={(e) =>
                setForm({ ...form, type: e.target.value as CreateLocationInput['type'] })
              }
            >
              {LOCATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <ErrorNote error={create.error} />
          <button className="btn primary" type="submit" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add location'}
          </button>
        </form>
      )}
    </section>
  );
}
