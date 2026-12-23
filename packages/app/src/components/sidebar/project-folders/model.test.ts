import { describe, expect, it } from "vitest";
import {
  buildProjectFolderTree,
  collapsedProjectFolderIds,
  flattenProjectFolderTree,
  resolveProjectFolderId,
} from "./model";

const clients = { id: "clients", name: "Clients", parentId: null };
const acme = { id: "acme", name: "Acme", parentId: "clients" };
const archive = { id: "archive", name: "Archive", parentId: null };

function project(viewKey: string, ...hosts: [serverId: string, projectId: string][]) {
  return {
    viewKey,
    hosts: hosts.map(([serverId, projectId]) => ({ serverId, projectId })),
  };
}

function labels(nodes: ReturnType<typeof buildProjectFolderTree<ReturnType<typeof project>>>) {
  return nodes.map((node) => (node.kind === "folder" ? node.folder.id : node.project.viewKey));
}

describe("project folders under Workspaces", () => {
  it("lists folders first by name, then projects in the project order, each in its folder", () => {
    const tree = buildProjectFolderTree({
      projects: [
        project("web", ["srv", "p_web"]),
        project("api", ["srv", "p_api"]),
        project("cli", ["srv", "p_cli"]),
      ],
      folders: [clients, acme, archive],
      folderIdByProjectKey: { "srv:p_api": "acme", "srv:p_cli": "gone" },
      liveServerIds: ["srv"],
      collapsedFolderIds: ["clients"],
    });

    expect(labels(tree)).toEqual(["archive", "clients", "web", "cli"]);
    expect(tree[1]).toMatchObject({ kind: "folder", collapsed: true, projectCount: 1 });
    expect(
      flattenProjectFolderTree(tree).map(({ project: entry, hidden }) => [entry.viewKey, hidden]),
    ).toEqual([
      ["api", true],
      ["web", false],
      ["cli", false],
    ]);
  });

  it("drops empty folders only when asked to", () => {
    const input = {
      projects: [project("web", ["srv", "p_web"])],
      folders: [clients, archive],
      folderIdByProjectKey: { "srv:p_web": "clients" },
      liveServerIds: ["srv"],
      collapsedFolderIds: [],
    };

    expect(buildProjectFolderTree(input)).toHaveLength(2);
    expect(
      buildProjectFolderTree({ ...input, hideEmptyFolders: true }).map((node) => node.kind),
    ).toEqual(["folder"]);
  });

  it("keeps folders whose parents loop, and the projects in them, at the root", () => {
    // Merged from two hosts that each moved one folder into the other.
    const tree = buildProjectFolderTree({
      projects: [project("web", ["srv", "p_web"])],
      folders: [
        { id: "a", name: "A", parentId: "b" },
        { id: "b", name: "B", parentId: "a" },
      ],
      folderIdByProjectKey: { "srv:p_web": "a" },
      liveServerIds: ["srv"],
      collapsedFolderIds: [],
    });

    expect(labels(tree)).toEqual(["a", "b"]);
    expect(tree[0]).toMatchObject({ kind: "folder", projectCount: 1 });
  });

  it("files a project seen on several hosts by the first host, by id, that files it", () => {
    const folderIds = new Set(["clients", "archive"]);
    const shared = project("shared", ["srv-b", "p2"], ["srv-a", "p1"]);
    const live = ["srv-a", "srv-b"];

    expect(
      resolveProjectFolderId(
        shared,
        {
          folderIdByProjectKey: { "srv-b:p2": "archive", "srv-a:p1": "clients" },
          liveServerIds: live,
        },
        folderIds,
      ),
    ).toBe("clients");
    expect(
      resolveProjectFolderId(
        shared,
        { folderIdByProjectKey: { "srv-b:p2": "archive" }, liveServerIds: live },
        folderIds,
      ),
    ).toBe("archive");
  });

  it("lets a connected host's filing win over an offline host's cached one", () => {
    const folderIds = new Set(["clients", "archive"]);
    const shared = project("shared", ["srv-a", "p1"], ["srv-b", "p2"]);
    // srv-a is away with the project still in Clients; srv-b just moved it to the root.
    const filings = { folderIdByProjectKey: { "srv-a:p1": "clients" }, liveServerIds: ["srv-b"] };

    expect(resolveProjectFolderId(shared, filings, folderIds)).toBeNull();
    // With no host of the project connected, the cached filing is all there is.
    expect(resolveProjectFolderId(shared, { ...filings, liveServerIds: [] }, folderIds)).toBe(
      "clients",
    );
  });

  it("names the collapsed folders that hide a project, outermost first", () => {
    const filings = {
      folders: [clients, acme, archive],
      folderIdByProjectKey: { "srv:p_api": "acme" },
      liveServerIds: ["srv"],
    };
    const api = project("api", ["srv", "p_api"]);

    expect(collapsedProjectFolderIds(api, filings, ["acme", "archive", "clients"])).toEqual([
      "clients",
      "acme",
    ]);
    expect(
      collapsedProjectFolderIds(project("web", ["srv", "p_web"]), filings, ["clients"]),
    ).toBeNull();
  });
});
