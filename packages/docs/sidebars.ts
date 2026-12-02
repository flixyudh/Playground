import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docs: [
    {
      type: 'category',
      label: 'Getting Started',
      link: { type: 'doc', id: 'intro' },
      items: [
        'intro',
        'quickstart',
        'first-steps',
        'local-development',
      ],
    },
    {
      type: 'category',
      label: 'Tutorial',
      link: { type: 'doc', id: 'tutorial/index' },
      items: [
        'tutorial/publish-via-cli',
        'tutorial/publish-via-dashboard',
        'tutorial/ts-sdk-host',
        'tutorial/go-sdk-resolve',
        'tutorial/staged-rollout-and-promote',
      ],
    },
    'demo',
    {
      type: 'category',
      label: 'Guides',
      link: { type: 'doc', id: 'guides/index' },
      items: [
        'guides/channels-and-environments',
        'guides/staged-rollouts',
        'guides/size-budgets',
        'guides/api-tokens',
        'guides/members-and-roles',
        'guides/self-hosting-caddy',
      ],
    },
    {
      type: 'category',
      label: 'Reference',
      link: { type: 'doc', id: 'reference/index' },
      items: [
        'reference/rest-api',
        'reference/ts-sdk',
        'reference/go-sdk',
        'reference/cli',
        'reference/resolve-contract',
        'reference/configuration',
      ],
    },
  ],
};

export default sidebars;
