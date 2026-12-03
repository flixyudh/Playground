import { createRoot } from 'react-dom/client';
import App from './App';
import { initTheme } from './stores/theme';
// Self-hosted design fonts (@fontsource) — no external font request; the
// product is self-hostable. Weights per the Stitch design (Figtree
// 400/500/600/700, JetBrains Mono 400/500).
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/500.css';
import '@fontsource/figtree/600.css';
import '@fontsource/figtree/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './styles.css';

// Apply the persisted theme before the first React commit — the inline script
// in html.template already set the right class pre-bundle, this re-syncs the
// store listener so live system changes keep following.
initTheme();

createRoot(document.getElementById('root')!).render(<App />);
