import { requiresLocationScope, ROLES, type CreateUserInput, type Role } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, type Location, type SessionUser } from '../api';
import { useAuth } from '../auth/AuthContext';
import { Empty, ErrorNote, Field, Loading } from '../components/ui';

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  buyer: 'Buyer',
  warehouse: 'Warehouse',
  store_manager: 'Store manager',
  cashier: 'Cashier',
  accountant: 'Accountant',
  auditor: 'Auditor',
};

/** Roles the signed-in user may hand out: only owners can add another owner. */
export function assignableRoles(myRoles: readonly Role[]): Role[] {
  return ROLES.filter((r) => r !== 'owner' || myRoles.includes('owner'));
}

const EMPTY: CreateUserInput = { name: '', email: '', password: '', roles: ['cashier'] };

export function Users() {
  const { user, can } = useAuth();
  const queryClient = useQueryClient();
  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<{ items: SessionUser[] }>('/v1/users'),
  });
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const outlets = (locations.data?.items ?? []).filter((l) => l.type !== 'in_transit');
  const locName = new Map((locations.data?.items ?? []).map((l) => [l.id, l.code]));
  const [form, setForm] = useState<CreateUserInput>(EMPTY);
  // Store staff (store manager, cashier) only work at the outlets chosen here (#27).
  const scoped = requiresLocationScope(form.roles);
  const chosen = form.locationIds ?? [];
  const create = useMutation({
    mutationFn: () => api.post('/v1/users', { ...form, locationIds: scoped ? chosen : undefined }),
    onSuccess: () => {
      setForm(EMPTY);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
  });

  function toggleOutlet(id: string, on: boolean) {
    const next = on ? [...chosen, id] : chosen.filter((x) => x !== id);
    setForm({ ...form, locationIds: next });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <section>
      <header className="page-head">
        <h1>Staff</h1>
      </header>
      <ErrorNote error={users.error} />
      {users.isPending ? (
        <Loading />
      ) : users.data?.items.length ? (
        <ul className="list card">
          {users.data.items.map((u) => (
            <li key={u.id}>
              <span>
                <strong>{u.name}</strong> <span className="muted small">{u.email}</span>
              </span>
              <span>
                {u.roles.map((r) => (
                  <span key={r} className="badge">
                    {ROLE_LABEL[r] ?? r}
                  </span>
                ))}
                {u.locationIds && (
                  <span className="muted small" aria-label="Outlets">
                    {' '}
                    {u.locationIds.map((id) => locName.get(id) ?? '?').join(', ')}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No staff yet.</Empty>
      )}

      {can('users:manage') && (
        <form className="card stack" onSubmit={submit}>
          <h2>Add staff</h2>
          <p className="muted small">
            They sign in with your shop ID <strong>{user?.tenantSlug}</strong>, their email and this
            password.
          </p>
          <div className="grid-2">
            <Field
              label="Name"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Field
              label="Email"
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <Field
            label="Password"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            hint="At least 12 characters. Common passwords are refused."
          />
          <div className="field">
            <label htmlFor="user-role">Role</label>
            <select
              id="user-role"
              value={form.roles[0]}
              onChange={(e) => setForm({ ...form, roles: [e.target.value as Role] })}
            >
              {assignableRoles(user?.roles ?? []).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
          {scoped && (
            <fieldset className="field">
              <legend>Outlets</legend>
              <p className="muted small">They only see and sell stock at the outlets you tick.</p>
              {outlets.map((l) => (
                <label key={l.id} className="check">
                  <input
                    type="checkbox"
                    checked={chosen.includes(l.id)}
                    onChange={(e) => toggleOutlet(l.id, e.target.checked)}
                  />
                  {l.name} <span className="muted small">{l.code}</span>
                </label>
              ))}
            </fieldset>
          )}
          <ErrorNote error={create.error} />
          <button
            className="btn primary"
            type="submit"
            disabled={create.isPending || (scoped && chosen.length === 0)}
          >
            {create.isPending ? 'Adding…' : 'Add staff'}
          </button>
        </form>
      )}
    </section>
  );
}
