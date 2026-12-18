import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import {
  isPinnedFolderWithin,
  normalizePinnedFolderName,
  type PinnedFoldersDocument,
} from "@getpaseo/protocol/pinned-folders";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import {
  EMPTY_PINNED_FOLDERS_STATE,
  PENDING_PROJECT_FILINGS_STORAGE_KEY,
  PersistedPendingProjectFilingsSchema,
  PersistedPinnedFoldersSchema,
  acceptHostDocument,
  completeLegacyHandover,
  displayDocument,
  emptyHost,
  forgetHost,
  legacyHandoverChanges,
  mergePersistedPinnedFolders,
  missingChainIn,
  serializePinnedFolders,
  expandFolders,
  toggleFolderCollapsed,
  withHosts,
  withPendingProjectFiling,
  withStoredPendingProjectFilings,
  projectFolderKey,
  type PersistedPinnedFolders,
  type PinnedFolder,
  type PinnedFolderChange,
  type PinnedFolderHost,
  type PinnedFoldersState,
  type PendingProjectFiling,
} from "./state";

export type { PinnedFolder, PinnedFoldersState } from "./state";
export { isFolderWithin, projectFolderKey } from "./state";

/** Where one host keeps a sidebar project. A project seen on several hosts has one per host. */
export interface ProjectFolderPlacement {
  serverId: string;
  projectId: string;
}

interface SidebarPinnedFoldersStore extends PinnedFoldersState {
  /** Returns the new folder's id. The folder is made on every connected host that keeps folders. */
  createFolder: (input: { name: string; parentId: string | null }) => string;
  renameFolder: (folderId: string, name: string) => void;
  deleteFolder: (folderId: string) => void;
  moveFolder: (folderId: string, parentId: string | null) => void;
  /** Null files the pin back in the Pinned root. A host that keeps no folders ignores it. */
  assignWorkspaceFolder: (workspaceKey: string, folderId: string | null) => void;
  toggleFolderCollapsed: (folderId: string) => void;
  /** Opens every listed folder of either tree that is collapsed. */
  expandFolders: (folderIds: readonly string[]) => void;
  /** Returns the new project folder's id. Made on every connected host that keeps project folders. */
  createProjectFolder: (input: { name: string; parentId: string | null }) => string;
  renameProjectFolder: (folderId: string, name: string) => void;
  deleteProjectFolder: (folderId: string) => void;
  /**
   * Files a project on every host it lives on; null files it back in the Workspaces root. A host
   * that is away gets the move when it reconnects; one that keeps no project folders ignores it.
   */
  assignProjectFolder: (
    placements: readonly ProjectFolderPlacement[],
    folderId: string | null,
  ) => void;
}

