# next-turbopack-federation

An experimental standalone Module Federation plugin for the Next.js App Router. The host and the producer both run stock Next.js 16.6.0-canary.24 with Turbopack. The browser loads remote modules through `@module-federation/runtime`.

## Run the two apps

Use Node 24.4+ and pnpm 10.28.0 in this repository.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

Open the [storefront](http://127.0.0.1:4200) and click **Add to bag**. The [catalog](http://127.0.0.1:4201) supplies the product, its CSS module and a separate price formatter. The storefront keeps the bag total in local state. The first click should show $24.00 and the second $48.00.

The demo builds and starts the catalog, then serves the storefront with Turbopack development mode. Host edits refresh normally. To change the remote, restart the demo or run each app separately and rebuild just the catalog. For two production servers, run `pnpm run build:examples` and then the following commands in separate terminals.

```sh
pnpm --filter catalog start -H 127.0.0.1 -p 4201
pnpm --filter storefront start -H 127.0.0.1 -p 4200
```

## Use the plugin in your own apps

Run `pnpm pack` in the plugin repository. Install the resulting tarball in each app with `pnpm add /absolute/path/to/next-turbopack-federation-0.1.0-alpha.0.tgz`. Use the pinned Next.js canary and matching React and React DOM releases in both apps. The examples use React 19.3.1. Ignore `.next-mf/` in Git. The plugin generates modules there during configuration.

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

## How this works and where it can break

The host maps each import to a generated module via `turbopack.resolveAlias`. One runtime instance supplies the renderer's React and React DOM singletons. The producer uses a separate chunk global and a dormant worker reference to make Turbopack compile an independent graph. No worker runs in the browser. The production compiler hook identifies that graph by its container marker and emits a small script with `init` and `get`. Loading the script registers the container. Initialization takes shared libraries from the host before importing the exposed module.

The worker file format and Next's vendored React aliases are private implementation details. The plugin pins the tested canary and fails the build if it cannot identify one producer graph. Re-run the packed test before changing Next versions. See [the upstream stack](https://github.com/vercel/next.js/stack/97631) for the native compiler work.

This alpha targets browser-side components and JavaScript modules. It supports a production producer, a development or production host, and one shared React and React DOM pair. There is no producer dev endpoint, cross-app hot reload, server federation, Server Component transport, Edge execution, general shared-version negotiation, custom base path, generated remote types or manifest support. Client imports in the host need to stay out of server execution. Refresh the browser to pick up a redeployed remote.

## Checks

```sh
pnpm test
pnpm run build:examples
pnpm test:e2e
```

The end-to-end test needs local Google Chrome. It packs the plugin, installs the tarball separately in two temporary apps, builds the host before the producer, and checks both over HTTP with Playwright. It verifies hook and portal identity, CSS, two simultaneous imports, the standalone producer, a producer-only rebuild while the host stays running, and a development host. Set `CHROME_CHANNEL` to another installed Playwright browser channel if needed.
