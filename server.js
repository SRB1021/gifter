// Giftbox server: serves index.html and takes real payments through Stripe Checkout.
// Env: STRIPE_SECRET_KEY (required for payments), PUBLIC_URL (optional), PORT (optional).
const express = require("express");
const path = require("path");
const key = process.env.STRIPE_SECRET_KEY;
const stripe = key ? require("stripe")(key) : null;
const app = express();
app.use(express.json({ limit: "10kb" }));

const origin = req => (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");

app.get("/api/config", (req, res) => res.json({ payments: !!stripe }));

app.post("/api/checkout", async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Payments are not set up" });
  const amount = Number(req.body && req.body.amount);
  if (!(amount >= 1 && amount <= 1000)) return res.status(400).json({ error: "Amount must be $1 to $1000" });
  try {
    const o = origin(req);
    const s = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: Math.round(amount * 100), product_data: { name: "Giftbox gift" } } }],
      success_url: `${o}/?paid={CHECKOUT_SESSION_ID}`,
      cancel_url: `${o}/`
    });
    res.json({ url: s.url });
  } catch (e) { res.status(502).json({ error: "Could not start checkout" }); }
});

const okId = id => /^cs_[A-Za-z0-9_]{10,200}$/.test(id);
const okGid = g => /^[a-f0-9]{16,64}$/.test(g);

// Tie a paid checkout to exactly one gift. The first gift id to claim it wins; later ones are refused.
app.post("/api/claim", async (req, res) => {
  if (!stripe) return res.status(503).json({ ok: false });
  const { id, gid } = req.body || {};
  if (!okId(String(id)) || !okGid(String(gid))) return res.status(400).json({ ok: false });
  try {
    const s = await stripe.checkout.sessions.retrieve(id);
    if (s.payment_status !== "paid") return res.json({ ok: false, error: "Payment not completed" });
    const cur = s.metadata && s.metadata.gift;
    if (cur && cur !== gid) return res.json({ ok: false, error: "This payment is already attached to another gift" });
    if (!cur) await stripe.checkout.sessions.update(id, { metadata: { gift: gid } });
    res.json({ ok: true, amount: (s.amount_total || 0) / 100 });
  } catch (e) { res.status(502).json({ ok: false, error: "Could not check payment" }); }
});

app.get("/api/verify", async (req, res) => {
  if (!stripe) return res.status(503).json({ paid: false });
  const id = String(req.query.id || ""), gid = String(req.query.gid || "");
  if (!okId(id) || !okGid(gid)) return res.status(400).json({ paid: false });
  try {
    const s = await stripe.checkout.sessions.retrieve(id);
    const m = s.metadata || {};
    res.json({ paid: s.payment_status === "paid" && m.gift === gid, amount: (s.amount_total || 0) / 100, collected: !!m.paid_to });
  } catch (e) { res.json({ paid: false }); }
});

// Recipient signs up with Stripe (Connect Express) so they can receive the money.
app.post("/api/onboard", async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Payments are not set up" });
  const { id, gid } = req.body || {};
  let acct = String((req.body && req.body.acct) || "");
  if (!okId(String(id)) || !okGid(String(gid)) || (acct && !/^acct_[A-Za-z0-9]+$/.test(acct))) return res.status(400).json({ error: "Bad request" });
  try {
    const s = await stripe.checkout.sessions.retrieve(id);
    if (s.payment_status !== "paid" || !s.metadata || s.metadata.gift !== gid) return res.status(400).json({ error: "Gift payment not found" });
    if (s.metadata.paid_to) return res.status(409).json({ error: "This gift was already collected" });
    if (!acct) acct = (await stripe.accounts.create({ type: "express", capabilities: { transfers: { requested: true } } })).id;
    const o = origin(req);
    const link = await stripe.accountLinks.create({
      account: acct, type: "account_onboarding",
      refresh_url: `${o}/?claim=1&acct=${acct}`,
      return_url: `${o}/?claim=1&acct=${acct}`
    });
    res.json({ url: link.url });
  } catch (e) { res.status(502).json({ error: "Could not start sign-up" }); }
});

// Pay the money out to the recipient's Stripe account, once.
app.post("/api/payout", async (req, res) => {
  if (!stripe) return res.status(503).json({ ok: false });
  const { id, gid, acct } = req.body || {};
  if (!okId(String(id)) || !okGid(String(gid)) || !/^acct_[A-Za-z0-9]+$/.test(String(acct))) return res.status(400).json({ ok: false, error: "Bad request" });
  try {
    const s = await stripe.checkout.sessions.retrieve(id, { expand: ["payment_intent"] });
    const m = s.metadata || {};
    if (s.payment_status !== "paid" || m.gift !== gid) return res.json({ ok: false, error: "Gift payment not found" });
    if (m.paid_to) return res.json({ ok: false, error: "This gift was already collected" });
    const a = await stripe.accounts.retrieve(acct);
    if (!a.details_submitted) return res.json({ ok: false, needSetup: true, error: "Finish your Stripe sign-up first" });
    // Mark first so a second request can't also pay out, then transfer (idempotent per checkout).
    await stripe.checkout.sessions.update(id, { metadata: { paid_to: acct } });
    try {
      await stripe.transfers.create({
        amount: s.amount_total, currency: s.currency, destination: acct,
        source_transaction: s.payment_intent && s.payment_intent.latest_charge,
        transfer_group: id
      }, { idempotencyKey: "payout_" + id });
    } catch (e) {
      await stripe.checkout.sessions.update(id, { metadata: { paid_to: "" } });
      return res.json({ ok: false, error: "The transfer failed. Try again in a moment." });
    }
    res.json({ ok: true, amount: s.amount_total / 100 });
  } catch (e) { res.status(502).json({ ok: false, error: "Could not pay out" }); }
});

app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.listen(process.env.PORT || 3000, () => console.log("Giftbox running"));
