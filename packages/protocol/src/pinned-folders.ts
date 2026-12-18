import { z } from "zod";

/**
 * Folders in the sidebar, as a host stores them: one tree for the Pinned section and one for the
 * projects under Workspaces.
 *
 * A host keeps one small document: both folder trees, which of its pinned workspaces are filed
 * where, and which of its projects are filed where.
 * The app holds one per host and merges them by folder id, so a folder made once shows up on
 * every client and lives on every host that has pins in it. Both sides apply changes through
 * `applyPinnedFolderChange`: the daemon to commit them, the app to show them before the host
 * answers.
 */
export const PinnedFolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Null for a folder directly under Pinned. */
  parentId: z.string().nullable(),
});

export const PinnedFoldersDocumentSchema = z.object({
  folders: z.array(PinnedFolderSchema),
  /** workspaceId -> folder id. A pin with no entry lives in the Pinned root. */
  assignments: z.record(z.string(), z.string()),
  /**
   * The tree that groups projects under Workspaces. Separate from `folders`, so an app that only
   * knows Pinned folders never shows a project folder in Pinned.
   */
  // COMPAT(workspaceProjectFolders): optional because older hosts omit it; added in v0.21.5.
  projectFolders: z.array(PinnedFolderSchema).optional(),
  /** projectId -> project folder id. A project with no entry lives in the Workspaces root. */
  projectAssignments: z.record(z.string(), z.string()).optional(),
  /** Bumped on every committed change, so a reader can drop a document older than its own. */
  revision: z.number().int().nonnegative(),
});

export const PinnedFolderChangeSchema = z.discriminatedUnion("kind", [
  /** Creates the folder, or renames and moves it. Idempotent, so the app can replay it to every host. */
  z.object({ kind: z.literal("upsert"), folder: PinnedFolderSchema }),
  /** Its subfolders and pins move up to its parent; nothing is unpinned. */
  z.object({ kind: z.literal("delete"), folderId: z.string() }),
  /** Files a pinned workspace; null files it back in the Pinned root. */
  z.object({
    kind: z.literal("assign"),
    workspaceId: z.string(),
    folderId: z.string().nullable(),
  }),
  /** `upsert` for the project tree. Sent only to hosts with `features.workspaceProjectFolders`. */
  z.object({ kind: z.literal("project_folder_upsert"), folder: PinnedFolderSchema }),
  /** Its subfolders and projects move up to its parent. */
  z.object({ kind: z.literal("project_folder_delete"), folderId: z.string() }),
  /** Files a project; null files it back in the Workspaces root. */
  z.object({
    kind: z.literal("project_assign"),
    projectId: z.string(),
    folderId: z.string().nullable(),
  }),
]);

export type PinnedFolder = z.infer<typeof PinnedFolderSchema>;
export type PinnedFoldersDocument = z.infer<typeof PinnedFoldersDocumentSchema>;
export type PinnedFolderChange = z.infer<typeof PinnedFolderChangeSchema>;

export const PINNED_FOLDER_NAME_MAX_LENGTH = 80;

export const EMPTY_PINNED_FOLDERS_DOCUMENT: PinnedFoldersDocument = {
  folders: [],
  assignments: {},
  revision: 0,
};

export type PinnedFolderChangeErrorCode =
  | "invalid_name"
  | "unknown_folder"
  | "folder_cycle"
  /** Only a pinned workspace can be filed, so nothing stays filed after an unpin or a removal. */
  | "workspace_not_pinned"
  | "unknown_project";

export class PinnedFolderChangeError extends Error {
  constructor(
    readonly code: PinnedFolderChangeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PinnedFolderChangeError";
  }
}

export function normalizePinnedFolderName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, PINNED_FOLDER_NAME_MAX_LENGTH);
}

/** Whether `folderId` is `ancestorId` or sits anywhere under it. */
export function isPinnedFolderWithin(
  folders: readonly PinnedFolder[],
  folderId: string,
  ancestorId: string,
): boolean {
  const parentById = new Map(folders.map((folder) => [folder.id, folder.parentId]));
  const seen = new Set<string>();
  let current: string | null = folderId;
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = parentById.get(current) ?? null;
  }
  return false;
}

