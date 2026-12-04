# FLOTA

FLOTA is a release platform for React Native apps built on [Re.Pack](https://re-pack.com) pure-runtime Module Federation. You publish versioned JavaScript bundles and federation assets, FLOTA decides which release each device gets, and you watch opens, downloads, installs, rollbacks, and resolve misses as they happen.

## What you get

- **Multi-tenant organizations** — orgs, apps (host or mini), and per-app channels, with owner/admin/member roles and API tokens for automation.
- **Versioned releases with integrity** — draft → publish lifecycle, SHA-256 digests on every artifact, size budgets, and presigned uploads straight to S3-compatible storage.
- **Environments and promote** — every app is born with `staging`, `beta`, and `production` channels; promote a release forward (staging → beta → production) without moving bytes.
- **Staged rollouts** — set a channel's rollout percentage; the server buckets devices into stable cohorts and out-of-cohort devices keep the previous servable release.
- **Device resolve** — a resolve endpoint answers "which release should this device load" per app, channel, platform, runtime, and host version, with compatibility checking (409 with the failed constraint) and resolve-miss tracking.
- **Offline fallback** — the TypeScript SDK caches the last good resolve per channel and serves it when the network is gone.
- **Analytics** — open / download / install / rollback / resolve_miss events, queryable by hour or day, grouped by release, platform, or version.

## How you use it

FLOTA is three surfaces over one control plane: a **web dashboard** for the team, a **CLI** for publishing and scripting, and a **TypeScript SDK** inside your React Native host.

**Dashboard** — manage orgs, members, apps, releases, channels and rollouts, devices, tokens, and analytics at `/{org}/...` routes. The release detail page shows artifacts with sizes and digests; the channel rollout control is a percentage with a history drawer.

**CLI** — the `flota` command (login with a password or API token):

```sh
flota app register "Seat Map" --kind mini --slug seatmap
flota app device-key seatmap
flota releases upload seatmap \
  --release-version 2.4.0 --platform ios --runtime hermes \
  --channel staging --files dist/seatmap.container.bundle --yes
flota releases promote <id> seatmap --to beta
flota channels rollout seatmap beta --percent 25
```

**TypeScript SDK** — `@flota/sdk` in the host runtime: resolve, bundle fetch with integrity verification, offline fallback, Re.Pack `ScriptManager` resolver, and batched lifecycle-event reporting.

```ts
import { createFlota } from '@flota/sdk';
import { ScriptManager } from '@callstack/repack';

const flota = createFlota({
  serverUrl: 'https://<your-flota-host>',
  appKey: '<device key>',
  appSlug: 'seatmap',
  verify: true,
});

ScriptManager.shared.addResolver(flota.scriptResolver);
```

A full walk-through — publishing a release from the CLI, staging its rollout on the dashboard, and loading the bundle in a React Native CLI app — is the [React Native integration case study](packages/docs/docs/rn-case-study.mdx).

## Documentation

Everything lives in the docs site: the dashboard tour, the [CLI](packages/docs/docs/cli.mdx)
and [SDK](packages/docs/docs/ts-sdk.mdx) references, the [REST API](packages/docs/docs/reference/rest-api.mdx)
and [device resolve contract](packages/docs/docs/reference/resolve-contract.mdx),
and the [Module Federation guide](packages/docs/docs/module-federation.mdx)
with the complete Rspack configs for a host and its mini apps. A full
end-to-end walk-through is the [React Native integration case study](packages/docs/docs/rn-case-study.mdx).
