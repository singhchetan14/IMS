import type { SessionUser } from '@ims/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { QrCode } from '../components/QrCode';
import { ErrorNote, Field } from '../components/ui';
import { okToSignOut } from '../offline/signOutGuard';
import { ROLE_LABEL } from './Users';

/** Groups a base32 secret in fours so it can be typed into an app by hand. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

export function Account() {
  const { user, mfa, signOut } = useAuth();
  const navigate = useNavigate();
  return (
    <section>
      <header className="page-head">
        <h1>My account</h1>
        {/* Also here because phones have no sidebar footer. */}
        <button
          type="button"
          className="btn ghost"
          onClick={async () => {
            if (!(await okToSignOut(user))) return;
            await signOut();
            navigate('/signin');
          }}
        >
          Sign out
        </button>
      </header>
      <div className="card stack">
        <p>
          <strong>{user?.name}</strong> <span className="muted">{user?.email}</span>
        </p>
        <p className="muted small">
          {user?.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')} · shop {user?.tenantSlug}
        </p>
      </div>
      <TwoFactor enabled={mfa?.enabled ?? false} required={mfa?.enrolmentRequired ?? false} />
      <ChangePassword />
    </section>
  );
}

function TwoFactor({ enabled, required }: { enabled: boolean; required: boolean }) {
  const { reload } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);

  const start = useMutation({
    mutationFn: () => api.post<{ secret: string; otpauthUri: string }>('/v1/auth/mfa/totp/setup'),
    onSuccess: (res) => {
      setSetup(res);
      setCode('');
    },
  });
  const confirm = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/v1/auth/mfa/totp/confirm', { code }),
    onSuccess: async (res) => {
      setRecoveryCodes(res.recoveryCodes);
      setSetup(null);
      setCode('');
      await reload();
    },
  });
  const disable = useMutation({
    mutationFn: () => api.post('/v1/auth/mfa/disable', { code }),
    onSuccess: async () => {
      setDisabling(false);
      setCode('');
      setRecoveryCodes(null);
      await reload();
    },
  });

  function submitConfirm(e: FormEvent) {
    e.preventDefault();
    confirm.mutate();
  }
  function submitDisable(e: FormEvent) {
    e.preventDefault();
    disable.mutate();
  }

  return (
    <div className="card stack">
      <h2>Two-factor sign-in</h2>
      {recoveryCodes && (
        <div className="notice ok stack" role="status">
          <p>
            <strong>Two-factor sign-in is on.</strong> Save these recovery codes somewhere safe,
            away from your phone. Each works once if you lose your phone. They are shown only now.
          </p>
          <ol className="recovery-codes" aria-label="Recovery codes">
            {recoveryCodes.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ol>
          <button type="button" className="btn" onClick={() => setRecoveryCodes(null)}>
            I have saved them
          </button>
        </div>
      )}

      {enabled ? (
        <>
          <p>
            <span className="badge">On</span> You enter a code from your authenticator app each time
            you sign in.
          </p>
          {disabling ? (
            <form className="stack" onSubmit={submitDisable}>
              <Field
                label="Current code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                hint={
                  required
                    ? 'Your role should use two-factor sign-in; turning it off is not recommended.'
                    : 'Enter a code from your app to turn two-factor sign-in off.'
                }
              />
              <ErrorNote error={disable.error} />
              <div className="actions">
                <button className="btn danger" type="submit" disabled={disable.isPending}>
                  Turn off
                </button>
                <button type="button" className="btn ghost" onClick={() => setDisabling(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDisabling(true);
                  setCode('');
                }}
              >
                Turn off two-factor sign-in
              </button>
            </div>
          )}
        </>
      ) : setup ? (
        <form className="stack" onSubmit={submitConfirm}>
          <p>
            1. Scan this code with an authenticator app (Google Authenticator, Microsoft
            Authenticator, Aegis, 1Password…).
          </p>
          <QrCode text={setup.otpauthUri} label="QR code for your authenticator app" />
          <p className="muted small">
            Cannot scan? Enter this key in the app:{' '}
            <code data-testid="totp-secret">{groupSecret(setup.secret)}</code>
          </p>
          <p>2. Enter the 6-digit code the app shows.</p>
          <Field
            label="Code from the app"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <ErrorNote error={confirm.error} />
          <div className="actions">
            <button className="btn primary" type="submit" disabled={confirm.isPending}>
              Turn on
            </button>
            <button type="button" className="btn ghost" onClick={() => setSetup(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <p>
            {required
              ? 'Owners and admins must protect their account with a code from a phone app.'
              : 'Protect your account with a code from a phone app as well as your password.'}
          </p>
          <ErrorNote error={start.error} />
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => start.mutate()}
              disabled={start.isPending}
            >
              Set up two-factor sign-in
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ChangePassword() {
  const { setUser } = useAuth();
  const empty = { currentPassword: '', newPassword: '' };
  const [form, setForm] = useState(empty);
  const [done, setDone] = useState(false);
  const change = useMutation({
    mutationFn: () => api.post<{ user: SessionUser }>('/v1/auth/password', form),
    onSuccess: ({ user }) => {
      setForm(empty);
      setDone(true);
      setUser(user);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setDone(false);
    change.mutate();
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <h2>Change password</h2>
      <Field
        label="Current password"
        type="password"
        autoComplete="current-password"
        required
        value={form.currentPassword}
        onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
      />
      <Field
        label="New password"
        type="password"
        autoComplete="new-password"
        minLength={12}
        required
        value={form.newPassword}
        onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
        hint="At least 12 characters. Your other devices are signed out."
      />
      <ErrorNote error={change.error} />
      {done && (
        <p className="notice ok" role="status">
          Password changed. Other devices have been signed out.
        </p>
      )}
      <div className="actions">
        <button className="btn primary" type="submit" disabled={change.isPending}>
          Change password
        </button>
      </div>
    </form>
  );
}