/**
 * The document after `change`, or the same document when the change alters nothing. Throws
 * `PinnedFolderChangeError` for a change no client should have sent. The revision is left alone:
 * only the host that commits a change advances it.
 */
export function applyPinnedFolderChange(
  document: PinnedFoldersDocument,
  change: PinnedFolderChange,
): PinnedFoldersDocument {
  switch (change.kind) {
    case "upsert":
      return withPinnedTree(document, upsertFolder(pinnedTree(document), change.folder));
    case "delete":
      return withPinnedTree(document, deleteFolder(pinnedTree(document), change.folderId));
    case "assign":
      return withPinnedTree(
        document,
        assignMember(
          pinnedTree(document),
          change.workspaceId,
          change.folderId,
          "workspace_not_pinned",
        ),
      );
    case "project_folder_upsert":
      return withProjectTree(document, upsertFolder(projectTree(document), change.folder));
    case "project_folder_delete":
      return withProjectTree(document, deleteFolder(projectTree(document), change.folderId));
    case "project_assign":
      return withProjectTree(
        document,
        assignMember(projectTree(document), change.projectId, change.folderId, "unknown_project"),
      );
  }
}

/** Forgets where an unpinned workspace was filed, so pinning it again starts in the root. */
export function forgetPinnedWorkspace(
  document: PinnedFoldersDocument,
  workspaceId: string,
): PinnedFoldersDocument {
  return withPinnedTree(
    document,
    assignMember(pinnedTree(document), workspaceId, null, "workspace_not_pinned"),
  );
}

/** A removed project leaves its folder, so adding it again starts in the Workspaces root. */
export function forgetFiledProject(
  document: PinnedFoldersDocument,
  projectId: string,
): PinnedFoldersDocument {
  return withProjectTree(
    document,
    assignMember(projectTree(document), projectId, null, "unknown_project"),
  );
}

/**
 * A parent that no longer exists, or a parent chain that loops, is repaired to the root rather
 * than hiding the folder; a filing into a folder that is gone is dropped. For documents read from
 * storage, which nothing validated on the way in.
 */
export function repairPinnedFoldersDocument(
  document: PinnedFoldersDocument,
): PinnedFoldersDocument {
  return withProjectTree(
    withPinnedTree(document, repairTree(pinnedTree(document))),
    repairTree(projectTree(document)),
  );
}

/** One folder tree and what is filed in it: pins for Pinned, projects for Workspaces. */
interface FolderTree {
  folders: PinnedFolder[];
  /** Member id (workspace or project) -> folder id. */
  assignments: Record<string, string>;
}

function pinnedTree(document: PinnedFoldersDocument): FolderTree {
  return { folders: document.folders, assignments: document.assignments };
}

function projectTree(document: PinnedFoldersDocument): FolderTree {
  return {
    folders: document.projectFolders ?? [],
    assignments: document.projectAssignments ?? {},
  };
}

function withPinnedTree(document: PinnedFoldersDocument, tree: FolderTree): PinnedFoldersDocument {
  if (tree.folders === document.folders && tree.assignments === document.assignments) {
    return document;
  }
  return { ...document, folders: tree.folders, assignments: tree.assignments };
}

function withProjectTree(document: PinnedFoldersDocument, tree: FolderTree): PinnedFoldersDocument {
  const current = projectTree(document);
  if (tree.folders === current.folders && tree.assignments === current.assignments) {
    return document;
  }
  // A host that never had a project folder keeps writing the document older apps expect.
  const empty = tree.folders.length === 0 && Object.keys(tree.assignments).length === 0;
  if (empty && document.projectFolders === undefined && document.projectAssignments === undefined) {
    return document;
  }
  return { ...document, projectFolders: tree.folders, projectAssignments: tree.assignments };
}

