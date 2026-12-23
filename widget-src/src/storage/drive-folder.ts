import { fetchOrFail } from '@roadmap/health-core/adapter';
import { driveCreateFolder, driveEnsureSubfolder, driveFileIsLive, driveFindFolder, DRIVE_API, DRIVE_FOLDER_NAME } from '@roadmap/health-core/drive-rest';
import { setSignIn, type LogOffId } from '../lib/storage';
import { CONFIG_KEY, type Stored } from './drive-config';

export interface DriveFolderHost {
  stored: Stored | null;
  readonly gen: LogOffId;
  folderCheckDone: boolean;
  getToken(): Promise<string>;
  authHeaders(): Promise<Record<string, string>>;
  ensureFolderId(): Promise<string>;
  ensureFolderName(folderId: string, knownName?: string): Promise<void>;
}

// The web and hosted MCP server must find the same file or the server writes a second record beside the user's.
const FOLDER_NAME = DRIVE_FOLDER_NAME;

// Checks take turns: uploads at once that all find the folder gone must share one new folder.
const turns = new WeakMap<DriveFolderHost, Promise<unknown>>();
function inTurn(s: DriveFolderHost, check: () => Promise<string>): Promise<string> {
  const turn = (turns.get(s) ?? Promise.resolve()).then(check, check);
  turns.set(s, turn);
  return turn;
}

// Drive trashes a file made inside a trashed folder. Check the cached folder before creating a file.
export const liveFolderId = (s: DriveFolderHost): Promise<string> => inTurn(s, () => checkedFolderId(s));

async function checkedFolderId(s: DriveFolderHost): Promise<string> {
  const id = await s.ensureFolderId();
  if (await driveFileIsLive(await s.getToken(), id)) return id;
  if (s.stored) { // null after a disconnect, and writing it would mark Drive connected again
    const { folderId: _gone, subfolders: _under, folderName: _named, ...rest } = s.stored;
    s.stored = rest;
    setSignIn(CONFIG_KEY, s.stored, s.gen);
  }
  return s.ensureFolderId();
}

// A recorded folderId also marks the folder move as done.
export async function ensureFolderId(s: DriveFolderHost): Promise<string> {
  if (s.stored?.folderId) {
    void s.ensureFolderName(s.stored.folderId);
    return s.stored.folderId;
  }
  const hit = await driveFindFolder(await s.getToken());
  let id = hit?.id;
  if (id) void s.ensureFolderName(id, hit!.name);
  if (!id) {
    id = await driveCreateFolder(await s.getToken(), FOLDER_NAME);
    s.stored = { ...(s.stored ?? {}), folderName: FOLDER_NAME };
  }
  s.stored = { ...(s.stored ?? {}), folderId: id };
  setSignIn(CONFIG_KEY, s.stored, s.gen);
  return id;
}

// Find and create paths miss cached folder ids.
export async function ensureFolderName(s: DriveFolderHost, folderId: string, knownName?: string): Promise<void> {
  if (s.stored?.folderName === FOLDER_NAME) return;
  try {
    if (knownName !== FOLDER_NAME) {
      const res = await fetchOrFail('Google Drive', `${DRIVE_API}/files/${folderId}`, {
        method: 'PATCH',
        headers: { ...(await s.authHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER_NAME }),
      });
      if (s.stored?.folderId !== folderId || (!res.ok && res.status !== 404)) return; // A gone folder needs no rename.
    }
    s.stored = { ...(s.stored ?? {}), folderName: FOLDER_NAME };
    setSignIn(CONFIG_KEY, s.stored, s.gen);
  } catch {
    // A cosmetic rename must never block sync.
  }
}

// A folder inside a trashed folder is trashed too, so a live subfolder needs no check of the app folder.
export const liveSubfolderId = (s: DriveFolderHost, folderName: string): Promise<string> => inTurn(s, async () => {
  const cached = s.stored?.subfolders?.[folderName];
  if (cached && await driveFileIsLive(await s.getToken(), cached)) return cached;
  if (s.stored) {
    const { [folderName]: _gone, ...subfolders } = s.stored.subfolders ?? {};
    s.stored = { ...s.stored, subfolders };
  }
  return ensureSubfolderId(s, folderName, () => checkedFolderId(s));
});

// Drive needs real folder objects for the folders in the ref path.
export async function ensureSubfolderId(s: DriveFolderHost, folderName: string, parent = () => s.ensureFolderId()): Promise<string> {
  const cached = s.stored?.subfolders?.[folderName];
  if (cached) return cached;
  const parentId = await parent();
  const id = await driveEnsureSubfolder(await s.getToken(), folderName, parentId);
  s.stored = {
    ...(s.stored ?? {}),
    subfolders: { ...(s.stored?.subfolders ?? {}), [folderName]: id },
  };
  setSignIn(CONFIG_KEY, s.stored, s.gen);
  return id;
}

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
    // Never block sync on the move.
  }
}
