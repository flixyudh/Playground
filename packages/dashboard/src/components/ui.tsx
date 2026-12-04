import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { ChevronDown, Loader2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const btnBase =
  'inline-flex items-center justify-center gap-2 rounded-sm px-3 py-1.5 text-sm font-medium transition-[color,background-color,border-color,opacity,transform] duration-state-change active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-50';

export function Button({ variant = 'primary', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'danger-outline' }) {
  const variants = {
    // On-fill ink rides the accent-contrast token (Stitch on-primary) — dark
    // ink on green, never hardcoded white. Hover follows the design's
    // opacity treatment on primary fills.
    primary: 'bg-accent text-accent-contrast hover:opacity-90',
    secondary: 'border border-edge bg-surface-2 text-ink hover:border-edge-strong',
    danger: 'bg-danger text-accent-contrast hover:bg-danger-hover',
    // The design's destructive-outline treatment (release header Rollback).
    'danger-outline': 'border border-edge bg-surface-2 text-danger hover:border-danger',
  } as const;
  return <button className={`${btnBase} ${variants[variant]} ${className}`} {...rest} />;
}

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-sm border border-edge-strong bg-surface px-3 py-1.5 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-3 ${className}`}
      {...rest}
    />
  );
}

export function Select({ className = '', wrapperClassName, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string }) {
  // appearance-none removes the UA-drawn parts (caret, native chrome) that
  // ignored author styling (Replay mx7crp3n/mx7cfrgw/mx7beanv); the custom
  // caret is a themed icon that follows the token palette in both themes.
  return (
    <span className={`relative inline-flex ${wrapperClassName ?? 'w-full'}`}>
      <select
        className={`w-full appearance-none rounded-sm border border-edge-strong bg-surface px-3 py-1.5 pr-8 text-sm text-ink focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-3 ${className}`}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
    </span>
  );
}

export function Field({ label, error, children }: { label: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-ink-2">{label}</span>
      {children}
      {error ? <span role="alert" className="mt-1 block text-xs text-danger">{error}</span> : null}
    </label>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-md border border-edge bg-surface p-4 shadow-sm transition-colors duration-state-change hover:border-accent-edge motion-reduce:transition-none ${className}`}>{children}</div>;
}

// Status pills render the design's two flavors — positive (accent-soft fill +
// success text) or neutral (surface-2 fill + tone text) — through the
// semantic badge-* tokens, which collapse the old per-status palettes.
const statusTone: Record<string, string> = {
  draft: 'bg-badge-draft text-badge-draft-text',
  published: 'bg-badge-published text-badge-published-text',
  superseded: 'bg-badge-superseded text-badge-superseded-text',
  rolled_back: 'bg-badge-rolled-back text-badge-rolled-back-text',
  owner: 'bg-badge-owner text-badge-owner-text',
  admin: 'bg-badge-admin text-badge-admin-text',
  member: 'bg-badge-member text-badge-member-text',
  host: 'bg-badge-host text-badge-host-text',
  mini: 'bg-badge-mini text-badge-mini-text',
};

export function Badge({ value, className = '' }: { value: string; className?: string }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusTone[value] ?? 'bg-badge-superseded text-badge-superseded-text'} ${className}`}>{value.replace('_', ' ')}</span>;
}

export type PillTone = 'positive' | 'neutral' | 'danger' | 'secondary';

// Design pill flavors: positive is the accent-soft/success pair; the rest are
// the neutral surface-2 fill with a tone-colored text.
export function pillClasses(tone: PillTone): string {
  const tones: Record<PillTone, string> = {
    positive: 'bg-accent-soft text-success',
    neutral: 'border border-edge bg-surface-2 text-ink-2',
    danger: 'border border-edge bg-surface-2 text-danger',
    secondary: 'border border-edge bg-surface-2 text-secondary',
  };
  return tones[tone];
}

export function Pill({ tone = 'neutral', children, className = '' }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${pillClasses(tone)} ${className}`}>{children}</span>;
}

