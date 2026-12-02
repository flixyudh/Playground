import { useEffect, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

// Live view of the user's reduced-motion preference. The CSS-level
// motion-reduce variants and the styles.css media query are the real kill
// switches; this hook lets React drop animation classes up front so even the
// first frame is inert. False wherever matchMedia is unavailable.
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches,
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(QUERY);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  return reduced;
}
