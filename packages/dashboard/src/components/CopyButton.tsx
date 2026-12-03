import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

// Copy affordance from the designs (content_copy button that flips to a
// check). Copying is async clipboard; the check clears itself so the button
// returns to its rest state without a re-render trigger from the caller.
export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  return (
    <button
      type="button"
      data-testid="copy-sha"
      aria-label={copied ? 'Copied' : (label ?? 'Copy to clipboard')}
      onClick={() => {
        navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied(true);
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => setCopied(false));
      }}
      className="inline-flex items-center justify-center rounded-sm p-1.5 text-ink-2 transition-colors duration-state-change hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none"
    >
      {copied ? <Check className="h-4 w-4 text-success" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
    </button>
  );
}
