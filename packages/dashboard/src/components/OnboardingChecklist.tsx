import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Circle, Rocket } from 'lucide-react';
import { appService } from '../api/services/apps';
import { releaseService } from '../api/services/releases';
import { Card } from './ui';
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

// First-run onboarding: shown on org overview while the org has zero apps.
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
    <Card className="animate-page-in motion-reduce:animate-none border-accent-edge">
      <div className="flex items-center gap-2">
        <Rocket className="h-5 w-5 text-accent" aria-hidden="true" />
        <h2 className="text-lg font-medium text-ink">Get started</h2>
        <span className="ml-auto text-sm text-ink-3" data-testid="onboarding-progress">
          {doneCount}/{steps.length} done
        </span>
      </div>
      <ol className="mt-4 space-y-2">
        {steps.map((step, i) => (
          <li key={step.id}>
            <Link
              to={step.to}
              data-testid={`onboarding-step-${step.id}`}
              data-done={step.done}
              className="group flex items-start gap-3 rounded-md border border-edge bg-surface p-3 transition-colors hover:border-accent-edge focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {step.done ? (
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <Circle className="mt-0.5 h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">
                  <span className="text-ink-3">{i + 1}. </span>
                  {step.label}
                </span>
                <span className="mt-0.5 block text-xs text-ink-3">{step.hint}</span>
              </span>
              <ArrowRight
                className="mt-1 ml-auto h-4 w-4 shrink-0 text-ink-3 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
