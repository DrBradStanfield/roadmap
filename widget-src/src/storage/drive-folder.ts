/**
 * Google Drive's app folder on the web: find or make it, heal its name, its
 * document subfolders, and the one-time move of older files into it. Free
 * functions on a narrow view of the adapter (DriveFolderHost), moved out of
 * drive.ts unchanged except that `this.` is `s.`.
 */
import { fetchOrFail } from '@roadmap/health-core/adapter';
import { driveCreateFolder, driveEnsureSubfolder, driveFileIsLive, driveFindFolder, DRIVE_API, DRIVE_FOLDER_NAME } from '@roadmap/health-core/drive-rest';
import { setSignIn, type LogOffId } from '../lib/storage';
import { CONFIG_KEY, type Stored } from './drive-config';

/** What the folder functions may reach on the adapter, and nothing more: the
 *  adapter builds this view itself and keeps its token methods private. */
export interface DriveFolderHost {
  stored: Stored | null;
  readonly gen: LogOffId;
  folderCheckDone: boolean;
  getToken(): Promise<string>;
  authHeaders(): Promise<Record<string, string>>;
  ensureFolderId(): Promise<string>;
  ensureFolderName(folderId: string, knownName?: string): Promise<void>;
}

/** Folder names, file lookup and the upload requests are shared with the hosted
 *  MCP server (`packages/health-core/src/drive-rest.ts`): both must find the
 *  SAME file or the server writes a second record beside the user's. */
const FOLDER_NAME = DRIVE_FOLDER_NAME;

/** The app folder for a new secondary file, checked live first. A file made
 *  inside a trashed folder is itself trashed, so with a cached trashed
 *  folder every save would make another file the next check forgets (SE-6).
 *  A dead folder id is forgotten, with the subfolders under it and its
 *  rename marker, and the folder is found or made again. */
export async function liveFolderId(s: DriveFolderHost): Promise<string> {
  const id = await s.ensureFolderId();
  if (await driveFileIsLive(await s.getToken(), id)) return id;
  const { folderId: _gone, subfolders: _under, folderName: _named, ...rest } = s.stored ?? {};
  s.stored = rest;
  setSignIn(CONFIG_KEY, s.stored, s.gen);
  return s.ensureFolderId();
}

/** Find-or-create the app folder; records its id (the "folder done" marker). */
export async function ensureFolderId(s: DriveFolderHost): Promise<string> {
  if (s.stored?.folderId) {
    void s.ensureFolderName(s.stored.folderId); // self-heal renames; never blocks
    return s.stored.folderId;
  }
  const hit = await driveFindFolder(await s.getToken());
  let id = hit?.id;
  if (id) void s.ensureFolderName(id, hit!.name);
  if (!id) {
    id = await driveCreateFolder(await s.getToken(), FOLDER_NAME);
    s.stored = { ...(s.stored ?? {}), folderName: FOLDER_NAME }; // fresh create = current name
  }
  s.stored = { ...(s.stored ?? {}), folderId: id };
  setSignIn(CONFIG_KEY, s.stored, s.gen);
  return id;
}

/**
 * Self-heal the folder's display name after a brand rename — covers folders
 * whose id was cached before the rename (the find/create paths can't see
 * them). Marked done once Drive accepts one PATCH per device per rename;
 * cosmetic, never blocks.
 */
export async function ensureFolderName(s: DriveFolderHost, folderId: string, knownName?: string): Promise<void> {
  if (s.stored?.folderName === FOLDER_NAME) return;
  try {
    if (knownName !== FOLDER_NAME) {
      const res = await fetchOrFail('Google Drive', `${DRIVE_API}/files/${folderId}`, {
        method: 'PATCH',
        headers: { ...(await s.authHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER_NAME }),
      });
      if (s.stored?.folderId !== folderId || (!res.ok && res.status !== 404)) return; // replaced, or refused: retried; a gone folder is done (US-09 AC40)
    }
    s.stored = { ...(s.stored ?? {}), folderName: FOLDER_NAME };
    setSignIn(CONFIG_KEY, s.stored, s.gen);
  } catch {
    /* cosmetic — retried next session */
  }
}

/**
 * Find-or-create a document subfolder (e.g. 'Lab results') inside the app
 * folder; the id is cached per device. The organised-archive folders —
 * Dropbox/GitHub/WebDAV get these natively from the ref path; Drive needs
 * real folder objects.
 */
export async function ensureSubfolderId(s: DriveFolderHost, folderName: string): Promise<string> {
  const cached = s.stored?.subfolders?.[folderName];
  if (cached) return cached;
  const parentId = await s.ensureFolderId();
  const id = await driveEnsureSubfolder(await s.getToken(), folderName, parentId);
  s.stored = {
    ...(s.stored ?? {}),
    subfolders: { ...(s.stored?.subfolders ?? {}), [folderName]: id },
  };
  setSignIn(CONFIG_KEY, s.stored, s.gen);
  return id;
}

/**
 * One-time migration: files created before the app folder existed (at the
 * Drive root) are moved into it. No-op once folderId is recorded; cosmetic,
 * so failures never block sync and retry at most once per session.
 */
export async function ensureInFolderOnce(s: DriveFolderHost, fileId: string): Promise<void> {
  if (s.folderCheckDone || s.stored?.folderId) return;
  s.folderCheckDone = true;
  try {
    const folderId = await s.ensureFolderId();
    const meta = await fetchOrFail('Google Drive', `${DRIVE_API}/files/${fileId}?fields=parents`, { headers: await s.authHeaders() });
    if (!meta.ok) return;
    const parents = ((await meta.json()) as { parents?: string[] }).parents ?? [];
    if (parents.includes(folderId)) return;
    await fetchOrFail('Google Drive', `${DRIVE_API}/files/${fileId}?addParents=${folderId}&removeParents=${parents.join(',')}`, {
      method: 'PATCH',
      headers: await s.authHeaders(),
    });
  } catch {
    /* cosmetic — never block sync on the move */
  }
}
