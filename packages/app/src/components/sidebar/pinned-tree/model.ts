import type { PinnedFolder } from "@/stores/sidebar-pinned-folders-store";
import { isFolderWithin } from "@/stores/sidebar-pinned-folders-store";
import { buildFolderTree, type FolderTreeNode } from "@/components/sidebar/folder-tree";
import {
  buildWorkspaceForest,
  flattenWorkspaceForest,
  type WorkspaceParentKeys,
  type WorkspaceTreeNode,
  type WorkspaceTreeRoot,
} from "@/components/sidebar/workspace-tree";

/**
 * The Pinned section as a folder tree (see `buildFolderTree`), its pins in the pinned order.
 *
 * Handoffs nest the way they do everywhere else: a pin whose parent is also pinned sits under that
 * parent, in the parent's folder, whatever folder it was filed in on its own.
 */
export type PinnedTreeNode<T> =
  | {
      kind: "folder";
      folder: PinnedFolder;
      depth: number;
      collapsed: boolean;
      /** Pins anywhere under this folder, for the collapsed row's count. */
      workspaceCount: number;
      children: PinnedTreeNode<T>[];
    }
  | {
      kind: "workspace";
      workspace: T;
      /** The pin with its pinned handoffs under it. */
      node: WorkspaceTreeNode<T>;
      depth: number;
      folderId: string | null;
    };

export interface PinnedTreeInput<T> {
  /** Pinned workspaces in the stored pinned order. */
  workspaces: readonly T[];
  folders: readonly PinnedFolder[];
  folderIdByWorkspaceKey: Readonly<Record<string, string>>;
  collapsedFolderIds: readonly string[];
  parentKeys: WorkspaceParentKeys;
}

export function resolveWorkspaceFolderId(
  workspaceKey: string,
  folderIdByWorkspaceKey: Readonly<Record<string, string>>,
  folderIds: ReadonlySet<string>,
): string | null {
  const folderId = folderIdByWorkspaceKey[workspaceKey];
  return folderId && folderIds.has(folderId) ? folderId : null;
}

export function buildPinnedTree<T extends { workspaceKey: string }>(
  input: PinnedTreeInput<T>,
): PinnedTreeNode<T>[] {
  // Each forest root is filed by its own folder; its handoffs come along with it.
  const tree = buildFolderTree({
    members: buildWorkspaceForest(input.workspaces, input.parentKeys),
    folders: input.folders,
    collapsedFolderIds: input.collapsedFolderIds,
    folderIdOf: (root, folderIds) =>
      resolveWorkspaceFolderId(
        root.workspace.workspaceKey,
        input.folderIdByWorkspaceKey,
        folderIds,
      ),
    memberWeight: countBranch,
  });
  return tree.map(toPinnedNode);
}

function toPinnedNode<T>(node: FolderTreeNode<WorkspaceTreeNode<T>>): PinnedTreeNode<T> {
  if (node.kind === "member") {
    return {
      kind: "workspace",
      workspace: node.member.workspace,
      node: node.member,
      depth: node.depth,
      folderId: node.folderId,
    };
  }
  return {
    kind: "folder",
    folder: node.folder,
    depth: node.depth,
    collapsed: node.collapsed,
    workspaceCount: node.memberCount,
    children: node.children.map(toPinnedNode),
  };
}

/** Folders in tree order, each labelled with its path so nesting reads in a flat list. */
export function listPinnedFolderPaths(
  folders: readonly PinnedFolder[],
): { folder: PinnedFolder; path: string }[] {
  const result: { folder: PinnedFolder; path: string }[] = [];
  const visit = (nodes: readonly PinnedTreeNode<never>[], prefix: string) => {
    for (const node of nodes) {
      if (node.kind !== "folder") continue;
      const path = prefix ? `${prefix} / ${node.folder.name}` : node.folder.name;
      result.push({ folder: node.folder, path });
      visit(node.children, path);
    }
  };
  visit(
    buildPinnedTree<never>({
      workspaces: [],
      folders,
      folderIdByWorkspaceKey: {},
      collapsedFolderIds: [],
      parentKeys: new Map(),
    }),
    "",
  );
  return result;
}

function countBranch<T>(node: WorkspaceTreeNode<T>): number {
  return node.children.reduce((count, child) => count + countBranch(child), 1);
}

/**
 * Pins in the order the section shows them, skipping the contents of collapsed folders and the
 * handoffs of collapsed parents.
 */
export function flattenVisiblePinnedWorkspaces<T extends { workspaceKey: string }>(
  nodes: readonly PinnedTreeNode<T>[],
  collapsedWorkspaceTreeKeys: ReadonlySet<string>,
): T[] {
  const result: T[] = [];
  const visit = (node: PinnedTreeNode<T>) => {
    if (node.kind === "workspace") {
      result.push(...flattenWorkspaceForest([node.node], collapsedWorkspaceTreeKeys));
      return;
    }
    if (!node.collapsed) node.children.forEach(visit);
  };
  nodes.forEach(visit);
  return result;
}

interface VisiblePinnedWorkspaceKeysInput<T extends { workspaceKey: string }> {
  tree: readonly PinnedTreeNode<T>[];
  leadingItem: WorkspaceTreeRoot<T> | null;
  visibleItems: readonly WorkspaceTreeRoot<T>[];
  collapsed: boolean;
  collapsedSelection: T | null;
  collapsedWorkspaceTreeKeys: ReadonlySet<string>;
}

