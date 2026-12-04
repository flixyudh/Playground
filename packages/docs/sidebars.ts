import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docs: [
    {
      type: 'category',
      label: 'Overview',
      link: { type: 'doc', id: 'intro' },
      items: ['intro'],
    },
    {
      type: 'category',
      label: 'Run it',
      link: { type: 'doc', id: 'run-it' },
      items: ['run-it', 'self-hosting-caddy'],
    },
    {
      type: 'category',
      label: 'Dashboard',
      link: { type: 'doc', id: 'dashboard/index' },
      items: [
        'dashboard/index',
        'dashboard/auth',
        'dashboard/home-and-orgs',
        'dashboard/members-and-roles',
        'dashboard/api-tokens',
        'dashboard/apps',
        'dashboard/releases',
        'dashboard/channels-and-rollouts',
        'dashboard/size-budgets',
        'dashboard/analytics',
        'dashboard/devices',
        'dashboard/account-settings',
      ],
    },
    { type: 'doc', label: 'CLI', id: 'cli' },
    { type: 'doc', label: 'SDK', id: 'ts-sdk' },
    { type: 'doc', label: 'RN case study', id: 'rn-case-study' },
    {
      type: 'category',
      label: 'Reference',
      link: { type: 'doc', id: 'reference/index' },
      items: [
        'reference/rest-api',
        'reference/resolve-contract',
        'reference/configuration',
      ],
    },
  ],
};

export default sidebars;
