import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  SIDEBAR_DISPLAY_MENU_TRIGGER_SIZE,
  SidebarDisplayPreferencesMenu,
} from "@/components/sidebar/display-preferences/menu";
import { NewProjectFolderButton } from "@/components/sidebar/project-folders/project-folder-tree";
import { sectionActionSlot } from "@/components/sidebar/sidebar-metrics";
import { SidebarSectionHeader } from "@/components/sidebar/sidebar-section-header";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";

/**
 * The Workspaces section header. It carries the display menu, which is the way back out of a
 * filter, so a list that a filter emptied still shows it. `ruled` is false when nothing sits
 * above it in the list and the nav separator already draws the line; `peek` is as on
 * `SidebarSectionHeader`.
 */
export function WorkspacesSectionHeader({ ruled, peek }: { ruled: boolean; peek: boolean }) {
  const isCompact = useIsCompactFormFactor();
  const collapsed = useSidebarCollapsedSectionsStore((state) => state.collapsedWorkspaces);
  const toggle = useSidebarCollapsedSectionsStore((state) => state.toggleWorkspacesCollapsed);
  // Folders group projects, so "New folder" belongs to the project grouping only.
  const groupsByProject = useSidebarViewStore((state) => state.groupMode === "project");
  return (
    <SidebarSectionHeader
      title="Workspaces"
      collapsed={collapsed}
      onToggle={toggle}
      ruled={ruled}
      showRule={false}
      peek={peek}
      testID="sidebar-workspaces-section-header"
      actions={headerActions(groupsByProject, isCompact)}
    />
  );
}

function DisplayMenuAction() {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <View style={styles.railSlot}>
          <SidebarDisplayPreferencesMenu />
        </View>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="center" offset={8}>
        <Text style={styles.tooltipText}>Display preferences</Text>
      </TooltipContent>
    </Tooltip>
  );
}

// One element per combination, so the header's `actions` prop keeps its identity across renders.
const displayMenuAction = <DisplayMenuAction />;
const newFolderAction = <NewProjectFolderButton />;
const newFolderAndDisplayMenuActions = (
  <>
    {newFolderAction}
    {displayMenuAction}
  </>
);

function headerActions(groupsByProject: boolean, isCompact: boolean) {
  if (groupsByProject) return isCompact ? newFolderAction : newFolderAndDisplayMenuActions;
  return isCompact ? undefined : displayMenuAction;
}

const styles = StyleSheet.create((theme) => ({
  railSlot: sectionActionSlot(SIDEBAR_DISPLAY_MENU_TRIGGER_SIZE),
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
}));
