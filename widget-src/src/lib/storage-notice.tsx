// src/ must never import standalone/. Use openBackendPicker to reach the picker.
import { createContext } from 'react';
import type { SIGNIN_PLACEMENTS } from '@roadmap/health-core/product-events';
import { trackProductEvent } from './server-api';

export const OPEN_PICKER_EVENT = 'hr:open-backend-picker';

// A guest has a record on this device and no provider to reconnect.
export const GuestContext = createContext<boolean | undefined>(undefined);

const LINK_TEXT = 'Dropbox or Google Drive';

const PARTS = {
  plan: [
    'Your health record is yours, and yours alone. Keep it in your own ',
    '. Our server never stores your health record.',
  ],
} as const satisfies Record<string, readonly [string, string]>;

export type StorageSurface = keyof typeof PARTS;

const sentence = (surface: StorageSurface): string => PARTS[surface][0] + LINK_TEXT + PARTS[surface][1];

export const PLAN_STORAGE_NOTICE = sentence('plan');
export const PLAN_STORAGE_CTA = 'Keep my record in Dropbox or Google Drive';
export const PICKER_TITLE = 'Where do you want to keep your health record?';

// Pass the click event to return focus to that control. Without it, leave focus alone on close.
export function openBackendPicker(from?: { currentTarget: EventTarget | null }): void {
  const opener = from?.currentTarget instanceof HTMLElement ? from.currentTarget : null;
  window.dispatchEvent(new CustomEvent<HTMLElement | null>(OPEN_PICKER_EVENT, { detail: opener }));
}

export function openSignin(placement: (typeof SIGNIN_PLACEMENTS)[number], from?: { currentTarget: EventTarget | null }): void {
  trackProductEvent('signin_opened', { placement });
  openBackendPicker(from);
}

export function StorageSentence({ surface, className = '' }: {
  surface: StorageSurface;
  className?: string;
}) {
  const [before, after] = PARTS[surface];
  return (
    <p className={`hr-storage-notice ${className}`.trim()}>
      {before}
      <button type="button" className="hr-storage-link" onClick={(e) => openSignin('plan_panel', e)}>
        {LINK_TEXT}
      </button>
      {after}
    </p>
  );
}
