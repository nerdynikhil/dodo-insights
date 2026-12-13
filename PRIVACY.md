# Privacy policy: Insights+ for Dodo Payments

_Last updated: December 13, 2026_

Insights+ for Dodo Payments ("the extension") is an unofficial browser extension. It is not affiliated with or endorsed by Dodo Payments.

## What it handles
- **Your Dodo Payments API key**, which you paste in the extension's settings.
- **Your payment, refund and product data**, which the extension downloads from the Dodo Payments API with that key. This includes amounts, currencies, dates, statuses, countries, product ids and names, and the customer details that Dodo returns with each payment.

## Where it goes
- The key and the downloaded data are stored **only in your browser** (`chrome.storage.local`) on your computer.
- The extension only sends your key to the Dodo Payments API (`live.dodopayments.com`), so that it can read your data.
- Nothing is sent to the developer or to any other server. There are no analytics, trackers, ads or remote code.
- The data is never sold, shared or transferred to anyone. It is used only to show charts and tables to you on the Dodo dashboard.

## Your control
- Settings → **Remove key & cached data** deletes the key and everything the extension has stored.
- Uninstalling the extension also deletes all of it.
- Customer names in tables are masked on screen.

For a key with the least access, create a restricted Dodo API key with read-only access to payments, refunds and products.

## Contact
Questions: open an issue at https://github.com/nerdynikhil/dodo-insights/issues
