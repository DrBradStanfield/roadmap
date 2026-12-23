import { useEffect } from 'react';
import type { UnitSystem } from '@roadmap/health-core/units';
import { SHOPIFY_SURFACE } from './build-flags';
import { useUploadCode, sendUploadLoad } from './upload-loader';
import { mayHaveInbox } from '../storage/inbox-device';
import { inboxSource } from '../storage/inbox-lifetime';

type Props = { place: 'settings' | 'picker' | 'plan'; units: UnitSystem };

function Slot({ place, units }: Props) {
  const code = useUploadCode();
  useEffect(() => {
    if (code) return;
    let active = true;
    void (async () => {
      if (place === 'plan' && !await mayHaveInbox()) return;
      if (active) sendUploadLoad({ type: 'intent' });
    })();
    return () => { active = false; };
  }, [place, code]);
  const Panel = code?.InboxPanel;
  return Panel ? <Panel place={place} units={units}/> : null;
}

export function InboxSlot({ place, units }: Partial<Props>) {
  if (!SHOPIFY_SURFACE || !units || !place || !inboxSource()) return null;
  return <Slot place={place} units={units}/>;
}
