import { useState } from 'react';

interface Props {
  label: string;
  /** Returns text to copy (or performs a custom copy and returns nothing on success). */
  getText?: () => string;
  onCopy?: () => Promise<void>;
}

export function CopyButton({ label, getText, onCopy }: Props) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');

  const handle = async () => {
    try {
      if (onCopy) await onCopy();
      else if (getText) await navigator.clipboard.writeText(getText());
      setState('done');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 1800);
  };

  return (
    <button type="button" className="btn btn-ghost" onClick={handle} aria-live="polite">
      {state === 'done' ? 'Copied ✓' : state === 'failed' ? 'Copy failed' : label}
    </button>
  );
}
