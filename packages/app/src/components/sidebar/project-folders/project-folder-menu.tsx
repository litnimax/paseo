import { useCallback, useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import Folder from "lucide-react-native/icons/folder";
import FolderInput from "lucide-react-native/icons/folder-input";
import FolderPlus from "lucide-react-native/icons/folder-plus";
import LayoutGrid from "lucide-react-native/icons/layout-grid";
import {
  MenuItem,
  MenuSeparator,
  MenuSubTrigger,
  MenuTextField,
  useMenuContext,
  type MenuPageDefinition,
} from "@/components/ui/menu";
import { listPinnedFolderPaths } from "@/components/sidebar/pinned-tree/model";
import {
  useSidebarPinnedFoldersStore,
  type ProjectFolderPlacement,
} from "@/stores/sidebar-pinned-folders-store";
import type { Theme } from "@/styles/theme";
import { resolveProjectFolderId } from "./model";

/** The `MenuSubTrigger` on a project's menu that opens the folder page. */
export const PROJECT_FOLDER_PAGE_ID = "projectFolders";
const CREATE_PAGE_ID = `${PROJECT_FOLDER_PAGE_ID}Create`;

const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedFolder = withUnistyles(Folder);
const ThemedFolderPlus = withUnistyles(FolderPlus);
const ThemedFolderInput = withUnistyles(FolderInput);
const ThemedLayoutGrid = withUnistyles(LayoutGrid);
const folderLeading = <ThemedFolder size={14} uniProps={mutedMapping} />;
const rootLeading = <ThemedLayoutGrid size={14} uniProps={mutedMapping} />;
const createLeading = <ThemedFolderPlus size={14} uniProps={mutedMapping} />;
const moveLeading = <ThemedFolderInput size={14} uniProps={mutedMapping} />;

export interface ProjectFolderMenuTarget {
  viewKey: string;
  hosts: readonly ProjectFolderPlacement[];
}

/**
 * A project's "Move to folder ▸": its menu pages, or null where no host of the project is
 * connected and keeps project folders. One per project row, for its context menu.
 */
export interface ProjectFolderMenu {
  target: ProjectFolderMenuTarget;
  pages: readonly MenuPageDefinition[];
}

export function useProjectFolderMenu(
  target: ProjectFolderMenuTarget | null,
): ProjectFolderMenu | null {
  const { t } = useTranslation();
  const canFile = useCanFileProject(target);
  return useMemo(() => {
    if (!target || !canFile) return null;
    return {
      target,
      pages: [
        {
          id: PROJECT_FOLDER_PAGE_ID,
          title: t("sidebar.pinned.moveToFolder"),
          content: <ProjectFolderPickerPage target={target} />,
        },
        projectFolderCreatePage(target, t("sidebar.pinned.newFolder")),
      ],
    };
  }, [canFile, t, target]);
}

/** Some host of the project is connected and keeps project folders. */
export function useCanFileProject(target: ProjectFolderMenuTarget | null): boolean {
  return useSidebarPinnedFoldersStore((state) =>
    (target?.hosts ?? []).some(({ serverId }) =>
      state.liveProjectFolderServerIds.includes(serverId),
    ),
  );
}

/** The folder the project sits in, or null for the Workspaces root. */
export function useProjectFolderId(target: ProjectFolderMenuTarget): string | null {
  const folders = useSidebarPinnedFoldersStore((state) => state.projectFolders);
  const folderIdByProjectKey = useSidebarPinnedFoldersStore((state) => state.folderIdByProjectKey);
  const liveServerIds = useSidebarPinnedFoldersStore((state) => state.liveProjectFolderServerIds);
  return resolveProjectFolderId(
    target,
    { folderIdByProjectKey, liveServerIds },
    new Set(folders.map((folder) => folder.id)),
  );
}

/** The page that names a new folder; `ProjectFolderPickerPage` links to it. */
export function projectFolderCreatePage(
  target: ProjectFolderMenuTarget,
  title: string,
): MenuPageDefinition {
  return {
    id: CREATE_PAGE_ID,
    title,
    // A page you type into is not one the pointer opens or dismisses on its own.
    hoverIntent: false,
    content: <ProjectFolderCreatePage target={target} />,
  };
}

/** The "Move to folder ▸" row that opens `useProjectFolderMenu`'s pages. */
export function ProjectFolderMenuSubTrigger({ viewKey }: { viewKey: string }): ReactElement {
  const { t } = useTranslation();
  return (
    <MenuSubTrigger
      id={PROJECT_FOLDER_PAGE_ID}
      leading={moveLeading}
      testID={`sidebar-project-menu-move-to-folder-${viewKey}`}
    >
      {t("sidebar.pinned.moveToFolder")}
    </MenuSubTrigger>
  );
}

/** The root, every folder by its path, and "New folder ▸", with the project's place checked. */
export function ProjectFolderPickerPage({
  target,
}: {
  target: ProjectFolderMenuTarget;
}): ReactElement {
  const { t } = useTranslation();
  const folders = useSidebarPinnedFoldersStore((state) => state.projectFolders);
  const currentFolderId = useProjectFolderId(target);
  const rows = useMemo(() => listPinnedFolderPaths(folders), [folders]);
  const fileInto = useCallback(
    (folderId: string | null) =>
      useSidebarPinnedFoldersStore.getState().assignProjectFolder(target.hosts, folderId),
    [target.hosts],
  );
  const fileIntoRoot = useCallback(() => fileInto(null), [fileInto]);

  return (
    <>
      <MenuItem
        leading={rootLeading}
        selected={currentFolderId === null}
        onSelect={fileIntoRoot}
        testID={`sidebar-project-menu-move-to-root-${target.viewKey}`}
      >
        {t("sidebar.projectFolders.rootFolder")}
      </MenuItem>
      {rows.map(({ folder, path }) => (
        <ProjectFolderPickerRow
          key={folder.id}
          folderId={folder.id}
          path={path}
          selected={currentFolderId === folder.id}
          onFile={fileInto}
          testID={`sidebar-project-menu-move-to-folder-${folder.id}-${target.viewKey}`}
        />
      ))}
      <MenuSeparator />
      <MenuSubTrigger
        id={CREATE_PAGE_ID}
        leading={createLeading}
        testID={`sidebar-project-menu-move-to-new-folder-${target.viewKey}`}
      >
        {t("sidebar.pinned.newFolder")}
      </MenuSubTrigger>
    </>
  );
}

function ProjectFolderPickerRow({
  folderId,
  path,
  selected,
  onFile,
  testID,
}: {
  folderId: string;
  path: string;
  selected: boolean;
  onFile: (folderId: string) => void;
  testID: string;
}): ReactElement {
  const select = useCallback(() => onFile(folderId), [folderId, onFile]);
  return (
    <MenuItem leading={folderLeading} selected={selected} onSelect={select} testID={testID}>
      {path}
    </MenuItem>
  );
}

/** Names a new top-level folder and files the project in it, in one step. */
function ProjectFolderCreatePage({ target }: { target: ProjectFolderMenuTarget }): ReactElement {
  const { t } = useTranslation();
  const menu = useMenuContext("ProjectFolderCreatePage");
  const [name, setName] = useState("");
  const create = useCallback(() => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const store = useSidebarPinnedFoldersStore.getState();
    const folderId = store.createProjectFolder({ name: trimmed, parentId: null });
    store.assignProjectFolder(target.hosts, folderId);
  }, [name, target.hosts]);
  const submitFromField = useCallback(() => {
    if (name.trim()) menu.selectItem(create, true);
  }, [create, menu, name]);

  return (
    <>
      <MenuTextField
        onChangeText={setName}
        placeholder={t("sidebar.pinned.folderName.placeholder")}
        autoFocus
        onSubmitEditing={submitFromField}
        testID="sidebar-project-menu-new-folder-name"
      />
      <MenuSeparator />
      <MenuItem
        disabled={!name.trim()}
        onSelect={create}
        testID="sidebar-project-menu-new-folder-submit"
      >
        {t("sidebar.pinned.folderName.create")}
      </MenuItem>
    </>
  );
}