function repairTree(tree: FolderTree): FolderTree {
  const folderIds = new Set(tree.folders.map((folder) => folder.id));
  const withKnownParents = tree.folders.map((folder) =>
    folder.parentId && !folderIds.has(folder.parentId) ? rootFolder(folder) : folder,
  );
  const folders = withKnownParents.map((folder) =>
    folder.parentId && isPinnedFolderWithin(withKnownParents, folder.parentId, folder.id)
      ? rootFolder(folder)
      : folder,
  );
  const entries = Object.entries(tree.assignments);
  const kept = entries.filter(([, folderId]) => folderIds.has(folderId));
  const changed =
    kept.length !== entries.length ||
    folders.some((folder, index) => folder !== tree.folders[index]);
  return changed ? { folders, assignments: assignmentsFrom(kept) } : tree;
}

function rootFolder(folder: PinnedFolder): PinnedFolder {
  return { id: folder.id, name: folder.name, parentId: null };
}

// Workspace and project ids come from clients. Built from entries and read through
// `Object.hasOwn`, the map never mistakes an inherited member such as `constructor` for a filing.
function assignmentsFrom(entries: Iterable<readonly [string, string]>): Record<string, string> {
  return Object.fromEntries(entries);
}

function assignedFolderId(tree: FolderTree, memberId: string): string | null {
  return Object.hasOwn(tree.assignments, memberId) ? (tree.assignments[memberId] ?? null) : null;
}

function hasFolder(tree: FolderTree, folderId: string): boolean {
  return tree.folders.some((folder) => folder.id === folderId);
}

function upsertFolder(document: FolderTree, input: PinnedFolder): FolderTree {
  const name = normalizePinnedFolderName(input.name);
  if (!input.id.trim() || !name) {
    throw new PinnedFolderChangeError("invalid_name", "A folder needs an id and a name");
  }
  if (input.parentId !== null) {
    if (!hasFolder(document, input.parentId)) {
      throw new PinnedFolderChangeError(
        "unknown_folder",
        `Unknown parent folder ${input.parentId}`,
      );
    }
    if (isPinnedFolderWithin(document.folders, input.parentId, input.id)) {
      throw new PinnedFolderChangeError("folder_cycle", "A folder cannot move into itself");
    }
  }
  const folder: PinnedFolder = { id: input.id, name, parentId: input.parentId };
  const existing = document.folders.find((candidate) => candidate.id === folder.id);
  if (existing && existing.name === folder.name && existing.parentId === folder.parentId) {
    return document;
  }
  return {
    ...document,
    folders: existing
      ? document.folders.map((candidate) => (candidate.id === folder.id ? folder : candidate))
      : [...document.folders, folder],
  };
}

function deleteFolder(document: FolderTree, folderId: string): FolderTree {
  const deleted = document.folders.find((folder) => folder.id === folderId);
  if (!deleted) return document;
  const folders: PinnedFolder[] = [];
  for (const folder of document.folders) {
    if (folder.id === folderId) continue;
    folders.push(
      folder.parentId === folderId
        ? { id: folder.id, name: folder.name, parentId: deleted.parentId }
        : folder,
    );
  }
  const assignments = assignmentsFrom(
    Object.entries(document.assignments).flatMap(([memberId, assigned]) => {
      if (assigned !== folderId) return [[memberId, assigned] as const];
      return deleted.parentId ? [[memberId, deleted.parentId] as const] : [];
    }),
  );
  return { folders, assignments };
}

function assignMember(
  document: FolderTree,
  memberId: string,
  folderId: string | null,
  unknownMemberCode: "workspace_not_pinned" | "unknown_project",
): FolderTree {
  if (folderId !== null && !hasFolder(document, folderId)) {
    throw new PinnedFolderChangeError("unknown_folder", `Unknown folder ${folderId}`);
  }
  if (assignedFolderId(document, memberId) === folderId) return document;
  // No workspace or project is named `__proto__` or `constructor`, and stored as a key such a
  // name would not survive a reload of the document.
  if (memberId in Object.prototype) {
    throw new PinnedFolderChangeError(unknownMemberCode, `Unknown id ${memberId}`);
  }
  const others = Object.entries(document.assignments).filter(([key]) => key !== memberId);
  return {
    folders: document.folders,
    assignments: assignmentsFrom(folderId === null ? others : [...others, [memberId, folderId]]),
  };
}
