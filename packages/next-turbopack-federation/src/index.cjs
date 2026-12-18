const fs = require("node:fs");
const path = require("node:path");
const {
  PHASE_PRODUCTION_BUILD,
  PHASE_DEVELOPMENT_SERVER,
} = require("next/constants");
const { emitContainer } = require("./emit.cjs");
const { hostSources, producerSources } = require("./sources.cjs");

/**
 * @param {unknown} condition
 * @param {string} message
 * @returns {asserts condition}
 */
function check(condition, message) {
  if (!condition) throw new Error("[next-turbopack-federation] " + message);
}

function validateName(name) {
  check(
    ![
      "window",
      "document",
      "location",
      "history",
      "navigator",
      "self",
      "top",
      "parent",
      "frames",
      "name",
      "origin",
      "localStorage",
      "sessionStorage",
    ].includes(name),
    "Container name would overwrite a browser global",
  );
  check(
    typeof name === "string" &&
      /^[A-Za-z_$][\w$]*$/.test(name) &&
      !(name in globalThis),
    `Use a unique JavaScript identifier for the container name, got ${name}`,
  );
}

function validateKey(key) {
  check(
    typeof key === "string" && /^\.\/[\w-]+(?:\/[\w-]+)*$/.test(key),
    `Invalid module name ${key}, expected ./Module`,
  );
}

function validateUrl(value, label) {
  const url = URL.canParse(value) && new URL(value);
  check(
    url &&
      /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.hash,
    `${label} must be an absolute HTTP(S) URL without credentials or a fragment`,
  );
  return url;
}

function validate(options, config) {
  const { name, remotes = {}, exposes = {} } = options;
  validateName(name);
  const producer = Object.keys(exposes).length > 0;
  check(producer || Object.keys(remotes).length, "Provide exposes or remotes");
  if (options.serverExposes) {
    check(producer, "Server exposes require a browser producer");
    check(
      !config.adapterPath && !process.env.NEXT_ADAPTER_PATH,
      "Server federation requires the Next.js adapter slot",
    );
    for (const key of Object.keys(options.serverExposes))
      check(!Object.hasOwn(exposes, key), "Duplicate server expose " + key);
  }
  if (producer) {
    const prefix = validateUrl(config.assetPrefix, "Producer assetPrefix");
    check(
      prefix.pathname === "/" && !prefix.search && !config.basePath,
      "Use an origin-only assetPrefix and no basePath on the producer",
    );
    check(
      !config.turbopack?.chunkLoadingGlobal,
      "Producer reserves turbopack.chunkLoadingGlobal",
    );
    for (const [key, request] of Object.entries({
      ...exposes,
      ...options.serverExposes,
    })) {
      validateKey(key);
      check(
        typeof request === "string" &&
          request.startsWith("./") &&
          !request.split("/").includes("..") &&
          !request.includes("\\"),
        `Use a project-relative source for ${key}`,
      );
    }
  }
  for (const [remote, spec] of Object.entries(remotes)) {
    validateName(remote);
    check(remote !== name, "Host and remote names must differ");
    validateUrl(spec?.entry, `${remote}.entry`);
    check(
      spec.modules && Object.keys(spec.modules).length,
      `Declare modules for ${remote}`,
    );
    const {
      modules,
      serverModules = {},
      serverActions = {},
      ssrComponents = [],
    } = spec;
    check(
      Array.isArray(ssrComponents) &&
        ssrComponents.every(
          (key) =>
            Array.isArray(modules[key]) && modules[key].includes("default"),
        ),
      "SSR components require a declared default export",
    );
    const all = [
      ...Object.entries(modules),
      ...Object.entries(serverModules),
      ...Object.entries(serverActions),
    ];
    check(
      new Set(all.map(([key]) => key)).size === all.length,
      "Duplicate remote module",
    );
    for (const [key, names] of all) {
      validateKey(key);
      check(
        Array.isArray(names) &&
          names.length &&
          new Set(names).size === names.length &&
          (!Object.hasOwn(serverActions, key) || !names.includes("default")) &&
          names.every(
            (n) => typeof n === "string" && /^[A-Za-z_$][\w$]*$/.test(n),
          ),
        `List unique export names for ${key}`,
      );
    }
  }
  return producer;
}

/**
 * @param {import("./index.js").FederationOptions} options
 * @param {import("next").NextConfig} nextConfig
 */
function withFederation(options, nextConfig = {}) {
  const { name, remotes = {}, exposes = {}, dir = process.cwd() } = options;
  const producer = validate(options, nextConfig);
  return function configure(phase) {
    if (phase !== PHASE_PRODUCTION_BUILD && phase !== PHASE_DEVELOPMENT_SERVER)
      return nextConfig;
    const aliases = { ...nextConfig.turbopack?.resolveAlias };
    const folder = path.resolve(dir, ".next-mf");
    fs.mkdirSync(folder, { recursive: true });
    function write(file, code, alias) {
      const target = path.join(folder, file);
      if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== code)
        fs.writeFileSync(target, code);
      if (alias) {
        check(
          !Object.hasOwn(aliases, alias),
          `Conflicting resolveAlias for ${alias}`,
        );
        aliases[alias] = "./.next-mf/" + file;
      }
    }
    const turbopack = { ...nextConfig.turbopack, resolveAlias: aliases };
    const config = { ...nextConfig, turbopack };
    if (Object.keys(remotes).length) {
      hostSources(write, name, remotes);
    }
    if (producer) {
      turbopack.chunkLoadingGlobal = "MF_" + name;
      producerSources(write, name, exposes, phase === PHASE_PRODUCTION_BUILD);
      if (options.serverExposes) {
        config.adapterPath = require.resolve("./adapter.cjs");
        require("./server-build.cjs").serverSources(
          write,
          name,
          exposes,
          options.serverExposes,
        );
      }
      if (phase !== PHASE_PRODUCTION_BUILD) return config;
      // The entry is stable across deployments. Only the hashed chunks are immutable.
      config.headers = async () => [
        ...((await nextConfig.headers?.()) ?? []),
        {
          source: "/_next/static/remoteEntry.js",
          headers: [{ key: "Cache-Control", value: "no-store" }],
        },
      ];
      const previous = config.compiler?.runAfterProductionCompile;
      config.compiler = {
        ...config.compiler,
        async runAfterProductionCompile(metadata) {
          await previous?.(metadata);
          await emitContainer(
            metadata.distDir,
            name,
            options.serverExposes ? exposes : null,
          );
        },
      };
    }
    return config;
  };
}
exports.withFederation = withFederation;
