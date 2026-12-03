import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Badge, Button, FilterChipGroup, Input, Pill, Select, SettingsRow, ToggleSwitch, pillClasses } from './ui';

describe('Button', () => {
  it('paints primary fills with the accent token and on-fill ink — never hardcoded white', () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveClass('bg-accent');
    expect(button).toHaveClass('text-accent-contrast');
    expect(button).not.toHaveClass('text-white');
  });

  it('uses the on-fill ink token on danger fills too', () => {
    render(<Button variant="danger">Delete</Button>);
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('text-accent-contrast');
  });
});

describe('ToggleSwitch', () => {
  it('exposes a switch role, reflects state, and toggles on click', async () => {
    const onChange = vi.fn();
    render(<ToggleSwitch checked={false} onCheckedChange={onChange} label="Enforce SSO" />);

    const toggle = screen.getByRole('switch', { name: 'Enforce SSO' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('renders the checked state without firing a click when disabled', async () => {
    const onChange = vi.fn();
    render(<ToggleSwitch checked onCheckedChange={onChange} label="Audit logging" disabled />);
    const toggle = screen.getByRole('switch', { name: 'Audit logging' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).toBeDisabled();
  });
});

describe('FilterChipGroup', () => {
  type Env = 'all' | 'production' | 'staging';
  const options: { value: Env; label: string }[] = [
    { value: 'all', label: 'All Environments' },
    { value: 'production', label: 'Production' },
  ];

  it('marks the active chip and reports selections', async () => {
    const onChange = vi.fn();
    render(<FilterChipGroup options={options} value="all" onChange={onChange} groupLabel="Environment filter" />);

    const all = screen.getByRole('button', { name: 'All Environments' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Production' })).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(screen.getByRole('button', { name: 'Production' }));
    expect(onChange).toHaveBeenCalledWith('production');
  });

  it('styles the active chip with the design positive flavor', () => {
    render(<FilterChipGroup options={options} value="production" onChange={vi.fn()} groupLabel="Environment filter" />);
    expect(screen.getByRole('button', { name: 'Production' })).toHaveClass('bg-accent-soft', 'text-success');
  });
});

describe('SettingsRow', () => {
  it('renders title, description and control', () => {
    render(
      <SettingsRow title="Enforce SSO" description="Require single sign-on for all members">
        <button type="button">control</button>
      </SettingsRow>,
    );
    expect(screen.getByText('Enforce SSO')).toBeVisible();
    expect(screen.getByText('Require single sign-on for all members')).toBeVisible();
    expect(screen.getByRole('button', { name: 'control' })).toBeVisible();
  });
});

describe('pills', () => {
  it('carries the two design flavors plus tone-text variants', () => {
    expect(pillClasses('positive')).toContain('bg-accent-soft');
    expect(pillClasses('positive')).toContain('text-success');
    expect(pillClasses('neutral')).toContain('bg-surface-2');
    expect(pillClasses('danger')).toContain('text-danger');
    expect(pillClasses('secondary')).toContain('text-secondary');
  });

  it('renders a Pill with its tone', () => {
    render(<Pill tone="positive">Healthy</Pill>);
    expect(screen.getByText('Healthy')).toHaveClass('bg-accent-soft', 'text-success');
  });
});

describe('Badge', () => {
  it('keeps the semantic status names, humanizing the value', () => {
    render(<Badge value="rolled_back" />);
    expect(screen.getByText('rolled back')).toBeVisible();
  });
});

describe('Input', () => {
  it('paints the themed surface and focuses with the accent token', () => {
    render(<Input aria-label="Email" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveClass('bg-surface');
    expect(input).toHaveClass('rounded-sm');
    expect(input).toHaveClass('border-edge-strong');
    expect(input).toHaveClass('focus:border-accent');
  });

  it('styles the disabled state from tokens like the buttons do', () => {
    render(<Input aria-label="Email" disabled />);
    expect(screen.getByLabelText('Email')).toHaveClass(
      'disabled:bg-surface-2',
      'disabled:text-ink-3',
      'disabled:cursor-not-allowed',
    );
  });
});

describe('Select', () => {
  it('keeps the themed surface and carries the disabled token set', () => {
    render(
      <Select aria-label="Environment" disabled>
        <option value="all">all</option>
      </Select>,
    );
    const select = screen.getByLabelText('Environment');
    expect(select).toHaveClass('bg-surface');
    expect(select).toHaveClass('disabled:bg-surface-2', 'disabled:text-ink-3', 'disabled:cursor-not-allowed');
  });
});

// The autofill/contrast fix is CSS-level: jsdom cannot drive Chrome's autofill
// paint, so the stylesheet itself is pinned here (browser-side verification
// happens with forced-autofill captures per the OD-5 evidence plan).
describe('global stylesheet (color-scheme + autofill flood)', () => {
  const css = readFileSync('src/styles.css', 'utf8');

  it('declares color-scheme for both themes', () => {
    expect(css).toMatch(/:root\s*{[^}]*color-scheme: light/);
    expect(css).toMatch(/\.dark\s*{[^}]*color-scheme: dark/);
  });

  it('floods autofilled inputs with the themed surface in both engines', () => {
    expect(css).toContain('input:-webkit-autofill');
    expect(css).toContain('input:autofill');
    expect(css).toContain('0 0 0 9999px var(--flota-surface) inset');
    expect(css).toContain('-webkit-text-fill-color: var(--flota-ink)');
    expect(css).toContain('caret-color: var(--flota-ink)');
    expect(css).toContain('background-color: var(--flota-surface)');
    expect(css).toContain('background-image: none');
    expect(css).toContain('transition: background-color 9999s ease-out, color 9999s ease-out');
  });
});
