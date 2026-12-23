import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import FolderPlus from "lucide-react-native/icons/folder-plus";
import { PINNED_FOLDER_NAME_MAX_LENGTH } from "@getpaseo/protocol/pinned-folders";
import { AdaptiveRenameModal } from "@/components/rename-modal";
import { PinnedTreeItem } from "@/components/sidebar/pinned-tree/dnd";
import {
  PinnedFolderRow,
  type PinnedFolderActions,
} from "@/components/sidebar/pinned-tree/pinned-folder-row";
import { SidebarTreeIndent } from "@/components/sidebar/sidebar-tree-indent";
import { DensityIcon } from "@/components/ui/density-icon";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  useSidebarPinnedFoldersStore,
  type PinnedFolder,
} from "@/stores/sidebar-pinned-folders-store";
import { confirmDialog } from "@/utils/confirm-dialog";
import type { SidebarSection } from "./types";

type FolderDialog = { parentId: string | null } | { folder: PinnedFolder };

function useFolderEditor(kind: "pinned" | "project") {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<FolderDialog | null>(null);
  const prefix = kind === "pinned" ? "sidebar-pinned-folder" : "sidebar-project-folder";
  const actions = useMemo<PinnedFolderActions>(
    () => ({
      onCreateSubfolder: (folder) => setDialog({ parentId: folder.id }),
      onRename: (folder) => setDialog({ folder }),
      onDelete: (folder) => {
        void (async () => {
          const confirmed = await confirmDialog({
            title: t("sidebar.pinned.deleteFolderConfirmation.title"),
            message: t(
              kind === "pinned"
                ? "sidebar.pinned.deleteFolderConfirmation.message"
                : "sidebar.projectFolders.deleteFolderMessage",
              { name: folder.name },
            ),
            confirmLabel: t("sidebar.pinned.deleteFolderConfirmation.confirm"),
            cancelLabel: t("sidebar.pinned.deleteFolderConfirmation.cancel"),
            destructive: true,
          });
          if (!confirmed) return;
          const store = useSidebarPinnedFoldersStore.getState();
          if (kind === "pinned") store.deleteFolder(folder.id);
          else store.deleteProjectFolder(folder.id);
        })();
      },
    }),
    [kind, t],
  );
  const close = useCallback(() => setDialog(null), []);
  const submit = useCallback(
    (name: string) => {
      if (!dialog) return;
      const store = useSidebarPinnedFoldersStore.getState();
      if ("folder" in dialog) {
        if (kind === "pinned") store.renameFolder(dialog.folder.id, name);
        else store.renameProjectFolder(dialog.folder.id, name);
      } else if (kind === "pinned") store.createFolder({ name, parentId: dialog.parentId });
      else store.createProjectFolder({ name, parentId: dialog.parentId });
    },
    [dialog, kind],
  );
  const rename = dialog !== null && "folder" in dialog;
  const modal = (
    <AdaptiveRenameModal
      visible={dialog !== null}
      title={t(
        rename ? "sidebar.pinned.folderName.renameTitle" : "sidebar.pinned.folderName.createTitle",
      )}
      initialValue={rename ? dialog.folder.name : ""}
      placeholder={t("sidebar.pinned.folderName.placeholder")}
      submitLabel={t(
        rename ? "sidebar.pinned.folderName.save" : "sidebar.pinned.folderName.create",
      )}
      maxLength={PINNED_FOLDER_NAME_MAX_LENGTH}
      onClose={close}
      onSubmit={submit}
      testID={`${prefix}-name-modal`}
    />
  );
  return { actions, modal, prefix, setDialog };
}

export function NewSidebarFolderButton({ kind }: { kind: "pinned" | "project" }) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const { modal, setDialog } = useFolderEditor(kind);
  const canCreate = useSidebarPinnedFoldersStore((state) =>
    Object.values(state.hosts).some(
      (host) => host.status === "online" && (kind === "pinned" || host.supportsProjectFolders),
    ),
  );
  const open = useCallback(() => setDialog({ parentId: null }), [setDialog]);
  const unavailableLabel =
    kind === "pinned" ? "sidebar.pinned.foldersNeedHost" : "sidebar.projectFolders.foldersNeedHost";
  return (
    <>
      <ToolbarButton
        label={t(canCreate ? "sidebar.pinned.newFolder" : unavailableLabel)}
        disabled={!canCreate}
        compact={compact}
        onPress={open}
        testID={`sidebar-${kind}-new-folder`}
      >
        <DensityIcon icon={FolderPlus} size="sm" color="foregroundMuted" />
      </ToolbarButton>
      {modal}
    </>
  );
}

export function SidebarFolderHeader({
  folder,
  depth,
}: {
  folder: NonNullable<SidebarSection["folder"]>;
  depth: number;
}) {
  const { actions, modal, prefix } = useFolderEditor(folder.kind);
  const toggle = useSidebarPinnedFoldersStore((state) => state.toggleFolderCollapsed);
  const { id, name } = folder.value;
  const { collapsed } = folder;
  const item = useMemo(() => ({ kind: "folder" as const, folderId: id }), [id]);
  const disclosure = useMemo(
    () => ({
      expanded: !collapsed,
      onToggle: () => toggle(id),
      accessibilityLabel: name,
      testID: `${prefix}-disclosure-${id}`,
    }),
    [collapsed, id, name, prefix, toggle],
  );
  const row = (
    isDragging: boolean,
    isDropTarget: boolean,
    dragHandleProps?: Parameters<typeof PinnedFolderRow>[0]["dragHandleProps"],
  ) => (
    <SidebarTreeIndent depth={depth} disclosure={disclosure}>
      <PinnedFolderRow
        folder={folder.value}
        collapsed={folder.collapsed}
        workspaceCount={folder.count}
        onToggle={toggle}
        actions={actions}
        dragHandleProps={dragHandleProps}
        isDragging={isDragging}
        isDropTarget={isDropTarget}
        testIDPrefix={prefix}
      />
    </SidebarTreeIndent>
  );
  return (
    <>
      {folder.kind === "pinned" ? (
        <PinnedTreeItem item={item}>
          {(state) => row(state.isDragging, state.dropIndicator === "into", state.dragHandleProps)}
        </PinnedTreeItem>
      ) : (
        row(false, false)
      )}
      {modal}
    </>
  );
}
