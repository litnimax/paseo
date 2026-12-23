import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTestProjectConfigStore } from "../../../test-utils/project-config-store.js";
import { createTempDirSync } from "../../../test-utils/temp-dir.js";
import { resolveCreateAgentEnv } from "./create.js";

describe("resolveCreateAgentEnv", () => {
  it("adds project env and lets request-specific values override it", async () => {
    const cwd = createTempDirSync("paseo-create-agent-env-");
    writeFileSync(
      join(cwd, "paseo.json"),
      JSON.stringify({ worktree: { env: { API_URL: "project", PROJECT_ONLY: "1" } } }),
    );

    const env = await resolveCreateAgentEnv(
      cwd,
      { API_URL: "request", REQUEST_ONLY: "1" },
      createTestProjectConfigStore(),
    );
    expect(env).toEqual({
      API_URL: "request",
      PROJECT_ONLY: "1",
      REQUEST_ONLY: "1",
    });
  });

  it("leaves agent env undefined when neither source defines variables", async () => {
    const cwd = createTempDirSync("paseo-create-agent-env-empty-");

    expect(
      await resolveCreateAgentEnv(cwd, undefined, createTestProjectConfigStore()),
    ).toBeUndefined();
  });
});
