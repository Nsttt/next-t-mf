# Next.js Turbopack Federation

This pnpm and Turborepo workspace contains the [standalone plugin](packages/next-turbopack-federation/README.md) and two Next.js App Router apps. Both apps use Turbopack on Next.js 16.6.0-canary.24. The demo exercises browser imports, server rendering, streaming Server Components and Server Actions.

## Run locally

Use Node 24.4+ and pnpm 10.28.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the [storefront](http://127.0.0.1:4200) and click **Add to bag**. The [catalog](http://127.0.0.1:4201) supplies the product, its CSS module and a separate price formatter. The storefront keeps the bag total in local state. The first click should show $24.00 and the second $48.00.

Open [store pickup](http://127.0.0.1:4200/products/mug) for SSR, streaming and hydration. Toggle **Pickup hours** and reserve two mugs. The stock count should fall from seven to five and the [stock endpoint](http://127.0.0.1:4200/api/stock/mug) should agree in the same browser.

## Workspace

| Directory                                                                | Responsibility                                                                   |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| [packages/next-turbopack-federation](packages/next-turbopack-federation) | Plugin source, server installer, types and tests                                 |
| [apps/catalog](apps/catalog)                                             | Producer on port 4201. Exposes the product, inventory and reservation logic      |
| [apps/storefront](apps/storefront)                                       | Host on port 4200. Renders the catalog, handles actions and serves the stock API |

`pnpm dev` (also `pnpm demo`) builds the plugin and catalog, installs the private server artifact, then starts the production catalog and the development storefront. The producer needs a production build to emit a remote entry. Use `pnpm start` for two production servers.

Turbo can cache the plugin and both Next.js builds. The private installer always runs against the catalog output, including after a cache hit. Set `CATALOG_ORIGIN` before building if you serve the catalog elsewhere. `CATALOG_STOCK` changes the demo inventory at runtime.

## Commands

| Command                               | What it runs                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `pnpm build:package`                  | Prepare just the plugin in `packages/next-turbopack-federation/dist`                 |
| `pnpm build` or `pnpm build:examples` | Build the plugin and both apps, then prepare the storefront's private catalog        |
| `pnpm run install:catalog`            | Build the catalog and install its private artifact without rebuilding the storefront |
| `pnpm pack:plugin`                    | Write the installable plugin tarball to `artifacts/`                                 |
| `pnpm test`                           | Run the plugin unit tests                                                            |
| `pnpm test:e2e`                       | Install the packed plugin into two isolated apps and run the browser tests           |
| `pnpm typecheck`                      | Check the plugin's JavaScript against its types                                      |
| `pnpm lint`                           | Lint the plugin and examples with Oxlint                                             |
| `pnpm format:check` or `pnpm format`  | Check or apply Prettier across the workspace                                         |

See the [plugin guide](packages/next-turbopack-federation/README.md) for configuration, the private deployment steps, and the limitations of this experimental integration.

## Verification

The end-to-end test needs local Google Chrome. It packs the plugin, installs the tarball separately in two temporary apps, builds the host before the producer, and checks both over HTTP with Playwright. It verifies hook and portal identity, CSS, two simultaneous imports, the standalone producer, a producer-only rebuild while the host stays running, and a development host. Set `CHROME_CHANNEL` to another installed Playwright browser channel if needed.

The same test checks raw HTML and Flight responses, a styled first paint with browser JavaScript disabled, streamed inventory, hydrated nested components, navigation without a page reload, form validation, cookies, path revalidation and the stock Route Handler. It changes the product and action implementation during the rebuild and verifies that a corrupt artifact cannot replace the active version.
