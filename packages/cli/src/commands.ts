/**
 * Commander wiring: every subcommand delegates to a run* function so the
 * wiring layer stays thin and the logic is directly testable.
 */

import { Command } from 'commander';
import { buildUploadPlan, confirm as confirmPrompt, promptCredentials } from './prompts.js';
import { runLogin, runLogout, runTokenLogin, runWhoami } from './auth.js';
import { runOrgCreate, runOrgList, runOrgSwitch } from './orgs.js';
import {
  runAppDeviceKey,
  runAppList,
  runAppRegister,
  requireOrg,
  runTokenCreate,
  runTokenList,
  runTokenRevoke,
} from './apps.js';
import {
  runInvitationCreate,
  runInvitationList,
  runMemberAdd,
  runMemberList,
  runMemberRemove,
  runMemberSetRole,
} from './members.js';
import { runAnalytics } from './analytics.js';
import {
  clampIntervalMs,
  runChannelAssign,
  runChannelList,
  runChannelRollout,
  runPublish,
  runReleaseDelete,
  runReleaseDiff,
  runReleaseList,
  runReleasePromote,
  runReleaseShow,
  runReleaseUpload,
  runReleaseWatch,
  runRollback,
} from './releases.js';
import { toCliError } from './errors.js';
import { loadConfig } from './config.js';
import { createContext, type GlobalOptions } from './context.js';
import type { Role } from '@flota/sdk';

