/** Where this project's code and file schema live (A2-9). Moved out of plan.ts. */

/** This project, named once. Every URL that points at the code derives from it. */
export const REPO_SLUG = 'DrBradStanfield/roadmap';

/** Where an assistant reads the code, and where report_feedback files an issue. */
export const REPO_URL = `https://github.com/${REPO_SLUG}`;

export const SCHEMA_URL =
  `https://raw.githubusercontent.com/${REPO_SLUG}/main/docs/health-roadmap-file.schema.json`;
