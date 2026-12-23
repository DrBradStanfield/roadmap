import { APP_CHAT_EDIT_TOOLS, CHAT_EDIT_TOOLS, parseProposedEdit, PROPOSE_PROFILE_EDIT_TOOL } from './chat-edits';
import { RUN_ROADMAP_TOOL } from './run-roadmap-tool';

export const CHAT_TOOLS = [...CHAT_EDIT_TOOLS, RUN_ROADMAP_TOOL];

/** Keep tools fixed across turns. They precede the system prompt in the cached prefix.
 *  Pass `profileEdits: false` for older widgets that would apply a profile edit as a medication. */
export function chatEditToolsFor(profileEdits = true, app = false) {
  const tools = app ? APP_CHAT_EDIT_TOOLS : CHAT_EDIT_TOOLS;
  return profileEdits ? tools : tools.filter(t => t.name !== PROPOSE_PROFILE_EDIT_TOOL.name);
}

/** Describe only edits the client accepts. */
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
