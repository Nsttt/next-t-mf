const { createHash } = require("node:crypto");
const json = JSON.stringify;

function hostSources(write, name, remotes) {
  const entries = Object.entries(remotes).map(([name, { entry }]) => ({
    name,
    entry,
    entryGlobalName: name,
    type: "var",
  }));
  write(
    "host.js",
    `import { client } from 'next-turbopack-federation/client'
export const load = client(${json(name)}, ${json(entries)})
`,
  );
  for (const [remote, { modules }] of Object.entries(remotes)) {
    for (const [key, names] of Object.entries(modules)) {
      const id = remote + key.slice(1);
      const bindings = names
        .map(
          (exp, index) => `const value${index} = mod[${json(exp)}]
export { value${index} as ${exp} }`,
        )
        .join("\n");
      write(
        "proxy-" + createHash("sha256").update(id).digest("hex") + ".js",
        `import {load} from './host'
const mod = await load(${json(id)})
for (const key of ${json(names)}) {
  if (!(key in mod)) throw Error(${json(id + " has no export ")} + key)
}
${bindings}
`,
        id,
      );
    }
  }
}

function producerSources(write, name, exposes, building) {
  // Turbopack creates a second entry graph for this reference. Never launch a worker.
  write(
    building ? "entry.js" : "dev.js",
    building
      ? `if (globalThis[${json("__mf_build_only_" + name)}]) new Worker(new URL('./container.js',import.meta.url))\n`
      : "export {}\n",
    "next-turbopack-federation/entry",
  );
  if (!building) return;
  const scopeKey = json("__mf_shared_" + name);
  for (const pkg of ["react", "react-dom"]) {
    write(
      pkg + ".cjs",
      `module.exports = globalThis[${scopeKey}]?.[${json(pkg)}] ?? require('next/dist/compiled/${pkg}/index.js')\n`,
      "next/dist/compiled/" + pkg,
    );
  }
  const modules = Object.entries(exposes).map(
    ([key, file]) =>
      `[${json(key)}]: () => import(${json("../" + file.slice(2))})`,
  );
  write(
    "container.js",
    `const modules = {${modules.join(",\n")}}
let current, ready
globalThis[${json("__mf_container_" + name)}] = {
  init(scope) {
    if (current && current !== scope) throw Error('Cannot replace share scope for ${name}')
    if (ready) return ready
    current = scope
    ready = (async () => {
      const shared = {}
      for (const key of ['react','react-dom']) {
        const provider = Object.values(scope[key] || {}).find(item => item.loaded)
        if (!provider) throw Error('${name} needs a loaded host provider for '+key)
        shared[key] = (await provider.get())()
      }
      globalThis[${scopeKey}] = shared
    })()
    return ready
  },
  async get(id) {
    if (!Object.hasOwn(modules,id)) throw Error('Unknown expose ${name} '+id)
    if (!ready) throw Error('Initialize ${name} before get')
    await ready
    const mod = await modules[id]()
    return () => mod
  }
}
`,
  );
}
module.exports = { hostSources, producerSources };
