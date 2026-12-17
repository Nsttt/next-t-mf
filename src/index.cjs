const fs = require("node:fs");
const path = require("node:path");
const {
  PHASE_PRODUCTION_BUILD,
  PHASE_DEVELOPMENT_SERVER,
} = require("next/constants");
const { emitContainer } = require("./emit.cjs");
const { hostSources, producerSources } = require("./sources.cjs");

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
    for (const [key, request] of Object.entries(exposes)) {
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
    for (const [key, names] of Object.entries(spec.modules)) {
      validateKey(key);
      check(
        Array.isArray(names) &&
          names.length &&
          new Set(names).size === names.length &&
          names.every(
            (n) => typeof n === "string" && /^[A-Za-z_$][\w$]*$/.test(n),
          ),
        `List unique export names for ${key}`,
      );
    }
  }
  return producer;
}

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
    if (Object.keys(remotes).length) hostSources(write, name, remotes);
    if (producer) {
      turbopack.chunkLoadingGlobal = "MF_" + name;
      producerSources(write, name, exposes, phase === PHASE_PRODUCTION_BUILD);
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
          await emitContainer(metadata.distDir, name);
        },
      };
    }
    return config;
  };
}
exports.withFederation = withFederation;