/** Mirrors the section's rendered rows, including folder and handoff disclosure and root limit. */
export function visiblePinnedWorkspaceKeys<T extends { workspaceKey: string }>(
  input: VisiblePinnedWorkspaceKeysInput<T>,
): string[] {
  if (input.collapsed) {
    return input.collapsedSelection ? [input.collapsedSelection.workspaceKey] : [];
  }
  const folders = input.tree.filter((node) => node.kind === "folder");
  const roots = [
    ...(input.leadingItem ? [input.leadingItem.node] : []),
    ...input.visibleItems.map((item) => item.node),
  ];
  return [
    ...flattenVisiblePinnedWorkspaces(folders, input.collapsedWorkspaceTreeKeys),
    ...flattenWorkspaceForest(roots, input.collapsedWorkspaceTreeKeys),
  ].map((workspace) => workspace.workspaceKey);
}

/** Every pin in tree order, collapsed or not. Reordering writes this back as the pinned order. */
export function flattenPinnedWorkspaceKeys<T extends { workspaceKey: string }>(
  nodes: readonly PinnedTreeNode<T>[],
): string[] {
  const result: string[] = [];
  const visit = (node: PinnedTreeNode<T>) => {
    if (node.kind === "workspace") {
      for (const workspace of flattenWorkspaceForest([node.node])) {
        result.push(workspace.workspaceKey);
      }
    } else node.children.forEach(visit);
  };
  nodes.forEach(visit);
  return result;
}

export type PinnedDragItem =
  | { kind: "workspace"; workspaceKey: string }
  | { kind: "folder"; folderId: string };

export type PinnedDropTarget =
  | { kind: "root" }
  | { kind: "folder"; folderId: string }
  | { kind: "workspace"; workspaceKey: string; position: "before" | "after" };

export type PinnedDropAction =
  | { kind: "none" }
  | {
      kind: "move-workspace";
      workspaceKey: string;
      folderId: string | null;
      /** The new pinned order, when the drop also placed the pin next to another one. */
      pinnedOrder: string[] | null;
    }
  | { kind: "move-folder"; folderId: string; parentId: string | null };

/**
 * What a drop means. Dropping on a folder files into it, on the Pinned header files into the root,
 * and on a pin places next to that pin, in that pin's folder. Folders sort by name, so a folder has
 * no place next to a pin and that drop does nothing.
 */
export function resolvePinnedDrop(input: {
  item: PinnedDragItem;
  target: PinnedDropTarget;
  folders: readonly PinnedFolder[];
  folderIdByWorkspaceKey: Readonly<Record<string, string>>;
  /** Every pin in tree order (see `flattenPinnedWorkspaceKeys`). */
  pinnedOrder: readonly string[];
}): PinnedDropAction {
  const { item, target } = input;
  const folderIds = new Set(input.folders.map((folder) => folder.id));
  const targetFolderId = (() => {
    switch (target.kind) {
      case "root":
        return null;
      case "folder":
        return target.folderId;
      case "workspace":
        return resolveWorkspaceFolderId(
          target.workspaceKey,
          input.folderIdByWorkspaceKey,
          folderIds,
        );
    }
  })();

  if (item.kind === "folder") {
    if (target.kind === "workspace") return { kind: "none" };
    const folder = input.folders.find((candidate) => candidate.id === item.folderId);
    if (!folder) return { kind: "none" };
    if (targetFolderId && isFolderWithin(input.folders, targetFolderId, item.folderId)) {
      return { kind: "none" };
    }
    if (folder.parentId === targetFolderId) return { kind: "none" };
    return { kind: "move-folder", folderId: item.folderId, parentId: targetFolderId };
  }

  const currentFolderId = resolveWorkspaceFolderId(
    item.workspaceKey,
    input.folderIdByWorkspaceKey,
    folderIds,
  );
  let pinnedOrder: string[] | null = null;
  if (target.kind === "workspace") {
    if (target.workspaceKey === item.workspaceKey) return { kind: "none" };
    const order = input.pinnedOrder.filter((key) => key !== item.workspaceKey);
    const targetIndex = order.indexOf(target.workspaceKey);
    if (targetIndex >= 0) {
      order.splice(
        target.position === "before" ? targetIndex : targetIndex + 1,
        0,
        item.workspaceKey,
      );
      const unchanged =
        order.length === input.pinnedOrder.length &&
        order.every((key, index) => key === input.pinnedOrder[index]);
      pinnedOrder = unchanged ? null : order;
    }
  }
  if (currentFolderId === targetFolderId && pinnedOrder === null) return { kind: "none" };
  return {
    kind: "move-workspace",
    workspaceKey: item.workspaceKey,
    folderId: targetFolderId,
    pinnedOrder,
  };
}

/** Ids dnd-kit carries for each draggable and droppable in the tree. */
export function encodePinnedDragId(item: PinnedDragItem): string {
  return item.kind === "workspace" ? `ws:${item.workspaceKey}` : `folder:${item.folderId}`;
}

export const PINNED_ROOT_DROP_ID = "pinned-root";

export function decodePinnedDragId(id: string): PinnedDragItem | null {
  if (id.startsWith("ws:")) return { kind: "workspace", workspaceKey: id.slice(3) };
  if (id.startsWith("folder:")) return { kind: "folder", folderId: id.slice(7) };
  return null;
}
