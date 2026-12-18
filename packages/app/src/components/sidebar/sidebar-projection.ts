import type { TFunction } from "i18next";
import { buildStatusGroups } from "@/hooks/sidebar-status-view-model";
import { sortUngroupedWorkspaces } from "@/hooks/sidebar-ungrouped-view-model";
import {
  splitPinnedSidebarGroups,
  type PinnedSidebarGroups,
  type PinnedSidebarKeys,
} from "@/hooks/use-sidebar-pins";
import type {
  SidebarProjectEntry,
  SidebarWorkspaceEntry,
  SidebarWorkspacePlacement,
} from "@/hooks/use-sidebar-workspaces-list";
import type { SidebarGroupMode } from "@/stores/sidebar-view-store";
import {
  resolveSidebarProjectIconTargets,
  type SidebarProjectIconTarget,
} from "@/utils/sidebar-project-row-model";
import {
  buildSidebarShortcutSections,
  type SidebarShortcutModel,
  type SidebarShortcutSection,
} from "@/utils/sidebar-shortcuts";
import { statusWorkspaceGroups, type SidebarWorkspaceGroup } from "./sidebar-labels";
import { buildPinnedTree, flattenVisiblePinnedWorkspaces } from "./pinned-tree/model";
import {
  buildProjectFolderTree,
  flattenProjectFolderTree,
  type ProjectFolderTreeNode,
} from "./project-folders/model";
import type { PinnedFoldersState } from "@/stores/sidebar-pinned-folders-store";
import { orderWorkspacesAsForest, type WorkspaceParentKeys } from "./workspace-tree";
import { resolveUngroupedSortForHosts, type SidebarSort } from "./sidebar-sort";

const UNGROUPED_GROUP_KEY = "all";
/** The project-mode group of workspaces that belong to no project. Folds like any group. */
export const NO_PROJECT_GROUP_KEY = "no-project";
const EMPTY_WORKSPACE_GROUPS: SidebarWorkspaceGroup[] = [];
const EMPTY_PROJECT_TREE: ProjectFolderTreeNode<SidebarProjectEntry>[] = [];

export interface SidebarStructuralProjection {
  pinnedGroups: PinnedSidebarGroups;
  projectIconTargets: SidebarProjectIconTarget[];
}

export interface SidebarProjection {
  pinnedGroups: PinnedSidebarGroups;
  workspaceGroups: SidebarWorkspaceGroup[];
  /**
   * The project icons this projection needs fetched, keyed by `projectViewKey` — one per project,
   * whatever the mode groups by. It sits here rather than beside `useProjectIcons` in the list
   * because it is the same `projects` the rows above are projected from: a mode that renders a
   * row can only ever ask for an icon this list already covers. It used to be derived in the
   * list, under a `groupMode === "status"` gate written when status was the only mode that put
   * icons on rows.
   */
  projectIconTargets: SidebarProjectIconTarget[];
  shortcutModel: SidebarShortcutModel;
  /**
   * The unpinned projects as the folder tree project mode shows. Built here, once, so the rows and
   * the shortcut numbers come from the same tree. Empty outside project mode.
   */
  projectTree: ProjectFolderTreeNode<SidebarProjectEntry>[];
}

export interface SidebarProjectionInput {
  projects: SidebarProjectEntry[];
  unownedWorkspaces: SidebarWorkspacePlacement[];
  pinnedKeys: PinnedSidebarKeys;
  pinnedWorkspaceOrder: string[];
  workspaceEntriesByKey: ReadonlyMap<string, SidebarWorkspaceEntry>;
  projectNamesByViewKey: Map<string, string>;
  groupMode: SidebarGroupMode;
  workspaceSort: SidebarSort;
  /** False when a host predates the Created and Last prompt times. */
  workspaceSortSupported: boolean;
  pinnedCollapsed: boolean;
  /** The Workspaces section is folded to its header, so none of its rows are reachable. */
  workspacesCollapsed: boolean;
  collapsedProjectKeys: ReadonlySet<string>;
  collapsedWorkspaceGroupKeys: ReadonlySet<string>;
  /** How pins and projects are filed into folders; the shortcuts walk both folder trees. */
  pinnedFolders: Pick<
    PinnedFoldersState,
    | "folders"
    | "folderIdByWorkspaceKey"
    | "projectFolders"
    | "folderIdByProjectKey"
    | "liveProjectFolderServerIds"
    | "collapsedFolderIds"
  >;
  /** A filter is narrowing the projects, so a folder it emptied is left out. */
  hideEmptyProjectFolders: boolean;
  /** Handoff ancestry, so project-mode shortcuts follow the nested order on screen. */
  workspaceParentKeys: WorkspaceParentKeys;
  collapsedWorkspaceTreeKeys: ReadonlySet<string>;
  t: TFunction;
}

