import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import type { ReactNode } from 'react';

const features = [
  {
    title: 'Dashboard',
    body: (
      <>
        A how-to for every screen — orgs, apps, releases, channels, rollouts,
        budgets, analytics, devices.
      </>
    ),
    href: '/dashboard',
  },
  {
    title: 'CLI',
    body: (
      <>
        The complete <code>flota</code> manual: every command, flag, default,
        and exit code, with a worked example per workflow.
      </>
    ),
    href: '/cli',
  },
  {
    title: 'SDK',
    body: (
      <>
        Every export of <code>@flota/sdk</code> with runnable examples —
        resolve, bundle verification, the offline cache, analytics.
      </>
    ),
    href: '/ts-sdk',
  },
  {
    title: 'REST API',
    body: (
      <>
        Every endpoint with auth models, bodies, response shapes, and error
        codes — plus the release-lifecycle semantics behind the 409s.
      </>
    ),
    href: '/reference/rest-api',
  },
  {
    title: 'Resolve contract',
    body: (
      <>
        The wire contract every device speaks: presigned manifest entry,
        integrity hash, cache policy, rollout cohort.
      </>
    ),
    href: '/reference/resolve-contract',
  },
  {
    title: 'Configuration',
    body: (
      <>
        Every <code>FLOTA_*</code> environment variable, its default, and the
        two boot checks production enforces.
      </>
    ),
    href: '/reference/configuration',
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
            <Link className="button button--secondary button--lg margin-right--sm" to="/dashboard">
              Using the dashboard
            </Link>
            <Link className="button button--secondary button--outline button--lg" to="/run-it">
              Run it in one command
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
            <h2>Get a stack running</h2>
            <p>
              Docker Compose brings up the API, the dashboard, Postgres, and
              RustFS together at one URL — no configuration required:
            </p>
            <div>
              <code>docker compose up -d</code>
            </div>
            <p>
              <Link to="/run-it">Run it</Link> has every step, from seed data
              to the log-transport email links.
            </p>
          </div>
        </section>
      </main>
    </Layout>
  );
}
