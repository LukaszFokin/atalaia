/** The Atalaia version, from package.json at build time (vite.config.ts). */
declare global {
  const __VERSION__: string;
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