export function buildSidebarStructuralProjection(input: {
  projects: SidebarProjectEntry[];
  unownedWorkspaces: SidebarWorkspacePlacement[];
  pinnedKeys: PinnedSidebarKeys;
  pinnedWorkspaceOrder: string[];
}): SidebarStructuralProjection {
  return {
    pinnedGroups: splitPinnedSidebarGroups({
      projects: input.projects,
      unownedWorkspaces: input.unownedWorkspaces,
      keys: input.pinnedKeys,
      pinnedWorkspaceOrder: input.pinnedWorkspaceOrder,
    }),
    projectIconTargets: resolveSidebarProjectIconTargets(input.projects),
  };
}

export function buildSidebarWorkspaceGroups(input: {
  groupMode: SidebarGroupMode;
  pinnedKeys: PinnedSidebarKeys;
  workspaceEntriesByKey: ReadonlyMap<string, SidebarWorkspaceEntry>;
  projectNamesByViewKey: Map<string, string>;
  workspaceSort: SidebarSort;
  workspaceSortSupported: boolean;
  t: TFunction;
}): SidebarWorkspaceGroup[] {
  if (input.groupMode === "project") {
    return EMPTY_WORKSPACE_GROUPS;
  }
  const pinnedWorkspaceKeys = new Set(input.pinnedKeys.pinnedWorkspaceKeys);
  const unpinnedWorkspaces = Array.from(input.workspaceEntriesByKey.values()).filter(
    (workspace) => !pinnedWorkspaceKeys.has(workspace.workspaceKey),
  );
  // One switch decides both what the list groups by and what the keyboard shortcuts walk, so the
  // two cannot disagree and a new grouping mode is a compile error here rather than a silent
  // fall-through to the project rows.
  return buildWorkspaceGroups(input, unpinnedWorkspaces);
}

export function buildSidebarProjectTree(input: {
  groupMode: SidebarGroupMode;
  unpinnedProjects: readonly SidebarProjectEntry[];
  pinnedFolders: Pick<
    PinnedFoldersState,
    "projectFolders" | "folderIdByProjectKey" | "liveProjectFolderServerIds" | "collapsedFolderIds"
  >;
  hideEmptyProjectFolders: boolean;
}): ProjectFolderTreeNode<SidebarProjectEntry>[] {
  if (input.groupMode !== "project") {
    return EMPTY_PROJECT_TREE;
  }
  return buildProjectFolderTree({
    projects: input.unpinnedProjects,
    folders: input.pinnedFolders.projectFolders,
    folderIdByProjectKey: input.pinnedFolders.folderIdByProjectKey,
    liveServerIds: input.pinnedFolders.liveProjectFolderServerIds,
    collapsedFolderIds: input.pinnedFolders.collapsedFolderIds,
    hideEmptyFolders: input.hideEmptyProjectFolders,
  });
}

export function buildSidebarShortcutModel(input: {
  groupMode: SidebarGroupMode;
  pinnedGroups: PinnedSidebarGroups;
  workspaceGroups: SidebarWorkspaceGroup[];
  /** Project mode's folder tree, so the numbers follow the rows on screen. */
  projectTree: readonly ProjectFolderTreeNode<SidebarProjectEntry>[];
  pinnedCollapsed: boolean;
  workspacesCollapsed: boolean;
  collapsedProjectKeys: ReadonlySet<string>;
  collapsedWorkspaceGroupKeys: ReadonlySet<string>;
  pinnedFolders: Pick<
    PinnedFoldersState,
    "folders" | "folderIdByWorkspaceKey" | "collapsedFolderIds"
  >;
  workspaceParentKeys: WorkspaceParentKeys;
  collapsedWorkspaceTreeKeys: ReadonlySet<string>;
}): SidebarShortcutModel {
  const sections: SidebarShortcutSection[] = [];
  if (!input.pinnedCollapsed) {
    sections.push({
      workspaces: flattenVisiblePinnedWorkspaces(
        buildPinnedTree({
          workspaces: input.pinnedGroups.pinnedChats,
          folders: input.pinnedFolders.folders,
          folderIdByWorkspaceKey: input.pinnedFolders.folderIdByWorkspaceKey,
          collapsedFolderIds: input.pinnedFolders.collapsedFolderIds,
          parentKeys: input.workspaceParentKeys,
        }),
        input.collapsedWorkspaceTreeKeys,
      ),
    });
  }
  // Nothing under a folded Workspaces header is on screen to walk to.
  if (!input.workspacesCollapsed) {
    sections.push(
      ...workspaceSections(input, input.pinnedGroups, input.workspaceGroups, input.projectTree),
    );
  }
  return buildSidebarShortcutSections({ sections });
}

