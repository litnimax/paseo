import type { PinnedFolder } from "@/stores/sidebar-pinned-folders-store";
import { isFolderWithin } from "@/stores/sidebar-pinned-folders-store";

/**
 * A sidebar folder tree: pins in Pinned, projects under Workspaces. Like a file manager, each
 * level lists its folders first, by name, then its members in the order they were given. A member
 * filed in a folder that no longer exists falls back to the root, and a folder whose parent is
 * missing or loops back to it sits at the root, so stale or merged storage can never hide anything.
 */
export type FolderTreeNode<M> =
  | {
      kind: "folder";
      folder: PinnedFolder;
      depth: number;
      collapsed: boolean;
      /** Members anywhere under this folder, by `memberWeight`, for the row's count. */
      memberCount: number;
      children: FolderTreeNode<M>[];
    }
  | { kind: "member"; member: M; depth: number; folderId: string | null };

export interface FolderTreeInput<M> {
  /** Members in display order. */
  members: readonly M[];
  folders: readonly PinnedFolder[];
  collapsedFolderIds: readonly string[];
  /** The folder a member is filed in, or null for the root. Only ids in `folderIds` count. */
  folderIdOf: (member: M, folderIds: ReadonlySet<string>) => string | null;
  /** How much a member adds to its folders' counts. One by default. */
  memberWeight?: (member: M) => number;
  /** Drops folders with no member under them, so a filter does not leave empty shells. */
  hideEmptyFolders?: boolean;
}

const folderNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function compareFolders(left: PinnedFolder, right: PinnedFolder): number {
  return folderNameCollator.compare(left.name, right.name) || left.id.localeCompare(right.id);
}

export function buildFolderTree<M>(input: FolderTreeInput<M>): FolderTreeNode<M>[] {
  const folderIds = new Set(input.folders.map((folder) => folder.id));
  const collapsed = new Set(input.collapsedFolderIds);
  const weight = input.memberWeight ?? (() => 1);
  const foldersByParent = new Map<string | null, PinnedFolder[]>();
  for (const folder of input.folders) {
    const parentId =
      folder.parentId &&
      folderIds.has(folder.parentId) &&
      !isFolderWithin(input.folders, folder.parentId, folder.id)
        ? folder.parentId
        : null;
    pushTo(foldersByParent, parentId, folder);
  }
  const membersByFolder = new Map<string | null, M[]>();
  for (const member of input.members) {
    pushTo(membersByFolder, input.folderIdOf(member, folderIds), member);
  }

  const visited = new Set<string>();
  const buildLevel = (parentId: string | null, depth: number): FolderTreeNode<M>[] => {
    const folderNodes: FolderTreeNode<M>[] = [];
    for (const folder of (foldersByParent.get(parentId) ?? []).slice().sort(compareFolders)) {
      // Two folders sharing an id in the input would otherwise be walked twice.
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      const children = buildLevel(folder.id, depth + 1);
      const memberCount = children.reduce(
        (count, child) =>
          count + (child.kind === "member" ? weight(child.member) : child.memberCount),
        0,
      );
      if (input.hideEmptyFolders && memberCount === 0) continue;
      folderNodes.push({
        kind: "folder",
        folder,
        depth,
        collapsed: collapsed.has(folder.id),
        memberCount,
        children,
      });
    }
    const memberNodes: FolderTreeNode<M>[] = (membersByFolder.get(parentId) ?? []).map(
      (member) => ({ kind: "member", member, depth, folderId: parentId }),
    );
    return [...folderNodes, ...memberNodes];
  };
  return buildLevel(null, 0);
}

/** The folders that hold `folderId`, outermost first, ending with `folderId` itself. */
export function folderAncestry(folders: readonly PinnedFolder[], folderId: string): string[] {
  const parentById = new Map(folders.map((folder) => [folder.id, folder.parentId]));
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null = folderId;
  while (current && parentById.has(current) && !seen.has(current)) {
    seen.add(current);
    chain.unshift(current);
    current = parentById.get(current) ?? null;
  }
  return chain;
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
