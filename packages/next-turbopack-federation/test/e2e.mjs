import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  cp,
  mkdtempDisposable,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const plugin = path.resolve(import.meta.dirname, "..");
const apps = path.resolve(plugin, "../../apps");
await using fixtures = await mkdtempDisposable(
  path.join(tmpdir(), "next-mf-check-"),
);
const tmp = fixtures.path;
console.log("Packed app fixtures:", tmp);
const producer = path.join(tmp, "catalog");
const host = path.join(tmp, "storefront");
const ip = "127.0.0.1";
async function port() {
  const server = createServer().listen(0, ip);
  await once(server, "listening");
  const value = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return value;
}
const catalogPort = await port();
const shopPort = await port();
const catalog = `http://${ip}:${catalogPort}`;
const shop = `http://${ip}:${shopPort}`;
const env = {
  ...process.env,
  CATALOG_ORIGIN: catalog,
  NEXT_TELEMETRY_DISABLED: "1",
};
const pnpm = (cwd, ...args) =>
  execFileSync("pnpm", args, { cwd, env, stdio: "inherit" });
pnpm(plugin, "pack", "--pack-destination", tmp);
const tarball = (await readdir(tmp)).find((file) => file.endsWith(".tgz"));
assert(tarball);
for (const project of [host, producer]) {
  const example = path.join(apps, path.basename(project));
  await cp(example, project, {
    recursive: true,
    filter: (f) =>
      !["node_modules", ".next", ".next-mf", ".mf-server", ".turbo"].includes(
        path.basename(f),
      ),
  });
  const file = path.join(project, "package.json");
  const pkg = JSON.parse(await readFile(file, "utf8"));
  pkg.dependencies["next-turbopack-federation"] = "file:../" + tarball;
  await writeFile(file, JSON.stringify(pkg));
  pnpm(project, "install", "--ignore-scripts");
  pnpm(project, "run", "build");
}

function install() {
  pnpm(host, "exec", "install-mf-server", path.join(producer, ".next"), host);
}
install();
// Server modules must never be embedded in the public build.
for (const cwd of [producer, host]) {
  const root = path.join(cwd, ".next/static");
  for (const file of await readdir(root, { recursive: true })) {
    if (!file.endsWith(".js")) continue;
    const source = await readFile(path.join(root, file), "utf8");
    assert.doesNotMatch(
      source,
      /CATALOG_STOCK|Unavailable quantity|__mf_rsc_catalog/,
      file,
    );
  }
}
console.log("PASS private server modules absent from public JS");
const running = new Set();
async function launch(cwd, port, dev = false) {
  const proc = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      ...(dev ? ["dev", "--turbopack"] : ["start"]),
      "-H",
      ip,
      "-p",
      String(port),
    ],
    {
      cwd,
      env: dev ? env : { ...env, NEXT_MANUAL_SIG_HANDLE: "1" },
      stdio: "inherit",
    },
  );
  running.add(proc);
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw Error("App exited " + proc.exitCode);
    const response = await fetch(`http://${ip}:${port}/`, {
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (response) {
      assert.equal(response.status, 200);
      if (cwd === host) {
        const html = await response.text();
        assert.match(html, /Field Supply/);
        assert.doesNotMatch(html, /Trail mug|Camp kettle/);
      }
      return proc;
    }
    await delay(150);
  }
  throw Error("Timeout starting " + cwd);
}
async function stop(proc) {
  if (proc.exitCode === null && proc.signalCode === null) {
    const exit = once(proc, "exit");
    proc.kill();
    const timeout = setTimeout(() => proc.kill("SIGKILL"), 5000);
    try {
      await exit;
    } finally {
      clearTimeout(timeout);
    }
  }
  running.delete(proc);
}

