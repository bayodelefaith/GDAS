import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { Providers } from '@/app/providers';
import { createAppRouter } from '@/app/router';
// Fonts are bundled, not loaded from Google: the production Content-Security-Policy allows fonts from this site only.
import '@fontsource-variable/inter';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// Keeps the app's own files on the device so it opens without signal (field mode, D37). Built only for production.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

createRoot(root).render(
  <StrictMode>
    <Providers>
      <RouterProvider router={createAppRouter()} />
    </Providers>
  </StrictMode>,
);
