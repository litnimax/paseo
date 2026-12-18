import { useTranslation } from "react-i18next";
import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  useSidebarWorkspacesList,
  type SidebarProjectEntry,
  type SidebarWorkspaceEntry,
  type SidebarWorkspacePlacement,
  type SidebarWorkspacesListResult,
} from "@/hooks/use-sidebar-workspaces-list";
import { useSidebarWorkspaceEntries } from "@/hooks/use-sidebar-workspace-entries";
import { usePinnedSidebarKeys, type PinnedSidebarGroups } from "@/hooks/use-sidebar-pins";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import {
  hasActiveSidebarLabelFilter,
  useSidebarViewStore,
  type SidebarGroupMode,
} from "@/stores/sidebar-view-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { useSidebarPinnedFoldersStore } from "@/stores/sidebar-pinned-folders-store";
import type { SidebarShortcutModel } from "@/utils/sidebar-shortcuts";
import {
  buildSidebarProjectTree,
  buildSidebarShortcutModel,
  buildSidebarStructuralProjection,
  buildSidebarWorkspaceGroups,
} from "./sidebar-projection";
import { collapsedProjectFolderIds, type ProjectFolderTreeNode } from "./project-folders/model";
import type { SidebarProjectIconTarget } from "@/utils/sidebar-project-row-model";
import { filterWorkspacesByLabels, type SidebarWorkspaceGroup } from "./sidebar-labels";
import { filterWorkspacesByProjects, resolveActiveProjectFilters } from "./sidebar-project-filter";
import {
  areWorkspaceParentKeysEqual,
  buildWorkspaceParentKeys,
  collapsedAncestorKeys,
  type WorkspaceParentKeys,
} from "./workspace-tree";
import { useLastWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import {
  hasAuthoritativeWorkspaceLabelCatalog,
  useWorkspaceLabelProjection,
} from "@/workspace-labels";

const EMPTY_WORKSPACE_ENTRIES: ReadonlyMap<string, SidebarWorkspaceEntry> = new Map();
const EMPTY_PLACEMENTS: SidebarWorkspacePlacement[] = [];
const useIsomorphicLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

export interface SidebarEntriesStore {
  getSnapshot: () => ReadonlyMap<string, SidebarWorkspaceEntry>;
  getEntry: (workspaceKey: string) => SidebarWorkspaceEntry | undefined;
  subscribeKeys: (keys: readonly string[], listener: () => void) => () => void;
  subscribeAll: (listener: () => void) => () => void;
}

class SidebarEntriesStoreController implements SidebarEntriesStore {
  private snapshot: ReadonlyMap<string, SidebarWorkspaceEntry>;
  private readonly allListeners = new Set<() => void>();
  private readonly keyListeners = new Map<string, Set<() => void>>();

  constructor(initialSnapshot: ReadonlyMap<string, SidebarWorkspaceEntry>) {
    this.snapshot = initialSnapshot;
  }

  getSnapshot = () => this.snapshot;

  getEntry = (workspaceKey: string) => this.snapshot.get(workspaceKey);

  subscribeAll = (listener: () => void) => {
    this.allListeners.add(listener);
    return () => {
      this.allListeners.delete(listener);
    };
  };

  subscribeKeys = (keys: readonly string[], listener: () => void) => {
    for (const key of keys) {
      let listeners = this.keyListeners.get(key);
      if (!listeners) {
        listeners = new Set();
        this.keyListeners.set(key, listeners);
      }
      listeners.add(listener);
    }
    return () => {
      for (const key of keys) {
        const listeners = this.keyListeners.get(key);
        if (!listeners) continue;
        listeners.delete(listener);
        if (listeners.size === 0) {
          this.keyListeners.delete(key);
        }
      }
    };
  };

  publish(nextSnapshot: ReadonlyMap<string, SidebarWorkspaceEntry>): void {
    const prevSnapshot = this.snapshot;
    if (prevSnapshot === nextSnapshot) return;
    this.snapshot = nextSnapshot;

    for (const listener of this.allListeners) {
      listener();
    }

    if (this.keyListeners.size === 0) return;
    const notified = new Set<() => void>();
    for (const [key, listeners] of this.keyListeners) {
      if (prevSnapshot.get(key) === nextSnapshot.get(key)) continue;
      for (const listener of listeners) {
        if (!notified.has(listener)) {
          notified.add(listener);
          listener();
        }
      }
    }
  }
}

function areStringSetsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const key of left) {
    if (!right.has(key)) return false;
  }
  return true;
}

