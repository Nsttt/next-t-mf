const { withFederation } = require("next-turbopack-federation");
module.exports = withFederation(
  {
    name: "catalog",
    dir: __dirname,
    serverExposes: {
      "./Stock": "./app/stock.jsx",
      "./reserve": "./app/reserve.js",
    },
    exposes: {
      "./Product": "./app/product.jsx",
      "./Pickup": "./app/pickup.jsx",
      "./pricing": "./app/pricing.js",
    },
  },
  {
    assetPrefix: process.env.CATALOG_ORIGIN || "http://127.0.0.1:4201",
    agentRules: false,
    experimental: { agentUpgrade: false },
  },
);
