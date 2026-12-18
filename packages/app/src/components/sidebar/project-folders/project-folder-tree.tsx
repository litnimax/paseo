import { useCallback, useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import FolderPlus from "lucide-react-native/icons/folder-plus";
import { AdaptiveRenameModal } from "@/components/rename-modal";
import {
  PinnedFolderRow,
  type PinnedFolderActions,
} from "@/components/sidebar/pinned-tree/pinned-folder-row";
import { SidebarTreeIndent } from "@/components/sidebar/sidebar-tree-indent";
import { DensityIcon } from "@/components/ui/density-icon";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { useIsCompactFormFactor } from "@/constants/layout";
import { PINNED_FOLDER_NAME_MAX_LENGTH } from "@getpaseo/protocol/pinned-folders";
import {
  useSidebarPinnedFoldersStore,
  type PinnedFolder,
} from "@/stores/sidebar-pinned-folders-store";
import { confirmDialog } from "@/utils/confirm-dialog";
import type { ProjectFolderTreeNode } from "./model";

type FolderNameDialog =
  | { kind: "create"; parentId: string | null }
  | { kind: "rename"; folder: PinnedFolder };

const TEST_ID_PREFIX = "sidebar-project-folder";

export interface ProjectFolderTreeProps<P> {
  /** Built by `buildProjectFolderTree`, the same tree the keyboard shortcuts walk. */
  nodes: readonly ProjectFolderTreeNode<P>[];
  /**
   * One level of projects: the root's, or a folder's. Each level reorders on its own, so a drag
   * never carries a project across a folder boundary; "Move to folder" does that.
   */
  renderProjects: (input: { projects: P[]; levelKey: string; depth: number }) => ReactElement;
}

/**
 * The projects under Workspaces as a folder tree. Folders are made from the section header, a
 * folder's menu, or a project's "Move to folder"; projects move between them by that menu.
 */
export function ProjectFolderTree<P>({ nodes, renderProjects }: ProjectFolderTreeProps<P>) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<FolderNameDialog | null>(null);
  const folderActions = useMemo<PinnedFolderActions>(
    () => ({
      onCreateSubfolder: (folder) => setDialog({ kind: "create", parentId: folder.id }),
      onRename: (folder) => setDialog({ kind: "rename", folder }),
      onDelete: (folder) => {
        void (async () => {
          const confirmed = await confirmDialog({
            title: t("sidebar.pinned.deleteFolderConfirmation.title"),
            message: t("sidebar.projectFolders.deleteFolderMessage", { name: folder.name }),
            confirmLabel: t("sidebar.pinned.deleteFolderConfirmation.confirm"),
            cancelLabel: t("sidebar.pinned.deleteFolderConfirmation.cancel"),
            destructive: true,
          });
          if (confirmed) useSidebarPinnedFoldersStore.getState().deleteProjectFolder(folder.id);
        })();
      },
    }),
    [t],
  );
  const closeDialog = useCallback(() => setDialog(null), []);

  return (
    <>
      <ProjectFolderLevel
        nodes={nodes}
        levelKey="root"
        depth={0}
        renderProjects={renderProjects}
        folderActions={folderActions}
      />
      <ProjectFolderNameModal dialog={dialog} onClose={closeDialog} />
    </>
  );
}

function ProjectFolderLevel<P>({
  nodes,
  levelKey,
  depth,
  renderProjects,
  folderActions,
}: {
  nodes: readonly ProjectFolderTreeNode<P>[];
  levelKey: string;
  depth: number;
  renderProjects: ProjectFolderTreeProps<P>["renderProjects"];
  folderActions: PinnedFolderActions;
}) {
  const projects = useMemo(
    () => nodes.flatMap((node) => (node.kind === "project" ? [node.project] : [])),
    [nodes],
  );
  return (
    <>
      {nodes.map((node) =>
        node.kind === "folder" ? (
          <ProjectFolderBranch
            key={node.folder.id}
            node={node}
            renderProjects={renderProjects}
            folderActions={folderActions}
          />
        ) : null,
      )}
      {projects.length > 0 ? renderProjects({ projects, levelKey, depth }) : null}
    </>
  );
}

