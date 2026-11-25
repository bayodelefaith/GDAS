import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { Providers } from '@/app/providers';
import { createAppRouter } from '@/app/router';
// Fonts are bundled, not loaded from Google: the production Content-Security-Policy allows fonts from this site only.
import '@fontsource/lexend-mega/latin-700.css';
import '@fontsource/lexend-mega/latin-800.css';
import '@fontsource-variable/public-sans';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <Providers>
      <RouterProvider router={createAppRouter()} />
    </Providers>
  </StrictMode>,
);
