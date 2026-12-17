const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const runtimeFile = "[turbopack]_runtime.js";

// Inspect the traced page's module factories, never execute a page or a route.
// A compressed Turbopack chunk has optional nested strict factories, followed
// by groups of one or more module IDs and a factory.
function discover(parts, name, ids, refs) {
  const entries = parts.flat();
  for (const [i, fn] of entries.entries()) {
    if (typeof fn !== "function") continue;
    const source = fn.toString();
    const id = entries[i - 1];
    if (source.includes(".registerClientReference)")) {
      for (const [key, ref] of refs) {
        if (source.includes(JSON.stringify(ref) + ',"default"')) ids[key] = id;
      }
    }
    for (const kind of ["ssr", "rsc", "renderer"]) {
      const match =
        kind === "renderer"
          ? /\.x\("next\/dist\/compiled\/next-server\/app-page\.runtime\.prod\.js",\(\)=>require\("next\/dist\/compiled\/next-server\/app-page\.runtime\.prod\.js"\)\)/.test(
              source,
            )
          : source.includes(
              "marker:" + JSON.stringify("__mf_" + kind + "_" + name),
            );
      if (!match) continue;
      if (!Number.isSafeInteger(id) || (ids[kind] != null && ids[kind] !== id))
        throw Error("Ambiguous Turbopack module for " + kind);
      ids[kind] = id;
    }
  }
}

module.exports = {
  name: "next-turbopack-federation",
  async onBuildComplete({
    outputs,
    projectDir,
    repoRoot,
    distDir,
    nextVersion,
  }) {
    const { name, exposes, css } = JSON.parse(
      await fs.readFile(path.join(distDir, "server/mf-config.json"), "utf8"),
    );
    const refs = Object.entries(exposes).map(([key, file]) => [
      key,
      "[project]/" +
        path
          .relative(repoRoot, path.resolve(projectDir, file))
          .split(path.sep)
          .join("/"),
    ]);
    const dir = path.join(distDir, "server/chunks/ssr");
    const inspected = new Map();
    for (const page of outputs.appPages) {
      const files = Object.values(page.assets)
        .filter((file) => path.dirname(file) === dir && file.endsWith(".js"))
        .map((file) => path.basename(file))
        .sort();
      if (!files.includes(runtimeFile)) continue;
      const ids = {};
      const hashes = {};
      for (const file of files) {
        const absolute = path.join(dir, file);
        if (!inspected.has(file)) {
          const data = await fs.readFile(absolute);
          const hash = createHash("sha256").update(data).digest("hex");
          const found = {};
          if (
            file !== runtimeFile &&
            (data.includes(".registerClientReference)") ||
              data.includes("__mf_") ||
              data.includes("app-page.runtime.prod.js"))
          )
            discover(require(absolute), name, found, refs);
          inspected.set(file, { hash, found });
        }
        const { hash, found } = inspected.get(file);
        hashes[file] = hash;
        for (const [key, value] of Object.entries(found)) {
          if (ids[key] != null && ids[key] !== value)
            throw Error("Conflicting Turbopack module for " + key);
          ids[key] = value;
        }
      }
      if (ids.ssr == null || ids.rsc == null) continue;
      if (ids.renderer == null)
        throw Error("Unsupported Turbopack renderer for Next " + nextVersion);
      const manifest = { name, nextVersion, ids, hashes, css };
      await fs.writeFile(
        path.join(distDir, "server/mf.json"),
        JSON.stringify(manifest),
      );
      return;
    }
    throw Error(
      "Render next-turbopack-federation/server-entry in a producer App Router page",
    );
  },
};
