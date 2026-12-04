import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Boxes,
  Check,
  CloudOff,
  Copy,
  GitBranch,
  Layers,
  Package,
  Percent,
  Play,
  Rocket,
  ShieldCheck,
  Smartphone,
  Terminal,
  Undo2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// Public marketing landing at / — outside the authenticated shell. Restyled
// to the approved Stitch design (flota---landing.html) on the shared token
// layer, so light and dark both follow the CSS variables by construction.
// D4 motion pattern: entrance animations always paired with
// motion-reduce:animate-none.

// Copy is grounded in the shipped product — no invented metrics. The
// design's stats row (42,500+ devices / 99.98% SLA / <120 ms) is marketing
// fiction and deliberately ships as qualitative claims instead.
const FEATURES: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Smartphone,
    title: 'Compatible resolves',
    body: 'Devices ask for a channel, platform and runtime — the resolve contract answers with the newest servable release, integrity hash and cache policy in one round trip.',
  },
  {
    icon: GitBranch,
    title: 'Channels & staged rollouts',
    body: 'Every app ships with staging, beta and production. Promote releases up the ladder and widen device-staged rollouts when the numbers look good.',
  },
  {
    icon: BarChart3,
    title: 'Analytics',
    body: 'Resolve, install and error events aggregated by release, platform or version — so a rollout is a decision, not a leap of faith.',
  },
  {
    icon: Boxes,
    title: 'Host & mini apps',
    body: 'First-class Module Federation model: register hosts, ship federated minis, and track per-app size budgets with warn-only publish guards.',
  },
  {
    icon: Activity,
    title: 'Device inventory',
    body: 'The resolve hot path upserts every device it sees — models, OS versions and the release each device is running, no extra instrumentation.',
  },
  {
    icon: Terminal,
    title: 'TypeScript SDK & CLI',
    body: 'Wire resolves into any Re.Pack host with @flota/sdk, or drive the whole lifecycle — orgs, releases, promotion — from the terminal with @flota/cli.',
  },
];

// Publish transcript grounded in the real CLI: commands and flags per
// docs/reference/cli.mdx; output lines are the literal strings the CLI
// prints (packages/cli/src/releases.ts — upload acceptance line, artifact
// "filename  size  sha256:" line, publish confirmation, rollout state line).
const PUBLISH_COMMAND = 'flota releases upload checkout-mini --channel production --files dist/index.hbc';
const ROLLOUT_COMMAND = 'flota channels rollout checkout-mini production --percent 35 --yes';
const CLI_COPY_TEXT = `${PUBLISH_COMMAND}\n${ROLLOUT_COMMAND}`;

// Same-page section anchors use native <a> so the browser scrolls to the
// section; route links use the router <Link>. The documentation site is a
// separate Docusaurus bundle served under /docs by the Go server — outside
// this router, which has no /docs route — so its links are native <a> too.
const SECTION_ANCHORS = [
  { label: 'Onboarding', href: '#onboarding' },
  { label: 'Capabilities', href: '#capabilities' },
  { label: 'Resolution', href: '#resolution' },
  { label: 'SDK', href: '#sdk' },
  { label: 'Environments', href: '#environments' },
];
const SITE_LINKS: { label: string; to?: string; href?: string }[] = [
  { label: 'Documentation', href: '/docs' },
  { label: 'Console', to: '/overview' },
];

// Qualitative replacements for the design's invented stats row — each is a
// shipped, verifiable property of the product.
const HERO_CLAIMS = [
  { value: 'Staged', label: 'percentage rollouts with device-stable cohorts and instant rollback' },
  { value: 'SHA-256', label: 'integrity hashing on every published bundle artifact' },
  { value: '1 command', label: 'self-hosted compose stack — API, dashboard, Postgres, object store' },
];

const STEPS: { icon: LucideIcon; accent: string; step: string; title: string; body: string }[] = [
  {
    icon: Boxes,
    accent: 'text-accent',
    step: 'Step 1',
    title: 'Register Host & Mini Apps',
    body: 'Register your host container and federated mini app remotes for iOS and Android in one place.',
  },
  {
    icon: Package,
    accent: 'text-secondary',
    step: 'Step 2',
    title: 'Publish Re.Pack Bundles',
    body: 'Upload compiled .hbc bundles from CI or your terminal with automatic SHA-256 integrity hashing and warn-only size budget checks.',
  },
  {
    icon: GitBranch,
    accent: 'text-tertiary',
    step: 'Step 3',
    title: 'Roll Out & Promote',
    body: 'Route releases through staging and production channels with device-stable percentage rollouts and instant rollback.',
  },
];

