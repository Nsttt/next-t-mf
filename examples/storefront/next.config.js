const { withFederation } = require("next-turbopack-federation");
const origin = process.env.CATALOG_ORIGIN || "http://127.0.0.1:4201";
module.exports = withFederation(
  {
    name: "storefront",
    dir: __dirname,
    remotes: {
      catalog: {
        entry: origin + "/_next/static/remoteEntry.js",
        modules: {
          "./Product": ["default", "stateHook", "portal"],
          "./pricing": ["formatPrice"],
        },
      },
    },
  },
  { agentRules: false, experimental: { agentUpgrade: false } },
);
