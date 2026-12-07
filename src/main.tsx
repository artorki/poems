import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/layout.css';
import './styles/reader.css';
import './styles/studio.css';
import './styles/foryou.css';
import './styles/assistant.css';
import App from './App';

const SW_RELOAD_SESSION_KEY = 'pwa-sw-reloaded-once';

if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    try {
      if (window.sessionStorage.getItem(SW_RELOAD_SESSION_KEY) === '1') {
        return;
      }
      window.sessionStorage.setItem(SW_RELOAD_SESSION_KEY, '1');
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
    reloading = true;
    window.location.reload();
  });
}

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    void registration.update();
    window.setInterval(() => {
      void registration.update();
    }, 60 * 60 * 1000);
  },
  onNeedRefresh() {
    void updateSW(true);
  },
});

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