export interface SidebarDisplayModel {
  /**
   * Every project the sidebar could show, before any filter narrows it.
   *
   * `projects` is the FILTERED list. A surface that offers a filter picker must read this one, or
   * narrowing the filter deletes the rows that would undo it.
   */
  allProjects: SidebarProjectEntry[];
  /** The project filter as it is actually being applied — see `resolveActiveProjectFilters`. */
  resolvedProjectFilters: readonly string[];
  workspaceSortSupported: boolean;
}

export interface SidebarListModel extends SidebarWorkspacesListResult {
  entriesStore: SidebarEntriesStore;
  workspaceEntriesByKey: ReadonlyMap<string, SidebarWorkspaceEntry>;
  allProjects: SidebarProjectEntry[];
  resolvedProjectFilters: readonly string[];
  hasProjectsBeforeFilter: boolean;
  groupMode: SidebarGroupMode;
  workspaceGroups: SidebarWorkspaceGroup[];
  projectIconTargets: SidebarProjectIconTarget[];
  pinnedGroups: PinnedSidebarGroups;
  /** The unpinned projects as project mode's folder tree; empty in other modes. */
  projectTree: ProjectFolderTreeNode<SidebarProjectEntry>[];
  collapsedProjectKeys: ReadonlySet<string>;
  toggleProjectCollapsed: (projectViewKey: string) => void;
  /** Handoff ancestry of the visible workspaces. Identity changes only when a parent does. */
  workspaceParentKeys: WorkspaceParentKeys;
  shortcutModel: SidebarShortcutModel;
}

interface SidebarModel {
  shortcutModel: SidebarShortcutModel;
}

const SidebarModelContext = createContext<SidebarModel | null>(null);
const SidebarDisplayModelContext = createContext<SidebarDisplayModel | null>(null);
const SidebarListModelContext = createContext<SidebarListModel | null>(null);

