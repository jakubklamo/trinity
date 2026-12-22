import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import './themes.css';
import { applyTheme } from './theme.ts';
import App from './App.tsx';
import { FeedbackProvider } from './ui/Feedback.tsx';
import { AuthProvider } from './auth.tsx';
import { TaskProvider } from './ui/Tasks.tsx';

applyTheme();

// cards light up where the pointer is (CSS reads --mx / --my)
let lit: HTMLElement | null = null, raf = 0, px = 0, py = 0;
document.addEventListener('pointermove', (e) => {
  px = e.clientX; py = e.clientY;
  const c = (e.target as Element | null)?.closest?.('.card') as HTMLElement | null;
  lit = c;
  if (!c || raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    if (!lit) return;
    const r = lit.getBoundingClientRect();
    lit.style.setProperty('--mx', `${px - r.left}px`);
    lit.style.setProperty('--my', `${py - r.top}px`);
  });
}, { passive: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <FeedbackProvider>
        <AuthProvider>
          <TaskProvider>
            <App />
          </TaskProvider>
        </AuthProvider>
      </FeedbackProvider>
    </BrowserRouter>
  </StrictMode>,
);
