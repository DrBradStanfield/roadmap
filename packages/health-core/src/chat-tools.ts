/** Which tools the chat offers the model on a turn (US-15 AC33, US-67). Moved out of run-roadmap.ts (A2-9). */
import { APP_CHAT_EDIT_TOOLS, CHAT_EDIT_TOOLS, PROPOSE_PROFILE_EDIT_TOOL } from './chat-edits';
import { APP_RUN_ROADMAP_TOOL, RUN_ROADMAP_TOOL } from './run-roadmap-tool';
import type { ChatTurnMessage } from './run-roadmap';

/** The website widget's and the Pages chat's tools: the form tools plus run_roadmap. */
export const CHAT_TOOLS = [...CHAT_EDIT_TOOLS, RUN_ROADMAP_TOOL];
/** The iPhone app's (US-67 AC1): its own words for the form tools and run_roadmap (US-77 AC16). */
const APP_CHAT_TOOLS = [...APP_CHAT_EDIT_TOOLS, APP_RUN_ROADMAP_TOOL];

/**
 * The website widget's and the Pages chat's tools for one turn: run_roadmap
 * only when the latest or the previous user message has a digit, since it
 * runs only on stated values ("Lp(a) 75", the unit asked, then "nmol/L"); the
 * form tools always. Tools render before the system prompt, so the two shapes
 * cache separately. `profileEdits` false leaves out propose_profile_edit, for
 * a widget built before it (US-16 AC2), which would apply its edit as a
 * medication. `app`: the iPhone app's words (US-67 AC3).
 */
export function chatToolsFor(messages: readonly ChatTurnMessage[], profileEdits = true, app = false) {
  const said = messages.filter(m => m.role === 'user' && typeof m.content === 'string').slice(-2);
  const run = said.some(m => /\d/.test(m.content as string));
  const tools = app ? (run ? APP_CHAT_TOOLS : APP_CHAT_EDIT_TOOLS) : run ? CHAT_TOOLS : CHAT_EDIT_TOOLS;
  return profileEdits ? tools : tools.filter(t => t.name !== PROPOSE_PROFILE_EDIT_TOOL.name);
}
