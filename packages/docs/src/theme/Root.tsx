import React, { type ReactNode } from 'react';

// Self-hosted fonts (no Google Fonts runtime dependency — the product is
// self-hostable). Weights match the Stitch design: Figtree 400–700 for UI
// text, JetBrains Mono 400/500 for code.
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/500.css';
import '@fontsource/figtree/600.css';
import '@fontsource/figtree/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';

export default function Root({ children }: { children: ReactNode }): ReactNode {
  return <>{children}</>;
}
