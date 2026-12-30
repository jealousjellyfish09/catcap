# Catcap monetization plan

Goal: earn money without ruining the free editor. Catcap is built by a
student with zero budget, so everything here uses free tiers first.

## Model: freemium, no watermark

- **Free forever:** full core editor — import, timeline, trim/split,
  transitions, effects, text, music, undo/redo, 720p + 1080p export,
  **no watermark**, no export limits, works offline.
- **Catcap Pro (paid):** extras creators happily pay for:
  - 4K (2160p) export — *implemented, gated by `src/pro.js`*
  - Batch export (queue many projects) — planned
  - Template pack (intros, captions styles, transitions) — planned
  - AI tools (auto captions, background removal, silence cut) — planned,
    likely a Pro+ subscription because AI APIs cost money per use

Never gate: existing free features, project files, or exports already made.

## Pricing (starting point, test and adjust)

- Pro lifetime: **$19–29 one-time** (indie-editor sweet spot), or
- Pro subscription: **$4–6/month** if AI features ship.
- Regional pricing on: Bangladesh/India pricing matters for our first users.

## How to sell (no company needed to start)

| Platform | Cut | License keys | Notes |
|---|---|---|---|
| Lemon Squeezy | ~5% + 50¢ | Built-in license API | Merchant of record (handles tax/VAT), popular with indie devs |
| Paddle | ~5% + 50¢ | Webhooks, DIY keys | Merchant of record, more setup |
| Gumroad | 10% | Built-in license keys | Easiest start, higher cut |
| Microsoft Store | 15% (apps) | Store licensing | Later: trust + discovery, needs $19 dev account |

Start with **Lemon Squeezy or Gumroad** (free to open, no company needed in
most cases — verify payout support for Bangladesh before committing).
Later add the Microsoft Store listing for discovery.

## License flow (current stub → real)

Today: the Pro modal accepts a key and `src/pro.js` checks only its
**format** (`CATCAP-PRO-XXXX-XXXX-XXXX`) locally. This is scaffolding,
not copy protection, and the UI says so honestly.

Real flow when the store opens:
1. Buyer pays → platform generates a license key and emails it.
2. Catcap sends the key to the platform's license API (Lemon Squeezy
   `/v1/licenses/validate`, Gumroad `/v2/licenses/verify`) once, caches
   the result + machine id locally, re-checks occasionally, works offline
   between checks.
3. Refunds/chargebacks deactivate via webhook → next online check locks Pro.

## Other revenue, later

- Template/asset packs (one-time purchases in-app via the same store).
- "Support Catcap" tip link (Ko-fi / GitHub Sponsors) in the Pro modal.
- Sponsored templates only if clearly labeled; never ads in the editor.

## What not to do

- No watermark on free exports (kills word of mouth).
- No subscription for basic editing.
- No dark patterns, no fake "your trial expired" locks on free features.
- No selling user data; Catcap is offline-first and stays that way.
