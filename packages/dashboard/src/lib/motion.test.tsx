import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePrefersReducedMotion } from './motion';

type MediaController = { setSystemDark: (dark: boolean) => void; setReducedMotion: (reduced: boolean) => void };

const controller = () => (window as unknown as { __mediaController: MediaController }).__mediaController;

describe('usePrefersReducedMotion', () => {
  it('reports false when the preference is not set', () => {
    const { result } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(false);
  });

  it('reports true when the preference is set at mount', () => {
    // A first matchMedia call wires the controller before the flag is set.
    window.matchMedia('(prefers-reduced-motion: reduce)');
    act(() => controller().setReducedMotion(true));
    const { result } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(true);
  });

  it('follows live changes to the preference', () => {
    const { result } = renderHook(() => usePrefersReducedMotion());
    act(() => controller().setReducedMotion(true));
    expect(result.current).toBe(true);
    act(() => controller().setReducedMotion(false));
    expect(result.current).toBe(false);
  });
});
