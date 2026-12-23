import { createContext, useContext } from 'react';
import type { LibraryPageId } from '@roadmap/health-core/library/types';
import type { guideLink } from '@roadmap/health-core/library/links';

type OpenReading = (id: LibraryPageId, from: HTMLElement) => void;
export const ReadingContext = createContext<OpenReading | null>(null);

export function ReadingLink({ link }: { link: ReturnType<typeof guideLink> }) {
  const open = useContext(ReadingContext);
  if (!link || !open) return null;
  return <div className="hr-library no-print">
    <button type="button" className="hr-guide" onClick={e => open(link.id, e.currentTarget)}>{link.label}</button>
  </div>;
}
