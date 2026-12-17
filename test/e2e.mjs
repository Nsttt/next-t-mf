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

const root = path.resolve(import.meta.dirname, "..");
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
pnpm(root, "pack", "--pack-destination", tmp);
const tarball = (await readdir(tmp)).find((file) => file.endsWith(".tgz"));
assert(tarball);
for (const project of [host, producer]) {
  const example = path.join(root, "examples", path.basename(project));
  await cp(example, project, {
    recursive: true,
    filter: (f) =>
      !["node_modules", ".next", ".next-mf"].includes(path.basename(f)),
  });
  const file = path.join(project, "package.json");
  const pkg = JSON.parse(await readFile(file, "utf8"));
  pkg.dependencies["next-turbopack-federation"] = "file:../" + tarball;
  await writeFile(file, JSON.stringify(pkg));
  pnpm(project, "install", "--ignore-scripts");
  pnpm(project, "run", "build");
}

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
  await check("Trail mug");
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
  pnpm(producer, "run", "build");
  remote = await launch(producer, catalogPort);
  assert.notEqual(await (await fetch(entry)).text(), before);
  await check("Camp kettle");
  console.log(
    "PASS independent rebuild, unchanged running host, same browser context",
  );
  await page.goto("about:blank");
  await stop(storefront);
  storefront = await launch(host, shopPort, true);
  await check("Camp kettle");
  console.log("PASS Turbopack development host");
} finally {
  await browser?.close();
  await Promise.all([...running].map(stop));
}
