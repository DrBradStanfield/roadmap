import { expect } from 'vitest';
import { buildRecordScreen } from '../src/record-screen';
import { screenJson } from '../../../ios/engine/entry';
import { documentShelf } from '../../../ios/engine/documents';
import { idOf, movedRecord, readView } from '../../../ios/engine/my-data';

export function screenCallers(now: string, device: string) {
  const direct = (json: string) => buildRecordScreen(readView(json, now, device), now, {}, { idOf, documentShelf, products: null });
  const phone = (json: string): ReturnType<typeof direct> => {
    const screen = JSON.parse(screenJson(json, now, device));
    expect(screen.movedRecord).toBe(movedRecord(json, now, device) ?? undefined);
    if (screen.plan.sections) expect(screen.plan.ms).toBeTypeOf('number');
    return screen;
  };
  return [{ name: 'buildRecordScreen', draw: direct }, { name: 'screenJson', draw: phone }];
}