function ProjectFolderBranch<P>({
  node,
  renderProjects,
  folderActions,
}: {
  node: Extract<ProjectFolderTreeNode<P>, { kind: "folder" }>;
  renderProjects: ProjectFolderTreeProps<P>["renderProjects"];
  folderActions: PinnedFolderActions;
}) {
  const toggleFolderCollapsed = useSidebarPinnedFoldersStore(
    (state) => state.toggleFolderCollapsed,
  );
  const folderId = node.folder.id;
  const toggle = useCallback(
    () => toggleFolderCollapsed(folderId),
    [folderId, toggleFolderCollapsed],
  );
  const disclosure = useMemo(
    () => ({
      expanded: !node.collapsed,
      onToggle: toggle,
      accessibilityLabel: node.folder.name,
      testID: `${TEST_ID_PREFIX}-disclosure-${folderId}`,
    }),
    [folderId, node.collapsed, node.folder.name, toggle],
  );
  return (
    <>
      <SidebarTreeIndent depth={node.depth} disclosure={disclosure}>
        <PinnedFolderRow
          folder={node.folder}
          collapsed={node.collapsed}
          workspaceCount={node.projectCount}
          onToggle={toggleFolderCollapsed}
          actions={folderActions}
          isDragging={false}
          isDropTarget={false}
          testIDPrefix={TEST_ID_PREFIX}
        />
      </SidebarTreeIndent>
      {node.collapsed ? null : (
        <ProjectFolderLevel
          nodes={node.children}
          levelKey={folderId}
          depth={node.depth + 1}
          renderProjects={renderProjects}
          folderActions={folderActions}
        />
      )}
    </>
  );
}

function ProjectFolderNameModal({
  dialog,
  onClose,
}: {
  dialog: FolderNameDialog | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const submit = useCallback(
    (name: string) => {
      if (!dialog) return;
      const store = useSidebarPinnedFoldersStore.getState();
      if (dialog.kind === "create") store.createProjectFolder({ name, parentId: dialog.parentId });
      else store.renameProjectFolder(dialog.folder.id, name);
    },
    [dialog],
  );
  return (
    <AdaptiveRenameModal
      visible={dialog !== null}
      title={
        dialog?.kind === "rename"
          ? t("sidebar.pinned.folderName.renameTitle")
          : t("sidebar.pinned.folderName.createTitle")
      }
      initialValue={dialog?.kind === "rename" ? dialog.folder.name : ""}
      placeholder={t("sidebar.pinned.folderName.placeholder")}
      submitLabel={
        dialog?.kind === "rename"
          ? t("sidebar.pinned.folderName.save")
          : t("sidebar.pinned.folderName.create")
      }
      maxLength={PINNED_FOLDER_NAME_MAX_LENGTH}
      onClose={onClose}
      onSubmit={submit}
      testID="sidebar-project-folder-name-modal"
    />
  );
}

/**
 * The Workspaces header's "New folder". Folders live on the hosts, so it works while one that
 * keeps project folders is connected; with none, it says what to do instead.
 */
export function NewProjectFolderButton() {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const [dialog, setDialog] = useState<FolderNameDialog | null>(null);
  const canMakeFolders = useSidebarPinnedFoldersStore((state) =>
    Object.values(state.hosts).some(
      (host) => host.status === "online" && host.supportsProjectFolders,
    ),
  );
  const open = useCallback(() => setDialog({ kind: "create", parentId: null }), []);
  const close = useCallback(() => setDialog(null), []);
  return (
    <>
      <ToolbarButton
        label={t(
          canMakeFolders ? "sidebar.pinned.newFolder" : "sidebar.projectFolders.foldersNeedHost",
        )}
        disabled={!canMakeFolders}
        compact={isCompact}
        onPress={open}
        testID="sidebar-project-new-folder"
      >
        <DensityIcon icon={FolderPlus} size="sm" color="foregroundMuted" />
      </ToolbarButton>
      <ProjectFolderNameModal dialog={dialog} onClose={close} />
    </>
  );
}
