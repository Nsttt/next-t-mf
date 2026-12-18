import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { withFederation } from "../dist/index.cjs";
import { findGraph } from "../dist/emit.cjs";

const build = "phase-production-build";
const dir = await mkdtemp(path.join(tmpdir(), "next-mf-unit-"));
const options = {
  dir,
  name: "catalog",
  exposes: { "./Product": "./app/product.js" },
};
const config = { assetPrefix: "https://catalog.example.org" };
const remote = {
  entry: "https://catalog.example.org/_next/static/remoteEntry.js",
  modules: { "./Product": ["default", "price"] },
};
const storefront = { dir, name: "storefront", remotes: { catalog: remote } };

test("configuration rejects invalid paths, origins, keys and duplicate names", () => {
  assert.throws(() => withFederation(options), /assetPrefix/);
  assert.throws(
    () => withFederation(options, { assetPrefix: "https://example.org/shop" }),
    /origin-only/,
  );
  assert.throws(
    () =>
      withFederation(
        { ...options, exposes: { "./Product": "./../secret" } },
        config,
      ),
    /project-relative/,
  );
  assert.throws(
    () => withFederation({ ...options, name: "window" }, config),
    /browser global/,
  );
  assert.throws(
    () => withFederation({ ...storefront, name: "catalog" }),
    /must differ/,
  );
  assert.throws(
    () =>
      withFederation({
        ...storefront,
        remotes: { bad: { ...remote, entry: "file:///etc" } },
      }),
    /HTTP/,
  );
  assert.throws(
    () =>
      withFederation({
        ...storefront,
        remotes: { bad: { ...remote, modules: { "../x": ["x"] } } },
      }),
    /Invalid module/,
  );
  assert.throws(
    () =>
      withFederation({
        ...storefront,
        remotes: { bad: { ...remote, modules: { "./x": ["x", "x"] } } },
      }),
    /unique export/,
  );
});

test("host aliases are explicit and preserve unrelated config", () => {
  const existing = {
    turbopack: { resolveAlias: { util: "./util.js" } },
    poweredByHeader: false,
  };
  const configure = withFederation(storefront, existing);
  const host = configure(build);
  assert.equal(host.poweredByHeader, false);
  assert.equal(host.turbopack.resolveAlias.util, "./util.js");
  assert.match(host.turbopack.resolveAlias["catalog/Product"], /proxy-/);
  assert.equal(host.compiler, undefined);
  assert.equal(configure("phase-production-server"), existing);
  assert.deepEqual(existing.turbopack.resolveAlias, { util: "./util.js" });
  assert.throws(
    () =>
      withFederation(storefront, {
        turbopack: { resolveAlias: { "catalog/Product": "./file" } },
      })(build),
    /Conflicting/,
  );
});

test("producer preserves hooks, skips unrelated workers and emits a revalidatable entry", async () => {
  const distDir = path.join(dir, "build");
  const chunks = path.join(distDir, "static/chunks");
  await mkdir(chunks, { recursive: true });
  const first = { source: "/path", headers: [{ key: "test", value: "abc" }] };
  const producer = withFederation(options, {
    ...config,
    headers: async () => [first],
    compiler: {
      runAfterProductionCompile: async () => {
        await writeFile(
          path.join(chunks, "entry.js"),
          "globalThis.__mf_container_catalog={}",
        );
      },
    },
  })(build);
  assert.equal(producer.turbopack.chunkLoadingGlobal, "MF_catalog");
  const headers = await producer.headers();
  assert.deepEqual(headers[0], first);
  assert.equal(headers[1].headers[0].value, "no-store");
  const worker = (f) =>
    `worker("static/chunks/turbopack-worker-01.js",["static/chunks/${f}.js"])`;
  await writeFile(
    path.join(chunks, "main.js"),
    worker("other") + ";" + worker("entry"),
  );
  await assert.rejects(findGraph(distDir, "catalog"), /Expected one/);
  await producer.compiler.runAfterProductionCompile({
    distDir,
    projectDir: dir,
  });
  const entry = await readFile(
    path.join(distDir, "static/remoteEntry.js"),
    "utf8",
  );
  assert.match(entry, /static\/chunks\/entry\.js/);
  assert.doesNotMatch(entry, /other\.js/);
  await writeFile(path.join(chunks, "duplicate.js"), worker("entry"));
  await assert.rejects(findGraph(distDir, "catalog"), /Expected one/);
});

test("private modules and Server Actions require explicit, disjoint declarations", () => {
  const producer = {
    ...options,
    serverExposes: { "./Stock": "./app/stock.jsx" },
  };
  assert.throws(
    () => withFederation(producer, { ...config, adapterPath: "./existing" }),
    /adapter slot/,
  );
  assert.throws(
    () =>
      withFederation(
        { ...producer, serverExposes: { "./Product": "./secret.js" } },
        config,
      ),
    /Duplicate server/,
  );
  assert.throws(
    () =>
      withFederation(
        { ...producer, serverExposes: { "./Stock": "./../secret.js" } },
        config,
      ),
    /project-relative/,
  );
  const setup = (overrides) =>
    withFederation({
      ...storefront,
      remotes: { catalog: { ...remote, ...overrides } },
    });
  assert.throws(
    () => setup({ serverModules: { "./Product": ["default"] } }),
    /Duplicate remote/,
  );
  assert.throws(
    () => setup({ serverActions: { "./submit": ["default"] } }),
    /unique export/,
  );
  assert.throws(
    () => setup({ serverActions: { "./submit": ["write()"] } }),
    /unique export/,
  );
  assert.throws(
    () => setup({ ssrComponents: ["./Missing"] }),
    /SSR components/,
  );
  const federation = setup({
    serverModules: { "./Stock": ["default"] },
    ssrComponents: ["./Product"],
    serverActions: { "./submit": ["reserve"] },
  })(build);
  for (const request of [
    "catalog/Stock",
    "catalog/submit",
    "catalog/Product/ssr",
  ])
    assert.ok(federation.turbopack.resolveAlias[request]);
});
