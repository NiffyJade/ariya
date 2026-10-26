// A local stand-in for the parts of the Flutterwave v3 API that Ariya uses, so the paid-ticket,
// credit top-up and payout flows can be tested without a Flutterwave account.
//
//   POST /payments                          create a hosted checkout (returns a link to this server)
//   GET  /hosted/:tx_ref                    the "checkout page": acts on the current mode, then
//                                           redirects the browser back to the app like Flutterwave does
//   GET  /transactions/:id/verify           transaction status
//   GET  /transactions/verify_by_reference  same, by tx_ref
//   GET  /banks/NG, POST /accounts/resolve  bank list and account-name lookup
//   POST /__mode {mode}                     what the next hosted-page visit does:
//                                           success | failed | underpay | cancel | abandon
//   POST /__complete {tx_ref, mode}         settle a payment without any browser (for webhook-only tests)
//   GET  /__payments                        everything created so far
//
// Run alone: node scripts/flw-mock.mjs [port]
import { createServer } from "node:http";

export function startMock(port = 4010) {
  const payments = new Map(); // tx_ref -> record
  let mode = "success";
  let nextId = 9000;
  const base = `http://localhost:${port}`;

  const json = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const ok = (data) => ({ status: "success", message: "ok", data });
  const readBody = (req) =>
    new Promise((resolve) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => resolve(raw ? JSON.parse(raw) : {}));
    });

  // Apply a mode to a payment and return the status the verify endpoint will report
  function settle(p, m) {
    p.mode = m;
    p.id = p.id ?? nextId++;
    p.status = m === "failed" ? "failed" : m === "success" || m === "underpay" ? "successful" : "pending";
    p.paidAmount = m === "underpay" ? p.amount - 100 : p.amount;
  }
  const txView = (p) => ({
    id: p.id,
    tx_ref: p.tx_ref,
    status: p.status,
    amount: p.paidAmount ?? p.amount,
    currency: "NGN",
    customer: p.customer,
  });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, base);
    const path = url.pathname;
    try {
      if (req.method === "POST" && path === "/payments") {
        const b = await readBody(req);
        const p = { tx_ref: b.tx_ref, amount: Number(b.amount), currency: b.currency, redirect_url: b.redirect_url, customer: b.customer, meta: b.meta, status: "pending", createdAt: Date.now() };
        payments.set(b.tx_ref, p);
        return json(res, 200, ok({ link: `${base}/hosted/${encodeURIComponent(b.tx_ref)}` }));
      }
      if (req.method === "GET" && path.startsWith("/hosted/")) {
        const p = payments.get(decodeURIComponent(path.slice("/hosted/".length)));
        if (!p) return json(res, 404, { status: "error", message: "unknown tx_ref" });
        const redirect = (params) => {
          const target = new URL(p.redirect_url);
          for (const [k, v] of Object.entries({ tx_ref: p.tx_ref, ...params })) target.searchParams.set(k, String(v));
          res.writeHead(302, { Location: target.toString() });
          res.end();
        };
        if (mode === "abandon") {
          res.writeHead(200, { "Content-Type": "text/html" });
          return res.end("<h1>Checkout (guest never came back)</h1>");
        }
        if (mode === "cancel") return redirect({ status: "cancelled" });
        settle(p, mode);
        // Real Flutterwave redirects with status=completed on success (seen against the sandbox);
        // the app ignores this value and verifies the transaction instead
        return redirect({ status: p.status === "successful" ? "completed" : p.status, transaction_id: p.id });
      }
      let m;
      if (req.method === "GET" && (m = path.match(/^\/transactions\/([^/]+)\/verify$/)) && m[1] !== "verify_by_reference") {
        const p = [...payments.values()].find((x) => String(x.id) === decodeURIComponent(m[1]));
        return p ? json(res, 200, ok(txView(p))) : json(res, 404, { status: "error", message: "No transaction was found for this id" });
      }
      if (req.method === "GET" && path === "/transactions/verify_by_reference") {
        const p = payments.get(url.searchParams.get("tx_ref"));
        return p ? json(res, 200, ok(txView(p))) : json(res, 404, { status: "error", message: "No transaction was found for this reference" });
      }
      if (req.method === "GET" && path === "/banks/NG") {
        return json(res, 200, ok([{ code: "058", name: "Guaranty Trust Bank" }, { code: "044", name: "Access Bank" }, { code: "999992", name: "OPay" }]));
      }
      if (req.method === "POST" && path === "/accounts/resolve") {
        const b = await readBody(req);
        if (!/^\d{10}$/.test(b.account_number) || b.account_number.endsWith("0000000")) {
          return json(res, 400, { status: "error", message: "Could not resolve account name. Check parameters or try again." });
        }
        return json(res, 200, ok({ account_number: b.account_number, account_name: "ADA OKAFOR" }));
      }
      if (req.method === "POST" && path === "/__mode") {
        mode = (await readBody(req)).mode;
        return json(res, 200, { mode });
      }
      if (req.method === "POST" && path === "/__complete") {
        const b = await readBody(req);
        const p = payments.get(b.tx_ref);
        if (!p) return json(res, 404, { error: "unknown tx_ref" });
        settle(p, b.mode ?? "success");
        return json(res, 200, txView(p));
      }
      if (req.method === "GET" && path === "/__payments") return json(res, 200, [...payments.values()]);
      json(res, 404, { status: "error", message: `mock has no ${req.method} ${path}` });
    } catch (err) {
      json(res, 500, { status: "error", message: String(err) });
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => resolve({ base, payments, setMode: (m) => (mode = m), close: () => new Promise((r) => server.close(r)) }));
  });
}

if (process.argv[1]?.endsWith("flw-mock.mjs")) {
  const port = Number(process.argv[2] ?? 4010);
  await startMock(port);
  console.log(`Flutterwave mock listening on http://localhost:${port}`);
}
