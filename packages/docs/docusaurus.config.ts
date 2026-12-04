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
  // Served same-origin under the Go API's /docs mount (FLOTA_DOCS_DIR, F2):
  // the build emits asset and route URLs rooted at /docs/ so the static
  // handler can serve the dist as-is. Links in this config and the docs
  // content are baseUrl-relative (no /docs prefix) — Docusaurus prepends
  // baseUrl itself.
  baseUrl: '/docs/',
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
          // Default is 'docs', which would double the mount (pages at
          // /docs/docs/... under the /docs baseUrl). '/' keeps doc routes at
          // /docs/intro etc., matching the Go server's /docs mount and the
          // landing page's /docs/... links.
          routeBasePath: '/',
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
        { to: '/intro', label: 'Docs', position: 'left' },
        {
          to: '/cli',
          label: 'CLI',
          position: 'left',
        },
        {
          to: '/ts-sdk',
          label: 'SDK',
          position: 'left',
        },
        {
          to: '/reference/rest-api',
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
          title: 'Overview',
          items: [
            { label: 'What is FLOTA?', to: '/intro' },
            { label: 'Run it', to: '/run-it' },
          ],
        },
        {
          title: 'Usage',
          items: [
            { label: 'Dashboard', to: '/dashboard' },
            { label: 'CLI', to: '/cli' },
            { label: 'SDK', to: '/ts-sdk' },
          ],
        },
        {
          title: 'Reference',
          items: [
            { label: 'REST API', to: '/reference/rest-api' },
            { label: 'Resolve contract', to: '/reference/resolve-contract' },
            { label: 'Configuration', to: '/reference/configuration' },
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
