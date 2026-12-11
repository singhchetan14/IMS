import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api';
import { ErrorNote, Loading } from '../components/ui';

/** Landing page for the link in the verification email. */
export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const verify = useMutation({
    mutationFn: () =>
      api.post<{ verified: true; tenantSlug: string }>('/v1/auth/email/verify', { token }),
  });
  const started = useRef(false);
  useEffect(() => {
    // Links work once: send it exactly once, even under React's development double-render.
    if (started.current || !token) return;
    started.current = true;
    verify.mutate();
  }, [token, verify]);

  return (
    <div className="auth-page">
      <div className="card auth-card" role="status">
        <h1>Confirm your email</h1>
        {!token && <p>This link is incomplete. Copy the whole link from the email.</p>}
        {verify.isPending && <Loading />}
        {verify.isSuccess && (
          <>
            <p>
              Thank you, your email address is confirmed. Sign in with Shop ID{' '}
              <strong>{verify.data.tenantSlug}</strong>.
            </p>
            <Link className="btn primary wide" to="/signin">
              Sign in
            </Link>
          </>
        )}
        {verify.isError && (
          <>
            <ErrorNote error={verify.error} />
            <Link className="btn wide" to="/signin">
              Back to sign in
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
