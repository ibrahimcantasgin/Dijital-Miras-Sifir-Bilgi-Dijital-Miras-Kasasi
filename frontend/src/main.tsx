import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { setKdfParams } from '@dm/crypto';
import { DEMO } from './api';
import { SessionProvider } from './session';
import { App } from './App';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './styles.css';

// Demo modunda Argon2id daha hafif çalışır (girişler hızlı olsun); gerçek parametreler değişmez
if (DEMO) setKdfParams({ iterations: 1, memorySize: 8 * 1024 });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <App />
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);
