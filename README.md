# next-turbopack-federation

An experimental standalone Module Federation plugin for the Next.js App Router. The host and the producer both run stock Next.js 16.6.0-canary.24 with Turbopack. The browser loads remote modules through `@module-federation/runtime`.

## Run the two apps

Use Node 24.4+ and pnpm 10.28.0 in this repository.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

Open the [storefront](http://127.0.0.1:4200) and click **Add to bag**. The [catalog](http://127.0.0.1:4201) supplies the product, its CSS module and a separate price formatter. The storefront keeps the bag total in local state. The first click should show $24.00 and the second $48.00.

Open [store pickup](http://127.0.0.1:4200/products/mug) for SSR, streaming and hydration. Toggle **Pickup hours** and reserve two mugs. The stock count should fall from seven to five and the [stock endpoint](http://127.0.0.1:4200/api/stock/mug) should agree in the same browser.

The demo builds the catalog, installs its private server artifact, starts the catalog, then serves the storefront with Turbopack development mode. Host edits refresh normally. To change the remote, restart the demo or follow the private deployment steps below. For two production servers, run `pnpm run build:examples` and then the following commands in separate terminals.

```sh
pnpm --filter catalog start -H 127.0.0.1 -p 4201
pnpm --filter storefront start -H 127.0.0.1 -p 4200
```

## Use the plugin in your own apps

Run `pnpm pack` in the plugin repository. Install the resulting tarball in each app with `pnpm add /absolute/path/to/next-turbopack-federation-0.1.0-alpha.1.tgz`. Use the pinned Next.js canary and matching React and React DOM releases in both apps. The examples use React 19.3.1. Ignore `.next-mf/` in Git. The plugin generates modules there during configuration.

### Producer

In `next.config.js`, provide an absolute public origin for the producer assets. The browser needs it to load lazy chunks from the producer. Keep this origin accessible to the host's users.

```js
const { withFederation } = require("next-turbopack-federation");

module.exports = withFederation(
  {
    name: "catalog",
    dir: __dirname,
    exposes: { "./Product": "./app/product.jsx" },
  },
  { assetPrefix: "http://127.0.0.1:4201" },
);
```

Add one side-effect import to the producer's `instrumentation-client.js`, or to the existing instrumentation file under `src/`.

```js
import "next-turbopack-federation/entry";
```

Run `pnpm exec next build --turbopack` and `pnpm exec next start -p 4201`. The entry is available at `/_next/static/remoteEntry.js`. Next warns about a custom cache header because this one unversioned script uses `no-store`. Preserve that header on your CDN and retain old hashed chunks during rollouts.

### Host

Declare the exact public exports that your application imports. This lets Turbopack resolve the import even when the producer is offline at build time. The remote key must equal the producer name.

```js
const { withFederation } = require("next-turbopack-federation");

module.exports = withFederation({
  name: "storefront",
  dir: __dirname,
  remotes: {
    catalog: {
      entry: "http://127.0.0.1:4201/_next/static/remoteEntry.js",
      modules: { "./Product": ["default"] },
    },
  },
});
```

Load the module in a Client Component. For named exports include each name in the list and read it from the result of `await import('catalog/Product')` in browser code.

```jsx
"use client";
import dynamic from "next/dynamic";

const Product = dynamic(() => import("catalog/Product"), { ssr: false });

export default function Shop() {
  return <Product />;
}
```

Only load producers you trust. Their JavaScript runs with the host page's privileges. Use unique names that do not collide with browser globals. TypeScript users should declare the remote module names and their public types in the host.

## Opt into Node SSR and Server Components

See the [catalog config](examples/catalog/next.config.js) and [storefront config](examples/storefront/next.config.js) for the full setup. The plugin uses Next's Adapter API for the server build. The producer needs the adapter slot and a regular App Router page. The host can run in development or production.

1. Keep the client configuration above. Add `serverExposes` to the producer's federation options. The example uses `{ './Stock': './app/stock.jsx', './reserve': './app/reserve.js' }`. Use an empty object for SSR only. Keep private code out of `exposes`. Use `import 'server-only'` in server source files. Include exact extensions on browser exposes so the adapter can match nested client references.
2. Import `ServerEntry` from `next-turbopack-federation/server-entry` in a producer Server Component page and render `<ServerEntry />` once, as shown in [the example](examples/catalog/app/page.jsx). It emits no UI. This makes Turbopack trace the server registries together with the page.
3. Set the following options alongside `entry` and `modules` on the host's `remotes.catalog`.

```js
{
  ssrComponents: ["./Product", "./Pickup"],
  serverModules: { "./Stock": ["default", "inventory"] },
  serverActions: { "./reserve": ["reserve"] }
}
```

Both `Product` and `Pickup` also need a default export in `modules` and an entry in the producer's `exposes`. In the host, `import Product from 'catalog/Product/ssr'` gives you a Client Component that renders on the server and hydrates in the browser. The normal `catalog/Product` alias remains available for dynamic module imports.

`import Stock from 'catalog/Stock'` gives a Server Component. In the example it reads request headers and cookies, awaits inventory inside Suspense, and imports the producer's own interactive `Pickup`. The adapter maps that default client reference to the host's generated Client Component. Named functions such as `inventory` can also be called from a [Route Handler](examples/storefront/app/api/stock/[sku]/route.js).

For `serverActions`, Next registers the generated `'use server'` function in the host. A browser submits to the host, which calls the named async implementation from the private container. The implementation uses the host's cookies and cache. Declare only functions intended to be callable from the browser. Authenticate and authorize each mutation and validate its inputs. The example simulates reservations with a per-browser cookie.

### Deploy the matching private artifact

Build the producer with `pnpm exec next build --turbopack`. On the host, install its server output using the CLI from this package.

```sh
pnpm exec install-mf-server /path/to/catalog/.next /path/to/storefront
```

Run Next from the host application directory. For request-time pages the host can build without the server artifact. The example calls `connection()` before rendering those modules. If a route executes federated code during prerender, install the artifact before building the host.

**Only install trusted artifacts.** Server code runs with the host's privileges, environment, filesystem and request context. Deliver `server/mf.json` and the files it lists under `server/chunks/ssr/` privately. Keep `.mf-server/` out of Git and public storage. Hash checks detect corrupt copies. Authenticating the artifact is the deployer's responsibility.

The installer verifies the Next.js version and chunk hashes, then activates an immutable directory under `.mf-server/<name>/` by renaming a pointer file. Each server load reads that pointer. Rebuild the catalog, deploy its public assets and run the installer again to update the server without rebuilding the host. In this workspace use `pnpm --filter catalog build` and `pnpm run install:catalog`, then restart the catalog. Keep public assets and private artifacts coordinated. The two switches are separate, so a request in the middle of a rollout can observe different versions. Old directories and runtime module caches persist. Plan to retire them after draining old requests.

### Implementation and limits

The approach follows [Upwind's use of the Next.js adapter](https://github.com/arkorlab/upwind/blob/9080f3d12617dedea60f698f4de3fd864084de68/packages/adapter/src/index.ts). After compilation, the [adapter](src/adapter.cjs) reads the files traced for a page with both registries. It identifies the Turbopack factories for the server container, client references and external page renderer. The host registers its renderer first in a private runtime, then supplies the matching client references before executing the remote Server Component. The Federation runtime's `loadEntry` hook loads the local container. The host owns the Flight stream, routing and action IDs.

This is experimental and tied to the pinned canary's production module format. The supported example uses Node, the default React channel, JS chunks and CSS modules. The adapter handles default Client Component references explicitly declared in `ssrComponents`. Custom assets, external server dependencies, fonts, arbitrary nested client references, ISR, PPR, middleware and Edge deployments have not been verified. Apps using additional server packages must supply them on the host. This setup cannot be combined directly with a second producer adapter.

The examples exercise the patterns in Next's [dynamic imports](https://github.com/vercel/next.js/tree/v16.6.0-canary.24/examples/with-dynamic-import) and [forms](https://github.com/vercel/next.js/tree/v16.6.0-canary.24/examples/next-forms) examples. They use local data and do not require a database.

## Browser implementation

The host maps each import to a generated module via `turbopack.resolveAlias`. One runtime instance supplies the renderer's React and React DOM singletons. The producer uses a separate chunk global and a dormant worker reference to make Turbopack compile an independent graph. No worker runs in the browser. The production compiler hook identifies that graph by its container marker and emits a small script with `init` and `get`. Loading the script registers the container. Initialization takes shared libraries from the host before importing the exposed module.

The worker file format and Next's vendored React aliases are private implementation details. The plugin pins the tested canary and fails the build if it cannot identify one producer graph. Re-run the packed test before changing Next versions. See [the upstream stack](https://github.com/vercel/next.js/stack/97631) for the native compiler work.

It supports a production producer, a development or production host, and one shared React and React DOM pair. There is no producer dev endpoint, cross-app hot reload, Edge execution, general shared-version negotiation, custom base path, generated remote types or manifest support. Refresh the browser to pick up a redeployed remote.

## Checks

```sh
pnpm test
pnpm run build:examples
pnpm test:e2e
```

The end-to-end test needs local Google Chrome. It packs the plugin, installs the tarball separately in two temporary apps, builds the host before the producer, and checks both over HTTP with Playwright. It verifies hook and portal identity, CSS, two simultaneous imports, the standalone producer, a producer-only rebuild while the host stays running, and a development host. Set `CHROME_CHANNEL` to another installed Playwright browser channel if needed.

The same test checks raw HTML and Flight responses, a styled first paint with browser JavaScript disabled, streamed inventory, hydrated nested components, navigation without a page reload, form validation, cookies, path revalidation and the stock Route Handler. It changes the product and action implementation during the rebuild and verifies that a corrupt artifact cannot replace the active version.
