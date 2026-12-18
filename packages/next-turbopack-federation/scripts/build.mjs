import { cpSync } from "node:fs";

// Preserve CJS/ESM boundaries, Turbopack directives and the adapter's file name.
cpSync(
  new URL("../src/", import.meta.url),
  new URL("../dist/", import.meta.url),
  { recursive: true },
);
