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

/** A staff account as the Staff page lists it. */
export interface StaffMember extends SessionUser {
  active: boolean;
  mfaEnabled: boolean;
  lastLoginAt: string | null;
}

/**
 * What the signed-in user may do to a staff member, mirroring the server rules: nobody
 * changes their own roles or deactivates themselves, and only owners act on owners.
 */
export function staffActions(
  me: { id: string; roles: readonly Role[] },
  target: { id: string; roles: readonly Role[] },
) {
  const self = me.id === target.id;
  const ownerOk = !target.roles.includes('owner') || me.roles.includes('owner');
  return {
    editRoles: !self && ownerOk,
    deactivate: !self && ownerOk,
    signOutEverywhere: !self && ownerOk,
  };
}

const EMPTY: CreateUserInput = { name: '', email: '', password: '', roles: ['cashier'] };

export function Users() {
  const { user, can } = useAuth();
  const queryClient = useQueryClient();
  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<{ items: StaffMember[] }>('/v1/users'),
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
            <StaffRow
              key={u.id}
              member={u}
              canManage={can('users:manage')}
              outlets={u.locationIds ? u.locationIds.map((id) => locName.get(id) ?? '?') : null}
            />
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

function StaffRow({
  member: u,
  canManage,
  outlets,
}: {
  member: StaffMember;
  canManage: boolean;
  outlets: string[] | null;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [roles, setRoles] = useState<Role[]>(u.roles);
  const [note, setNote] = useState<string | null>(null);
  const allowed = user ? staffActions(user, u) : null;
  const done = (message: string) => {
    setNote(message);
    void queryClient.invalidateQueries({ queryKey: ['users'] });
  };
  const save = useMutation({
    mutationFn: () => api.patch(`/v1/users/${u.id}`, { roles }),
    onSuccess: () => done('Roles saved. They need to sign in again.'),
  });
  const toggleActive = useMutation({
    mutationFn: () => api.post(`/v1/users/${u.id}/${u.active ? 'deactivate' : 'reactivate'}`),
    onSuccess: () => done(u.active ? 'Deactivated and signed out everywhere.' : 'Reactivated.'),
  });
  const revoke = useMutation({
    mutationFn: () => api.post(`/v1/users/${u.id}/sessions/revoke`),
    onSuccess: () => done('Signed out on every device.'),
  });
  const choices = assignableRoles(user?.roles ?? []);

  return (
    <li className="staff-row">
      <div className="staff-main">
        <span>
          <strong>{u.name}</strong> <span className="muted small">{u.email}</span>
          {!u.active && <span className="badge warn">Deactivated</span>}
          {u.mfaEnabled && <span className="badge">2FA</span>}
        </span>
        <span>
          {u.roles.map((r) => (
            <span key={r} className="badge">
              {ROLE_LABEL[r] ?? r}
            </span>
          ))}
          {outlets && (
            <span className="muted small" aria-label="Outlets">
              {' '}
              {outlets.join(', ')}
            </span>
          )}
          {canManage && allowed && (
            <button
              type="button"
              className="btn small ghost"
              aria-expanded={open}
              aria-label={`Manage ${u.name}`}
              onClick={() => {
                setOpen(!open);
                setRoles(u.roles);
                setNote(null);
              }}
            >
              Manage
            </button>
          )}
        </span>
      </div>
      {open && allowed && (
        <div className="staff-manage stack">
          {allowed.editRoles && (
            <fieldset>
              <legend>Roles</legend>
              <div className="chips">
                {choices.map((r) => {
                  const on = roles.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      className={`chip toggle${on ? ' on' : ''}`}
                      aria-pressed={on}
                      onClick={() => setRoles(on ? roles.filter((x) => x !== r) : [...roles, r])}
                    >
                      {ROLE_LABEL[r]}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn small primary"
                disabled={save.isPending || roles.length === 0}
                onClick={() => save.mutate()}
              >
                Save roles
              </button>
            </fieldset>
          )}
          <div className="actions">
            {allowed.deactivate && (
              <button
                type="button"
                className={`btn small${u.active ? ' danger' : ''}`}
                disabled={toggleActive.isPending}
                onClick={() => toggleActive.mutate()}
              >
                {u.active ? 'Deactivate' : 'Reactivate'}
              </button>
            )}
            {allowed.signOutEverywhere && u.active && (
              <button
                type="button"
                className="btn small"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate()}
              >
                Sign out everywhere
              </button>
            )}
          </div>
          <ErrorNote error={save.error ?? toggleActive.error ?? revoke.error} />
          {note && (
            <p className="notice ok" role="status">
              {note}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
