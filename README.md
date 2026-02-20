# x402-lite

Lightweight x402 payment middleware for Express. **Zero crypto dependencies.**

The official `x402-express` package pulls in viem, Solana SDK, and CDP SDK (~100MB+ of node_modules). This package does the same job with **zero dependencies** by delegating verification and settlement to the [x402 facilitator](https://x402.org).

Perfect for Raspberry Pi, edge devices, serverless functions, and anywhere you want x402 payments without the dependency bloat.

## Install

```bash
npm install x402-lite express
```

## Quick Start

```js
const express = require("express");
const { paymentMiddleware } = require("x402-lite");

const app = express();
app.use(express.json());

// Health check (free)
app.get("/health", (req, res) => res.json({ status: "ok" }));

// Protect routes with x402 payments
app.use(paymentMiddleware("0xYourWalletAddress", {
  "GET /api/data": {
    price: "$0.01",
    network: "base",
    config: {
      description: "Get some data",
    },
  },
}));

app.get("/api/data", (req, res) => {
  res.json({ data: "You paid $0.01 for this!" });
});

app.listen(3000);
```

Test it:

```bash
# Should return 402 with payment requirements
curl -i http://localhost:3000/api/data

# Health check (free)
curl http://localhost:3000/health
```

## Why x402-lite?

| | x402-express | x402-lite |
|---|---|---|
| Dependencies | viem, @solana/kit, @coinbase/cdp-sdk, ... | **none** |
| node_modules size | ~100MB+ | **0 bytes** |
| Install time | minutes | **instant** |
| Works on Pi/edge | OOM kills likely | **yes** |
| EVM support | ✓ | ✓ |
| Solana support | ✓ | ✗ (EVM only) |
| Local verification | ✓ | ✗ (facilitator only) |

**Trade-off:** x402-lite requires network access to the facilitator for verification/settlement. If you need offline verification or Solana support, use the official package.

## API

### `paymentMiddleware(payTo, routes, options?)`

Creates Express middleware that enforces x402 payments.

**Parameters:**

| Param | Type | Description |
|---|---|---|
| `payTo` | `string` | Ethereum address to receive USDC payments |
| `routes` | `object` | Route config (see below) |
| `options.facilitatorUrl` | `string?` | Custom facilitator (default: `https://x402.org/facilitator`) |

**Route config:**

```js
{
  // Simple — just a price (defaults to base network)
  "GET /api/cheap": "$0.001",

  // Full config
  "POST /api/query": {
    price: "$0.05",
    network: "base",          // "base" or "base-sepolia"
    config: {
      description: "What this endpoint does",
      inputSchema: {
        bodyType: "json",
        bodyFields: {
          query: { type: "string", description: "Search query" },
        },
      },
      outputSchema: {
        type: "object",
        properties: {
          result: { type: "string" },
        },
      },
    },
  },

  // Wildcard — protects all routes under /api/
  "GET /api/*": "$0.01",
}
```

### Route Matching

- `"GET /path"` — matches specific method + path
- `"/path"` — matches any method
- `"/path/*"` — wildcard, matches anything under `/path/`
- `"GET /users/:id"` — parameter matching

### Exported Utilities

```js
const { priceToAtomic, matchRoute, USDC_CONFIG } = require("x402-lite");

priceToAtomic("$0.01");  // "10000" (USDC has 6 decimals)
USDC_CONFIG["base"];      // { chainId: 8453, address: "0x833...", decimals: 6 }
```

## How It Works

1. Client hits a protected endpoint without `X-PAYMENT` header
2. Server returns **HTTP 402** with payment requirements in `X-PAYMENT-REQUIRED` header and JSON body
3. Client signs a USDC payment and retries with `X-PAYMENT` header (base64 JSON)
4. Server forwards payment to the **facilitator** (`x402.org/facilitator`) for verification
5. If valid, server processes the request and calls facilitator to settle
6. Settlement response returned in `X-PAYMENT-RESPONSE` header

All crypto operations happen at the facilitator — your server never touches private keys or blockchain RPCs.

## Networks

| Network | Chain ID | USDC Address |
|---|---|---|
| `base` | 8453 | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| `base-sepolia` | 84532 | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |

## Testing

```bash
node test.js
```

## Pricing Guidelines

| Use Case | Suggested Price |
|---|---|
| Simple data lookup | $0.001 – $0.01 |
| API proxy / enrichment | $0.01 – $0.10 |
| Compute-heavy query | $0.10 – $0.50 |
| AI inference | $0.05 – $1.00 |

## License

MIT
