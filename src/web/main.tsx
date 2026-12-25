// Must stay the first import: switches zod's eval-based JIT off before any schema exists (CSP).
import './lib/zod-jitless';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './index.css';

import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { PRODUCT_NAME } from '@shared/product';
import { App } from './App';
import { COMPOSER_SESSION_STATE } from './features/composer/session-state';
import { DECISIONS_SESSION_STATE } from './features/decisions/state/decision-drafts';
import { TASKS_SESSION_STATE } from './features/tasks';
import { startNotificationDelivery } from './notifications/delivery';
import { isPlaygroundHash } from './playground/route';
import { SIDE_PANEL_SESSION_STATE } from './shell/side-panel/state';
import { installShortcutListener } from './shell/shortcuts';
import { bootApp } from './state/bootstrap';
import { preloadInitialLanguage } from './state/language';
import { installSessionCleanup } from './state/session-cleanup';
import { SEEN_TASKS_SESSION_STATE } from './state/task-seen';
import { applyInitialTheme } from './state/theme';
import { applyInitialZoom } from './state/zoom';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root is missing in index.html');
}
const root = createRoot(rootElement);

function render(node: ReactNode): void {
  root.render(<StrictMode>{node}</StrictMode>);
}

document.title = PRODUCT_NAME;
applyInitialTheme();
applyInitialZoom();
// The window starts in English; the German chunk (ADR-153) loads meanwhile when it was used last.
preloadInitialLanguage();
installShortcutListener();

// Playground (#playground, dev server only): sample data over the in-memory transport, no server.
// In production builds `import.meta.env.DEV` is false and the playground is not bundled.
if (import.meta.env.DEV && isPlaygroundHash(window.location.hash)) {
  // Server notifications of the FakeHost scenarios are delivered like in the app.
  startNotificationDelivery();
  void import('./playground/PlaygroundApp').then(({ PlaygroundApp }) => {
    render(<PlaygroundApp />);
  });
} else {
  // Auth code → cookie, selection, presence, notifications, WebSocket of the local host (same origin).
  bootApp();
  // R5W-08 (WP-152): what the window keeps per session goes with the session (and orphans of closed windows).
  installSessionCleanup([
    COMPOSER_SESSION_STATE,
    DECISIONS_SESSION_STATE,
    TASKS_SESSION_STATE,
    SIDE_PANEL_SESSION_STATE,
    SEEN_TASKS_SESSION_STATE,
  ]);
  render(<App />);
}
