/** Which tools the chat offers the model on a turn (US-15 AC33, US-67). Moved out of run-roadmap.ts (A2-9). */
import { APP_CHAT_EDIT_TOOLS, CHAT_EDIT_TOOLS, PROPOSE_PROFILE_EDIT_TOOL } from './chat-edits';
import { RUN_ROADMAP_TOOL } from './run-roadmap-tool';

/** The website widget's and the Pages chat's tools: the form tools plus run_roadmap. */
export const CHAT_TOOLS = [...CHAT_EDIT_TOOLS, RUN_ROADMAP_TOOL];
/** The iPhone app's (US-67 AC1): its own words for the form tools, the same run_roadmap. */
const APP_CHAT_TOOLS = [...APP_CHAT_EDIT_TOOLS, RUN_ROADMAP_TOOL];

/**
 * The website widget's and the Pages chat's tools: the same list on every
 * turn, form tools and run_roadmap, whose description says when to call it.
 * Tools render before the system prompt, so a list that changed by turn would
 * cache the long prefix twice (US-15 AC33). `profileEdits` false leaves out
 * propose_profile_edit, for a widget built before it (US-16 AC2), which would
 * apply its edit as a medication. `app`: the iPhone app's words (US-67 AC3).
 */
export function chatToolsFor(profileEdits = true, app = false) {
  const tools = app ? APP_CHAT_TOOLS : CHAT_TOOLS;
  return profileEdits ? tools : tools.filter(t => t.name !== PROPOSE_PROFILE_EDIT_TOOL.name);
}
