// FLOTA documentation portal — Docusaurus 3. Local search only: the
// @easyops-cn/docusaurus-search-local plugin indexes the built site
// client-side, so no external search key or API-key-dependent service exists.
import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

const config: Config = {
  title: 'FLOTA',
  tagline: 'Control plane for Re.Pack pure-runtime Module Federation',
  favicon: 'img/favicon.ico',

  url: 'http://localhost:8080',
  baseUrl: '/',
  trailingSlash: false,

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  // Resolvable by the `.mdx` pages' `import ... from '@site/...'` alias.
  // Presentation only — MDX in docs content imports components to restyle
  // headings, never to alter shipped API content.
  customFields: {},

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          editUrl: undefined,
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themes: [
    [
      require.resolve('@easyops-cn/docusaurus-search-local'),
      {
        hashed: true,
        language: ['en'],
        highlightSearchTermsOnTargetPage: true,
      },
    ],
  ],

  themeConfig: {
    // Dark-first per the Stitch design: the site's default rendering is the
    // dark palette; the navbar toggle still switches themes per visitor.
    colorMode: {
      defaultMode: 'dark',
      respectPrefersColorScheme: false,
    },
    navbar: {
      title: 'FLOTA Docs',
      items: [
        {
          type: 'html',
          value: '<span class="flota-version-badge">v0.1.0</span>',
          position: 'left',
        },
        { to: '/docs/intro', label: 'Docs', position: 'left' },
        {
          to: '/docs/reference/cli',
          label: 'CLI Reference',
          position: 'left',
        },
        {
          to: '/docs/reference/rest-api',
          label: 'REST API',
          position: 'left',
        },
        {
          href: 'http://localhost:8080',
          label: 'Open Console',
          position: 'right',
        },
        {
          href: 'https://github.com/flixyudh/Playground',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Getting Started',
          items: [
            { label: 'What is FLOTA?', to: '/docs/intro' },
            { label: 'Quickstart', to: '/docs/quickstart' },
            { label: 'Local development', to: '/docs/local-development' },
          ],
        },
        {
          title: 'Learn',
          items: [
            { label: 'Tutorial', to: '/docs/category/tutorial' },
            { label: 'Demo walkthrough', to: '/docs/demo' },
          ],
        },
        {
          title: 'Reference',
          items: [
            { label: 'REST API', to: '/docs/reference/rest-api' },
            { label: 'Resolve contract', to: '/docs/reference/resolve-contract' },
            { label: 'Configuration', to: '/docs/reference/configuration' },
          ],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} FLOTA. Built with Docusaurus.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['go', 'bash', 'json'],
    },
  },
};

export default config;
