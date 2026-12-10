import type { SessionUser } from '@ims/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../api';
import { useAuth } from '../auth/AuthContext';
import { ErrorNote, Field } from '../components/ui';

export function SignIn() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ tenantSlug: '', email: '', password: '' });
  const [needsCode, setNeedsCode] = useState(false);
  const login = useMutation({
    mutationFn: () =>
      api.post<{ user: SessionUser } | { mfaRequired: true }>('/v1/auth/login', form),
    onSuccess: (res) => {
      if ('mfaRequired' in res) {
        setNeedsCode(true);
        return;
      }
      setUser(res.user);
      navigate('/');
    },
  });

  const resend = useMutation({
    mutationFn: () =>
      api.post('/v1/auth/email/resend', { tenantSlug: form.tenantSlug, email: form.email }),
  });
  const unverified = login.error instanceof ApiError && login.error.code === 'EMAIL_NOT_VERIFIED';

  function submit(e: FormEvent) {
    e.preventDefault();
    resend.reset();
    login.mutate();
  }

  if (needsCode) {
    return (
      <SecondStep
        onDone={(user) => {
          setUser(user);
          navigate('/');
        }}
        onRestart={() => {
          setNeedsCode(false);
          setForm({ ...form, password: '' });
          login.reset();
        }}
      />
    );
  }

  return (
    <div className="auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Sign in</h1>
        <Field
          label="Shop ID"
          name="tenantSlug"
          autoComplete="organization"
          required
          value={form.tenantSlug}
          onChange={(e) => setForm({ ...form, tenantSlug: e.target.value })}
          hint="The short name you chose when you signed up, e.g. sole-mates"
        />
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
        <ErrorNote error={login.error} />
        {unverified && (
          <p>
            {resend.isSuccess ? (
              <span role="status">
                If the address is waiting for confirmation, a new link is on its way.
              </span>
            ) : (
              <button
                type="button"
                className="btn small"
                disabled={resend.isPending}
                onClick={() => resend.mutate()}
              >
                Send the link again
              </button>
            )}
          </p>
        )}
        <button className="btn primary wide" type="submit" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="muted center">
          New shop? <Link to="/signup">Create an account</Link>
        </p>
      </form>
    </div>
  );
}

/** Second sign-in step: a code from the authenticator app, or a one-time recovery code. */
export function SecondStep({
  onDone,
  onRestart,
}: {
  onDone: (user: SessionUser) => void;
  onRestart: () => void;
}) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState('');
  const verify = useMutation({
    mutationFn: () =>
      api.post<{ user: SessionUser }>(
        '/v1/auth/mfa/verify',
        useRecovery ? { recoveryCode: code } : { code },
      ),
    onSuccess: ({ user }) => onDone(user),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    verify.mutate();
  }

  return (
    <div className="auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Two-factor sign-in</h1>
        {useRecovery ? (
          <Field
            key="recovery"
            label="Recovery code"
            name="recoveryCode"
            autoComplete="off"
            autoFocus
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            hint="One of the codes you saved when you turned on two-factor sign-in. Each works once."
          />
        ) : (
          <Field
            key="code"
            label="Code from your authenticator app"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            autoFocus
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            hint="The 6-digit code shown for IMS. It changes every 30 seconds."
          />
        )}
        {/* Show the server's own words ("That code is not right", "timed out") here. */}
        <ErrorNote
          error={
            verify.error instanceof ApiError && verify.error.status === 401
              ? new Error(verify.error.message)
              : verify.error
          }
        />
        <button className="btn primary wide" type="submit" disabled={verify.isPending}>
          {verify.isPending ? 'Checking…' : 'Verify'}
        </button>
        <p className="muted center">
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setUseRecovery(!useRecovery);
              setCode('');
              verify.reset();
            }}
          >
            {useRecovery ? 'Use the authenticator app' : 'Use a recovery code'}
          </button>{' '}
          <button type="button" className="btn ghost small" onClick={onRestart}>
            Start again
          </button>
        </p>
      </form>
    </div>
  );
}
