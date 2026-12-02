import { createRoot } from 'react-dom/client';
import App from './App';
import { initTheme } from './stores/theme';
import './styles.css';

// Apply the persisted theme before the first React commit — the inline script
// in html.template already set the right class pre-bundle, this re-syncs the
// store listener so live system changes keep following.
initTheme();

createRoot(document.getElementById('root')!).render(<App />);