/** Run the CLI: build the command tree, parse argv, execute, map errors. */
export async function main(argv: string[]): Promise<number> {
  const program = new Command();
  program.name('flota').description('FLOTA — Re.Pack pure-runtime release CLI').version('0.1.0');

  const addGlobal = (cmd: Command): Command =>
    cmd
      .option('--json', 'machine-readable JSON output', false)
      .option('--page <n>', 'page of paged table output', (v: string) => Number.parseInt(v, 10), 0)
      .option('--server <url>', 'override the configured server URL');

  // --- auth ---
  addGlobal(
    program
      .command('login')
      .description('sign in with email and password (interactive, or --email + stdin password for scripts), or with an API token via --token')
      .option('--email <email>', 'email (non-interactive mode)')
      .option('--password-stdin', 'read the password from stdin (non-interactive mode)', false)
      // default false makes an absent flag opt out of token mode; a bare
      // --token yields true, --token <v> yields the value.
      .option('--token [token]', 'API token for CI/bearer mode (or set FLOTA_TOKEN)', false),
  ).action(
    async (opts: GlobalOptions & { email?: string; passwordStdin: boolean; token?: string | boolean }) => {
      // --token with no value (flag without argument) or FLOTA_TOKEN both
      // select token mode; the flag value wins when given.
      const tokenArg = typeof opts.token === 'string' && opts.token !== '' ? opts.token : undefined;
      const envToken = process.env.FLOTA_TOKEN;
      const token = tokenArg ?? envToken;
      if (opts.token !== false || envToken) {
        if (!token) {
          throw new Error('--token needs a token value (or set FLOTA_TOKEN)');
        }
        // Built directly, not via createContext: token login runs before any
        // session exists, and createContext refuses session-less configs.
        const config = await loadConfig();
        const { FlotaClient } = await import('@flota/sdk');
        const client = new FlotaClient({
          baseUrl: opts.server ?? config.serverUrl,
          auth: { kind: 'bearer', token },
        });
        await runTokenLogin({ client, serverUrl: opts.server ?? config.serverUrl, token });
        process.stdout.write('signed in with API token\n');
        return;
      }
      let password: string | undefined;
      if (opts.passwordStdin) {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
        password = Buffer.concat(chunks).toString('utf8').trim();
      }
      await runLogin({
        fetchImpl: fetch,
        capture: async () => {}, // runLogin persists via saveConfig itself
        nonInteractive: { email: opts.email, password, serverUrl: opts.server },
        prompt: async () => {
          const creds = await promptCredentials();
          return { ...creds, serverUrl: opts.server ?? creds.serverUrl };
        },
      });
      process.stdout.write('signed in\n');
    },
  );

  program
    .command('logout')
    .description('end the session')
    .action(async () => {
      const { client, config } = await createContext({ json: false, page: 0, server: undefined });
      await runLogout(client, config);
      process.stdout.write('signed out\n');
    });

  addGlobal(program.command('whoami').description('show the signed-in user and orgs')).action(
    async (opts: GlobalOptions) => {
      const { client, config, opts: global } = await createContext(opts);
      await runWhoami(client, config, { json: global.json });
    },
  );

  // --- orgs ---
  const org = program.command('org').description('manage organizations');

  addGlobal(org.command('list').description('list your orgs')).action(async (opts: GlobalOptions) => {
    const { client, opts: global } = await createContext(opts);
    await runOrgList(client, { ...global, page: global.page });
  });

  addGlobal(
    org
      .command('create <name>')
      .description('create an org (becomes current)')
      .option('--slug <slug>', 'custom slug'),
  ).action(async (name: string, opts: GlobalOptions & { slug?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runOrgCreate(client, config, name, opts.slug, { json: global.json });
  });

  org
    .command('switch <slug>')
    .description('set the current org')
    .action(async (slug: string) => {
      const { client, config } = await createContext({ json: false, page: 0, server: undefined });
      await runOrgSwitch(client, config, slug);
    });

  // --- apps ---
  const app = program.command('app').description('manage apps');

  addGlobal(
    app
      .command('list')
      .description("list the org's apps")
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runAppList(client, { ...global, org: opts.org }, config.currentOrg);
  });

  addGlobal(
    app
      .command('register <name>')
      .description('register a new app')
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--slug <slug>', 'custom app slug')
      .option('--kind <kind>', 'host or mini', 'mini')
      .option('--bundle-id <id>', 'bundle identifier')
      .option('--min-host-version <v>', 'minimum host version'),
  ).action(
    async (
      name: string,
      opts: GlobalOptions & { org?: string; slug?: string; kind: string; bundleId?: string; minHostVersion?: string },
    ) => {
      const { client, config, opts: global } = await createContext(opts);
      if (opts.kind !== 'host' && opts.kind !== 'mini') {
        throw new Error(`--kind must be host or mini, got '${opts.kind}'`);
      }
      await runAppRegister(
        client,
        requireOrg(config.currentOrg, opts.org),
        {
          name,
          slug: opts.slug,
          kind: opts.kind,
          bundleId: opts.bundleId,
          minHostVersion: opts.minHostVersion,
        },
        { json: global.json },
      );
    },
  );

  addGlobal(
    app
      .command('device-key <app>')
      .description('mint (or rotate) the app device key — shown exactly once')
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (appSlug: string, opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runAppDeviceKey(client, requireOrg(config.currentOrg, opts.org), appSlug, {
      json: global.json,
    });
  });

  // --- tokens ---
  const token = program.command('token').description('manage API tokens');

  addGlobal(
    token
      .command('create <name>')
      .description('create an API token (plaintext shown once)')
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (name: string, opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runTokenCreate(client, requireOrg(config.currentOrg, opts.org), { name }, { json: global.json });
  });

  addGlobal(
    token
      .command('revoke <id>')
      .description('revoke an API token')
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (id: string, opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runTokenRevoke(client, requireOrg(config.currentOrg, opts.org), id, { json: global.json });
  });

  addGlobal(
    token
      .command('list')
      .description("list the org's API tokens")
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runTokenList(client, requireOrg(config.currentOrg, opts.org), {
      ...global,
      org: opts.org,
    });
  });

  // --- members & invitations ---
  const member = org.command('members').description('manage org members');

  addGlobal(
    member
      .command('list')
      .description("list the org's members")
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runMemberList(client, requireOrg(config.currentOrg, opts.org), {
      ...global,
      org: opts.org,
    });
  });

  addGlobal(
    member
      .command('add <email>')
      .description('add a member')
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--role <role>', 'owner, admin, or member', 'member'),
  ).action(async (email: string, opts: GlobalOptions & { org?: string; role: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    if (opts.role !== 'owner' && opts.role !== 'admin' && opts.role !== 'member') {
      throw new Error(`--role must be owner, admin, or member, got '${opts.role}'`);
    }
    await runMemberAdd(
      client,
      requireOrg(config.currentOrg, opts.org),
      { email, role: opts.role as Role },
      { json: global.json },
    );
  });

  addGlobal(
    member
      .command('set-role <userId> <role>')
      .description("change a member's role (owner, admin, or member)")
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (userId: string, role: string, opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    if (role !== 'owner' && role !== 'admin' && role !== 'member') {
      throw new Error(`role must be owner, admin, or member, got '${role}'`);
    }
    await runMemberSetRole(
      client,
      requireOrg(config.currentOrg, opts.org),
      userId,
      role as Role,
      { json: global.json },
    );
  });

  addGlobal(
    member
      .command('remove <userId>')
      .description('remove a member')
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (userId: string, opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runMemberRemove(client, requireOrg(config.currentOrg, opts.org), userId, {
      json: global.json,
    });
  });

  const invitations = org.command('invitations').description('manage org invitations');

  addGlobal(
    invitations
      .command('list')
      .description("list the org's invitations")
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runInvitationList(client, requireOrg(config.currentOrg, opts.org), {
      ...global,
      org: opts.org,
    });
  });

  addGlobal(
    invitations
      .command('create <email>')
      .description('invite someone to the org')
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--role <role>', 'owner, admin, or member', 'member'),
  ).action(async (email: string, opts: GlobalOptions & { org?: string; role: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    if (opts.role !== 'owner' && opts.role !== 'admin' && opts.role !== 'member') {
      throw new Error(`--role must be owner, admin, or member, got '${opts.role}'`);
    }
    await runInvitationCreate(
      client,
      requireOrg(config.currentOrg, opts.org),
      { email, role: opts.role as Role },
      { json: global.json },
    );
  });

  // --- analytics ---
  addGlobal(
    program
      .command('analytics <metric> <app>')
      .description('query analytics (open, download, install, rollback, resolve_miss)')
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--from <time>', 'ISO start time')
      .option('--to <time>', 'ISO end time')
      .option('--group-by <bucket>', 'hour or day')
      .option('--by <dimension>', 'release, platform, or version'),
  ).action(
    async (
      metric: string,
      appSlug: string,
      opts: GlobalOptions & {
        org?: string;
        from?: string;
        to?: string;
        groupBy?: string;
        by?: string;
      },
    ) => {
      const { client, config, opts: global } = await createContext(opts);
      const validMetrics = ['open', 'download', 'install', 'rollback', 'resolve_miss'] as const;
      if (!validMetrics.includes(metric as (typeof validMetrics)[number])) {
        throw new Error(`metric must be one of ${validMetrics.join(', ')}, got '${metric}'`);
      }
      if (opts.groupBy !== undefined && opts.groupBy !== 'hour' && opts.groupBy !== 'day') {
        throw new Error(`--group-by must be hour or day, got '${opts.groupBy}'`);
      }
      if (
        opts.by !== undefined &&
        opts.by !== 'release' &&
        opts.by !== 'platform' &&
        opts.by !== 'version'
      ) {
        throw new Error(`--by must be release, platform, or version, got '${opts.by}'`);
      }
      await runAnalytics(
        client,
        requireOrg(config.currentOrg, opts.org),
        appSlug,
        metric as (typeof validMetrics)[number],
        {
          ...global,
          org: opts.org,
          from: opts.from,
          to: opts.to,
          groupBy: opts.groupBy as 'hour' | 'day' | undefined,
          by: opts.by as 'release' | 'platform' | 'version' | undefined,
        },
      );
    },
  );

  // --- releases ---
  const releases = program.command('releases').description('manage releases');

  addGlobal(
    releases
      .command('list <app>')
      .description("list an app's releases")
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--env <name>', 'filter by environment channel (staging, beta, production, or a custom channel)'),
  ).action(async (appSlug: string, opts: GlobalOptions & { org?: string; env?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runReleaseList(client, requireOrg(config.currentOrg, opts.org), appSlug, {
      ...global,
      org: opts.org,
      env: opts.env,
    });
  });

  addGlobal(releases.command('show <id>').description('show a release with its artifacts (sha256, size, kind)')).action(
    async (id: string, opts: GlobalOptions) => {
      const { client, opts: global } = await createContext(opts);
      await runReleaseShow(client, id, { json: global.json });
    },
  );

  addGlobal(
    releases
      .command('diff <idA> <idB>')
      .description('compare two releases: added/removed files, size delta, changed sha256'),
  ).action(async (idA: string, idB: string, opts: GlobalOptions) => {
    const { client, opts: global } = await createContext(opts);
    await runReleaseDiff(client, idA, idB, { json: global.json });
  });

  addGlobal(
    releases
      .command('delete <id>')
      .description('delete a release (asks for confirmation)')
      .option('--yes', 'skip the confirmation prompt', false),
  ).action(async (id: string, opts: GlobalOptions & { yes: boolean }) => {
    const { client, opts: global } = await createContext(opts);
    const result = await runReleaseDelete(
      client,
      id,
      {
        confirm: async (rid, version) =>
          opts.yes || (await confirmPrompt(`Delete release ${version} (${rid})? This cannot be undone.`)),
      },
      { json: global.json },
    );
    if (!result.deleted && !global.json) {
      process.stdout.write('delete cancelled — nothing changed\n');
    }
  });

  addGlobal(
    releases
      .command('upload [app]')
      .description('release upload: interactive picker on a TTY, or --version/--platform/--runtime/--channel/--files for scripts')
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--release-version <v>', 'release version (non-interactive mode)')
      .option('--platform <p>', 'ios or android (non-interactive mode)')
      .option('--runtime <r>', 'hermes or jsc (non-interactive mode)')
      .option('--channel <name>', 'release channel (default: production)')
      .option('--files <paths>', 'comma-separated artifact files (non-interactive mode)')
      .option('--yes', 'publish without asking', false),
  ).action(
    async (
      appSlug: string | undefined,
      opts: GlobalOptions & { org?: string; releaseVersion?: string; platform?: string; runtime?: string; channel?: string; files?: string; yes: boolean },
    ) => {
      const { client, config, opts: global } = await createContext(opts);
      if (!appSlug) {
        throw new Error('app slug is required — interactive app picking is not part of this release');
      }
      const plan = await buildUploadPlan({
        version: opts.releaseVersion,
        platform: opts.platform,
        runtime: opts.runtime,
        channel: opts.channel,
        files: opts.files,
      });
      await runReleaseUpload(
        client,
        requireOrg(config.currentOrg, opts.org),
        appSlug,
        plan,
        {
          onStage: (stage) => {
            if (!global.json) process.stdout.write(`▸ ${stage}\n`);
          },
        },
        { confirm: async () => opts.yes || (await confirmPrompt(`Publish ${plan.version}?`)) },
        { json: global.json },
      );
    },
  );

  addGlobal(releases.command('publish <id>').description('publish a draft release')).action(
    async (id: string, opts: GlobalOptions) => {
      const { client, opts: global } = await createContext(opts);
      await runPublish(client, id, { json: global.json });
    },
  );

  addGlobal(
    releases
      .command('watch <id>')
      .description('poll a release until its status is terminal (published, superseded, rolled_back, or deleted)')
      .option('--interval <ms>', 'poll interval in milliseconds (minimum 500)', '2000')
      .option('--timeout <ms>', 'give up after this many milliseconds', '300000'),
  ).action(async (id: string, opts: GlobalOptions & { interval: string; timeout: string }) => {
    const { client, opts: global } = await createContext(opts);
    const intervalMs = clampIntervalMs(Number(opts.interval));
    const timeoutMs = Number(opts.timeout);
    if (!Number.isFinite(intervalMs) || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`--interval and --timeout must be positive numbers, got ${opts.interval} and ${opts.timeout}`);
    }
    await runReleaseWatch(client, id, {
      json: global.json,
      intervalMs,
      timeoutMs,
    });
  });

  addGlobal(
    releases
      .command('rollback <id>')
      .description('roll a channel back to the prior release (asks for confirmation)')
      .option('--yes', 'skip the confirmation prompt', false),
  ).action(async (id: string, opts: GlobalOptions & { yes: boolean }) => {
    const { client, opts: global } = await createContext(opts);
    const rolled = await runRollback(
      client,
      id,
      {
        confirm: async (_id, version, channel) =>
          opts.yes ||
          (await confirmPrompt(
            `Roll back ${version} (channel ${channel})? The channel re-points immediately.`,
          )),
      },
      { json: global.json },
    );
    if (!rolled.rolled && !global.json) {
      process.stdout.write('rollback cancelled — nothing changed\n');
    }
  });

  addGlobal(
    releases
      .command('promote <id> [app]')
      .description('promote a release to a later environment (staging → beta → production)')
      .option('--org <slug>', 'org slug (default: current org)')
      .requiredOption('--to <env>', 'target environment: staging, beta, or production'),
  ).action(async (id: string, appSlug: string | undefined, opts: GlobalOptions & { org?: string; to: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    if (!appSlug) {
      throw new Error('app slug is required — pass it as the second argument, e.g. flota releases promote <id> <app> --to beta');
    }
    await runReleasePromote(client, requireOrg(config.currentOrg, opts.org), appSlug, id, opts.to, {
      json: global.json,
    });
  });

  // --- channels ---
  const channels = program.command('channels').description('manage release channels');

  addGlobal(
    channels
      .command('list <app>')
      .description("list an app's channels")
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (appSlug: string, opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runChannelList(client, requireOrg(config.currentOrg, opts.org), appSlug, {
      ...global,
      org: opts.org,
    });
  });

  addGlobal(
    channels
      .command('assign <app> <releaseId>')
      .description('point a channel at a release (publishes drafts, rolls back otherwise)')
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--channel <name>', 'channel name', 'production')
      .option('--yes', 'skip the confirmation prompt', false),
  ).action(
    async (
      appSlug: string,
      releaseId: string,
      opts: GlobalOptions & { org?: string; channel: string; yes: boolean },
    ) => {
      const { client, config, opts: global } = await createContext(opts);
      await runChannelAssign(
        client,
        requireOrg(config.currentOrg, opts.org),
        appSlug,
        opts.channel,
        releaseId,
        {
          confirm: async (_id, version, channel) =>
            opts.yes || (await confirmPrompt(`Point channel ${channel} at ${version}?`)),
        },
        { json: global.json },
      );
    },
  );

  addGlobal(
    channels
      .command('rollout <app> <channel>')
      .description("set a channel's staged-rollout percentage (0-100); out-of-cohort devices keep the previous release")
      .option('--org <slug>', 'org slug (default: current org)')
      .option('--percent <n>', 'rollout percentage, integer 0-100', '100'),
  ).action(async (appSlug: string, channel: string, opts: GlobalOptions & { org?: string; percent: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runChannelRollout(
      client,
      requireOrg(config.currentOrg, opts.org),
      appSlug,
      channel,
      Number(opts.percent),
      { json: global.json },
    );
  });

  try {
    // argv is already process.argv.slice(2) — tell commander so it does not
    // strip two more elements (which ate 'login' and promoted --email's value).
    await program.parseAsync(argv, { from: 'user' });
    return 0;
  } catch (err) {
    const cliErr = toCliError(err);
    if (cliErr.exitCode > 0) {
      process.stderr.write(`${cliErr.message}\n`);
    }
    return cliErr.exitCode;
  }
}
