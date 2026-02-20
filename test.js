/**
 * x402-lite test suite — no external dependencies
 */

const { paymentMiddleware, priceToAtomic, matchRoute, USDC_CONFIG } = require("./index.js");

let passed = 0;
let failed = 0;

function assert(condition, name) {
  if (condition) {
    console.log(`✓ ${name}`);
    passed++;
  } else {
    console.log(`✗ ${name}`);
    failed++;
  }
}

// --- Unit tests ---

// priceToAtomic
assert(priceToAtomic("$0.01") === "10000", "priceToAtomic: $0.01 = 10000");
assert(priceToAtomic("$1.00") === "1000000", "priceToAtomic: $1.00 = 1000000");
assert(priceToAtomic("$0.001") === "1000", "priceToAtomic: $0.001 = 1000");
assert(priceToAtomic(0.05) === "50000", "priceToAtomic: 0.05 = 50000");
assert(priceToAtomic("0.10") === "100000", "priceToAtomic: 0.10 = 100000");

// matchRoute
const routes = {
  "GET /api/data": { price: "$0.01" },
  "POST /api/query": { price: "$0.05" },
  "/api/any": { price: "$0.02" },
  "GET /api/wild/*": { price: "$0.03" },
};

assert(matchRoute(routes, "GET", "/api/data") !== null, "matchRoute: exact GET match");
assert(matchRoute(routes, "POST", "/api/data") === null, "matchRoute: wrong method returns null");
assert(matchRoute(routes, "POST", "/api/query") !== null, "matchRoute: POST match");
assert(matchRoute(routes, "GET", "/api/any") !== null, "matchRoute: any method GET");
assert(matchRoute(routes, "DELETE", "/api/any") !== null, "matchRoute: any method DELETE");
assert(matchRoute(routes, "GET", "/api/wild/foo") !== null, "matchRoute: wildcard match");
assert(matchRoute(routes, "GET", "/api/wild/foo/bar") !== null, "matchRoute: deep wildcard");
assert(matchRoute(routes, "GET", "/unmatched") === null, "matchRoute: unmatched returns null");

// USDC_CONFIG
assert(USDC_CONFIG["base"].chainId === 8453, "USDC_CONFIG: base chainId");
assert(USDC_CONFIG["base"].decimals === 6, "USDC_CONFIG: base decimals");
assert(USDC_CONFIG["base-sepolia"].chainId === 84532, "USDC_CONFIG: base-sepolia chainId");

// --- Middleware integration test (mock) ---

function mockReq(method, path, headers = {}) {
  return {
    method,
    path,
    protocol: "https",
    headers: { host: "example.com", ...headers },
    header(name) { return this.headers[name.toLowerCase()]; },
  };
}

function mockRes() {
  const res = {
    statusCode: null,
    headers: {},
    body: null,
    status(code) { res.statusCode = code; return res; },
    json(data) { res.body = data; return res; },
    send(data) { res.body = data; return res; },
    setHeader(k, v) { res.headers[k] = v; },
  };
  return res;
}

// Test: no payment → 402
(async () => {
  const mw = paymentMiddleware("0x1234567890abcdef1234567890abcdef12345678", {
    "GET /api/test": { price: "$0.01", network: "base" },
  });

  const req = mockReq("GET", "/api/test");
  const res = mockRes();
  let nextCalled = false;

  await mw(req, res, () => { nextCalled = true; });

  assert(res.statusCode === 402, "middleware: returns 402 without payment");
  assert(!nextCalled, "middleware: does not call next without payment");
  assert(res.body && res.body.accepts, "middleware: 402 body includes accepts");
  assert(res.body.accepts[0].scheme === "exact", "middleware: accepts scheme is exact");
  assert(res.body.accepts[0].maxAmountRequired === "10000", "middleware: amount is 10000");
  assert(res.headers["X-PAYMENT-REQUIRED"], "middleware: X-PAYMENT-REQUIRED header set");

  // Test: unprotected route → next()
  const req2 = mockReq("GET", "/health");
  const res2 = mockRes();
  let next2Called = false;
  await mw(req2, res2, () => { next2Called = true; });
  assert(next2Called, "middleware: unprotected route calls next()");

  // Summary
  console.log(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
