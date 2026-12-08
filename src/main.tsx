import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { bindAudioUnlockListeners } from '@audio/soundEngine';
import App from './App';
import './index.css';

// Register offline Workbox Service Worker (PLAT-03)
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    registerSW({ immediate: true });
  } catch {
    // Ignore SW registration failure in restricted contexts
  }
}

// Prevent iOS Safari pinch-to-zoom browser chrome gestures (PLAT-05)
if (typeof document !== 'undefined') {
  const preventGesture = (event: Event): void => {
    event.preventDefault();
  };
  document.addEventListener('gesturestart', preventGesture, { passive: false });
  document.addEventListener('gesturechange', preventGesture, { passive: false });
  document.addEventListener('gestureend', preventGesture, { passive: false });
}

// Unlock Web Audio synchronously on first touchend/click and recover on visibilitychange (AUD-02)
bindAudioUnlockListeners();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
