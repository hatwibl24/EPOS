import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary, AuthProvider } from './contexts/AuthContext.tsx';
import './index.css';

// Catch-all safety guard: intercept any unexpected third-party errors caused by
// browser extensions or benign media playback promise aborts without swallowing
// genuine application errors.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { name?: string } | undefined;
    if (reason?.name === 'AbortError') {
      event.preventDefault();
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <AuthProvider>
        <App />
      </AuthProvider>
    </AppErrorBoundary>
  </StrictMode>
);
