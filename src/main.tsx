import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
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

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'خطای پیش‌بینی‌نشده در بارگذاری برنامه',
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('Uncaught application error:', error, info);
  }

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        dir="rtl"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1.5rem',
          backgroundColor: '#d9d2c2',
          color: '#1e1b18',
          fontFamily: "'Pelak', system-ui, -apple-system, sans-serif",
        }}
      >
        <section
          role="alert"
          style={{
            maxWidth: '34rem',
            width: '100%',
            padding: '1.75rem',
            backgroundColor: '#e6e0d4',
            border: '1px solid #2e4e43',
            boxShadow: '0 2px 10px rgba(30, 27, 24, 0.06)',
            textAlign: 'right',
          }}
        >
          <h1
            style={{
              margin: '0 0 0.75rem',
              fontSize: '1.25rem',
              fontWeight: 700,
              color: '#732229',
            }}
          >
            خطا در نمایش گنجینهٔ ادب پارسی
          </h1>
          <p
            style={{
              margin: '0 0 1rem',
              fontSize: '0.95rem',
              lineHeight: 1.8,
              color: '#3c3730',
            }}
          >
            در اجرای صفحه خطایی رخ داد. می‌توانید صفحه را دوباره بارگذاری کنید یا حافظهٔ موقت مرورگر را تازه‌سازی نمایید.
          </p>
          {this.state.errorMessage && (
            <pre
              dir="ltr"
              style={{
                margin: '0 0 1.15rem',
                padding: '0.65rem 0.75rem',
                backgroundColor: '#d9d2c2',
                border: '1px solid rgba(46, 78, 67, 0.35)',
                color: '#732229',
                fontSize: '0.78rem',
                overflowX: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {this.state.errorMessage}
            </pre>
          )}
          <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '0.55rem 1.1rem',
                backgroundColor: '#2e4e43',
                color: '#d9d2c2',
                border: '1px solid #2e4e43',
                fontSize: '0.9rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              بارگذاری مجدد صفحه
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#/';
                window.location.reload();
              }}
              style={{
                padding: '0.55rem 1.1rem',
                backgroundColor: 'transparent',
                color: '#732229',
                border: '1px solid #732229',
                fontSize: '0.9rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              بازگشت به پیشخوان
            </button>
          </div>
        </section>
      </main>
    );
  }
}

const SW_RELOAD_SESSION_KEY = 'pwa-sw-reloaded-once';

try {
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

  let updateSW: ((reloadPage?: boolean) => Promise<void>) | undefined;
  updateSW = registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      void registration.update().catch(() => {});
      window.setInterval(() => {
        void registration.update().catch(() => {});
      }, 60 * 60 * 1000);
    },
    onNeedRefresh() {
      void updateSW?.(true);
    },
    onRegisterError() {
      // Ignore SW registration failures in restricted/private browsing contexts
    },
  });
} catch {
  // Never block initial app mount if Service Worker APIs throw
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