export function SidebarModelProvider({
  active,
  keyboardNavigationActive = false,
  children,
}: {
  active?: boolean;
  keyboardNavigationActive?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const modelActive = active !== false || keyboardNavigationActive;
  const list = useSidebarWorkspacesList({ enabled: modelActive });
  const showBackground = useSidebarViewStore((state) => state.showBackground);
  const groupMode = useSidebarViewStore((state) => state.groupMode);
  const workspaceSort = useSidebarViewStore((state) => state.workspaceSort);
  const labelFilter = useSidebarViewStore((state) => state.labelFilter);
  const projectFilters = useSidebarViewStore((state) => state.projectFilters);
  const reconcileLabelFilter = useSidebarViewStore((state) => state.reconcileLabelFilter);
  const { hosts: labelHosts } = useWorkspaceLabelProjection();
  const collapsedProjectKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedProjectKeys,
  );
  const collapsedWorkspaceGroupKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaceGroupKeys,
  );
  const pinnedCollapsed = useSidebarCollapsedSectionsStore((state) => state.collapsedPinned);
  const workspacesCollapsed = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaces,
  );
  const pinnedWorkspaceOrder = useSidebarOrderStore((state) => state.pinnedWorkspaceOrder);
  const collapsedWorkspaceTreeKeys = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedWorkspaceTreeKeys,
  );
  const pinnedFolderList = useSidebarPinnedFoldersStore((state) => state.folders);
  const folderIdByWorkspaceKey = useSidebarPinnedFoldersStore(
    (state) => state.folderIdByWorkspaceKey,
  );
  const collapsedFolderIds = useSidebarPinnedFoldersStore((state) => state.collapsedFolderIds);
  const projectFolders = useSidebarPinnedFoldersStore((state) => state.projectFolders);
  const folderIdByProjectKey = useSidebarPinnedFoldersStore((state) => state.folderIdByProjectKey);
  const liveProjectFolderServerIds = useSidebarPinnedFoldersStore(
    (state) => state.liveProjectFolderServerIds,
  );
  const hasActiveHostFilter = useSidebarViewStore((state) => state.hostFilters.length > 0);
  const pinnedFolders = useMemo(
    () => ({
      folders: pinnedFolderList,
      folderIdByWorkspaceKey,
      projectFolders,
      folderIdByProjectKey,
      liveProjectFolderServerIds,
      collapsedFolderIds,
    }),
    [
      collapsedFolderIds,
      folderIdByProjectKey,
      folderIdByWorkspaceKey,
      liveProjectFolderServerIds,
      pinnedFolderList,
      projectFolders,
    ],
  );
  const toggleProjectCollapsed = useSidebarCollapsedSectionsStore(
    (state) => state.toggleProjectCollapsed,
  );
  const availableLabelNames = useMemo(
    () => labelHosts.flatMap((host) => host.labels.map((label) => label.name)),
    [labelHosts],
  );
  const hasAuthoritativeLabelCatalog = hasAuthoritativeWorkspaceLabelCatalog(labelHosts);
  useEffect(() => {
    if (!hasAuthoritativeLabelCatalog) return;
    reconcileLabelFilter(availableLabelNames);
  }, [availableLabelNames, hasAuthoritativeLabelCatalog, reconcileLabelFilter]);
  const hasActiveLabelFilter = hasActiveSidebarLabelFilter(labelFilter);
  const resolvedProjectFilters = useMemo(
    () =>
      resolveActiveProjectFilters(
        projectFilters,
        new Set(list.projects.map((project) => project.viewKey)),
      ),
    [projectFilters, list.projects],
  );
  const hasActiveProjectFilter = resolvedProjectFilters.length > 0;
  // The project filter is deliberately absent from this gate. It reads `projectViewKey`, which
  // lives on the project and the placement, so it can narrow the project list without hydrating
  // anything; the label filter reads `labels`, which only exists on an entry. Hydration opens a
  // live session-store subscription over every workspace on every visible host, so widening this
  // for a filter that does not need it costs a retained-but-inactive sidebar real work.
  // Hardware keyboard navigation needs the same filtered targets while the sidebar is hidden.
  const needsWorkspaceEntries = groupMode !== "project" || hasActiveLabelFilter;
  const workspaceEntriesByKey = useSidebarWorkspaceEntries(
    list.workspacePlacements,
    modelActive || needsWorkspaceEntries,
  );
  const filteredWorkspaceEntriesByKey = useMemo(() => {
    const byProject = filterWorkspacesByProjects({
      workspaces: [...workspaceEntriesByKey.values()],
      projectFilters: resolvedProjectFilters,
    });
    const filtered = filterWorkspacesByLabels({
      workspaces: byProject.filter((workspace) => showBackground || !workspace.background),
      ...labelFilter,
    });
    return new Map(filtered.map((workspace) => [workspace.workspaceKey, workspace]));
  }, [showBackground, labelFilter, resolvedProjectFilters, workspaceEntriesByKey]);
  const visibleWorkspaceKeysRef = useRef<Set<string>>(new Set());
  const visibleWorkspaceKeys = useMemo(() => {
    const next = new Set(filteredWorkspaceEntriesByKey.keys());
    if (areStringSetsEqual(visibleWorkspaceKeysRef.current, next)) {
      return visibleWorkspaceKeysRef.current;
    }
    visibleWorkspaceKeysRef.current = next;
    return next;
  }, [filteredWorkspaceEntriesByKey]);
  // The two filters prune differently on purpose. The project filter is a membership test on the
  // project itself, so a project you filtered TO survives even with no workspaces — it still owns
  // a header row you can create your first workspace under. The label filter can only ask about
  // workspaces, so a project it empties has nothing left to show.
  const filteredProjects = useMemo(() => {
    let projects = list.projects;
    if (hasActiveProjectFilter) {
      const included = new Set(resolvedProjectFilters);
      projects = projects.filter((project) => included.has(project.viewKey));
    }
    if (hasActiveLabelFilter || !showBackground) {
      projects = projects.flatMap((project) => {
        const workspaces = project.workspaces.filter((workspace) =>
          visibleWorkspaceKeys.has(workspace.workspaceKey),
        );
        return workspaces.length > 0 || (!hasActiveLabelFilter && project.workspaces.length === 0)
          ? [workspaces.length === project.workspaces.length ? project : { ...project, workspaces }]
          : [];
      });
    }
    return projects;
  }, [
    showBackground,
    hasActiveLabelFilter,
    hasActiveProjectFilter,
    resolvedProjectFilters,
    list.projects,
    visibleWorkspaceKeys,
  ]);
  // A project filter names projects, and a workspace with no project is in none of them.
  const filteredUnownedWorkspaces = useMemo(() => {
    if (hasActiveProjectFilter) {
      return EMPTY_PLACEMENTS;
    }
    if (!hasActiveLabelFilter && showBackground) {
      return list.unownedWorkspaces;
    }
    const workspaces = list.unownedWorkspaces.filter((workspace) =>
      visibleWorkspaceKeys.has(workspace.workspaceKey),
    );
    return workspaces.length === list.unownedWorkspaces.length
      ? list.unownedWorkspaces
      : workspaces;
  }, [
    hasActiveLabelFilter,
    hasActiveProjectFilter,
    list.unownedWorkspaces,
    showBackground,
    visibleWorkspaceKeys,
  ]);
  const pinnable = useMemo(
    () => ({ projects: filteredProjects, unownedWorkspaces: filteredUnownedWorkspaces }),
    [filteredProjects, filteredUnownedWorkspaces],
  );
  const pinnedKeys = usePinnedSidebarKeys(pinnable, { enabled: modelActive });
  const workspaceParentKeys = useStableWorkspaceParentKeys(filteredWorkspaceEntriesByKey);
  useRevealOpenWorkspace({
    entries: filteredWorkspaceEntriesByKey,
    parentKeys: workspaceParentKeys,
    pinnedWorkspaceKeys: pinnedKeys.pinnedWorkspaceKeys,
    groupMode,
  });
  useRevealOpenProjectFolder({
    entries: filteredWorkspaceEntriesByKey,
    projects: filteredProjects,
    pinnedWorkspaceKeys: pinnedKeys.pinnedWorkspaceKeys,
    groupMode,
  });
  const structuralProjection = useMemo(
    () =>
      buildSidebarStructuralProjection({
        ...pinnable,
        pinnedKeys,
        pinnedWorkspaceOrder,
      }),
    [pinnable, pinnedKeys, pinnedWorkspaceOrder],
  );
  // Project mode renders rows from structural placements and reads entries per block/row, so
  // status updates must not rebuild workspaceGroups or shortcutModel in project mode.
  const dynamicEntriesByKey =
    groupMode === "project" ? EMPTY_WORKSPACE_ENTRIES : filteredWorkspaceEntriesByKey;
  const workspaceGroups = useMemo(
    () =>
      buildSidebarWorkspaceGroups({
        groupMode,
        pinnedKeys,
        workspaceEntriesByKey: dynamicEntriesByKey,
        projectNamesByViewKey: list.projectNamesByViewKey,
        workspaceSort,
        workspaceSortSupported: list.workspaceSortSupported,
        t,
      }),
    [
      dynamicEntriesByKey,
      groupMode,
      list.projectNamesByViewKey,
      list.workspaceSortSupported,
      pinnedKeys,
      t,
      workspaceSort,
    ],
  );
  // A filter narrows the projects; a folder it emptied is noise until the filter is cleared.
  const hideEmptyProjectFolders =
    hasActiveHostFilter || hasActiveProjectFilter || hasActiveLabelFilter;
  const projectTree = useMemo(
    () =>
      buildSidebarProjectTree({
        groupMode,
        unpinnedProjects: structuralProjection.pinnedGroups.unpinnedProjects,
        pinnedFolders,
        hideEmptyProjectFolders,
      }),
    [groupMode, hideEmptyProjectFolders, pinnedFolders, structuralProjection.pinnedGroups],
  );
  const shortcutModel = useMemo(
    () =>
      buildSidebarShortcutModel({
        groupMode,
        pinnedGroups: structuralProjection.pinnedGroups,
        workspaceGroups,
        projectTree,
        pinnedCollapsed,
        workspacesCollapsed,
        collapsedProjectKeys,
        collapsedWorkspaceGroupKeys,
        pinnedFolders,
        workspaceParentKeys,
        collapsedWorkspaceTreeKeys,
      }),
    [
      collapsedProjectKeys,
      collapsedWorkspaceGroupKeys,
      pinnedFolders,
      workspaceParentKeys,
      collapsedWorkspaceTreeKeys,
      groupMode,
      pinnedCollapsed,
      projectTree,
      structuralProjection.pinnedGroups,
      workspaceGroups,
      workspacesCollapsed,
    ],
  );
  const entriesStoreRef = useRef<SidebarEntriesStoreController | null>(null);
  if (!entriesStoreRef.current) {
    entriesStoreRef.current = new SidebarEntriesStoreController(filteredWorkspaceEntriesByKey);
  }
  const entriesStore = entriesStoreRef.current;
  useIsomorphicLayoutEffect(() => {
    entriesStore.publish(filteredWorkspaceEntriesByKey);
  }, [entriesStore, filteredWorkspaceEntriesByKey]);

  const displayValue = useMemo<SidebarDisplayModel>(
    () => ({
      allProjects: list.projects,
      resolvedProjectFilters,
      workspaceSortSupported: list.workspaceSortSupported,
    }),
    [list.projects, list.workspaceSortSupported, resolvedProjectFilters],
  );
  const listValue = useMemo<SidebarListModel>(
    () => ({
      ...list,
      entriesStore,
      workspaceEntriesByKey: dynamicEntriesByKey,
      projects: filteredProjects,
      unownedWorkspaces: filteredUnownedWorkspaces,
      allProjects: list.projects,
      resolvedProjectFilters,
      hasProjectsBeforeFilter: list.projects.length > 0 || list.unownedWorkspaces.length > 0,
      groupMode,
      workspaceGroups,
      projectIconTargets: structuralProjection.projectIconTargets,
      pinnedGroups: structuralProjection.pinnedGroups,
      projectTree,
      collapsedProjectKeys,
      toggleProjectCollapsed,
      workspaceParentKeys,
      shortcutModel,
    }),
    [
      workspaceParentKeys,
      collapsedProjectKeys,
      dynamicEntriesByKey,
      entriesStore,
      filteredProjects,
      filteredUnownedWorkspaces,
      groupMode,
      list,
      projectTree,
      resolvedProjectFilters,
      shortcutModel,
      structuralProjection,
      toggleProjectCollapsed,
      workspaceGroups,
    ],
  );
  const value = useMemo<SidebarModel>(
    () => ({
      shortcutModel,
    }),
    [shortcutModel],
  );

  return (
    <SidebarModelContext.Provider value={value}>
      <SidebarDisplayModelContext.Provider value={displayValue}>
        <SidebarListModelContext.Provider value={listValue}>
          {children}
        </SidebarListModelContext.Provider>
      </SidebarDisplayModelContext.Provider>
    </SidebarModelContext.Provider>
  );
}

