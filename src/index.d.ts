import type { NextConfig } from "next";

export interface FederationOptions {
  name: string;
  /** Absolute app root. Defaults to process.cwd(). */
  dir?: string;
  /** Map "./Module" to a source file relative to the app. */
  exposes?: Record<`./${string}`, `./${string}`>;
  /** The key must match the producer name. */
  remotes?: Record<
    string,
    {
      entry: string;
      /** Export names, including "default" for a default export. */
      modules: Record<`./${string}`, readonly string[]>;
    }
  >;
}
export function withFederation(
  options: FederationOptions,
  nextConfig?: NextConfig,
): (phase: string) => NextConfig;
