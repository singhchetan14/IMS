import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import { SignIn } from './SignIn';
import { slugify } from './SignUp';

describe('SignIn page', () => {
  it('renders labelled fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'x' } }), {
            status: 401,
          }),
      ),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AuthProvider>
            <SignIn />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText('Shop ID')).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('SignIn with two-factor', () => {
  it('asks for a code after the password when the account has two-factor on', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.endsWith('/v1/auth/login')) {
          return new Response(JSON.stringify({ mfaRequired: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'x' } }), {
          status: 401,
        });
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AuthProvider>
            <SignIn />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Shop ID'), { target: { value: 'sole-mates' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'o@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a long password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByLabelText('Code from your authenticator app')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    expect(screen.getByLabelText('Recovery code')).toBeTruthy();
    expect(calls.some((u) => u.endsWith('/v1/auth/login'))).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe('slugify', () => {
  it('makes a shop ID from a business name', () => {
    expect(slugify('Sole Mates Shoes, Thamel!')).toBe('sole-mates-shoes-thamel');
  });
});
