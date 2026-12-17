const json = JSON.stringify;

function registry(name, kind, exposes) {
  const modules = Object.entries(exposes).map(
    ([key, file]) =>
      `[${json(key)}]: () => import(${json("../" + file.slice(2))})`,
  );
  return `const modules = {${modules.join(",\n")}}
module.exports = {
  marker: ${json("__mf_" + kind + "_" + name)},
  init() {},
  async get(key) {
    if (!Object.hasOwn(modules,key)) throw Error('Unknown ${kind} expose '+key)
    const mod = await modules[key]()
    return () => mod
  }
}
`;
}

function serverSources(write, name, exposes, serverExposes) {
  write("ssr.cjs", registry(name, "ssr", exposes));
  write("rsc.cjs", registry(name, "rsc", serverExposes));
  write(
    "ssr-entry.js",
    `'use client'
if (typeof window === 'undefined') require('./ssr.cjs')
export default function SsrEntry() { return null }
`,
  );
  write(
    "server.js",
    `import 'server-only'
if (!require('./rsc.cjs').marker) throw Error('Missing RSC entry')
export {default} from './ssr-entry'
`,
    "next-turbopack-federation/server-entry",
  );
}

module.exports = { serverSources };
