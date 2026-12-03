import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Boxes,
  Check,
  Copy,
  GitBranch,
  Rocket,
  Smartphone,
  Terminal,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// Public marketing landing at / — outside the authenticated shell. Built on
// the semantic token layer (correct in both themes by construction) with the
// D4 motion pattern: entrance animations always paired with
// motion-reduce:animate-none.

// Copy is grounded in the shipped product: docs/quickstart.mdx (one-command
// compose stack, seed), docs/first-steps.mdx (TS SDK / CLI flows). The Go SDK
// was removed — features say TypeScript SDK.
const QUICKSTART_CMD = 'docker compose up -d';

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

export function LandingPage() {
  return (
    <div className="min-h-screen bg-page text-ink">
      <header className="sticky top-0 z-30 border-b border-edge bg-surface">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <span className="flex items-center gap-2 text-lg font-semibold text-accent">
            <Rocket className="h-5 w-5" aria-hidden="true" /> FLOTA
          </span>
          <nav aria-label="Account" className="flex items-center gap-2 text-sm">
            <Link
              to="/login"
              className="rounded-md px-3 py-1.5 text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Log in
            </Link>
            <Link
              to="/register"
              className="rounded-md bg-accent px-3 py-1.5 font-medium text-accent-contrast transition-colors hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Register
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero — radial accent glow reads as depth in both themes because it
            derives from the accent token, not a fixed hex. */}
        <section className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,var(--flota-accent-soft),transparent_70%)]"
          />
          <div className="relative mx-auto max-w-6xl px-6 pb-20 pt-20 text-center sm:pt-28">
            <span className="animate-fade-in motion-reduce:animate-none inline-flex items-center gap-2 rounded-full border border-edge bg-surface px-3 py-1 text-xs font-medium text-ink-2">
              <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
              Pure-runtime Module Federation for React Native
            </span>
            <h1 className="animate-rise-in motion-reduce:animate-none mx-auto mt-6 max-w-3xl text-4xl font-bold tracking-tight sm:text-6xl">
              Ship React Native updates like the&nbsp;web
            </h1>
            <p className="animate-rise-in motion-reduce:animate-none mx-auto mt-5 max-w-2xl text-base text-ink-2 sm:text-lg">
              FLOTA is the control plane for Re.Pack apps: publish releases to
              environment channels, resolve the right bundle per device, watch
              the rollout in analytics — self-hosted in one command.
            </p>
            <div className="animate-fade-in motion-reduce:animate-none mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-accent-contrast transition-[background-color,transform] duration-150 hover:bg-accent-strong active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Create an account <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-md border border-edge-strong bg-surface px-5 py-2.5 text-sm font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Log in
              </Link>
            </div>
            <div className="animate-fade-in motion-reduce:animate-none mx-auto mt-12 max-w-xl">
              <QuickstartSnippet />
            </div>
          </div>
        </section>

        <section aria-label="Features" className="mx-auto max-w-6xl px-6 pb-24">
          <h2 className="sr-only">Features</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <div
                key={title}
                className="rounded-lg border border-edge bg-surface p-5 transition-colors duration-150 hover:border-accent-edge motion-reduce:transition-none"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-md bg-accent-soft text-accent">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="mt-3 font-medium text-ink">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-edge bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-6 py-8 text-sm text-ink-3 sm:flex-row">
          <span className="flex items-center gap-2">
            <Rocket className="h-4 w-4 text-accent" aria-hidden="true" /> FLOTA
          </span>
          <a
            href="/docs"
            className="rounded transition-colors hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Documentation
          </a>
        </div>
      </footer>
    </div>
  );
}

// One-line quickstart with copy-to-clipboard; falls back to a hidden textarea
// when the clipboard API is unavailable (http origins, older browsers).
function QuickstartSnippet() {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(QUICKSTART_CMD);
    } catch {
      const area = document.createElement('textarea');
      area.value = QUICKSTART_CMD;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-lg border border-edge bg-surface text-left shadow-sm">
      <div className="flex items-center justify-between border-b border-edge px-4 py-2">
        <span className="text-xs font-medium uppercase tracking-wide text-ink-3">Quickstart</span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? 'Copied to clipboard' : 'Copy quickstart command'}
          className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3 text-sm">
        <code className="font-mono text-ink">
          <span className="select-none text-ink-3">$ </span>
          {QUICKSTART_CMD}
        </code>
      </pre>
      <p className="border-t border-edge px-4 py-2 text-xs text-ink-3">
        Brings up the API, dashboard, Postgres and object store at
        {' '}<code className="font-mono">http://localhost:8080</code> — then <code className="font-mono">pnpm seed</code> for demo data.
      </p>
    </div>
  );
}
