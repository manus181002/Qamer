import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AdminPortal } from './components/AdminPortal';
import InstallPrompt from './components/InstallPrompt';
import './styles.css';
import './qamar-theme.css';

function AppRouter() {
  const path = window.location.pathname;
  const isAdminRoute = path === '/admin' || path.startsWith('/admin/');
  return <>{isAdminRoute ? <AdminPortal /> : <App />}<InstallPrompt /></>;
}

if ('serviceWorker' in navigator) {
  const registerServiceWorker = () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Offline shell support is optional; never block app startup on registration failure.
    });
  };
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker, { once: true });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppRouter />
  </React.StrictMode>,
);
