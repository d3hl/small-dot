import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const PLUGIN_DIR = "plugins/small-dot-bridge";
const PLUGIN_MANIFEST = path.join(REPO_ROOT, PLUGIN_DIR, "orca-plugin.json");
const CATALOG_PATH = path.join(REPO_ROOT, "orca-catalog.json");
const CATALOG_PLUGIN_ID = "d3hl.small-dot-bridge";

const dryRun = process.argv.includes("--dry-run");

function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    ...options,
  });
}

function hasChanges(targetPath) {
  const out = run("git", ["status", "--porcelain", "--", targetPath], {
    capture: true,
  });
  return out.trim().length > 0;
}

function currentBranch() {
  return run("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    capture: true,
  }).trim();
}

async function main() {
  console.log("1/4 Building standalone Orca plugin bundle...");
  run("pnpm", ["--filter", "@small-dot/orca-plugin", "build"]);

  const manifest = JSON.parse(await readFile(PLUGIN_MANIFEST, "utf8"));
  const version = manifest.version;

  console.log("2/4 Validating plugin bundle...");
  run("orca", ["plugin", "validate", PLUGIN_DIR]);

  if (dryRun) {
    console.log("Dry run: skipping git commits and catalog write.");
    if (hasChanges(PLUGIN_DIR)) {
      console.log(`Would commit changes in ${PLUGIN_DIR} (v${version}).`);
    } else {
      console.log(`No changes in ${PLUGIN_DIR}.`);
    }
    const raw = run("orca", ["plugin", "release-entry", PLUGIN_DIR, "--json"], {
      capture: true,
    });
    const parsed = JSON.parse(raw);
    console.log("Computed release entry from current HEAD:");
    console.log(JSON.stringify(parsed.result.entry, null, 2));
    return;
  }

  if (hasChanges(PLUGIN_DIR)) {
    console.log(`Committing updated bundle in ${PLUGIN_DIR}...`);
    run("git", ["add", "--", PLUGIN_DIR]);
    run("git", [
      "commit",
      "-m",
      `chore(plugin): rebuild small-dot-bridge v${version}`,
    ]);
  } else {
    console.log(`No changes in ${PLUGIN_DIR}; using current HEAD.`);
  }

  console.log("3/4 Computing catalog release entry from HEAD...");
  const raw = run("orca", ["plugin", "release-entry", PLUGIN_DIR, "--json"], {
    capture: true,
  });
  const parsed = JSON.parse(raw);
  if (!parsed?.ok || !parsed?.result?.entry) {
    throw new Error(`Unexpected release-entry output: ${raw}`);
  }
  const entry = parsed.result.entry;

  const catalog = JSON.parse(await readFile(CATALOG_PATH, "utf8"));
  const plugin = catalog.plugins?.find((p) => p.id === CATALOG_PLUGIN_ID);
  if (!plugin) {
    throw new Error(
      `Plugin ${CATALOG_PLUGIN_ID} not found in orca-catalog.json`
    );
  }

  plugin.releases ??= [];
  const existingIndex = plugin.releases.findIndex(
    (r) => r.version === entry.version
  );
  if (
    existingIndex !== -1 &&
    plugin.releases[existingIndex].contentHash === entry.contentHash
  ) {
    console.log(
      `Catalog already has ${CATALOG_PLUGIN_ID} v${entry.version} with matching contentHash; nothing to update.`
    );
  } else {
    if (existingIndex !== -1) {
      plugin.releases[existingIndex] = entry;
    } else {
      plugin.releases.unshift(entry);
    }

    await writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n");

    console.log("4/4 Validating and committing orca-catalog.json...");
    run("orca", ["plugin", "validate", "orca-catalog.json"]);
    run("git", ["add", "--", "orca-catalog.json"]);
    run("git", [
      "commit",
      "-m",
      `chore(plugin): update catalog for small-dot-bridge v${entry.version}`,
    ]);
  }

  const branch = currentBranch();
  console.log("");
  console.log(`Done. Next step — push to origin:`);
  console.log(`  git push origin ${branch}`);
  if (branch !== "main") {
    console.log(
      'Note: orca-catalog.json tracks ref "main", so merge this branch into main before users add the catalog without --ref.'
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
