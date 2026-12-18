const fs = require("node:fs/promises");
const path = require("node:path");

// This is the canary-specific boundary. Verify the container marker rather than
// assuming the first worker belongs to federation.
async function findGraph(distDir, name) {
  const root = path.join(distDir, "static/chunks");
  const files = (await fs.readdir(root, { recursive: true })).filter((f) =>
    f.endsWith(".js"),
  );
  const candidates = [];
  const containers = new Set();
  for (const file of files) {
    const source = await fs.readFile(path.join(root, file), "utf8");
    if (source.includes("__mf_container_" + name))
      containers.add("static/chunks/" + file.split(path.sep).join("/"));
    for (const match of source.matchAll(
      /"static\/chunks\/turbopack-worker-[^"]+\.js"\s*,\s*(\[[^\]]+\])/g,
    )) {
      candidates.push(JSON.parse(match[1]));
    }
  }
  const matches = candidates.filter((files) =>
    files.some((f) => containers.has(f)),
  );
  if (
    matches.length !== 1 ||
    matches[0].some(
      (f) =>
        typeof f !== "string" ||
        !/^static\/chunks\/[\w./-]+\.js$/.test(f) ||
        f.includes(".."),
    )
  ) {
    throw Error(
      `Expected one Turbopack graph for ${name}. Import 'next-turbopack-federation/entry' in instrumentation-client.js and check the pinned Next.js canary.`,
    );
  }
  await Promise.all(
    matches[0].map((file) => fs.access(path.join(distDir, file))),
  );
  return matches[0];
}

function bootstrap(name, files) {
  const entry = document.currentScript;
  if (!entry || !("src" in entry))
    throw Error("Load the remote entry as a script");
  const { src, nonce } = entry;
  const base = new URL("/_next/", src);
  let ready;
  function load() {
    return (ready ??= Promise.all(
      files.map(
        (file) =>
          new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = new URL(file, base).href;
            if (nonce) script.nonce = nonce;
            script.onload = resolve;
            script.onerror = () =>
              reject(Error("Could not load " + script.src));
            document.head.appendChild(script);
          }),
      ),
    ).then(() => {
      const container = globalThis["__mf_container_" + name];
      if (!container) throw Error("Container did not register: " + name);
      return container;
    }));
  }
  globalThis[name] = {
    init: async (...args) => (await load()).init(...args),
    get: async (...args) => (await load()).get(...args),
  };
}

async function emitContainer(distDir, name, serverConfig) {
  const files = await findGraph(distDir, name);
  if (serverConfig) {
    const css = new Set();
    for (const file of files) {
      const code = await fs.readFile(path.join(distDir, file), "utf8");
      for (const match of code.matchAll(/"(static\/chunks\/[\w-]+\.css)"/g))
        css.add(match[1]);
    }
    await fs.writeFile(
      path.join(distDir, "server/mf-config.json"),
      JSON.stringify({ name, exposes: serverConfig, css: [...css] }),
    );
  }
  const source = `(${bootstrap.toString()})(${JSON.stringify(name)},${JSON.stringify(files)});\n`;
  await fs.writeFile(path.join(distDir, "static", "remoteEntry.js"), source);
}
module.exports = { emitContainer, findGraph };
