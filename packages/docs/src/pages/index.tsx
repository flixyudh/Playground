import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import type { ReactNode } from 'react';

const features = [
  {
    title: 'Multi-tenant control plane',
    body: (
      <>
        Organizations, apps, members, and API tokens — the management layer over
        every Re.Pack pure-runtime host and mini-app you ship.
      </>
    ),
    href: '/docs/intro#what-flota-manages',
  },
  {
    title: 'Release lifecycle',
    body: (
      <>
        Publish versioned JS bundles and federation assets through staging,
        beta, and production environments with promotion, rollback, and
        lineage.
      </>
    ),
    href: '/docs/guides/channels-and-environments',
  },
  {
    title: 'Device resolve',
    body: (
      <>
        Every device asks one endpoint which release to load — answered with a
        presigned manifest entry, a SHA-256 integrity hash, and a cache policy.
      </>
    ),
    href: '/docs/reference/resolve-contract',
  },
  {
    title: 'Staged rollouts',
    body: (
      <>
        Roll a release out to a percentage of devices with device-stable
        bucketing, then promote when the cohort is healthy.
      </>
    ),
    href: '/docs/guides/staged-rollouts',
  },
  {
    title: 'TypeScript + Go SDKs',
    body: (
      <>
        The TS SDK wires resolve straight into Re.Pack&apos;s ScriptManager;
        the Go SDK gives server-side and device-side Go programs the same
        surface.
      </>
    ),
    href: '/docs/tutorial/ts-sdk-host',
  },
  {
    title: 'Analytics',
    body: (
      <>
        Resolve, download, and install events flow back from devices, batched
        and deduplicated, and aggregate into per-app analytics.
      </>
    ),
    href: '/docs/reference/rest-api#analytics',
  },
];

function Feature({ title, body, href }: { title: string; body: ReactNode; href: string }) {
  return (
    <div className="featureCard">
      <h3>
        <Link to={href}>{title}</Link>
      </h3>
      <p>{body}</p>
    </div>
  );
}

export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  return (
    <Layout title="FLOTA documentation" description={siteConfig.tagline}>
      <header className="hero hero--primary">
        <div className="container">
          <h1 className="hero__title">FLOTA</h1>
          <p className="hero__subtitle">{siteConfig.tagline}</p>
          <div>
            <Link className="button button--secondary button--lg margin-right--sm" to="/docs/quickstart">
              Quickstart — one command
            </Link>
            <Link className="button button--secondary button--outline button--lg" to="/docs/tutorial/publish-via-cli">
              Publish your first release
            </Link>
          </div>
        </div>
      </header>
      <main>
        <section className="margin-vert--lg">
          <div className="container">
            <div className="featureRow">
              {features.map((f) => (
                <Feature key={f.title} {...f} />
              ))}
            </div>
          </div>
        </section>
        <section className="margin-bottom--xl">
          <div className="container">
            <h2>Get running in one command</h2>
            <p>
              The Docker quickstart brings up the API, the dashboard, Postgres,
              and RustFS together at one URL — no configuration required:
            </p>
            <div>
              <code>
                docker compose up -d
              </code>
            </div>
            <p>
              Then load demo data with <code>pnpm seed</code> and log in at{' '}
              <code>http://localhost:8080</code>. The{' '}
              <Link to="/docs/quickstart">Quickstart</Link> has every step, and
              the <Link to="/docs/demo">demo walkthrough</Link> tours the
              seeded data.
            </p>
          </div>
        </section>
      </main>
    </Layout>
  );
}
