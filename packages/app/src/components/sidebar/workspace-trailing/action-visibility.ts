import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { SidebarWorkspaceTrailing } from "@/hooks/use-settings";

/** Whether the slot has anything to draw for this workspace under the current preference. */
export function hasSidebarWorkspaceTrailing({
  workspace,
  trailing,
}: {
  workspace: SidebarWorkspaceEntry;
  trailing: SidebarWorkspaceTrailing;
}): boolean {
  if (trailing === "diff") return workspace.diffStat !== null;
  if (trailing === "timestamp") return workspace.statusEnteredAt !== null;
  return false;
}

export type SidebarWorkspaceTrailingPresentation = "visible" | "hidden" | "absent";

function archivingActionVisibility(
  hasContent: boolean,
  isTouchPlatform: boolean,
  reserveSlotWidth: boolean,
) {
  return {
    trailingPresentation: (hasContent
      ? "hidden"
      : "absent") as SidebarWorkspaceTrailingPresentation,
    showKebab: false,
    showArchiveButton: false,
    showArchivingSpinner: true,
    showScrim: !hasContent && !isTouchPlatform,
    renderSlot: true,
    reserveSlotWidth,
  };
}

/**
 * What the trailing slot shows for a row. Derived in one place because three row renderers
 * share it: the two project-mode rows and the status-mode row. The rule used to be copied
 * into each of them and immediately drifted — one call site kept hiding the diff after the
 * others stopped.
 *
 * The trailing content survives the kebab on hover and fades under the scrim instead of
 * blinking out. Touch has no hover, so its permanent kebab still hides the content outright
 * rather than scrimming an unhovered row whose background doesn't match the gradient.
 */
export function resolveTrailingActionVisibility({
  workspace,
  trailing,
  hasArchiveAction,
  archiveButtonEnabled,
  isHovered,
  isTouchPlatform,
  showShortcut,
  isSelectionMode = false,
  showArchiveIndicator = false,
}: {
  workspace: SidebarWorkspaceEntry;
  trailing: SidebarWorkspaceTrailing;
  hasArchiveAction: boolean;
  /** The user's preference; the kebab menu keeps its archive item either way. */
  archiveButtonEnabled: boolean;
  isHovered: boolean;
  isTouchPlatform: boolean;
  showShortcut: boolean;
  /** Bulk selection owns the row, so per-row actions step aside while it is on. */
  isSelectionMode?: boolean;
  showArchiveIndicator?: boolean;
}): {
  trailingPresentation: SidebarWorkspaceTrailingPresentation;
  showKebab: boolean;
  showArchiveButton: boolean;
  showArchivingSpinner: boolean;
  showScrim: boolean;
  renderSlot: boolean;
  reserveSlotWidth: boolean;
} {
  const hasTrailing = hasSidebarWorkspaceTrailing({ workspace, trailing });
  const allowRowActions = hasArchiveAction && !isSelectionMode;
  // Touch permanently replaces the stats with the menu. Temporary shortcut hints and the
  // archiving spinner conceal content while retaining its width, so desktop rows do not shift.
  const hasContent = hasTrailing && !(allowRowActions && isTouchPlatform);
  const reserveSlotWidth = hasContent || (allowRowActions && isTouchPlatform);

  if (showArchiveIndicator) {
    return archivingActionVisibility(hasContent, isTouchPlatform, reserveSlotWidth);
  }

  const showKebab = Boolean(allowRowActions && (isHovered || isTouchPlatform)) && !showShortcut;
  let trailingPresentation: SidebarWorkspaceTrailingPresentation = "absent";
  if (hasContent) trailingPresentation = showShortcut ? "hidden" : "visible";
  return {
    trailingPresentation,
    showKebab,
    // One-click archive is a pointer affordance: on touch it would sit a few pixels from the
    // kebab and turn a miss into an archive.
    showArchiveButton: archiveButtonEnabled && showKebab && isHovered && !isTouchPlatform,
    showArchivingSpinner: false,
    // The scrim paints the row's own hover background, so it can only be drawn on a hovered
    // row — over an unhovered one the gradient fades to the wrong color. That is also why
    // touch, which shows the kebab without ever hovering, never gets one.
    showScrim: showKebab && isHovered,
    renderSlot: allowRowActions || hasTrailing,
    // The slot only holds width for something that permanently sits in it. Trailing content
    // does; the kebab only does on touch, where there is no hover for it to appear on and so
    // no scrim to let it overlay the title. Everywhere else the width goes back to the title
    // and the kebab fades in over its tail.
    reserveSlotWidth,
  };
}
