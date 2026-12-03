import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Package } from 'lucide-react';
import { appService } from '../api/services/apps';
import { releaseService } from '../api/services/releases';
interface OnboardingStep {
  id: string;
  label: string;
  hint: string;
  to: string;
  done: boolean;
}

// Derive the first-run checklist from real query state. `apps` is the count
// the caller already has; per-app steps run only against the first app
// (enabled flags keep the queries idle until it exists).
export function buildOnboardingSteps(
  org: string,
  apps: number,
  firstAppSlug: string | null,
  firstAppReleases: number,
  firstAppChannels: { name: string; target_release_id: string | null }[],
  firstAppDevices: number,
): OnboardingStep[] {
  const envChannels = new Set(['staging', 'beta', 'production']);
  const customChannel = firstAppChannels.some((c) => !envChannels.has(c.name));
  return [
    {
      id: 'create-app',
      label: 'Register your first app',
      hint: 'A host or mini app is the unit releases ship to.',
      to: `/${org}/apps`,
      done: apps > 0,
    },
    {
      id: 'upload-release',
      label: 'Upload your first release',
      hint: 'The upload wizard walks draft → artifacts → publish.',
      to: firstAppSlug ? `/${org}/apps/${firstAppSlug}` : `/${org}/apps`,
      done: firstAppReleases > 0,
    },
    {
      id: 'create-channel',
      label: 'Create a custom channel',
      hint: 'Environment channels (staging, beta, production) exist already — add one of your own.',
      to: firstAppSlug ? `/${org}/apps/${firstAppSlug}/settings` : `/${org}/apps`,
      done: customChannel,
    },
    {
      id: 'resolve-check',
      label: 'Run a resolve check',
      hint: 'Point a device (or the TS SDK) at the resolve endpoint — devices show up here.',
      to: firstAppSlug ? `/${org}/apps/${firstAppSlug}` : `/${org}/apps`,
      done: firstAppDevices > 0,
    },
  ];
}

interface OnboardingChecklistProps {
  org: string;
}

// First-run onboarding (get-started design): a centered action card — icon
// tile, headline, Register App CTA — with the checklist as a 4-tile grid.
// Every step's done-state is derived from live query results — the checklist
// can never claim progress the API hasn't confirmed.
export function OnboardingChecklist({ org }: OnboardingChecklistProps) {
  const appsResult = useQuery({ queryKey: ['apps', org], queryFn: () => appService.list(org) });
  const apps = appsResult.data ?? [];
  const firstAppSlug = apps[0]?.slug ?? null;

  // Per-app progress queries stay idle until the first app exists.
  const releasesResult = useQuery({
    queryKey: ['releases', org, firstAppSlug],
    queryFn: () => releaseService.list(org, firstAppSlug!),
    enabled: firstAppSlug != null,
  });
  const channelsResult = useQuery({
    queryKey: ['channels', org, firstAppSlug],
    queryFn: () => appService.listChannels(org, firstAppSlug!),
    enabled: firstAppSlug != null,
  });
  const devicesResult = useQuery({
    queryKey: ['devices', org, firstAppSlug, 0],
    queryFn: () => appService.listDevices(org, firstAppSlug!),
    enabled: firstAppSlug != null,
  });

  const steps = buildOnboardingSteps(
    org,
    apps.length,
    firstAppSlug,
    releasesResult.data?.length ?? 0,
    channelsResult.data ?? [],
    devicesResult.data?.devices.length ?? 0,
  );
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col items-center gap-6 rounded-md border border-edge bg-surface p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-md bg-accent-soft text-success">
        <Package className="h-6 w-6" aria-hidden="true" />
      </div>
      <div className="flex max-w-md flex-col gap-1">
        <h2 className="text-xl font-semibold leading-[28px] text-ink">No apps registered</h2>
        <p className="text-pretty text-sm leading-[20px] text-ink-2">
          Register your first host or mini app to begin publishing Module Federation bundles for your organization.
        </p>
      </div>
      <Link
        to={`/${org}/apps/new`}
        className="inline-flex items-center justify-center gap-2 rounded-sm bg-accent px-6 py-2 text-sm font-medium text-accent-contrast transition-[color,background-color,opacity] duration-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none"
      >
        Register app
      </Link>
      <div className="w-full border-t border-edge pt-6 text-left">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold leading-[20px] text-ink">Onboarding checklist</h3>
          <span className="text-sm text-ink-2" data-testid="onboarding-progress">
            {doneCount}/{steps.length} done
          </span>
        </div>
        <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((step, i) => (
            <li key={step.id} className="flex flex-col gap-1">
              <Link
                to={step.to}
                data-testid={`onboarding-step-${step.id}`}
                data-done={step.done}
                className={`flex flex-col gap-1 rounded-sm border bg-surface-2 p-4 transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none ${
                  step.done ? 'border-accent' : 'border-edge hover:border-edge-strong'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {step.done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : null}
                  <span className={`text-[11px] font-semibold leading-[14px] ${step.done ? 'text-success' : 'text-ink-2'}`}>
                    Step {i + 1}
                  </span>
                </span>
                <span className="text-sm font-semibold leading-[20px] text-ink">{step.label}</span>
                <span className="text-[13px] leading-[18px] text-ink-2">{step.hint}</span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
