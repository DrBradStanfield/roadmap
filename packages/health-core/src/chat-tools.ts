/** Which tools the chat offers the model on a turn (US-15 AC33, AC110, US-67). Moved out of run-roadmap.ts (A2-9). */
import { APP_CHAT_EDIT_TOOLS, CHAT_EDIT_TOOLS, parseProposedEdit, PROPOSE_PROFILE_EDIT_TOOL } from './chat-edits';
import { RUN_ROADMAP_TOOL } from './run-roadmap-tool';

/** The Pages chat's tools: the form tools plus run_roadmap (US-15 AC33). */
export const CHAT_TOOLS = [...CHAT_EDIT_TOOLS, RUN_ROADMAP_TOOL];

/**
 * The live chat's tools (the website widget and the iPhone app): the form
 * tools only, the same list on every turn; it never runs the plan (US-15
 * AC110). Tools render before the system prompt, so a list that changed by
 * turn would cache the long prefix twice. `profileEdits` false leaves out
 * propose_profile_edit, for a widget built before it (US-16 AC2), which would
 * apply its edit as a medication. `app`: the iPhone app's words (US-67 AC3).
 */
export function chatEditToolsFor(profileEdits = true, app = false) {
  const tools = app ? APP_CHAT_EDIT_TOOLS : CHAT_EDIT_TOOLS;
  return profileEdits ? tools : tools.filter(t => t.name !== PROPOSE_PROFILE_EDIT_TOOL.name);
}

// A form tool's result describes only edits the client accepts (US-67 AC2, AC3).
export function formToolStub({ name, input }: { name?: string; input?: unknown }, app: boolean): string {
  const edit = name ? parseProposedEdit(name, input) : null;
  switch (edit?.kind) {
    case 'profile': return 'Shown to the user to confirm; nothing is saved until they press Save.';
    case 'medication': return app ? "Saved to the user's medications at once." : "Sent to the user's form; medications save at once.";
    case 'field': return app
      ? 'Shown to the user to review and Save; nothing is saved until they press Save.'
      : 'Pre-filled for the user to review and Save.';
    case undefined: return app
      ? 'Not applied: the edit did not pass the checks, so nothing was shown or saved.'
      : "Not applied: the edit did not pass the form's checks, so nothing was pre-filled or saved.";
  }
}
