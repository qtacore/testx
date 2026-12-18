import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n.ts';
import App from './App.tsx';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
