import { oneLine } from './plan';
import { type EditRejection } from './record-edits';
import type { FileLabValue } from './roadmap-file';
import { readableSlotRow, type ToolOutcome } from './mcp-tool-contract';
import { UNREADABLE_VALUE_TEXT } from './upload-text';

export function rejection(result: EditRejection): ToolOutcome {
  const held = result.existing;
  if (result.reason === 'slot-occupied' && held) {
    // Never echo an unreadable value. It may be anything.
    const holds = readableSlotRow(held) ? oneLine(String(held.value)) : UNREADABLE_VALUE_TEXT;
    return {
      status: 'rejected',
      reason: result.reason,
      text: `${oneLine(result.message)}. That day already holds ${holds} in row ${oneLine(held.id)}. ` +
        'Nothing was written. To change it, call correct_value with that row id — never add a second value to the same day.',
    };
  }
  return { status: 'rejected', reason: result.reason, text: `${oneLine(result.message).replace(/\.$/, '')}. Nothing was written.` };
}

// `correct_value` cannot find an unsaved row id. Name the earlier value in this call.
export function batchRejection(result: EditRejection, index: number, metricName: string, unsaved: FileLabValue[]): ToolOutcome {
  const which = `values[${index}] (${oneLine(metricName)})`;
  const earlier = unsaved.findIndex((row) => row.id === result.existing?.id);
  if (earlier >= 0) {
    return {
      status: 'rejected',
      reason: result.reason,
      text: `${which}: the same test and day as values[${earlier}] in this call. Send one value per test per day. No row from this call was written.`,
    };
  }
  const refusal = rejection(result);
  return { ...refusal, text: `${which}: ${refusal.text} No row from this call was written.` };
}
