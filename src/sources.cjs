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
    `import { client } from 'next-turbopack-federation/transport'
export const load = client(${json(name)}, ${json(entries)})
`,
  );
  const clients = Object.entries(remotes).flatMap(([remote, spec]) =>
    (spec.ssrComponents || []).map((key) => remote + key.slice(1)),
  );
  write(
    "rsc-host.js",
    `import 'server-only'
${clients.map((id, i) => `import Ref${i} from ${json(id + "/ssr")}`).join("\n")}
import {client} from 'next-turbopack-federation/node'
export const load = client(${json(name)}, [], 'rsc', {${clients.map((id, i) => `[${json(id)}]:Ref${i}`).join(",")}})
`,
  );
  for (const [
    remote,
    { modules, serverModules = {}, serverActions = {}, ssrComponents = [] },
  ] of Object.entries(remotes)) {
    for (const [key, names] of Object.entries({
      ...serverModules,
      ...serverActions,
    })) {
      const id = remote + key.slice(1);
      const action = Object.hasOwn(serverActions, key);
      const code = names
        .map((exp, index) =>
          exp === "default"
            ? `export default async function Remote(props){const mod=await load(${json(id)});return createElement(mod.default, props)}`
            : `async function invoke${index}(...args){const mod=await load(${json(id)});return mod[${json(exp)}](...args)}
export {invoke${index} as ${exp}}`,
        )
        .join("\n");
      write(
        "rsc-" + createHash("sha256").update(id).digest("hex") + ".js",
        `${action ? "'use server'" : "import 'server-only'"}
${names.includes("default") ? "import {createElement} from 'react'" : ""}
import {load} from './rsc-host'
${code}
`,
        id,
      );
    }
    for (const [key, names] of Object.entries(modules)) {
      const id = remote + key.slice(1);
      if (ssrComponents.includes(key)) {
        write(
          "component-" + createHash("sha256").update(id).digest("hex") + ".js",
          `'use client'
import React from 'react'
import {preinit} from 'react-dom'
import {load} from './host'
export default function RemoteComponent(props) {
  const pending=load(${json(id)})
  if(typeof window==='undefined') for(const href of pending.styles) preinit(href,{as:'style'})
  const mod=React.use(pending)
  return React.createElement(mod.default,props)
}
`,
          id + "/ssr",
        );
      }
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
