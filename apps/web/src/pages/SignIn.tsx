import type { SessionUser } from '@ims/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { ErrorNote, Field } from '../components/ui';

export function SignIn() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ tenantSlug: '', email: '', password: '' });
  const login = useMutation({
    mutationFn: () => api.post<{ user: SessionUser }>('/v1/auth/login', form),
    onSuccess: ({ user }) => {
      setUser(user);
      navigate('/');
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    login.mutate();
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