function generateFolderId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return `pf_${cryptoObj.randomUUID().replace(/-/g, "")}`;
  }
  return `pf_${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

export const useSidebarPinnedFoldersStore = create<SidebarPinnedFoldersStore>()(
  persist<SidebarPinnedFoldersStore, [], [], PersistedPinnedFolders>(
    (set, get) => ({
      ...EMPTY_PINNED_FOLDERS_STATE,
      createFolder: ({ name, parentId }) => createFolderIn(PINNED_TREE, name, parentId),
      renameFolder: (folderId, name) => renameFolderIn(PINNED_TREE, folderId, name),
      moveFolder: (folderId, parentId) => {
        const { folders } = get();
        const folder = folders.find((candidate) => candidate.id === folderId);
        if (!folder || folder.parentId === parentId) return;
        if (parentId && isPinnedFolderWithin(folders, parentId, folderId)) return;
        upsertEverywhere(PINNED_TREE, { ...folder, parentId });
      },
      deleteFolder: (folderId) => deleteFolderIn(PINNED_TREE, folderId),
      assignWorkspaceFolder: (workspaceKey, folderId) => {
        const serverId = onlineServerIds()
          .filter((candidate) => workspaceKey.startsWith(`${candidate}:`))
          .sort((left, right) => right.length - left.length)[0];
        if (!serverId) return;
        ensureFolderChain(PINNED_TREE, serverId, folderId);
        send(serverId, {
          kind: "assign",
          workspaceId: workspaceKey.slice(serverId.length + 1),
          folderId,
        });
      },
      toggleFolderCollapsed: (folderId) => set((state) => toggleFolderCollapsed(state, folderId)),
      expandFolders: (folderIds) => set((state) => expandFolders(state, folderIds)),
      createProjectFolder: ({ name, parentId }) => createFolderIn(PROJECT_TREE, name, parentId),
      renameProjectFolder: (folderId, name) => renameFolderIn(PROJECT_TREE, folderId, name),
      deleteProjectFolder: (folderId) => deleteFolderIn(PROJECT_TREE, folderId),
      assignProjectFolder: (placements, folderId) => {
        for (const { serverId, projectId } of placements) {
          const filing = { serverId, projectId, folderId };
          const moveId = nextProjectMoveId++;
          latestProjectMoveIds.set(projectFolderKey(serverId, projectId), moveId);
          const host = get().hosts[serverId];
          if (host?.status === "online" && host.supportsProjectFolders) {
            set((state) => withPendingProjectFiling(state, filing, "clear"));
            void fileProjectNow(filing, moveId);
          } else if (host === undefined || host.status === "offline") {
            set((state) => withPendingProjectFiling(state, filing, "record"));
          }
          // A connected host that keeps no project folders would only refuse the move.
        }
      },
    }),
    {
      name: "sidebar-pinned-folders",
      storage: createValidatedPersistStorage(AsyncStorage, PersistedPinnedFoldersSchema),
      partialize: (state) => serializePinnedFolders(state),
      merge: (persisted, current) => mergePersistedPinnedFolders(persisted, current),
    },
  ),
);

/** The latest move of each placement, so an older move's late failure cannot overwrite it. */
const latestProjectMoveIds = new Map<string, number>();
let nextProjectMoveId = 1;

async function fileProjectNow(filing: PendingProjectFiling, moveId: number): Promise<void> {
  const outcome = await fileProject(filing);
  if (outcome === "unanswered") queueUnansweredProjectMove(filing, moveId);
}

/**
 * The connection dropped before the host answered a move: keep it for the next connection, unless
 * a later move of the same placement replaced it. If the host is already back, its snapshot has
 * replayed the queue without this move, so send it now.
 */
function queueUnansweredProjectMove(filing: PendingProjectFiling, moveId: number): void {
  if (latestProjectMoveIds.get(projectFolderKey(filing.serverId, filing.projectId)) !== moveId) {
    return;
  }
  useSidebarPinnedFoldersStore.setState((state) =>
    withPendingProjectFiling(state, filing, "record"),
  );
  if (links.has(filing.serverId)) void replayPendingProjectFilings(filing.serverId);
}

/**
 * Project moves waiting for their host live under their own storage key; see
 * `PENDING_PROJECT_FILINGS_STORAGE_KEY`. Nothing is written until the stored moves are read back,
 * so a start never overwrites them with an empty list.
 */
let storedProjectFilingsLoaded = false;

async function loadStoredProjectFilings(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_PROJECT_FILINGS_STORAGE_KEY);
    const parsed =
      raw === null ? null : PersistedPendingProjectFilingsSchema.safeParse(JSON.parse(raw));
    if (parsed?.success) {
      const stored = parsed.data;
      useSidebarPinnedFoldersStore.setState((state) =>
        withStoredPendingProjectFilings(state, stored),
      );
    }
  } catch (error) {
    console.warn("[pinned-folders] could not read queued project moves", { error });
  }
  storedProjectFilingsLoaded = true;
  void saveStoredProjectFilings(useSidebarPinnedFoldersStore.getState().pendingProjectFilings);
  // A host that connected while the moves were being read replayed without them.
  for (const serverId of links.keys()) void replayPendingProjectFilings(serverId);
}

async function saveStoredProjectFilings(filings: readonly PendingProjectFiling[]): Promise<void> {
  try {
    if (filings.length === 0) await AsyncStorage.removeItem(PENDING_PROJECT_FILINGS_STORAGE_KEY);
    else await AsyncStorage.setItem(PENDING_PROJECT_FILINGS_STORAGE_KEY, JSON.stringify(filings));
  } catch (error) {
    console.warn("[pinned-folders] could not store queued project moves", { error });
  }
}

interface HostLink {
  client: DaemonClient;
  release: () => void;
  // Changes reach a host one at a time, so a folder's parent always commits before the folder.
  queue: Promise<void>;
}

const links = new Map<string, HostLink>();
let nextPendingId = 1;

function setHost(serverId: string, host: PinnedFolderHost): void {
  useSidebarPinnedFoldersStore.setState((state) =>
    withHosts(state, { ...state.hosts, [serverId]: host }),
  );
}

function updateHost(serverId: string, update: (host: PinnedFolderHost) => PinnedFolderHost): void {
  useSidebarPinnedFoldersStore.setState((state) => {
    const host = state.hosts[serverId];
    if (!host) return state;
    const next = update(host);
    return next === host ? state : withHosts(state, { ...state.hosts, [serverId]: next });
  });
}

/** How a sent change ended: the host committed it, the host refused it, or it never got an answer. */
type ChangeOutcome = "committed" | "refused" | "unanswered";

/** Shows `change` at once, sends it, then takes the host's answer or drops the change. */
function send(serverId: string, change: PinnedFolderChange): Promise<ChangeOutcome> {
  const link = links.get(serverId);
  if (!link || useSidebarPinnedFoldersStore.getState().hosts[serverId]?.status !== "online") {
    return Promise.resolve("unanswered");
  }
  const id = nextPendingId++;
  updateHost(serverId, (host) => ({ ...host, pending: [...host.pending, { id, change }] }));
  const settle = (document?: PinnedFoldersDocument) =>
    updateHost(serverId, (host) => {
      const settled = { ...host, pending: host.pending.filter((entry) => entry.id !== id) };
      return document ? acceptHostDocument(settled, document) : settled;
    });
  const deliver = async (): Promise<ChangeOutcome> => {
    try {
      const { document } = await link.client.changePinnedFolder({ change });
      settle(document);
      return "committed";
    } catch (error) {
      console.warn("[pinned-folders] change rejected", { serverId, change, error });
      settle();
      // The host's own refusal carries its error code; anything else is a lost connection.
      return typeof (error as { code?: unknown } | null)?.code === "string"
        ? "refused"
        : "unanswered";
    }
  };
  const outcome = link.queue.then(deliver);
  link.queue = outcome.then(() => undefined);
  return outcome;
}

function onlineServerIds(): string[] {
  return Object.entries(useSidebarPinnedFoldersStore.getState().hosts).flatMap(([serverId, host]) =>
    host.status === "online" ? [serverId] : [],
  );
}

/**
 * One of the two folder trees a host keeps. Folder edits work the same in both; only the change
 * kinds, where the host's copy sits in its document, and which hosts take part differ.
 */
interface FolderTreeKind {
  /** The merged tree as the sidebar shows it. */
  folders: (state: PinnedFoldersState) => readonly PinnedFolder[];
  /** What one host holds of the tree. */
  hostFolders: (document: PinnedFoldersDocument) => readonly PinnedFolder[];
  /** Connected hosts that keep this tree. */
  serverIds: () => string[];
  upsert: (folder: PinnedFolder) => PinnedFolderChange;
  remove: (folderId: string) => PinnedFolderChange;
}

const PINNED_TREE: FolderTreeKind = {
  folders: (state) => state.folders,
  hostFolders: (document) => document.folders,
  serverIds: () => onlineServerIds(),
  upsert: (folder) => ({ kind: "upsert", folder }),
  remove: (folderId) => ({ kind: "delete", folderId }),
};

const PROJECT_TREE: FolderTreeKind = {
  folders: (state) => state.projectFolders,
  hostFolders: (document) => document.projectFolders ?? [],
  serverIds: () => useSidebarPinnedFoldersStore.getState().liveProjectFolderServerIds,
  upsert: (folder) => ({ kind: "project_folder_upsert", folder }),
  remove: (folderId) => ({ kind: "project_folder_delete", folderId }),
};

function createFolderIn(tree: FolderTreeKind, name: string, parentId: string | null): string {
  const id = generateFolderId();
  const folder: PinnedFolder = { id, name: normalizePinnedFolderName(name), parentId };
  if (!folder.name) return id;
  for (const serverId of tree.serverIds()) {
    ensureFolderChain(tree, serverId, parentId);
    send(serverId, tree.upsert(folder));
  }
  return id;
}

function renameFolderIn(tree: FolderTreeKind, folderId: string, name: string): void {
  const folder = tree
    .folders(useSidebarPinnedFoldersStore.getState())
    .find((candidate) => candidate.id === folderId);
  const trimmed = normalizePinnedFolderName(name);
  if (folder && trimmed) upsertEverywhere(tree, { ...folder, name: trimmed });
}

function deleteFolderIn(tree: FolderTreeKind, folderId: string): void {
  for (const serverId of hostsWithFolder(tree, folderId)) {
    send(serverId, tree.remove(folderId));
  }
}

function hostsWithFolder(tree: FolderTreeKind, folderId: string): string[] {
  const { hosts } = useSidebarPinnedFoldersStore.getState();
  return tree.serverIds().filter((serverId) => {
    const host = hosts[serverId];
    return host
      ? tree.hostFolders(displayDocument(host)).some((folder) => folder.id === folderId)
      : false;
  });
}

/** Gives `serverId` the parents of `folderId` it lacks, outermost first, and `folderId` itself. */
function ensureFolderChain(tree: FolderTreeKind, serverId: string, folderId: string | null): void {
  const state = useSidebarPinnedFoldersStore.getState();
  const host = state.hosts[serverId];
  if (!host) return;
  const hostFolders = tree.hostFolders(displayDocument(host));
  for (const folder of missingChainIn(tree.folders(state), hostFolders, folderId)) {
    send(serverId, tree.upsert(folder));
  }
}

function upsertEverywhere(tree: FolderTreeKind, folder: PinnedFolder): void {
  for (const serverId of hostsWithFolder(tree, folder.id)) {
    ensureFolderChain(tree, serverId, folder.parentId);
    send(serverId, tree.upsert(folder));
  }
}

function fileProject(filing: PendingProjectFiling): Promise<ChangeOutcome> {
  ensureFolderChain(PROJECT_TREE, filing.serverId, filing.folderId);
  return send(filing.serverId, {
    kind: "project_assign",
    projectId: filing.projectId,
    folderId: filing.folderId,
  });
}

/**
 * Sends the project moves made while `serverId` was away. A move the host refuses — its folder
 * was deleted meanwhile, or the project is gone — is dropped; one that got no answer waits for
 * the next connection.
 */
async function replayPendingProjectFilings(serverId: string): Promise<void> {
  const state = useSidebarPinnedFoldersStore.getState();
  const filings = state.pendingProjectFilings.filter((entry) => entry.serverId === serverId);
  if (filings.length === 0) return;
  const supported = state.hosts[serverId]?.supportsProjectFolders === true;
  for (const filing of filings) {
    const outcome = supported ? await fileProject(filing) : "refused";
    if (outcome === "unanswered") continue;
    useSidebarPinnedFoldersStore.setState((current) =>
      // A move made for this placement since the replay started stays queued.
      current.pendingProjectFilings.includes(filing)
        ? withPendingProjectFiling(current, filing, "clear")
        : current,
    );
  }
}

/**
 * Keeps one live subscription per connected host. Directory sync calls this whenever a host's
 * connection changes, at the same moment it reattaches workspace labels.
 */
export const pinnedFolderSync = {
  connect(input: {
    serverId: string;
    client: DaemonClient;
    supported: boolean;
    /** The host also keeps project folders (`features.workspaceProjectFolders`). */
    supportsProjectFolders: boolean;
  }): void {
    const { serverId, client, supported, supportsProjectFolders } = input;
    if (supported && links.get(serverId)?.client === client) return;
    pinnedFolderSync.disconnect(serverId);
    if (!supported) {
      setHost(serverId, emptyHost("unsupported"));
      void replayPendingProjectFilings(serverId);
      return;
    }
    const subscription = client.observePinnedFolders();
    links.set(serverId, {
      client,
      release: () => {
        void subscription.release().catch(() => undefined);
      },
      queue: Promise.resolve(),
    });
    subscription.subscribe({
      snapshot: ({ document }) => {
        setHost(serverId, {
          status: "online",
          supportsProjectFolders,
          confirmed: document,
          pending: [],
        });
        void handOverLegacyFolders(serverId);
        void replayPendingProjectFilings(serverId);
      },
      update: (message) => {
        if (message.type !== "workspace.pinned_folder.update") return;
        updateHost(serverId, (host) => acceptHostDocument(host, message.payload.document));
      },
      error: (error) => {
        console.warn("[pinned-folders] subscription failed", { serverId, error });
      },
    });
  },

  /** The host's last document stays on screen, so its pins keep their folders while it is away. */
  disconnect(serverId: string): void {
    links.get(serverId)?.release();
    links.delete(serverId);
    updateHost(serverId, (host) =>
      host.status === "offline" ? host : { ...host, status: "offline", pending: [] },
    );
  },

  /** The host was removed from the app: its folders stop counting toward the tree. */
  forget(serverId: string): void {
    pinnedFolderSync.disconnect(serverId);
    useSidebarPinnedFoldersStore.setState((state) =>
      forgetHost(
        {
          ...state,
          pendingProjectFilings: state.pendingProjectFilings.filter(
            (entry) => entry.serverId !== serverId,
          ),
        },
        serverId,
      ),
    );
  },
};

const handoversInFlight = new Set<string>();

/**
 * Hands this device's old local folders to `serverId`. The host counts as migrated only once it
 * has answered every change, so a connection lost halfway is picked up again on the next
 * snapshot instead of leaving the rest of the folders behind.
 */
// COMPAT(localPinnedFolders): added in v0.16.0, remove after 2027-05-12.
async function handOverLegacyFolders(serverId: string): Promise<void> {
  const state = useSidebarPinnedFoldersStore.getState();
  const host = state.hosts[serverId];
  const link = links.get(serverId);
  if (!state.legacy || !host || !link || state.migratedServerIds.includes(serverId)) return;
  if (handoversInFlight.has(serverId)) return;
  handoversInFlight.add(serverId);
  let outcomes: ChangeOutcome[];
  try {
    outcomes = await Promise.all(
      legacyHandoverChanges({
        legacy: state.legacy,
        serverId,
        document: displayDocument(host),
        currentFolders: state.folders,
      }).map((change) => send(serverId, change)),
    );
  } finally {
    handoversInFlight.delete(serverId);
  }
  if (!outcomes.includes("unanswered")) {
    useSidebarPinnedFoldersStore.setState((current) => completeLegacyHandover(current, serverId));
    return;
  }
  // The host came back on a new connection while this one was failing: its snapshot was skipped
  // above, so start over against the document it holds now.
  const reconnected = links.get(serverId);
  if (reconnected && reconnected !== link) await handOverLegacyFolders(serverId);
}

useSidebarPinnedFoldersStore.subscribe((state, previous) => {
  if (
    storedProjectFilingsLoaded &&
    state.pendingProjectFilings !== previous.pendingProjectFilings
  ) {
    void saveStoredProjectFilings(state.pendingProjectFilings);
  }
});
void loadStoredProjectFilings();