// Grounded in docs/reference/resolve-contract.mdx — the query parameters of
// GET /device/v1/resolve and what each does to the answer.
const RESOLVE_INPUTS: { term: string; body: string }[] = [
  { term: 'App', body: 'Authenticated by the per-app device key (X-FloTA-App-Key) — an unknown key or an app that does not match it is a 401.' },
  { term: 'Channel', body: 'The channel decides: the answer is whatever the channel points at now, so promote, rollout and rollback change resolves server-side.' },
  { term: 'Platform', body: 'ios or android — a platform or runtime mismatch is refused with 409 and the failed constraint named.' },
  { term: 'Runtime', body: 'jsc or hermes, matched against the release the channel targets.' },
  { term: 'Host version', body: 'An optional hostVersion checked against the app’s min_host_version — below it the resolve answers 409 even for in-cohort devices.' },
  { term: 'Rollout cohort', body: 'A stable deviceId. Cohorts bucket per (device, target release), so membership stays stable at a fixed percentage.' },
];

// Option names copied from packages/ts-sdk/src — FlotaOptions (flota.ts) and
// ResolverOptions (repack.ts); the wiring mirrors rn-case-study.mdx.
const SDK_SNIPPET = `import { createFlota, createScriptResolver } from '@flota/sdk';
import { ScriptManager } from '@callstack/repack';
import { Platform } from 'react-native';

export const flota = createFlota({
  serverUrl: 'https://api.flota.example.com',
  appKey: FLOTA_DEVICE_KEY, // per-app device key (X-FloTA-App-Key)
  appSlug: 'seatmap',
  channel: 'production',
  verify: true,
});

// The stable deviceId rides the resolver's resolveParams — the input the
// server buckets rollout cohorts by.
const resolver = createScriptResolver(flota.device, {
  remoteName: 'seatmap',
  channel: 'production',
  resolveParams: { deviceId: getDeviceId(), platform: Platform.OS },
  verify: true,
});

ScriptManager.shared.addResolver(resolver);`;

// Grounded in docs/dashboard/channels-and-rollouts.mdx, docs/cli.mdx and the
// resolve-contract page — no invented numbers.
const LIFECYCLE_CARDS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Layers,
    title: 'Environments hold channels',
    body: 'Every app starts with staging, beta and production. Channels live inside an environment, and custom channels join them from the app’s settings.',
  },
  {
    icon: Percent,
    title: 'Staged percentage rollouts',
    body: 'A rollout is a channel property, 0–100. The server buckets devices per (device, target release): in-cohort devices get the target, everyone else keeps the previous servable release.',
  },
  {
    icon: ArrowUpRight,
    title: 'Promote up the ladder',
    body: 'Promotion moves a release staging → beta → production by creating a new release that shares the same artifacts — no bytes move, the next channel just points at them.',
  },
  {
    icon: Undo2,
    title: 'Instant rollback',
    body: 'Rollback is metadata-only: the channel re-points immediately and the next resolve hands every device the previous container. Stored objects are never deleted.',
  },
];

const headerLinkClass =
  'rounded-sm px-1 py-0.5 text-label-lg text-ink-2 transition-colors duration-state-change hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const secondaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-sm border border-edge bg-surface-2 px-4 py-2 text-label-lg text-ink transition-colors duration-state-change hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const primaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-sm bg-accent px-4 py-2 text-label-lg text-accent-contrast transition-opacity duration-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

