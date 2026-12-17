import type { NextConfig } from "next";

export interface FederationOptions {
  name: string;
  /** Absolute app root. Defaults to process.cwd(). */
  dir?: string;
  /** Map "./Module" to a source file relative to the app. */
  exposes?: Record<`./${string}`, `./${string}`>;
  /** Opt into private build output for Node SSR and server modules. */
  serverExposes?: Record<`./${string}`, `./${string}`>;
  /** The key must match the producer name. */
  remotes?: Record<
    string,
    {
      entry: string;
      /** Generate a hydratable Client Component at remote/Module/ssr. */
      ssrComponents?: readonly `./${string}`[];
      /** Default Server Components and named async server functions. */
      serverModules?: Record<`./${string}`, readonly string[]>;
      /** Only declare named exports that are safe to call from a browser. */
      serverActions?: Record<`./${string}`, readonly string[]>;
      /** Export names, including "default" for a default export. */
      modules: Record<`./${string}`, readonly string[]>;
    }
  >;
}
export function withFederation(
  options: FederationOptions,
  nextConfig?: NextConfig,
): (phase: string) => NextConfig;
