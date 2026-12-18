import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { listPinnedFolderPaths } from "@/components/sidebar/pinned-tree/model";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { DropdownTrigger } from "@/components/ui/dropdown-trigger";
import { useSidebarPinnedFoldersStore } from "@/stores/sidebar-pinned-folders-store";
import {
  ProjectFolderPickerPage,
  projectFolderCreatePage,
  useCanFileProject,
  useProjectFolderId,
  type ProjectFolderMenuTarget,
} from "./project-folder-menu";

/**
 * The project's folder under Workspaces, picked from Project Settings. On a touch screen a long
 * press on the project row starts a drag, so this is where a phone files a project in a folder.
 * Absent while no host of the project is connected and keeps project folders.
 */
export function ProjectFolderSettingsSection({ target }: { target: ProjectFolderMenuTarget }) {
  const { t } = useTranslation();
  const canFile = useCanFileProject(target);
  const folders = useSidebarPinnedFoldersStore((state) => state.projectFolders);
  const folderId = useProjectFolderId(target);
  const createTitle = t("sidebar.pinned.newFolder");
  const pages = useMemo(
    () => [projectFolderCreatePage(target, createTitle)],
    [createTitle, target],
  );
  const label = useMemo(() => {
    const path = listPinnedFolderPaths(folders).find((row) => row.folder.id === folderId)?.path;
    return path ?? t("sidebar.projectFolders.rootFolder");
  }, [folderId, folders, t]);
  if (!canFile) return null;
  const rowLabel = t("sidebar.projectFolders.settingLabel");
  return (
    <SettingsSection
      title={t("sidebar.projectFolders.settingsSection")}
      testID="project-settings-sidebar"
      flush
    >
      <SettingsCard>
        <SettingsRow
          label={rowLabel}
          hint={t("sidebar.projectFolders.settingHint")}
          testID="project-settings-folder-row"
        >
          <DropdownMenu>
            <DropdownTrigger
              accessibilityRole="button"
              accessibilityLabel={`${rowLabel}: ${label}`}
              testID="project-settings-folder-trigger"
            >
              {label}
            </DropdownTrigger>
            <DropdownMenuContent side="bottom" align="end" width={240} pages={pages}>
              <ProjectFolderPickerPage target={target} />
            </DropdownMenuContent>
          </DropdownMenu>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}