export function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-page text-ink">
      <header className="sticky top-0 z-30 h-16 border-b border-edge bg-surface">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-6 px-6">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-sm bg-accent text-title-lg text-accent-contrast" aria-hidden="true">
                F
              </span>
              <span className="text-title-lg font-semibold tracking-tight text-ink">FLOTA</span>
            </Link>
            <nav aria-label="Site" className="hidden items-center gap-4 md:flex">
              {SECTION_ANCHORS.map(({ label, href }) => (
                <a key={label} href={href} className={headerLinkClass}>
                  {label}
                </a>
              ))}
              {SITE_LINKS.map(({ label, to }) =>
                to ? (
                  <Link key={label} to={to} className={headerLinkClass}>
                    {label}
                  </Link>
                ) : (
                  <a key={label} href="/docs" className={headerLinkClass}>
                    {label}
                  </a>
                ),
              )}
            </nav>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/login" className={secondaryButtonClass}>
              Sign In
            </Link>
            <Link to="/register" className={primaryButtonClass}>
              Get Started
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero — radial accent glow reads as depth in both themes because it
            derives from the accent token, not a fixed hex. */}
        <section className="border-b border-edge">
          <div className="relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,var(--flota-accent-soft),transparent_70%)]"
            />
            <div className="relative mx-auto grid max-w-[1440px] grid-cols-1 items-center gap-8 px-6 py-10 lg:grid-cols-12">
              <div className="flex flex-col gap-6 lg:col-span-7">
                <span className="animate-fade-in motion-reduce:animate-none inline-flex items-center gap-1 self-start rounded-full bg-accent-soft px-2 py-1 text-label-md text-success">
                  <Rocket className="h-4 w-4" aria-hidden="true" />
                  Re.Pack Module Federation ready
                </span>
                <h1 className="animate-rise-in motion-reduce:animate-none max-w-2xl text-display-lg text-balance text-ink">
                  Ship React Native Micro-Apps Without App Store Delays
                </h1>
                <p className="animate-rise-in motion-reduce:animate-none max-w-prose text-body-lg text-pretty text-ink-2">
                  FLOTA is the release-management control plane for React Native teams using Re.Pack Module
                  Federation. Register Host and Mini Apps, publish signed Hermes bundles, run staged percentage
                  rollouts, and monitor device resolves in real time.
                </p>
                <div className="animate-fade-in motion-reduce:animate-none flex flex-wrap items-center gap-2">
                  <Link to="/register" className={primaryButtonClass}>
                    <Play className="h-5 w-5" aria-hidden="true" />
                    Launch Control Plane
                  </Link>
                  <a href="/docs" className={secondaryButtonClass}>
                    <BookOpen className="h-5 w-5" aria-hidden="true" />
                    Read Documentation
                  </a>
                </div>
                <div className="grid grid-cols-3 gap-4 border-t border-edge pt-4">
                  {HERO_CLAIMS.map(({ value, label }) => (
                    <div key={value} className="flex flex-col gap-1">
                      <span className="text-headline-lg text-ink tabular-nums">{value}</span>
                      <span className="text-body-sm text-ink-2">{label}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="lg:col-span-5">
                <PublishTranscriptCard />
              </div>
            </div>
          </div>
        </section>

        <section id="onboarding" className="scroll-mt-16 border-b border-edge bg-surface">
          <div className="mx-auto flex max-w-[1440px] flex-col gap-6 px-6 py-10">
            <div className="flex max-w-2xl flex-col gap-1">
              <h2 className="text-headline-lg text-ink">Three Steps to Production</h2>
              <p className="text-body-md text-ink-2">
                Go from a bare React Native repository to staged federated bundle delivery in minutes.
              </p>
            </div>
            <div className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-3">
              {STEPS.map(({ icon: Icon, accent, step, title, body }) => (
                <article key={title} className="flex h-full flex-col gap-2 rounded-md border border-edge bg-page p-6">
                  <div className="flex items-center justify-between">
                    <span className={`text-label-md ${accent}`}>{step}</span>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-title-lg text-ink">{title}</h3>
                  <p className="text-body-md text-ink-2">{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="capabilities" className="mx-auto flex max-w-[1440px] scroll-mt-16 flex-col gap-6 px-6 py-10">
          <div className="flex max-w-2xl flex-col gap-1">
            <h2 className="text-headline-lg text-ink">Built for Mobile Platform Teams</h2>
            <p className="text-body-md text-ink-2">
              Every primitive required to operate Module Federation safely — grounded in the shipped platform.
            </p>
          </div>
          <div className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-2">
            {FEATURES.map(({ icon: Icon, title, body }, i) => (
              <article key={title} className="flex h-full items-start gap-4 rounded-md border border-edge bg-surface p-6">
                <Icon className={`h-6 w-6 shrink-0 ${i % 2 === 0 ? 'text-accent' : 'text-secondary'}`} aria-hidden="true" />
                <div className="flex flex-col gap-1">
                  <h3 className="text-title-lg text-ink">{title}</h3>
                  <p className="text-body-md text-ink-2">{body}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section id="resolution" className="border-b border-edge bg-surface">
          <div className="mx-auto flex max-w-[1440px] flex-col gap-6 scroll-mt-16 px-6 py-10">
            <div className="flex max-w-2xl flex-col gap-1">
              <h2 className="text-headline-lg text-ink">How a Device Resolves a Bundle</h2>
              <p className="text-body-md text-ink-2">
                Every device learns what to run through one endpoint: <span className="font-mono text-mono-sm text-ink">GET /device/v1/resolve</span>.
                These are the inputs it sends and what each does to the answer.
              </p>
            </div>
            <dl className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-3">
              {RESOLVE_INPUTS.map(({ term, body }) => (
                <div key={term} className="flex flex-col gap-1 rounded-md border border-edge bg-page p-6">
                  <dt className="text-title-lg text-ink">{term}</dt>
                  <dd className="text-body-sm text-ink-2">{body}</dd>
                </div>
              ))}
            </dl>
            <div className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-2">
              <article className="flex items-start gap-4 rounded-md border border-edge bg-page p-6">
                <ShieldCheck className="h-6 w-6 shrink-0 text-accent" aria-hidden="true" />
                <div className="flex flex-col gap-1">
                  <h3 className="text-title-lg text-ink">SHA-256 integrity, verified before load</h3>
                  <p className="text-body-md text-ink-2">
                    The resolve response carries an <span className="font-mono text-mono-sm text-ink">integrity.sha256</span> digest; the SDK
                    verifies the fetched bytes against it before handing them to Re.Pack, so a tampered or truncated download fails loudly
                    instead of loading.
                  </p>
                </div>
              </article>
              <article className="flex items-start gap-4 rounded-md border border-edge bg-page p-6">
                <CloudOff className="h-6 w-6 shrink-0 text-secondary" aria-hidden="true" />
                <div className="flex flex-col gap-1">
                  <h3 className="text-title-lg text-ink">Last-good fallback, offline-friendly</h3>
                  <p className="text-body-md text-ink-2">
                    Only network failures fall back to the persisted last-good resolve — server verdicts (401, 404, 409) always propagate. The
                    cache serves offline however old it is, so a subway-bound host still loads.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section id="sdk" className="border-b border-edge">
          <div className="mx-auto grid max-w-[1440px] grid-cols-1 items-center gap-8 scroll-mt-16 px-6 py-10 lg:grid-cols-12">
            <div className="flex flex-col gap-4 lg:col-span-5">
              <h2 className="text-headline-lg text-ink">Wire a Host in a Few Lines</h2>
              <p className="text-body-md text-ink-2">
                <span className="font-mono text-mono-sm text-ink">createFlota</span> wires the device client, a batching analytics reporter and
                automatic lifecycle events. Its prebuilt <span className="font-mono text-mono-sm text-ink">flota.scriptResolver</span> answers
                every Re.Pack script request; building the resolver with{' '}
                <span className="font-mono text-mono-sm text-ink">createScriptResolver</span> lets you pass a stable{' '}
                <span className="font-mono text-mono-sm text-ink">deviceId</span> through <span className="font-mono text-mono-sm text-ink">resolveParams</span> —
                the input the server buckets rollout cohorts by — and <span className="font-mono text-mono-sm text-ink">verify: true</span> hashes
                each container against the resolve response before it loads.
              </p>
            </div>
            <div className="lg:col-span-7">
              <pre className="overflow-x-auto rounded-md border border-edge bg-surface-2 p-6 font-mono text-mono-sm text-ink">
                <code>{SDK_SNIPPET}</code>
              </pre>
            </div>
          </div>
        </section>

        <section id="environments" className="border-b border-edge bg-surface">
          <div className="mx-auto flex max-w-[1440px] flex-col gap-6 scroll-mt-16 px-6 py-10">
            <div className="flex max-w-2xl flex-col gap-1">
              <h2 className="text-headline-lg text-ink">Environments, Promote, Rollback</h2>
              <p className="text-body-md text-ink-2">
                The release ladder is the product: stage a rollout, promote when the numbers look good, and pull it back in one step if they
                don't.
              </p>
            </div>
            <div className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-2">
              {LIFECYCLE_CARDS.map(({ icon: Icon, title, body }, i) => (
                <article key={title} className="flex h-full items-start gap-4 rounded-md border border-edge bg-page p-6">
                  <Icon className={`h-6 w-6 shrink-0 ${i % 2 === 0 ? 'text-accent' : 'text-secondary'}`} aria-hidden="true" />
                  <div className="flex flex-col gap-1">
                    <h3 className="text-title-lg text-ink">{title}</h3>
                    <p className="text-body-md text-ink-2">{body}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-surface-2">
          <div className="mx-auto flex max-w-[1440px] flex-col items-center gap-4 px-6 py-12 text-center">
            <h2 className="text-headline-lg text-ink">Run the Control Plane Yourself</h2>
            <p className="max-w-2xl text-body-md text-pretty text-ink-2">
              Launch the control plane, register your Host and Mini Apps, and point a resolver at it — the full workflow, from first publish to
              staged rollout, is in the documentation.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Link to="/register" className={primaryButtonClass}>
                <Rocket className="h-5 w-5" aria-hidden="true" />
                Launch Control Plane
              </Link>
              <a href="/docs" className={secondaryButtonClass}>
                <BookOpen className="h-5 w-5" aria-hidden="true" />
                Read Documentation
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-edge bg-surface">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-6">
          <span className="text-body-sm text-ink-2">FLOTA · Re.Pack Module Federation Control Plane</span>
          <div className="flex items-center gap-6">
            <Link to="/overview" className={`${headerLinkClass} px-0`}>
              Dashboard
            </Link>
            <a href="/docs" className={`${headerLinkClass} px-0`}>
              Docs
            </a>
            <Link to="/register" className={`${headerLinkClass} px-0`}>
              Get Started
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

/**
 * CLI publish transcript. Grounded sample values: the app slug and artifact
 * name are demo fixtures, the size/sha digits are illustrative — the CLI
 * computes both from the real upload (packages/cli/src/releases.ts). The
 * quickstart note folds the former docker compose card into this one.
 */
function PublishTranscriptCard() {
  return (
    <article className="overflow-hidden rounded-md border border-edge bg-surface">
      <header className="flex items-center justify-between gap-2 border-b border-edge bg-surface-2 px-6 py-2">
        <div className="flex items-center gap-1">
          <Terminal className="h-4 w-4 text-accent" aria-hidden="true" />
          <span className="font-mono text-mono-sm text-ink">flota-cli — checkout-mini</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-label-sm text-success">Verified</span>
          <CopyButton
            text={CLI_COPY_TEXT}
            copiedLabel="Commands copied to clipboard"
            className="rounded-xs border border-edge bg-surface px-2 py-0.5 text-label-sm text-ink-2 transition-colors duration-state-change hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </div>
      </header>
      <div className="flex flex-col gap-4 p-6 font-mono text-mono-sm">
        <div className="flex flex-col gap-1">
          <span className="text-ink-2">$ flota releases upload checkout-mini \</span>
          <span className="pl-4 text-ink">--channel production \</span>
          <span className="pl-4 text-ink">--files dist/index.hbc</span>
        </div>
        <div className="flex flex-col gap-1 rounded-sm border border-edge bg-surface-2 p-4">
          <div className="flex items-center justify-between">
            <span className="text-success">✓ draft 812 accepted — all artifacts stored</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-ink-2">index.hbc</span>
            <span className="tabular-nums text-ink-2">2411724 bytes · sha256:e3b0c442…</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-success">✓ published 1.4.2 to channel production</span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-ink-2">$ flota channels rollout checkout-mini production --percent 35 --yes</span>
          <span className="text-secondary">→ rollout for production set to 35% — partial: in-cohort devices get the target</span>
        </div>
        <p className="border-t border-edge pt-3 font-sans text-body-sm text-ink-2">
          Self-host the whole control plane with{' '}
          <span className="font-mono text-ink">docker compose up -d</span> — API, dashboard, Postgres and object
          store at <span className="font-mono text-ink">http://localhost:8080</span>, then{' '}
          <span className="font-mono text-ink">pnpm seed</span> for demo data.
        </p>
      </div>
    </article>
  );
}

// Copy-to-clipboard with a hidden-textarea fallback for non-secure contexts
// (http origins, older browsers) where the async clipboard API is absent.
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

function CopyButton({ text, copiedLabel, className }: { text: string; copiedLabel: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await copyText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? copiedLabel : 'Copy publish commands'}
      className={`flex items-center gap-1.5 rounded px-2 py-1 transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className ?? ''}`}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}
