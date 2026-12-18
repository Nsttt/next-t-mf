#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { createRequire } = require("node:module");

// Copy trusted producer output under the host so external Next imports
// resolve to the host's renderer and request stores. Never serve this directory.
function install(source, host) {
  const manifest = fs.readFileSync(path.join(source, "server/mf.json"));
  const { name, hashes, ids, nextVersion } = JSON.parse(
    manifest.toString("utf8"),
  );
  if (
    typeof name !== "string" ||
    !/^[a-zA-Z_$][\w$]*$/.test(name) ||
    !["renderer", "ssr", "rsc"].every((key) =>
      Number.isSafeInteger(ids?.[key]),
    ) ||
    !hashes?.["[turbopack]_runtime.js"]
  )
    throw Error("Invalid container");
  const local = createRequire(path.resolve(host, "package.json"));
  if (local("next/package.json").version !== nextVersion)
    throw Error("Host must use Next.js " + nextVersion);
  const dir = path.join(host, ".mf-server", name);
  const root = path.join(source, "server/chunks/ssr");
  const renderer = `module.exports = [${ids.renderer}, (_, mod) => {
   mod.exports = process.env.NODE_ENV === 'development'
     ? require('next/dist/compiled/next-server/app-page.runtime.dev.js')
     : require('next/dist/compiled/next-server/app-page.runtime.prod.js')
 }]\n`;
  // The target paths are part of the version. An installer layout change
  // must not reactivate an incompatible older directory with the same bytes.
  const output = new Map([
    ["server/mf.json", manifest],
    ["server/renderer.js", Buffer.from(renderer)],
    ["package.json", Buffer.from('{"type":"commonjs"}')],
  ]);
  for (const [file, expected] of Object.entries(hashes)) {
    if (
      path.basename(file) !== file ||
      !file.endsWith(".js") ||
      file.includes("\\")
    )
      throw Error("Invalid chunk name");
    const data = fs.readFileSync(path.join(root, file));
    if (createHash("sha256").update(data).digest("hex") !== expected)
      throw Error("Corrupt producer chunk " + file);
    output.set("server/chunks/ssr/" + file, data);
  }
  const hash = createHash("sha256");
  for (const [file, data] of output)
    hash.update(JSON.stringify([file, data.length])).update(data);
  const version = hash.digest("hex");
  const dest = path.join(dir, version);
  if (fs.existsSync(dest)) {
    for (const [file, data] of output) {
      const current = path.join(dest, file);
      if (!fs.existsSync(current) || !fs.readFileSync(current).equals(data))
        throw Error("Damaged installed container " + name + " at " + file);
    }
  } else {
    const staging = path.join(dir, randomUUID());
    fs.mkdirSync(path.join(staging, "server/chunks/ssr"), { recursive: true });
    for (const [file, data] of output)
      fs.writeFileSync(path.join(staging, file), data);
    fs.renameSync(staging, dest);
  }
  const pointer = path.join(dir, randomUUID());
  fs.writeFileSync(pointer, version);
  fs.renameSync(pointer, path.join(dir, "current"));
  console.log(
    "Installed private federation container",
    name,
    version.slice(0, 12),
  );
}
if (require.main === module) {
  const [, , source, host] = process.argv;
  if (!source || !host)
    throw Error(
      "Usage: install-mf-server <producer .next directory> <host root>",
    );
  install(source, host);
}