export function ToggleSwitch({ checked, onCheckedChange, label, disabled = false }: { checked: boolean; onCheckedChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${checked ? 'bg-accent' : 'bg-edge-strong'}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-5 w-5 transform rounded-full bg-page shadow transition-transform duration-state-change motion-reduce:transition-none ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`}
      />
    </button>
  );
}

export function SettingsRow({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-edge py-4 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">{title}</p>
        {description ? <p className="mt-0.5 text-body-sm text-ink-2">{description}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export interface FilterChipOption<T extends string> {
  value: T;
  label: string;
}

export function FilterChipGroup<T extends string>({ options, value, onChange, groupLabel }: { options: FilterChipOption<T>[]; value: T; onChange: (next: T) => void; groupLabel: string }) {
  return (
    <div role="group" aria-label={groupLabel} className="flex flex-wrap items-center gap-2">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`rounded-full px-3 py-1 text-label-lg font-medium transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none ${
              active ? 'bg-accent-soft text-success' : 'border border-edge bg-surface-2 text-ink-2 hover:text-ink'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 p-8 text-ink-3" role="status">
      <Loader2 className="h-5 w-5 animate-spin" />
      <span className="text-sm">{label}…</span>
    </div>
  );
}

export function Alert({ tone = 'error', children, testId }: { tone?: 'error' | 'success'; children: ReactNode; testId?: string }) {
  const tones = { error: 'border-danger-edge bg-danger-soft text-danger', success: 'border-success-edge bg-success-soft text-success' } as const;
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} data-testid={testId} className={`rounded-md border px-3 py-2 text-sm ${tones[tone]}`}>
      {children}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-edge-strong p-10 text-center">
      <p className="font-medium text-ink-2">{title}</p>
      {hint ? <p className="max-w-md text-sm text-ink-3">{hint}</p> : null}
      {action}
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center animate-fade-in bg-scrim p-4 motion-reduce:animate-none" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-lg origin-top animate-menu-in rounded-md bg-surface p-6 shadow-lg motion-reduce:animate-none">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-ink">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="rounded p-1 text-ink-3 hover:bg-surface-2">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// Design avatar tones cycle accent-soft/success → secondary → tertiary, the
// three-tint pattern the designs use to distinguish rows (apps.html,
// members.html). Index-based so each row keeps its tone without state.
export type AvatarTone = 'accent' | 'secondary' | 'tertiary';

export function avatarTone(index: number): AvatarTone {
  const cycle: AvatarTone[] = ['accent', 'secondary', 'tertiary'];
  return cycle[index % cycle.length]!;
}

const avatarToneClasses: Record<AvatarTone, string> = {
  accent: 'bg-accent-soft text-success',
  secondary: 'border border-edge bg-surface-2 text-secondary',
  tertiary: 'border border-edge bg-surface-2 text-tertiary',
};

// Initials tile (design 8x8): `square` matches the app table, `round` the
// member table.
export function Avatar({ initials, tone = 'accent', shape = 'round', className = '' }: { initials: string; tone?: AvatarTone; shape?: 'square' | 'round'; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-8 w-8 shrink-0 items-center justify-center text-xs font-semibold ${shape === 'round' ? 'rounded-full' : 'rounded-sm'} ${avatarToneClasses[tone]} ${className}`}
    >
      {initials}
    </span>
  );
}

// The designs' standard data table: surface card, surface-2 head with
// text-label-md ink-2 headers, divide-y body rows. Columns ride `children`.
// The inner wrapper scrolls horizontally — at narrow widths (375px) wide
// tables stay reachable instead of clipping trailing columns (Replay
// mx7d498o/mx7d3ggc/mx7d2o04); the outer section keeps overflow-hidden so
// the rounded border clips the scrolled content.
export function DesignTable({ headers, children, ariaLabel }: { headers: ReactNode[]; children: ReactNode; ariaLabel?: string }) {
  return (
    <section aria-label={ariaLabel} className="overflow-hidden rounded-md border border-edge bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead className="border-b border-edge bg-surface-2">
            <tr>
              {headers.map((header, i) => (
                <th key={i} scope="col" className="px-6 py-2 text-label-md text-ink-2">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">{children}</tbody>
        </table>
      </div>
    </section>
  );
}

export function Td({ className = '', children }: { className?: string; children: ReactNode }) {
  return <td className={`px-6 py-4 ${className}`}>{children}</td>;
}

// Design page header: text-headline-lg title (the topbar breadcrumb keeps the h1),
// text-body-md subtitle, trailing action.
export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-headline-lg text-ink">{title}</h2>
        {subtitle ? <p className="text-body-md text-ink-2">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

// Design elevated stat tile (overview.html): label + trailing icon on top,
// text-headline-lg tabular value, optional footnote below.
export function StatTile({ label, value, icon: Icon, note, iconClassName = 'text-accent' }: { label: string; value: ReactNode; icon: LucideIcon; note?: ReactNode; iconClassName?: string }) {
  return (
    <article className="flex h-full flex-col gap-1 rounded-md border border-edge bg-surface p-6">
      <header className="flex items-center justify-between">
        <span className="text-title-md text-ink-2">{label}</span>
        <Icon className={`h-5 w-5 ${iconClassName}`} aria-hidden="true" />
      </header>
      <div className="mt-1 text-headline-lg tabular-nums text-ink">{value}</div>
      {note ? <p className="text-body-sm text-ink-2">{note}</p> : null}
    </article>
  );
}
