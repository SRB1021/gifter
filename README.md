# Gifter (Giftbox)

Send a gift with a note, photo, voucher and optional money.

## Run
    npm install
    STRIPE_SECRET_KEY=sk_test_... npm start

Without `STRIPE_SECRET_KEY` the app still works; the in-page card payment is hidden and the PayPal/Venmo/etc. link-outs remain.

## Deploy on Render
Create a **Web Service** (not a static site) from this repo: build `npm install`, start `npm start`. Add env var `STRIPE_SECRET_KEY` (use a `sk_test_` key first). Optionally set `PUBLIC_URL` to your site's address. Enable Apple Pay / Google Pay in the Stripe dashboard.

Payments are held by Stripe until the recipient opens the gift, taps Claim and signs up with Stripe Connect (Express). Enable Connect in your Stripe dashboard first. Each checkout can be attached to one gift and collected once. Anyone holding a gift code can claim it, so share codes only with the recipient.