// Entries churn on every status change; the ancestry under them almost never does. Holding the
// previous map keeps the project blocks' memo from seeing a new tree on every status tick.
function useStableWorkspaceParentKeys(
  entries: ReadonlyMap<string, SidebarWorkspaceEntry>,
): WorkspaceParentKeys {
  const previousRef = useRef<WorkspaceParentKeys>(new Map());
  return useMemo(() => {
    const next = buildWorkspaceParentKeys(entries.values());
    if (areWorkspaceParentKeysEqual(previousRef.current, next)) return previousRef.current;
    previousRef.current = next;
    return next;
  }, [entries]);
}

/**
 * Arriving at a handoff from outside the sidebar (a notification, the command center, a shortcut)
 * opens the collapsed parents above it, once. The collapsed set stays the only thing that decides
 * what is on screen, so the chevrons and the keyboard shortcuts always agree with the rows.
 */
function useRevealOpenWorkspace(input: {
  entries: ReadonlyMap<string, SidebarWorkspaceEntry>;
  parentKeys: WorkspaceParentKeys;
  pinnedWorkspaceKeys: readonly string[];
  groupMode: SidebarGroupMode;
}): void {
  const { entries, parentKeys, pinnedWorkspaceKeys, groupMode } = input;
  const selection = useLastWorkspaceSelection();
  const selectionKey = selection ? `${selection.serverId}:${selection.workspaceId}` : null;
  const revealedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    // Ancestry is only known once the entry is; until then the arrival is still pending.
    if (!selectionKey || revealedKeyRef.current === selectionKey || !entries.has(selectionKey)) {
      return;
    }
    revealedKeyRef.current = selectionKey;
    const pinned = new Set(pinnedWorkspaceKeys);
    const store = useSidebarCollapsedSectionsStore.getState();
    const hidingKeys = collapsedAncestorKeys({
      workspaceKey: selectionKey,
      parentKeys,
      collapsedKeys: store.collapsedWorkspaceTreeKeys,
      // The lists that nest: Pinned, and each project's own list in project mode.
      nestsUnder: (childKey, parentKey) => {
        if (pinned.has(childKey) !== pinned.has(parentKey)) return false;
        if (pinned.has(childKey)) return true;
        return (
          groupMode === "project" &&
          entries.get(childKey)?.projectViewKey === entries.get(parentKey)?.projectViewKey
        );
      },
    });
    if (hidingKeys.length > 0) store.expandWorkspaceTrees(hidingKeys);
  }, [entries, groupMode, parentKeys, pinnedWorkspaceKeys, selectionKey]);
}

