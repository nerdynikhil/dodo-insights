# Chrome Web Store listing

**Name:** Insights+ for Dodo Payments
**Category:** Productivity → Tools (or "Workflow & Planning")
**Language:** English

## Summary (≤132 chars, from manifest)
Unofficial. Adds an Insights+ tab to the Dodo Payments dashboard: daily sales, growth, P&L, countries, products and checkout stats.

## Description
Insights+ adds one more tab to the Analytics page of your Dodo Payments dashboard, with the numbers Dodo doesn't show yet:

• Sales and gross volume per day, week or month, compared with the previous period
• Today, live: sales so far vs yesterday and last week at the same time, plus an end-of-day projection
• Growth: run-rate, month-end and 30-day forecasts, cumulative month-over-month chart
• P&L: where each dollar goes (net, estimated Dodo fees, tax, refunds)
• Mix: revenue by brand, region, plan, payment method, new vs returning customers
• Unit economics: enter your daily ad spend to see CAC, ROAS and break-even CAC
• Geography: sales, AOV, price realization and payment success per country
• Checkout: payment funnel, decline reasons, success by payment method
• Timing: weekday × hour heatmap of when people buy
• Daily table with CSV export

How it works
1. Create a read-only API key in Dodo (Developer → API Keys) with access to payments, refunds and products.
2. Open Analytics → Insights+ and paste the key.
3. The first sync reads each payment once (a few minutes for thousands of sales); after that only new payments are fetched.

Private by design: your key and data stay in your browser. The extension talks only to the Dodo Payments API. No analytics, no tracking, no servers of our own.

Unofficial: not affiliated with or endorsed by Dodo Payments.
Source code: https://github.com/nerdynikhil/dodo-insights

## Privacy tab
**Single purpose:** Show extra sales analytics for the user's own Dodo Payments account inside the Dodo Payments dashboard.

**Permission justifications**
- storage: Saves the user's API key, their downloaded payment data and display preferences locally so the dashboard loads instantly and only new payments need to be fetched.
- unlimitedStorage: Merchants with many thousands of payments exceed the default local storage quota; the cache stays on the user's computer.
- Host permission live.dodopayments.com: The extension reads the user's payments, refunds and products from the Dodo Payments API with the key the user provides. It sends no data anywhere else.
- Content script on app.dodopayments.com: Adds the Insights+ tab and panel to the Dodo dashboard's Analytics page.
- Remote code: No, all code is in the package.

**Data usage (check):** Financial and payment information; Authentication information (API key); Personally identifiable information (customer email/name returned by Dodo, used only to count repeat customers, shown masked).
Certify: not sold to third parties; not used for unrelated purposes; not used for creditworthiness/lending.

**Privacy policy URL:** https://github.com/nerdynikhil/dodo-insights/blob/main/PRIVACY.md

**Homepage / support URL:** https://github.com/nerdynikhil/dodo-insights

## Visibility
Unlisted (switch to Public after approval).
