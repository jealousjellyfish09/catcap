# Catcap money plan: free forever + donations

Decision (2026-12-30, after user-feedback research): **no Pro tier, no
paywall, no watermark.** Users of video editors love auto-captions,
templates and background removal — and hate paywall surprises,
watermarks discovered at export, and billing traps. Catcap's answer:
everything free, including 4K (2160p) export, funded by optional
donations.

## How donations work

- The app has a **Donate** button (top bar, heart icon). It opens the
  owner's Patreon page in the system browser.
- The Patreon URL is an owner setting: paste it into the donate modal
  (saved to `catcap-settings.json`) or set `catcap.donateUrl` in
  `package.json` before packaging a release. It ships empty — no
  account URL is invented.
- **Patreon is the primary channel** because it pays creators in
  Bangladesh by bank transfer in taka.
- **Gumroad is the alternative** (also pays Bangladesh bank accounts
  in BDT) if a second channel is wanted later.

## What does not work from Bangladesh

- **Paytm** — India only.
- **PayPal** — Bangladesh is not on PayPal's payout country list.
- **Ko-fi** — pays only via Stripe or PayPal; neither works here.
- **Buy Me a Coffee** — payouts only in Stripe-supported countries;
  Bangladesh is not one.
- **Stripe / GitHub Sponsors** — Bangladesh not supported.

(Checked against platform country lists in Dec 2026 research; re-verify
before relying on any of these if their lists change.)

## Rules that stay

- Never watermark exports. Never gate existing features.
- No ads in the editor, no selling user data; offline-first.
- Donations are a thank-you, never a requirement: the app is fully
  functional with the donate URL unset.