/**
 * The folder-tree half of `useRevealOpenWorkspace`: arriving at a workspace whose project sits in
 * a collapsed project folder opens that folder and the ones above it, once per arrival.
 */
function useRevealOpenProjectFolder(input: {
  entries: ReadonlyMap<string, SidebarWorkspaceEntry>;
  projects: readonly SidebarProjectEntry[];
  pinnedWorkspaceKeys: readonly string[];
  groupMode: SidebarGroupMode;
}): void {
  const { entries, projects, pinnedWorkspaceKeys, groupMode } = input;
  const selection = useLastWorkspaceSelection();
  const selectionKey = selection ? `${selection.serverId}:${selection.workspaceId}` : null;
  // On a cold start the folders and filings arrive after the selection, from storage and then
  // from each host, so the reveal runs again as they land.
  const projectFolders = useSidebarPinnedFoldersStore((state) => state.projectFolders);
  const folderIdByProjectKey = useSidebarPinnedFoldersStore((state) => state.folderIdByProjectKey);
  const liveServerIds = useSidebarPinnedFoldersStore((state) => state.liveProjectFolderServerIds);
  const revealedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (groupMode !== "project" || !selectionKey || revealedKeyRef.current === selectionKey) {
      return;
    }
    const entry = entries.get(selectionKey);
    if (!entry) return;
    // A pinned workspace shows in Pinned, whatever folder its project is in.
    if (pinnedWorkspaceKeys.includes(selectionKey)) {
      revealedKeyRef.current = selectionKey;
      return;
    }
    const project = projects.find((candidate) => candidate.viewKey === entry.projectViewKey);
    if (!project) return;
    const store = useSidebarPinnedFoldersStore.getState();
    const hiding = collapsedProjectFolderIds(
      project,
      { folders: projectFolders, folderIdByProjectKey, liveServerIds },
      store.collapsedFolderIds,
    );
    if (hiding === null) {
      // In no folder by what is known so far. Once a host of the project that keeps project
      // folders has answered, its filing decides, so the project is in the root for good.
      const live = new Set(liveServerIds);
      if (project.hosts.some(({ serverId }) => live.has(serverId))) {
        revealedKeyRef.current = selectionKey;
      }
      return;
    }
    revealedKeyRef.current = selectionKey;
    if (hiding.length > 0) store.expandFolders(hiding);
  }, [
    entries,
    folderIdByProjectKey,
    groupMode,
    liveServerIds,
    pinnedWorkspaceKeys,
    projectFolders,
    projects,
    selectionKey,
  ]);
}

export function useSidebarModel(): SidebarModel {
  const model = useContext(SidebarModelContext);
  if (!model) throw new Error("SidebarModelProvider is required");
  return model;
}

export function useSidebarDisplayModel(): SidebarDisplayModel {
  const model = useContext(SidebarDisplayModelContext);
  if (!model) throw new Error("SidebarModelProvider is required");
  return model;
}

export function useSidebarListModel(): SidebarListModel {
  const model = useContext(SidebarListModelContext);
  if (!model) throw new Error("SidebarModelProvider is required");
  return model;
}

export function useSidebarEntriesMap(
  entriesStore: SidebarEntriesStore,
): ReadonlyMap<string, SidebarWorkspaceEntry> {
  return useSyncExternalStore(
    entriesStore.subscribeAll,
    entriesStore.getSnapshot,
    entriesStore.getSnapshot,
  );
}
