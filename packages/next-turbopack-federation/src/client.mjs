import { createInstance } from "@module-federation/runtime";
import React from "react";
import ReactDOM from "react-dom";

function singleton(lib) {
  return {
    version: lib.version,
    lib: () => lib,
    loaded: true,
    shareConfig: {
      singleton: true,
      eager: true,
      requiredVersion: /** @type {const} */ (false),
    },
  };
}

export function client(name, remotes) {
  if (typeof window === "undefined")
    throw new Error(
      "Federation requires browser execution. Use next/dynamic with ssr: false in a Client Component.",
    );
  const mf = createInstance({
    name,
    remotes,
    shareStrategy: "loaded-first",
    shared: { react: singleton(React), "react-dom": singleton(ReactDOM) },
  });
  const promises = new Map();
  return function load(id) {
    if (!promises.has(id)) promises.set(id, fetchModule(id));
    return promises.get(id);
  };
  async function fetchModule(id) {
    const mod = await mf.loadRemote(id);
    if (mod == null) throw new Error("Missing federated module " + id);
    return mod;
  }
}
