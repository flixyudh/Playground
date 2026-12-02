/**
 * Commander wiring: every subcommand delegates to a run* function so the
 * wiring layer stays thin and the logic is directly testable.
 */

import { Command } from 'commander';
import { buildUploadPlan, confirm as confirmPrompt, promptCredentials } from './prompts.js';
import { runLogin, runLogout, runWhoami } from './auth.js';
import { runOrgCreate, runOrgList, runOrgSwitch } from './orgs.js';
import { runAppList, runAppRegister, requireOrg, runTokenCreate, runTokenRevoke } from './apps.js';
import {
  runChannelAssign,
  runChannelList,
  runPublish,
  runReleaseList,
  runReleaseUpload,
  runRollback,
} from './releases.js';
import { toCliError } from './errors.js';
import { createContext, type GlobalOptions } from './context.js';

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
      .description('sign in with email and password (interactive, or --email + stdin password for scripts)')
      .option('--email <email>', 'email (non-interactive mode)')
      .option('--password-stdin', 'read the password from stdin (non-interactive mode)', false),
  ).action(async (opts: GlobalOptions & { email?: string; passwordStdin: boolean }) => {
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
  });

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

  // --- releases ---
  const releases = program.command('releases').description('manage releases');

  addGlobal(
    releases
      .command('list <app>')
      .description("list an app's releases")
      .option('--org <slug>', 'org slug (default: current org)'),
  ).action(async (appSlug: string, opts: GlobalOptions & { org?: string }) => {
    const { client, config, opts: global } = await createContext(opts);
    await runReleaseList(client, requireOrg(config.currentOrg, opts.org), appSlug, {
      ...global,
      org: opts.org,
    });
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
