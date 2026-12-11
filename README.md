# Dodo Insights+

Adds an **Insights+** tab to Dodo's Analytics page (app.dodopayments.com/analytics),
styled with Dodo's own design tokens (cards, Hanken Grotesk numbers, segmented
controls, smooth lime area charts with a grey previous-period line).

Sections: KPIs vs previous period · Gross volume & sales charts · Today live
(vs yesterday / last week / 7-day avg at the same time, end-of-day projection) ·
Growth (run-rate, weekday-aware month-end & 30-day forecast, CMGR, cumulative
month-vs-month, weekly/monthly tables, monthly P&L bars, AOV & success trends) ·
P&L waterfall + ratios · Mix donuts (app, where gross goes, region, plan mix,
new vs returning, payment method, settlement currency, discounts) · Unit economics
(enter ad spend/day → CAC, ROAS, net ROAS, break-even CAC, LTV) · Customers
(repeat rate, cross-app buyers, cohorts, top customers, masked) · Pricing
(plan mix, upsell rate, price realization vs US) · Geography (countries, regions,
currencies, concentration) · Checkout (funnel, method success, A/B variant,
decline reasons) · Risk (disputes, refund timing, card/billing country mismatch) ·
Timing (weekday × hour heatmap, best days) · Breakdowns · daily table + CSV.

Files: `background.js` (API + cache), `insights.js` (finance/growth stats and
charts), `content.js` (tab injection, main panel, styles).

## Install
1. Chrome → `chrome://extensions` → turn on **Developer mode** (top right).
2. **Load unpacked** → pick this `dodo-insights` folder.
3. Open Dodo → Analytics → **Insights+** → paste an API key → Save & sync.

After editing the code, click the reload icon on the extension card and refresh Dodo.

## Brand and product names
Dodo's API returns ids, not brand names. A few names are built into `content.js`; for your own,
copy `names.local.example.json` to `names.local.json` and fill in your brand/product ids
(it's git-ignored). Without it, unknown brands are named after their best-selling product, or
shown as `Brand xxxxx`.

## API key
Best: create a new restricted key in Dodo (Developer → API Keys) with read access to
Payments, Refunds and Products only. It is stored in `chrome.storage.local` and sent
only to live.dodopayments.com.

## How it works
- `background.js` lists payments (100 per call), then fetches each sale's details once
  (country, plan, USD settlement, tax). Dodo allows 240 calls/min, so the first sync of
  ~1,900 sales takes ~8 min; later syncs only fetch new/changed payments (seconds).
- `content.js` renders everything in a shadow root inside Dodo's page.
- Gross = Dodo settlement amount (EUR/GBP converted at 1.15/1.32). Matched Dodo's
  Gross Volume within 0.05% and Net Volume within ~0.5% (Nov 27 2026).
- Fees are an estimate: 4% + $0.40, +1.5% outside the US.
