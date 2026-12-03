import type { Config } from 'tailwindcss';

// Semantic token layer. Every color utility maps to a CSS variable so light
// and dark values swap by re-declaring the variables under .dark — no
// `dark:` variant sweep, and the SVG charts read the same variables
// directly (see components/charts.tsx).
export default {
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        page: 'var(--flota-page)',
        surface: 'var(--flota-surface)',
        'surface-2': 'var(--flota-surface-2)',
        edge: {
          DEFAULT: 'var(--flota-edge)',
          strong: 'var(--flota-edge-strong)',
        },
        ink: {
          DEFAULT: 'var(--flota-ink)',
          2: 'var(--flota-ink-2)',
          3: 'var(--flota-ink-3)',
        },
        accent: {
          DEFAULT: 'var(--flota-accent)',
          strong: 'var(--flota-accent-strong)',
          soft: 'var(--flota-accent-soft)',
          edge: 'var(--flota-accent-edge)',
        },
        danger: {
          DEFAULT: 'var(--flota-danger)',
          soft: 'var(--flota-danger-soft)',
          edge: 'var(--flota-danger-edge)',
        },
        success: {
          DEFAULT: 'var(--flota-success)',
          soft: 'var(--flota-success-soft)',
          edge: 'var(--flota-success-edge)',
        },
        warning: 'var(--flota-warning)',
        scrim: 'var(--flota-scrim)',
        // Status tones (statusTone map in components/ui.tsx): bg + text pairs.
        'badge-draft': 'var(--flota-badge-draft)',
        'badge-draft-text': 'var(--flota-badge-draft-text)',
        'badge-published': 'var(--flota-badge-published)',
        'badge-published-text': 'var(--flota-badge-published-text)',
        'badge-superseded': 'var(--flota-badge-superseded)',
        'badge-superseded-text': 'var(--flota-badge-superseded-text)',
        'badge-rolled-back': 'var(--flota-badge-rolled-back)',
        'badge-rolled-back-text': 'var(--flota-badge-rolled-back-text)',
        'badge-owner': 'var(--flota-badge-owner)',
        'badge-owner-text': 'var(--flota-badge-owner-text)',
        'badge-admin': 'var(--flota-badge-admin)',
        'badge-admin-text': 'var(--flota-badge-admin-text)',
        'badge-member': 'var(--flota-badge-member)',
        'badge-member-text': 'var(--flota-badge-member-text)',
        'badge-host': 'var(--flota-badge-host)',
        'badge-host-text': 'var(--flota-badge-host-text)',
        'badge-mini': 'var(--flota-badge-mini)',
        'badge-mini-text': 'var(--flota-badge-mini-text)',
      },
      // Motion (D4): chrome-only keyframes. Every usage pairs the animation
      // with `motion-reduce:animate-none`, and styles.css adds a global
      // prefers-reduced-motion kill switch as the CSS-level safety net.
      keyframes: {
        'page-in': {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'rise-in': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'drawer-in': {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(0)' },
        },
        'menu-in': {
          '0%': { opacity: '0', transform: 'scale(0.97)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
      },
      animation: {
        'page-in': 'page-in 200ms ease-out',
        'rise-in': 'rise-in 400ms ease-out',
        'fade-in': 'fade-in 150ms ease-out',
        'drawer-in': 'drawer-in 200ms ease-out',
        'menu-in': 'menu-in 100ms ease-out',
      },
    },
  },
} satisfies Config;
