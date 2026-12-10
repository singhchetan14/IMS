import type { SessionUser } from '@ims/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { ErrorNote, Field } from '../components/ui';

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function SignUp() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [slugEdited, setSlugEdited] = useState(false);
  const [form, setForm] = useState({
    businessName: '',
    tenantSlug: '',
    ownerName: '',
    email: '',
    password: '',
  });
  const [checkEmail, setCheckEmail] = useState<string | null>(null);
  const signup = useMutation({
    mutationFn: () =>
      api.post<{ user: SessionUser } | { verificationRequired: true; email: string }>(
        '/v1/onboarding/signup',
        form,
      ),
    onSuccess: (res) => {
      if ('verificationRequired' in res) {
        setCheckEmail(res.email);
        return;
      }
      setUser(res.user);
      navigate('/');
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    signup.mutate();
  }

  if (checkEmail) {
    return (
      <div className="auth-page">
        <div className="card auth-card" role="status">
          <h1>Check your email</h1>
          <p>
            Your shop is ready. We sent a link to <strong>{checkEmail}</strong>. Open it to confirm
            your address, then sign in with Shop ID <strong>{form.tenantSlug}</strong>.
          </p>
          <p className="muted">
            The link works for 24 hours. No email? Check spam, or ask for a new link on the sign-in
            page.
          </p>
          <Link className="btn primary wide" to="/signin">
            Go to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Create your shop</h1>
        <p className="muted">Set up takes a minute. You can add products right after.</p>
        <Field
          label="Business name"
          required
          value={form.businessName}
          onChange={(e) => {
            const businessName = e.target.value;
            setForm({
              ...form,
              businessName,
              tenantSlug: slugEdited ? form.tenantSlug : slugify(businessName),
            });
          }}
        />
        <Field
          label="Shop ID"
          required
          minLength={3}
          maxLength={40}
          pattern="[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?"
          value={form.tenantSlug}
          onChange={(e) => {
            setSlugEdited(true);
            setForm({ ...form, tenantSlug: e.target.value.toLowerCase() });
          }}
          hint="Lowercase letters, numbers and hyphens. You and your staff use it to sign in."
        />
        <Field
          label="Your name"
          autoComplete="name"
          required
          value={form.ownerName}
          onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
        />
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          hint="At least 12 characters. A short sentence works well."
        />
        <ErrorNote error={signup.error} />
        <button className="btn primary wide" type="submit" disabled={signup.isPending}>
          {signup.isPending ? 'Creating…' : 'Create shop'}
        </button>
        <p className="muted center">
          Already have a shop? <Link to="/signin">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
