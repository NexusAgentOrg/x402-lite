/**
 * x402-lite — Lightweight x402 payment middleware for Express
 * 
 * Zero crypto dependencies. Delegates all verification and settlement
 * to the x402 facilitator service. Works on Raspberry Pi, edge devices,
 * and resource-constrained environments.
 * 
 * Usage:
 *   const { paymentMiddleware } = require("x402-lite");
 *   app.use(paymentMiddleware("0xYourAddress", {
 *     "POST /api/data": { price: "$0.01", network: "base" }
 *   }));
 */

const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";

// USDC contract addresses per chain
const USDC_CONFIG = {
  "base": {
    chainId: 8453,
    address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    name: "USD Coin",
    decimals: 6,
  },
  "base-sepolia": {
    chainId: 84532,
    address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    name: "USDC",
    decimals: 6,
  },
};

/**
 * Parse a price string like "$0.01" or "0.01" into atomic USDC units (6 decimals)
 */
function priceToAtomic(price) {
  if (typeof price === "number") return String(Math.round(price * 1e6));
  const str = String(price).replace(/^\$/, "").trim();
  const num = parseFloat(str);
  if (isNaN(num)) throw new Error(`Invalid price: ${price}`);
  return String(Math.round(num * 1e6));
}

/**
 * Match a request to a route pattern
 * Supports: "GET /path", "POST /path", "/path" (any method), "/path/*" (wildcard)
 */
function matchRoute(routes, method, path) {
  for (const [pattern, config] of Object.entries(routes)) {
    const parts = pattern.trim().split(/\s+/);
    let routeMethod = null;
    let routePath;

    if (parts.length === 2) {
      routeMethod = parts[0].toUpperCase();
      routePath = parts[1];
    } else {
      routePath = parts[0];
    }

    // Check method
    if (routeMethod && routeMethod !== method.toUpperCase()) continue;

    // Check path (simple glob: * matches anything)
    if (routePath === path) return config;
    if (routePath.endsWith("/*")) {
      const prefix = routePath.slice(0, -2);
      if (path === prefix || path.startsWith(prefix + "/")) return config;
    }

    // Express-style :param matching
    const routeSegments = routePath.split("/");
    const pathSegments = path.split("/");
    if (routeSegments.length === pathSegments.length) {
      const match = routeSegments.every((seg, i) =>
        seg.startsWith(":") || seg === pathSegments[i]
      );
      if (match) return config;
    }
  }
  return null;
}

/**
 * Normalize route config — accepts string price or full config object
 */
function normalizeConfig(config) {
  if (typeof config === "string") {
    return { price: config, network: "base" };
  }
  return config;
}

/**
 * Build PaymentRequirements for a route
 */
function buildPaymentRequirements(payTo, routeConfig, req) {
  const { price, network = "base", config: meta = {} } = normalizeConfig(routeConfig);
  const usdc = USDC_CONFIG[network];
  if (!usdc) throw new Error(`Unsupported network: ${network}`);

  const maxAmountRequired = priceToAtomic(price);
  const resource = `${req.protocol}://${req.headers.host}${req.path}`;

  return {
    scheme: "exact",
    network,
    maxAmountRequired,
    resource,
    description: meta.description || "",
    mimeType: meta.mimeType || "",
    payTo,
    maxTimeoutSeconds: meta.maxTimeoutSeconds || 60,
    asset: usdc.address,
    outputSchema: {
      input: {
        type: "http",
        method: req.method.toUpperCase(),
        discoverable: meta.discoverable !== false,
        ...(meta.inputSchema || {}),
      },
      output: meta.outputSchema || undefined,
    },
    extra: undefined,
  };
}

/**
 * Call the facilitator's verify endpoint
 */
