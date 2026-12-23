// iOS numeric keypads have no Enter/Done key, so blur-based auto-save is unreliable on touch.

import type React from 'react';

interface CommitTickButtonProps {
  ariaLabel: string;
  onClick: () => void;
  variant?: 'inline' | 'matrix';
}

export function CommitTickButton({ ariaLabel, onClick, variant = 'inline' }: CommitTickButtonProps) {
  const className = variant === 'matrix' ? 'bt-commit-tick' : 'commit-tick-inline';
  // Keep focus on the input so the soft keypad stays up after tapping the tick.
  const handleMouseDown = (e: React.MouseEvent) => e.preventDefault();
  return (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel}
      onMouseDown={handleMouseDown}
      onClick={onClick}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <path d="M3 7.5 L6 10.5 L11 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </button>
  );
}
