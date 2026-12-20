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

app.get("/api/verify", async (req, res) => {
  if (!stripe) return res.status(503).json({ paid: false });
  const id = String(req.query.id || "");
  if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(id)) return res.status(400).json({ paid: false });
  try {
    const s = await stripe.checkout.sessions.retrieve(id);
    res.json({ paid: s.payment_status === "paid", amount: (s.amount_total || 0) / 100 });
  } catch (e) { res.json({ paid: false }); }
});

app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.listen(process.env.PORT || 3000, () => console.log("Giftbox running"));
