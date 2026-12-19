import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n.ts';
import App from './App.tsx';
import './styles.css';

/** Element id the embedded viewer mounts into when the page does not provide one. */
const MOUNT_ID = 'testxify';

/** Mount the viewer into a container element or a CSS selector. */
export function mount(target: HTMLElement | string = `#${MOUNT_ID}`): void {
  const container = typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target;
  if (!container) throw new Error(`testxify: mount target not found: ${String(target)}`);
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

function autoMount(): void {
  let container = document.getElementById(MOUNT_ID);
  if (!container) {
    container = document.createElement('div');
    container.id = MOUNT_ID;
    document.body.appendChild(container);
  }
  mount(container);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', autoMount, { once: true });
} else {
  autoMount();
}
