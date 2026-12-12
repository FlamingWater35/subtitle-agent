import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import { App } from './App.js';

const container = document.getElementById('root');
if (!container) throw new Error('Root element is missing from index.html.');

// JASSUB transfers its canvas to an OffscreenCanvas and destroys it asynchronously.
// StrictMode's simulated unmount/remount races that teardown in development, so the
// studio keeps a single root mount. Production behavior is identical.
createRoot(container).render(<App />);