let browser;
try {
  let storefront = await launch(host, shopPort);
  let remote = await launch(producer, catalogPort);
  const entry = catalog + "/_next/static/remoteEntry.js";
  const response = await fetch(entry);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") || "", /no-store/);
  const before = await response.text();
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
    headless: true,
  });
  const page = await browser.newPage();
  const errors = [];
  let requests = [];
  page.on("pageerror", (err) => {
    errors.push(err.message);
    console.error(err);
  });
  page.on("response", (r) => {
    if (r.url().startsWith(catalog)) requests.push(r.url());
    if (r.status() >= 400) errors.push(r.status() + " " + r.url());
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 500));
  });
  page.setDefaultTimeout(10000);
  async function check(product) {
    requests = [];
    await page.goto(shop);
    await page.getByRole("heading", { name: product }).waitFor();
    const button = page.getByRole("button", { name: "Add to bag (0)" });
    assert.equal(
      await button.evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgb(23, 63, 52)",
    );
    await button.click();
    await page.getByText("$24.00", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Add to bag (1)" }).click();
    await page.getByText("$48.00", { exact: true }).waitFor();
    assert.equal(requests.filter((url) => url === entry).length, 1);
    assert(requests.some((url) => url.endsWith(".css")));
    assert(
      requests.some(
        (url) => url.includes("/static/chunks/") && url.endsWith(".js"),
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      product,
      "with cross-origin JS, CSS, two exposes and shared React/ReactDOM",
    );
  }
  async function checkServer(product, confirmation) {
    const url = shop + "/products/mug";
    const api = await fetch(shop + "/api/stock/mug", {
      headers: { "x-store": "Oslo" },
    });
    assert.equal(api.status, 200);
    assert.deepEqual(await api.json(), {
      sku: "mug",
      store: "Oslo",
      available: 7,
    });
    const response = await fetch(url, { headers: { "x-store": "Lisbon" } });
    assert.equal(response.status, 200);
    let html = "",
      early = false;
    for await (const part of response.body) {
      html += Buffer.from(part).toString();
      if (html.includes("Checking inventory") && !html.includes("Lisbon"))
        early = true;
    }
    assert(early, "inventory must stream after the fallback");
    assert(
      html.includes("<h2>" + product + "</h2>"),
      "missing remote product HTML",
    );
    assert(html.includes("<h2>Lisbon"), "missing server inventory");
    assert(
      html.includes(">Pickup hours</button>"),
      "nested Client Component missing in initial HTML",
    );
    assert(
      html.includes(
        'rel="stylesheet" href="' + catalog + "/_next/static/chunks/",
      ),
      "missing remote CSS on first paint",
    );
    assert(!html.includes("data-dgst="), "React abandoned SSR");
    const flight = await fetch(url, {
      headers: { RSC: "1", "x-store": "Tokyo" },
    });
    assert(flight.headers.get("content-type").includes("text/x-component"));
    const wire = await flight.text();
    assert(
      wire.includes("Tokyo") && !wire.includes("Lisbon"),
      "RSC request data leaked",
    );
    console.log("PASS HTML, Suspense streaming and Flight");
    const ssrPage = await browser.newPage();
    ssrPage.setDefaultTimeout(7500);
    ssrPage.on("pageerror", (err) => {
      errors.push(err.message);
      console.error(err);
    });
    ssrPage.on("console", (m) => {
      if (m.type() === "error") {
        errors.push(m.text());
        console.error(m.text().slice(0, 500));
      }
    });
    await ssrPage.goto(url);
    await ssrPage.getByRole("heading", { name: product }).waitFor();
    await ssrPage.getByRole("button", { name: "Add to bag (0)" }).click();
    await ssrPage.getByText("In bag: 1").waitFor();
    await ssrPage.getByText("Pickup hours").click();
    await ssrPage.getByText("Madrid · 9 to 5").waitFor();
    await ssrPage.getByRole("button", { name: "Reserve" }).click();
    await ssrPage.getByText(confirmation).waitFor();
    await ssrPage.getByText("5 available").waitFor();
    const stock = await ssrPage.request.get(shop + "/api/stock/mug");
    assert.deepEqual(await stock.json(), {
      sku: "mug",
      store: "Madrid",
      available: 5,
    });
    await ssrPage.getByLabel("Quantity").fill("20");
    await ssrPage.getByRole("button", { name: "Reserve" }).click();
    await ssrPage.getByText("Unavailable quantity").waitFor();
    assert.deepEqual(
      await (await ssrPage.request.get(shop + "/api/stock/mug")).json(),
      { sku: "mug", store: "Madrid", available: 5 },
    );
    await ssrPage.close();
    await page.evaluate(() => (window.stillHere = true));
    await page.getByText("Check pickup").click();
    await page.getByRole("heading", { name: "Madrid stock for mug" }).waitFor();
    assert.equal(await page.evaluate(() => window.stillHere), true);
    assert.deepEqual(errors, []);
    console.log("PASS SSR hydration, Server Action and soft navigation");
  }
  await check("Trail mug");
  await checkServer("Trail mug", "Reserved 2 mugs");
  await Promise.all(
    Array.from({ length: 6 }, async (_, i) => {
      const headers = { "x-store": "outlet-" + i, cookie: "reserved=" + i };
      const res = await fetch(shop + "/products/mug-" + i, { headers });
      const html = (await res.text()).replaceAll("<!-- -->", "");
      assert(
        html.includes("<h2>outlet-" + i + " stock for mug-" + i + "</h2>"),
      );
      assert(html.includes("<p>" + (7 - i) + " available</p>"));
    }),
  );
  console.log("PASS concurrent requests keep independent headers and cookies");
  const noJs = await browser.newPage({ javaScriptEnabled: false });
  await noJs.goto(shop + "/products/mug");
  const productButton = noJs.getByRole("button", { name: "Add to bag (0)" });
  await productButton.waitFor({ timeout: 5000 });
  assert.equal(
    await productButton.evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(23, 63, 52)",
  );
  await noJs.close();
  console.log("PASS styled SSR before browser JavaScript");
  await page.goto(catalog);
  await page.getByRole("button", { name: "Add to bag (0)" }).click();
  await page.getByRole("button", { name: "Add to bag (1)" }).waitFor();
  console.log("PASS standalone catalog");
  await page.goto("about:blank");
  await stop(remote);
  const product = path.join(producer, "app/product.jsx");
  await writeFile(
    product,
    (await readFile(product, "utf8")).replace("Trail mug", "Camp kettle"),
  );
  const action = path.join(producer, "app/reserve.js");
  await writeFile(
    action,
    (await readFile(action, "utf8")).replace("Reserved ", "Confirmed "),
  );
  pnpm(producer, "run", "build");
  const pointer = path.join(host, ".mf-server/catalog/current");
  const active = await readFile(pointer, "utf8");
  const runtime = path.join(
    producer,
    ".next/server/chunks/ssr/[turbopack]_runtime.js",
  );
  const original = await readFile(runtime);
  await writeFile(runtime, "damaged");
  function rejectUpdate(reason) {
    assert.throws(
      () =>
        execFileSync(
          "pnpm",
          ["exec", "install-mf-server", path.join(producer, ".next"), host],
          { cwd: host, env, stdio: "pipe" },
        ),
      reason,
    );
  }
  rejectUpdate(/Corrupt producer chunk/);
  assert.equal(await readFile(pointer, "utf8"), active);
  await writeFile(runtime, original);
  install();
  const updated = await readFile(pointer, "utf8");
  assert.notEqual(updated, active);
  const renderer = path.join(
    path.dirname(pointer),
    updated,
    "server/renderer.js",
  );
  const binding = await readFile(renderer);
  // Re-activating a previously installed artifact must verify its layout too.
  await writeFile(pointer, active);
  await writeFile(renderer, "damaged");
  rejectUpdate(/Damaged installed container/);
  assert.equal(await readFile(pointer, "utf8"), active);
  await writeFile(renderer, binding);
  install();
  assert.equal(await readFile(pointer, "utf8"), updated);
  console.log("PASS corrupt update rejected, previous server version retained");
  remote = await launch(producer, catalogPort);
  assert.notEqual(await (await fetch(entry)).text(), before);
  await check("Camp kettle");
  await checkServer("Camp kettle", "Confirmed 2 mugs");
  console.log(
    "PASS independent rebuild, unchanged running host, same browser context",
  );
  await page.goto("about:blank");
  await stop(storefront);
  storefront = await launch(host, shopPort, true);
  await check("Camp kettle");
  await checkServer("Camp kettle", "Confirmed 2 mugs");
  console.log("PASS Turbopack development host");
} finally {
  await browser?.close();
  await Promise.all([...running].map(stop));
}
