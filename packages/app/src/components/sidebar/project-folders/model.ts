import type { PinnedFolder } from "@/stores/sidebar-pinned-folders-store";
import { projectFolderKey } from "@/stores/sidebar-pinned-folders-store";
import {
  buildFolderTree,
  folderAncestry,
  type FolderTreeNode,
} from "@/components/sidebar/folder-tree";

/** The projects under Workspaces as a folder tree (see `buildFolderTree`), in the project order. */
export type ProjectFolderTreeNode<P> =
  | {
      kind: "folder";
      folder: PinnedFolder;
      depth: number;
      collapsed: boolean;
      /** Projects anywhere under this folder, for the row's count. */
      projectCount: number;
      children: ProjectFolderTreeNode<P>[];
    }
  | { kind: "project"; project: P; depth: number; folderId: string | null };

/** What the tree needs from a sidebar project: its key and where each host keeps it. */
export interface ProjectFolderMember {
  viewKey: string;
  hosts: readonly { serverId: string; projectId: string }[];
}

/** Where projects are filed, as the folder store holds it. */
export interface ProjectFolderFilings {
  folders: readonly PinnedFolder[];
  folderIdByProjectKey: Readonly<Record<string, string>>;
  /** Connected hosts that keep project folders, by id. */
  liveServerIds: readonly string[];
}

export interface ProjectFolderTreeInput<P> extends ProjectFolderFilings {
  /** Projects in the project order. */
  projects: readonly P[];
  collapsedFolderIds: readonly string[];
  /** Drops folders with no project under them, so a filter does not leave empty shells. */
  hideEmptyFolders?: boolean;
}

/**
 * A project seen on several hosts is filed on each of them. Where it lives on a connected host
 * that keeps project folders, only those hosts count, so a move shows at once even while another
 * of its hosts is away with an older filing; otherwise the cached filings stand in. Among the hosts
 * that count, the first by id that files it in a folder that still exists decides.
 */
export function resolveProjectFolderId(
  project: ProjectFolderMember,
  filings: Omit<ProjectFolderFilings, "folders">,
  folderIds: ReadonlySet<string>,
): string | null {
  const live = new Set(filings.liveServerIds);
  const livePlacements = project.hosts.filter(({ serverId }) => live.has(serverId));
  const placements = [...(livePlacements.length > 0 ? livePlacements : project.hosts)].sort(
    (left, right) => left.serverId.localeCompare(right.serverId),
  );
  for (const { serverId, projectId } of placements) {
    const folderId = filings.folderIdByProjectKey[projectFolderKey(serverId, projectId)];
    if (folderId && folderIds.has(folderId)) return folderId;
  }
  return null;
}

export function buildProjectFolderTree<P extends ProjectFolderMember>(
  input: ProjectFolderTreeInput<P>,
): ProjectFolderTreeNode<P>[] {
  return buildFolderTree({
    members: input.projects,
    folders: input.folders,
    collapsedFolderIds: input.collapsedFolderIds,
    folderIdOf: (project, folderIds) => resolveProjectFolderId(project, input, folderIds),
    hideEmptyFolders: input.hideEmptyFolders,
  }).map(toProjectNode);
}

function toProjectNode<P>(node: FolderTreeNode<P>): ProjectFolderTreeNode<P> {
  if (node.kind === "member") {
    return { kind: "project", project: node.member, depth: node.depth, folderId: node.folderId };
  }
  return {
    kind: "folder",
    folder: node.folder,
    depth: node.depth,
    collapsed: node.collapsed,
    projectCount: node.memberCount,
    children: node.children.map(toProjectNode),
  };
}

/**
 * Projects in the order the tree shows them, each marked hidden when a collapsed folder holds it.
 * The keyboard shortcuts walk this, so they number projects the way they sit on screen.
 */
export function flattenProjectFolderTree<P>(
  nodes: readonly ProjectFolderTreeNode<P>[],
): { project: P; hidden: boolean }[] {
  const result: { project: P; hidden: boolean }[] = [];
  const visit = (node: ProjectFolderTreeNode<P>, hidden: boolean) => {
    if (node.kind === "project") {
      result.push({ project: node.project, hidden });
      return;
    }
    for (const child of node.children) visit(child, hidden || node.collapsed);
  };
  for (const node of nodes) visit(node, false);
  return result;
}

/**
 * The collapsed folders that hide `project`, so arriving at one of its workspaces can open them.
 * Null when the filings known so far put it in no folder.
 */
export function collapsedProjectFolderIds(
  project: ProjectFolderMember,
  filings: ProjectFolderFilings,
  collapsedFolderIds: readonly string[],
): string[] | null {
  const folderId = resolveProjectFolderId(
    project,
    filings,
    new Set(filings.folders.map((folder) => folder.id)),
  );
  if (!folderId) return null;
  const collapsed = new Set(collapsedFolderIds);
  return folderAncestry(filings.folders, folderId).filter((id) => collapsed.has(id));
}
