// Refer to text by id. Never put record text in an attribute.
import type { ListRow } from '@roadmap/health-core/upload-list';

// The name algorithm reads each node once, so two commas need two distinct ids.
export interface ListNameIds { valueFrom: string; commas: readonly [string, string]; again: string; file: (fileId: string) => string; day: (section: string) => string }

export const rowLabelledBy = (row: Pick<ListRow, 'fileId' | 'section' | 'dayLine' | 'again'>, labelId: string, ids: ListNameIds) => {
  // Never refer to an id the list does not draw or include its preceding comma.
  const day = row.dayLine ? ids.day(row.section) : '';
  return [labelId, ids.valueFrom, ids.file(row.fileId), ...(day ? [ids.commas[0], day] : []), ...(row.again ? [ids.again] : [])].filter(Boolean).join(' ');
};
