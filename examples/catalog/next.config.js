const { withFederation } = require("next-turbopack-federation");
module.exports = withFederation(
  {
    name: "catalog",
    dir: __dirname,
    exposes: {
      "./Product": "./app/product.jsx",
      "./pricing": "./app/pricing.js",
    },
  },
  {
    assetPrefix: process.env.CATALOG_ORIGIN || "http://127.0.0.1:4201",
    agentRules: false,
    experimental: { agentUpgrade: false },
  },
);
