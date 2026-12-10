import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ApiError } from './api';
import { App } from './App';
import { AuthProvider } from './auth/AuthContext';
import { I18nProvider } from './lib/i18n';
import { OfflineProvider } from './offline/OfflineContext';
import { registerServiceWorker } from './sw/register';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Always run: offline, the service worker and the device copy answer (the till must work).
      networkMode: 'always',
      staleTime: 15_000,
      // Do not retry client errors (4xx); retry network and server errors twice.
      retry: (count, err) =>
        !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
    // Offline sales are queued by the POS itself, so mutations must not be paused.
    mutations: { networkMode: 'always' },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

registerServiceWorker();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <I18nProvider>
          <AuthProvider>
            <OfflineProvider>
              <App />
            </OfflineProvider>
          </AuthProvider>
        </I18nProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
