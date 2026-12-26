import { oneLine } from './plan';
import { type EditRejection } from './record-edits';
import type { FileLabValue, RoadmapFile } from './roadmap-file';
import { heldText } from './mcp-read-back';
import type { ToolOutcome } from './mcp-tool-contract';

export function rejection(result: EditRejection, file: RoadmapFile): ToolOutcome {
  const held = result.existing;
  if (result.reason === 'slot-occupied' && held) {
    return {
      status: 'rejected',
      reason: result.reason,
      text: `${oneLine(result.message)}. That day already holds ${heldText(held, file)} in row ${oneLine(held.id)}. ` +
        'Nothing was written. To change it, call correct_value with that row id — never add a second value to the same day.',
    };
  }
  return { status: 'rejected', reason: result.reason, text: `${oneLine(result.message).replace(/\.$/, '')}. Nothing was written.` };
}

// `correct_value` cannot find an unsaved row id. Name the earlier value in this call.
export function batchRejection(result: EditRejection, index: number, metricName: string, unsaved: FileLabValue[], file: RoadmapFile): ToolOutcome {
  const which = `values[${index}] (${oneLine(metricName)})`;
  const earlier = unsaved.findIndex((row) => row.id === result.existing?.id);
  if (earlier >= 0) {
    return {
      status: 'rejected',
      reason: result.reason,
      text: `${which}: the same test and day as values[${earlier}] in this call. Send one value per test per day. No row from this call was written.`,
    };
  }
  const refusal = rejection(result, file);
  return { ...refusal, text: `${which}: ${refusal.text} No row from this call was written.` };
}
