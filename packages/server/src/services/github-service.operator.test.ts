import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { createTempDirSync } from "../test-utils/temp-dir.js";
import { createGitHubService, type GitHubCommandRunnerOptions } from "./github-service.js";

test("pull request creation uses the selected operator gh auth directory", async () => {
  const repo = createTempDirSync("paseo-operator-gh-");
  execFileSync("git", ["init", "-b", "main"], { cwd: repo });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/project.git"], {
    cwd: repo,
  });
  const calls: Array<{ args: string[]; options: GitHubCommandRunnerOptions }> = [];
  const service = createGitHubService({
    resolveGhPath: async () => "gh",
    resolveRepoHost: async () => null,
    runner: async (args, options) => {
      calls.push({ args, options });
      return {
        stdout: args.includes("POST")
          ? '{"html_url":"https://github.com/acme/project/pull/7","number":7}'
          : '{"owner":{"login":"acme"},"name":"project"}',
        stderr: "",
      };
    },
  });

  await service.createPullRequest({
    cwd: repo,
    title: "Operator auth",
    body: "Requested by Max.",
    head: "max/operator-auth",
    base: "main",
    envOverlay: { GH_CONFIG_DIR: "/paseo-home/operator-credentials/max/gh" },
  });

  const creation = calls.find(({ args }) => args.includes("POST"));
  expect(creation?.options.envOverlay).toMatchObject({
    GH_CONFIG_DIR: "/paseo-home/operator-credentials/max/gh",
  });
  expect(creation?.args).toContain("body=Requested by Max.");
});
