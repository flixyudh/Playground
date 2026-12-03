import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  BookOpen,
  Boxes,
  Check,
  Copy,
  GitBranch,
  Package,
  Play,
  Rocket,
  Smartphone,
  Terminal,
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
// section; route links use the router <Link>.
const SECTION_ANCHORS = [
  { label: 'Onboarding', href: '#onboarding' },
  { label: 'Capabilities', href: '#capabilities' },
];
const SITE_LINKS = [
  { label: 'Documentation', to: '/docs' },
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
              {SITE_LINKS.map(({ label, to }) => (
                <Link key={label} to={to} className={headerLinkClass}>
                  {label}
                </Link>
              ))}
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
                  <Link to="/docs" className={secondaryButtonClass}>
                    <BookOpen className="h-5 w-5" aria-hidden="true" />
                    Read Documentation
                  </Link>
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
      </main>

      <footer className="border-t border-edge bg-surface">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-6">
          <span className="text-body-sm text-ink-2">FLOTA · Re.Pack Module Federation Control Plane</span>
          <div className="flex items-center gap-6">
            <Link to="/overview" className={`${headerLinkClass} px-0`}>
              Dashboard
            </Link>
            <Link to="/docs" className={`${headerLinkClass} px-0`}>
              Docs
            </Link>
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