async function verifyPayment(facilitatorUrl, paymentPayload, paymentRequirements) {
  const res = await fetch(`${facilitatorUrl}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      x402Version: paymentPayload.x402Version || 1,
      paymentPayload,
      paymentRequirements,
    }),
  });

  const data = await res.json();
  if (res.status !== 200 || !data.isValid) {
    return { valid: false, error: data };
  }
  return { valid: true, data };
}

/**
 * Call the facilitator's settle endpoint
 */
async function settlePayment(facilitatorUrl, paymentPayload, paymentRequirements) {
  try {
    const res = await fetch(`${facilitatorUrl}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        x402Version: paymentPayload.x402Version || 1,
        paymentPayload,
        paymentRequirements,
      }),
    });
    const data = await res.json();
    return data;
  } catch (err) {
    // Settlement failure shouldn't block the response — log it
    console.error("[x402-lite] Settlement error:", err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Creates Express middleware that enforces x402 payments.
 * 
 * @param {string} payTo - Ethereum address to receive payments
 * @param {object} routes - Route config: { "METHOD /path": { price, network, config } }
 * @param {object} [options] - Optional settings
 * @param {string} [options.facilitatorUrl] - Custom facilitator URL (default: x402.org)
 * @returns {function} Express middleware
 * 
 * @example
 * const { paymentMiddleware } = require("x402-lite");
 * 
 * app.use(paymentMiddleware("0x1234...", {
 *   "GET /api/data": { price: "$0.01", network: "base" },
 *   "POST /api/query": {
 *     price: "$0.05",
 *     network: "base",
 *     config: {
 *       description: "Query the database",
 *       inputSchema: { bodyType: "json", bodyFields: { q: { type: "string" } } },
 *       outputSchema: { type: "object", properties: { result: { type: "string" } } },
 *     }
 *   }
 * }));
 */
function paymentMiddleware(payTo, routes, options = {}) {
  const facilitatorUrl = options.facilitatorUrl || DEFAULT_FACILITATOR_URL;

  return async function x402Middleware(req, res, next) {
    // Find matching route
    const routeConfig = matchRoute(routes, req.method, req.path);
    if (!routeConfig) return next(); // No payment required for this route

    const paymentRequirements = buildPaymentRequirements(payTo, routeConfig, req);

    // Check for payment header
    const paymentHeader = req.headers["x-payment"];

    if (!paymentHeader) {
      // No payment — return 402
      const encoded = Buffer.from(JSON.stringify([paymentRequirements])).toString("base64");
      res.setHeader("X-PAYMENT-REQUIRED", encoded);
      return res.status(402).json({
        x402Version: 1,
        error: "X-PAYMENT header is required",
        accepts: [paymentRequirements],
      });
    }

    // Parse payment payload
    let paymentPayload;
    try {
      paymentPayload = JSON.parse(Buffer.from(paymentHeader, "base64").toString("utf8"));
    } catch {
      return res.status(400).json({ error: "Invalid X-PAYMENT header (not valid base64 JSON)" });
    }

    // Verify with facilitator
    const verification = await verifyPayment(facilitatorUrl, paymentPayload, paymentRequirements);
    if (!verification.valid) {
      return res.status(402).json({
        x402Version: 1,
        error: "Payment verification failed",
        details: verification.error,
        accepts: [paymentRequirements],
      });
    }

    // Payment verified — intercept the response to settle after
    const originalJson = res.json.bind(res);
    const originalSend = res.send.bind(res);

    let settled = false;
    const doSettle = async () => {
      if (settled) return;
      settled = true;
      const settlement = await settlePayment(facilitatorUrl, paymentPayload, paymentRequirements);
      if (settlement.transaction) {
        // Add settlement info to response header
        const encoded = Buffer.from(JSON.stringify(settlement)).toString("base64");
        res.setHeader("X-PAYMENT-RESPONSE", encoded);
      }
    };

    res.json = async function (body) {
      await doSettle();
      return originalJson(body);
    };

    res.send = async function (body) {
      await doSettle();
      return originalSend(body);
    };

    next();
  };
}

module.exports = { paymentMiddleware, priceToAtomic, matchRoute, USDC_CONFIG };
