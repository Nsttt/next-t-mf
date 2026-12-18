const fs = require("node:fs");
const path = require("node:path");
const { createInstance } = require("@module-federation/runtime");
const { pathToFileURL } = require("node:url");

function container(root, kind, clients) {
  const { hashes, ids, name } = require(
    /* turbopackIgnore: true */ path.join(root, "server/mf.json"),
  );
  const runtime = require(
    /* turbopackIgnore: true */ path.join(
      root,
      "server/chunks/ssr/[turbopack]_runtime.js",
    ),
  )("server/mf.js");
  // Turbopack registers the first factory for an ID. Bind the host renderer
  // before registering any production factories, including in next dev.
  runtime.c("server/renderer.js");
  for (const file of Object.keys(hashes))
    if (file !== "[turbopack]_runtime.js")
      runtime.c("server/chunks/ssr/" + file);
  // Bind the remote's client reference to a real host Client Component before
  // any producer RSC consumes it. Only mutate this private Turbopack runtime.
  if (kind === "rsc")
    for (const [key, id] of Object.entries(ids)) {
      if (!key.startsWith("./")) continue;
      const ref = clients[name + key.slice(1)];
      if (!ref || ref.$$typeof !== Symbol.for("react.client.reference"))
        continue;
      const record = runtime.m(id);
      const orig = record.exports;
      if (orig.default?.$$typeof !== Symbol.for("react.client.reference"))
        throw Error("Invalid client reference " + key);
      record.namespaceObject = record.exports = { ...orig, default: ref };
    }
  const mod = runtime.m(ids[kind]).exports;
  if (mod.marker !== "__mf_" + kind + "_" + name)
    throw Error("Invalid private container for " + name);
  return mod;
}

function client(host, remotes, kind = "ssr", clients = {}) {
  const instances = new Map();
  return function load(id) {
    const [name] = id.split("/");
    const dir = path.join(process.cwd(), ".mf-server", name);
    let version;
    try {
      version = fs.readFileSync(path.join(dir, "current"), "utf8");
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      )
        throw error;
      throw Error(
        "Missing private container for " +
          name +
          ". Run install-mf-server before serving this route.",
      );
    }
    if (!/^[a-f0-9]{64}$/.test(version))
      throw Error("Invalid private container version");
    let state = instances.get(name);
    if (state?.version !== version) {
      const root = path.join(dir, version);
      const entry = pathToFileURL(path.join(root, kind + ".js")).href;
      const mf = createInstance({
        name: host + "_" + kind + "_" + name + "_" + version,
        remotes: [{ name, entry, type: "commonjs-module" }],
        shareStrategy: "loaded-first",
        plugins: [
          {
            name: "private-turbopack",
            async loadEntry() {
              return container(root, kind, clients);
            },
          },
        ],
      });
      const { css } = require(
        /* turbopackIgnore: true */ path.join(root, "server/mf.json"),
      );
      const styles =
        kind === "ssr"
          ? css.map(
              (file) =>
                new URL(
                  "/_next/" + file,
                  remotes.find((r) => r.name === name).entry,
                ).href,
            )
          : [];
      state = { version, mf, styles, cache: new Map() };
      instances.set(name, state);
    }
    if (!state.cache.has(id))
      state.cache.set(
        id,
        Object.assign(state.mf.loadRemote(id), { styles: state.styles }),
      );
    return state.cache.get(id);
  };
}
exports.client = client;