export function buildSidebarProjection(input: SidebarProjectionInput): SidebarProjection {
  const structural = buildSidebarStructuralProjection({
    projects: input.projects,
    unownedWorkspaces: input.unownedWorkspaces,
    pinnedKeys: input.pinnedKeys,
    pinnedWorkspaceOrder: input.pinnedWorkspaceOrder,
  });
  const workspaceGroups = buildSidebarWorkspaceGroups(input);
  const projectTree = buildSidebarProjectTree({
    groupMode: input.groupMode,
    unpinnedProjects: structural.pinnedGroups.unpinnedProjects,
    pinnedFolders: input.pinnedFolders,
    hideEmptyProjectFolders: input.hideEmptyProjectFolders,
  });
  const shortcutModel = buildSidebarShortcutModel({
    groupMode: input.groupMode,
    pinnedGroups: structural.pinnedGroups,
    workspaceGroups,
    projectTree,
    pinnedCollapsed: input.pinnedCollapsed,
    workspacesCollapsed: input.workspacesCollapsed,
    collapsedProjectKeys: input.collapsedProjectKeys,
    collapsedWorkspaceGroupKeys: input.collapsedWorkspaceGroupKeys,
    pinnedFolders: input.pinnedFolders,
    workspaceParentKeys: input.workspaceParentKeys,
    collapsedWorkspaceTreeKeys: input.collapsedWorkspaceTreeKeys,
  });

  return {
    pinnedGroups: structural.pinnedGroups,
    workspaceGroups,
    projectIconTargets: structural.projectIconTargets,
    shortcutModel,
    projectTree,
  };
}

function workspaceSections(
  input: {
    groupMode: SidebarGroupMode;
    collapsedProjectKeys: ReadonlySet<string>;
    collapsedWorkspaceGroupKeys: ReadonlySet<string>;
    workspaceParentKeys: WorkspaceParentKeys;
    collapsedWorkspaceTreeKeys: ReadonlySet<string>;
  },
  pinnedGroups: PinnedSidebarGroups,
  workspaceGroups: SidebarWorkspaceGroup[],
  projectTree: readonly ProjectFolderTreeNode<SidebarProjectEntry>[],
): SidebarShortcutSection[] {
  if (input.groupMode === "project") {
    // Projects in folder-tree order, so the numbers follow the rows; a collapsed folder hides
    // its projects the way a collapsed project hides its workspaces.
    const projectSections = flattenProjectFolderTree(projectTree).map(({ project, hidden }) => ({
      workspaces: orderWorkspacesAsForest(
        project.workspaces,
        input.workspaceParentKeys,
        input.collapsedWorkspaceTreeKeys,
      ),
      collapsed: hidden || input.collapsedProjectKeys.has(project.viewKey),
    }));
    if (pinnedGroups.unpinnedUnownedWorkspaces.length === 0) {
      return projectSections;
    }
    // The No project group sits above the projects, so its rows take the first numbers.
    const noProjectSection = {
      workspaces: orderWorkspacesAsForest(
        pinnedGroups.unpinnedUnownedWorkspaces,
        input.workspaceParentKeys,
        input.collapsedWorkspaceTreeKeys,
      ),
      collapsed: input.collapsedWorkspaceGroupKeys.has(NO_PROJECT_GROUP_KEY),
    };
    return [noProjectSection, ...projectSections];
  }
  return workspaceGroups.map((group) => ({
    workspaces: group.rows,
    // A headerless group has no control to collapse it.
    collapsed: group.leading !== null && input.collapsedWorkspaceGroupKeys.has(group.key),
  }));
}

/**
 * Project mode keeps its project headers and groups nothing; status mode groups the rows; no
 * grouping puts every row in one group that has no header.
 */
function buildWorkspaceGroups(
  input: {
    groupMode: SidebarGroupMode;
    projectNamesByViewKey: Map<string, string>;
    workspaceSort: SidebarSort;
    workspaceSortSupported: boolean;
    t: TFunction;
  },
  unpinnedWorkspaces: SidebarWorkspaceEntry[],
): SidebarWorkspaceGroup[] {
  switch (input.groupMode) {
    case "project":
      return EMPTY_WORKSPACE_GROUPS;
    case "status":
      return statusWorkspaceGroups(
        buildStatusGroups(unpinnedWorkspaces, input.projectNamesByViewKey, input.t),
      );
    case "none":
      return unpinnedWorkspaces.length === 0
        ? EMPTY_WORKSPACE_GROUPS
        : [
            {
              key: UNGROUPED_GROUP_KEY,
              label: "",
              rows: sortUngroupedWorkspaces(
                unpinnedWorkspaces,
                resolveUngroupedSortForHosts(input.workspaceSort, input.workspaceSortSupported),
                input.projectNamesByViewKey,
              ),
              leading: null,
            },
          ];
  }
}
