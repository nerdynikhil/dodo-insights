// Dodo Insights+ — adds an "Insights+" tab to app.dodopayments.com/analytics.
(() => {
  'use strict';

  // ---------- Known names (anything else falls back to an id) ----------
  const BRANDS = {};
  const PRODUCTS = {};
  // Very old payments can carry a business id instead of a brand id.
  const BRAND_ALIAS = {};
  // Optional private names: names.local.json (git-ignored) = { "brands": {id: name}, "products": {id: name}, "aliases": {id: brandId} }.
  const localNames = fetch(chrome.runtime.getURL('names.local.json'))
    .then((r) => (r.ok ? r.json() : {}))
    .then((j) => { Object.assign(BRANDS, j.brands || {}); Object.assign(PRODUCTS, j.products || {}); Object.assign(BRAND_ALIAS, j.aliases || {}); derivedBrands = null; if (state.data) { for (const p of state.data.payments) if (BRAND_ALIAS[p.b]) p.b = BRAND_ALIAS[p.b]; render(); } })
    .catch(() => {});
  // Names typed in Settings (chrome.storage.local "customNames"); these win over everything else.
  let customNames = { brands: {} };
  const PALETTE = ['#A6E500', '#8E51FF', '#E4E4E7', '#FF637E', '#7C86FF', '#FFB86A', '#00BBA7', '#6E6E73'];
  // Dodo settles in USD, EUR or GBP. Convert those to USD for one total.
  const SETTLE_TO_USD = { USD: 1, EUR: 1.15, GBP: 1.32 };
  // Dodo pricing: 4% + $0.40 per sale, +1.5% for international payments.
  // This is an estimate from Dodo's standard pricing; your plan may differ.
  const feeOf = (usd, cc) => usd * 0.04 + 0.4 + (cc && cc !== 'US' ? usd * 0.015 : 0);
  // Very rough USD per major unit, only for currencies with no loaded payment yet.
  const FALLBACK_FX = { USD: 1, EUR: 1.16, GBP: 1.33, CAD: 0.72, AUD: 0.66, INR: 0.0115, MXN: 0.054, BRL: 0.18 };

  const TAB_HREF = '/analytics?tab=insights';
  const state = {
    range: '30',
    group: 'day',
    brand: 'all',
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    data: null,
    sync: { type: 'idle' },
    showSettings: false,
  };

  // ---------- Background connection ----------
  let port = null;
  function getPort() {
    if (port) return port;
    port = chrome.runtime.connect({ name: 'dodo-insights' });
    port.onMessage.addListener(onBgMessage);
    port.onDisconnect.addListener(() => {
      port = null;
      // Chrome can stop the background worker mid-sync; the cache is saved as it
      // goes, so just pick up where it left off.
      if (state.sync.type === 'progress') {
        state.sync = { type: 'idle' };
        setTimeout(() => { if (host?.isConnected) maybeSync(true); }, 1500);
      }
    });
    return port;
  }
  function send(msg) {
    try { getPort().postMessage(msg); } catch { port = null; getPort().postMessage(msg); }
  }
  async function onBgMessage(msg) {
    if (msg.type === 'keyCheck') return onKeyCheck(msg);
    if (msg.type !== 'partial') state.sync = msg; // 'partial' = new data saved, sync still running
    if (msg.type === 'partial' || msg.type === 'done') await loadData();
    if (msg.type === 'done') state.sync = { type: 'idle', justDone: true };
    render();
  }

  async function loadData() {
    await localNames;
    const s = await chrome.storage.local.get(['apiKey', 'payments', 'refunds', 'meta', 'productNames', 'prefs', 'customNames']);
    state.hasKey = !!s.apiKey;
    const payments = Object.values(s.payments || {});
    for (const p of payments) if (BRAND_ALIAS[p.b]) p.b = BRAND_ALIAS[p.b];
    state.data = { payments, refunds: Object.values(s.refunds || {}), meta: s.meta || {}, productNames: s.productNames || {} };
    derivedBrands = null;
    customNames = { brands: { ...(s.customNames?.brands || {}) } };
    if (s.prefs && !state.prefsLoaded) { Object.assign(state, s.prefs); state.prefsLoaded = true; }
  }
  function savePrefs() {
    chrome.storage.local.set({ prefs: { range: state.range, group: state.group, brand: state.brand, tz: state.tz, adSpend: state.adSpend || 0 } });
  }

  // ---------- Dates ----------
  const fmtCache = {};
  function dayKey(iso, tz) {
    const f = fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }));
    return f.format(new Date(iso));
  }
  const hourCache = {};
  function hourOf(iso, tz) {
    const f = hourCache[tz] || (hourCache[tz] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }));
    return Number(f.format(new Date(iso))) % 24;
  }
  function addDays(key, n) {
    const d = new Date(key + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5); }
  function weekdayOf(key) { return new Date(key + 'T12:00:00Z').getUTCDay(); }
  function weekStart(key) { const wd = (weekdayOf(key) + 6) % 7; return addDays(key, -wd); }
  function bucketOf(key, group) { return group === 'month' ? key.slice(0, 7) : group === 'week' ? weekStart(key) : key; }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function prettyDay(key) { return `${MONTHS[+key.slice(5, 7) - 1]} ${+key.slice(8, 10)}`; }
  function prettyBucket(b, group) {
    if (group === 'month') return `${MONTHS[+b.slice(5, 7) - 1]} ${b.slice(2, 4)}`;
    return prettyDay(b);
  }
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function rangeKeys() {
    const today = dayKey(new Date().toISOString(), state.tz);
    let start;
    const r = state.range;
    if (r === 'today') start = today;
    else if (r === 'mtd') start = today.slice(0, 8) + '01';
    else if (r === 'lastmonth') {
      const firstThis = today.slice(0, 8) + '01';
      const end = addDays(firstThis, -1);
      return { start: end.slice(0, 8) + '01', end, today };
    } else if (r === 'all') start = null;
    else start = addDays(today, -(Number(r) - 1));
    return { start, end: today, today };
  }

  // ---------- Money ----------
  // fx[currency] = USD per raw Dodo amount unit, learned from payments whose
  // exact settlement is known. Avoids guessing each currency's decimals.
  function settledUsd(p) {
    if (!p.d || p.u == null) return null;
    const r = SETTLE_TO_USD[p.uc] ?? 1;
    return { gross: (p.u / 100) * r, tax: ((p.ut || 0) / 100) * r };
  }
  function buildFx(payments) {
    const acc = {};
    for (const p of payments) {
      const u = settledUsd(p);
      if (!u || !p.a) continue;
      (acc[p.c] ||= [0, 0]);
      acc[p.c][0] += u.gross;
      acc[p.c][1] += p.a;
    }
    const fx = {};
    for (const [k, v] of Object.entries(FALLBACK_FX)) fx[k] = v / 100;
    for (const [k, [usd, raw]] of Object.entries(acc)) if (raw > 0) fx[k] = usd / raw;
    return fx;
  }
  function usdOf(p, fx) {
    const u = settledUsd(p);
    if (u) return { ...u, exact: true };
    const rate = fx[p.c];
    if (rate == null) return { gross: 0, tax: 0, exact: false };
    return { gross: p.a * rate, tax: (p.tax || 0) * rate, exact: false };
  }
  const money = (v, opts = {}) => {
    const abs = Math.abs(v);
    const digits = opts.cents ?? (abs < 1000 ? 2 : 0);
    return (v < 0 ? '−$' : '$') + abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  };
  const num = (v) => Math.round(v).toLocaleString('en-US');
  const pct = (v) => (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%';

  // ---------- Stats ----------
  // Brands not listed above get the name of their best-selling product (from your own Dodo data).
  let derivedBrands = null;
  function brandFromProducts(id) {
    if (!state.data) return null;
    if (!derivedBrands) {
      const counts = {};
      for (const p of state.data.payments) if (p.b && p.pr) for (const [pid] of p.pr) { const c = (counts[p.b] ||= {}); c[pid] = (c[pid] || 0) + 1; }
      derivedBrands = {};
      for (const [b, c] of Object.entries(counts)) {
        const top = Object.entries(c).sort((x, y) => y[1] - x[1])[0]?.[0];
        const name = top && (state.data.productNames[top] || PRODUCTS[top]);
        if (name) derivedBrands[b] = name.split(/\s+[·|–-]\s+/)[0];
      }
    }
    return derivedBrands[id] || null;
  }
  function baseBrandName(id) { return BRANDS[id] || brandFromProducts(id) || 'Brand ' + String(id || '?').slice(-5); }
  function brandName(id) { return customNames.brands[id] || BRANDS[id] || brandFromProducts(id) || 'Brand ' + String(id || '?').slice(-5); }
  const localTz = () => (state.tz !== 'UTC' ? state.tz : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  function tzShort(tz) {
    try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName')?.value || tz; } catch { return tz; }
  }
  function productName(id, names) { return names[id] || PRODUCTS[id] || 'Product ' + String(id).slice(-6); }
  function flag(cc) {
    if (!cc || cc.length !== 2) return '🏳️';
    return String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
  }
  let regionNames;
  function countryName(cc) {
    try { regionNames ||= new Intl.DisplayNames(['en'], { type: 'region' }); return regionNames.of(cc) || cc; } catch { return cc; }
  }

  function compute() {
    const { payments, refunds, productNames } = state.data;
    const tz = state.tz;
    const fx = buildFx(payments);
    const { start: rStart, end, today } = rangeKeys();
    const brandOk = (b) => state.brand === 'all' || b === state.brand;

    const enriched = [];
    for (const p of payments) {
      const key = dayKey(p.t, tz);
      enriched.push({ p, key });
    }
    const earliest = enriched.reduce((m, x) => (m && m < x.key ? m : x.key), null) || today;
    const start = rStart || earliest;
    const len = daysBetween(start, end) + 1;
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(start, -len);
    const hasPrev = state.range !== 'all';

    const brandsSeen = new Map();
    for (const { p } of enriched) if (p.s === 'succeeded') brandsSeen.set(p.b, (brandsSeen.get(p.b) || 0) + 1);
    const brandOrder = [...brandsSeen.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    const brandColor = Object.fromEntries(brandOrder.map((b, i) => [b, PALETTE[i % PALETTE.length]]));

    // Customer first purchase date (all brands, all time we have) for new vs repeat.
    const firstBuy = {};
    for (const { p, key } of enriched) {
      if (p.s !== 'succeeded' || !p.e) continue;
      if (!firstBuy[p.e] || key < firstBuy[p.e].key || (key === firstBuy[p.e].key && p.t < firstBuy[p.e].t)) firstBuy[p.e] = { key, t: p.t, id: p.id };
    }

    const byId = Object.fromEntries(payments.map((p) => [p.id, p]));
    function periodStats(a, b) {
      const st = { sales: 0, gross: 0, tax: 0, fees: 0, refundsN: 0, refundsUsd: 0, attempts: 0, failed: 0, abandoned: 0, estimated: 0, newCust: 0, repeat: 0, disputes: 0 };
      for (const { p, key } of enriched) {
        if (key < a || key > b || !brandOk(p.b)) continue;
        st.attempts++;
        if (p.s === 'succeeded') {
          const u = usdOf(p, fx);
          st.sales++;
          st.gross += u.gross;
          st.tax += u.tax;
          st.fees += feeOf(u.gross, p.cc);
          if (!u.exact) st.estimated++;
          if (p.ds) st.disputes++;
          if (p.e && firstBuy[p.e]?.id === p.id) st.newCust++; else if (p.e) st.repeat++;
        } else if (p.s === 'failed') st.failed++;
        else st.abandoned++;
      }
      for (const r of refunds) {
        if (r.s !== 'succeeded') continue;
        const key = dayKey(r.t, tz);
        if (key < a || key > b) continue;
        const p = byId[r.p];
        if (p && !brandOk(p.b)) continue;
        if (!p && state.brand !== 'all') continue;
        st.refundsN++;
        st.refundsUsd += refundUsd(r, p, fx);
      }
      st.net = st.gross - st.tax - st.refundsUsd - st.fees;
      st.aov = st.sales ? st.gross / st.sales : 0;
      st.successRate = st.attempts ? st.sales / st.attempts : 0;
      st.days = daysBetween(a, b) + 1;
      return st;
    }

    const cur = periodStats(start, end);
    const prev = hasPrev ? periodStats(prevStart, prevEnd) : null;

    // Buckets
    const group = state.group;
    const bucketList = [];
    for (let k = start; k <= end; k = addDays(k, 1)) {
      const b = bucketOf(k, group);
      if (bucketList[bucketList.length - 1] !== b) bucketList.push(b);
    }
    const idx = Object.fromEntries(bucketList.map((b, i) => [b, i]));
    const salesSeries = {};
    const revSeries = {};
    for (const b of brandOrder) { salesSeries[b] = bucketList.map(() => 0); revSeries[b] = bucketList.map(() => 0); }
    const rows = Object.fromEntries(bucketList.map((b) => [b, { sales: 0, gross: 0, tax: 0, fees: 0, refunds: 0, failed: 0, abandoned: 0, byBrand: {} }]));

    // Previous period, same bucket count, for Dodo-style "Compare: previous period".
    const prevRev = bucketList.map(() => 0);
    if (hasPrev) {
      const prevBuckets = [];
      for (let k = prevStart; k <= prevEnd; k = addDays(k, 1)) {
        const b = bucketOf(k, group);
        if (prevBuckets[prevBuckets.length - 1] !== b) prevBuckets.push(b);
      }
      const pIdx = Object.fromEntries(prevBuckets.map((b, i) => [b, i]));
      for (const { p, key } of enriched) {
        if (p.s !== 'succeeded' || key < prevStart || key > prevEnd || !brandOk(p.b)) continue;
        const i = pIdx[bucketOf(key, group)];
        if (i != null && i < prevRev.length) prevRev[i] += usdOf(p, fx).gross;
      }
    }

    const hours = Array(24).fill(0);
    const weekdays = Array(7).fill(0);
    const countries = {}, plans = {}, methods = {}, campaigns = {}, statuses = {}, errors = {}, networks = {};
    const bump = (m, k, usd) => { (m[k] ||= { n: 0, usd: 0 }); m[k].n++; m[k].usd += usd; };

    for (const { p, key } of enriched) {
      if (key < start || key > end || !brandOk(p.b)) continue;
      const b = bucketOf(key, group);
      const row = rows[b];
      statuses[p.s] = (statuses[p.s] || 0) + 1;
      if (p.s !== 'succeeded') {
        if (row) { if (p.s === 'failed') row.failed++; else row.abandoned++; }
        if (p.err) bump(errors, p.err, 0);
        continue;
      }
      const u = usdOf(p, fx);
      if (row) {
        row.sales++; row.gross += u.gross; row.tax += u.tax; row.fees += feeOf(u.gross, p.cc);
        row.byBrand[p.b] = (row.byBrand[p.b] || 0) + 1;
        salesSeries[p.b][idx[b]]++;
        revSeries[p.b][idx[b]] += u.gross;
      }
      hours[hourOf(p.t, tz)]++;
      weekdays[weekdayOf(key)]++;
      bump(countries, p.cc || (p.d ? '??' : '…'), u.gross);
      if (p.pr && p.pr.length) for (const [pid] of p.pr) bump(plans, productName(pid, productNames), u.gross / p.pr.length);
      else bump(plans, p.d ? 'Unknown' : 'Loading…', u.gross);
      bump(methods, prettyMethod(p.pm), u.gross);
      if (p.cn) bump(networks, p.cn.replace(/_/g, ' '), u.gross);
      const tags = [];
      if (p.md?.sale) tags.push('sale: ' + p.md.sale);
      if (p.md?.checkout_variant) tags.push('checkout ' + p.md.checkout_variant);
      if (p.md?.utm_campaign) tags.push('utm: ' + p.md.utm_campaign);
      if (p.dc) tags.push('discount ' + p.dc.slice(-6));
      if (!tags.length) tags.push('(none)');
      for (const t of tags) bump(campaigns, t, u.gross);
    }
    for (const r of refunds) {
      if (r.s !== 'succeeded') continue;
      const key = dayKey(r.t, tz);
      if (key < start || key > end) continue;
      const p = byId[r.p];
      if ((p && !brandOk(p.b)) || (!p && state.brand !== 'all')) continue;
      const row = rows[bucketOf(key, group)];
      if (row) row.refunds += refundUsd(r, p, fx);
    }

    // Weekday averages: divide by how many of that weekday are in the range.
    const wdCount = Array(7).fill(0);
    for (let k = start; k <= end; k = addDays(k, 1)) wdCount[weekdayOf(k)]++;
    const wdAvg = weekdays.map((v, i) => (wdCount[i] ? v / wdCount[i] : 0));

    // Month pace (always for the current calendar month, current brand filter)
    const monthStart = today.slice(0, 8) + '01';
    const mtd = periodStats(monthStart, today);
    const dim = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).getUTCDate();
    const dayFrac = (() => {
      const now = new Date();
      const h = hourOf(now.toISOString(), tz);
      const m = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, minute: '2-digit' }).format(now));
      return (h * 60 + m) / 1440;
    })();
    const elapsed = daysBetween(monthStart, today) + Math.max(dayFrac, 0.05);
    const pace = { gross: (mtd.gross / elapsed) * dim, sales: (mtd.sales / elapsed) * dim, mtd };

    const detailed = payments.filter((p) => p.s === 'succeeded' && p.d).length;
    const succeeded = payments.filter((p) => p.s === 'succeeded').length;

    return { prevRev, hasPrev, brandColor, tz, x: { enriched, fx, byId, firstBuy, brandOk, refunds, allBrands: state.brand === 'all' }, start, end, today, prevStart, prevEnd, cur, prev, bucketList, salesSeries, revSeries, rows, brandOrder, brandColor, hours, wdAvg, countries, plans, methods, campaigns, statuses, errors, networks, pace, detailed, succeeded, group };
  }

  function refundUsd(r, p, fx) {
    const u = p && settledUsd(p);
    if (u && p.a) return (r.a / p.a) * u.gross;
    return r.a * (fx[r.c] ?? 0);
  }
  function prettyMethod(m) {
    const map = { apple_pay: 'Apple Pay', google_pay: 'Google Pay', credit: 'Card (credit)', debit: 'Card (debit)', card: 'Card', upi_collect: 'UPI', upi_intent: 'UPI', stripe_link: 'Link', we_chat_pay: 'WeChat Pay', pix: 'Pix', crypto_currency: 'Crypto', naver_pay: 'Naver Pay', bancontact_card: 'Bancontact', revolut_pay: 'Revolut Pay', touch_n_go: "Touch 'n Go", gcash: 'GCash', blik: 'BLIK', satispay: 'Satispay', amazon_pay: 'Amazon Pay', cashapp: 'Cash App', klarna: 'Klarna', afterpay_clearpay: 'Afterpay', affirm: 'Affirm', wallet: 'Wallet', ideal: 'iDEAL', bancontact: 'Bancontact', sepa: 'SEPA' };
    if (!m || m === 'unknown') return 'Not chosen (left checkout)';
    return map[m] || String(m).replace(/_/g, ' ');
  }

  // ---------- Rendering helpers ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function delta(curV, prevV, invert = false) {
    if (prevV == null) return '';
    if (!prevV) return curV ? '<span class="d up">new</span>' : '';
    const ch = (curV - prevV) / prevV;
    const good = invert ? ch < 0 : ch > 0;
    const cls = Math.abs(ch) < 0.005 ? 'flat' : good ? 'up' : 'down';
    return `<span class="d ${cls}">${ch > 0 ? '▲' : ch < 0 ? '▼' : '•'} ${Math.abs(ch * 100).toFixed(Math.abs(ch) < 0.1 ? 1 : 0)}%</span>`;
  }

  const INFO = '<svg class="info" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>';
  function kpi(label, value, sub, d, hint) {
    return `<section class="kpi"><h3>${label}${hint ? `<span class="hint" title="${esc(hint)}">${INFO}</span>` : ''}</h3><div class="kv">${value}</div><div class="ks">${d || ''}${sub ? `<span>${sub}</span>` : ''}</div></section>`;
  }

  // Round axis: ~3-4 ticks on 1/2/2.5/5 steps, like Dodo's charts ($0, $10k, $20k).
  function niceScale(v, ticks = 3) {
    if (!(v > 0)) return { max: 1, step: 1 };
    const raw = v / ticks;
    const p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= raw);
    return { max: Math.ceil(v / step - 1e-9) * step, step };
  }
  const niceMax = (v) => niceScale(v).max;

  // Stacked bar chart. series: [{name,color,values}], labels: [...]
  function barChart(id, { labels, series, fmt = num, avgLine = 0, tipTitle = (i) => labels[i], height = 240, W = 1000 }) {
    const H = height, padL = 56, padR = 8, padT = 12, padB = 28;
    const n = labels.length;
    const totals = labels.map((_, i) => series.reduce((s, x) => s + (x.values[i] || 0), 0));
    const sc = niceScale(Math.max(...totals, 0));
    const max = sc.max;
    const cw = (W - padL - padR) / Math.max(n, 1);
    const bw = Math.max(1, Math.min(42, cw * 0.72));
    const y = (v) => padT + (H - padT - padB) * (1 - v / max);
    let g = '';
    for (let v = 0; v <= max + 1e-9; v += sc.step) {
      g += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="grid${v === 0 ? ' base' : ''}"/><text x="${padL - 10}" y="${y(v) + 4}" class="ax" text-anchor="end">${esc(fmt(v, true))}</text>`;
    }
    let bars = '';
    for (let i = 0; i < n; i++) {
      const x = padL + i * cw + (cw - bw) / 2;
      let acc = 0;
      series.forEach((s, si) => {
        const v = s.values[i] || 0;
        if (!v) return;
        const y1 = y(acc + v), y0 = y(acc);
        const top = series.slice(si + 1).every((q) => !(q.values[i] || 0));
        bars += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.5, y0 - y1).toFixed(1)}" fill="${s.color}" ${top ? `rx="${Math.min(3, bw / 3)}"` : ''}/>`;
        acc += v;
      });
    }
    let line = '';
    if (avgLine && n > avgLine) {
      const pts = [];
      for (let i = avgLine - 1; i < n; i++) {
        let s = 0; for (let j = i - avgLine + 1; j <= i; j++) s += totals[j];
        pts.push(`${(padL + i * cw + cw / 2).toFixed(1)},${y(s / avgLine).toFixed(1)}`);
      }
      line = `<polyline points="${pts.join(' ')}" class="avg"/>`;
    }
    const step = Math.ceil(n / (W < 800 ? 6 : 8));
    let xl = '';
    for (let i = 0; i < n; i += step) xl += `<text x="${padL + i * cw + cw / 2}" y="${H - 6}" class="ax" text-anchor="middle">${esc(labels[i])}</text>`;
    let hov = '';
    for (let i = 0; i < n; i++) hov += `<rect x="${padL + i * cw}" y="${padT}" width="${cw}" height="${H - padT - padB}" class="hz" data-chart="${id}" data-i="${i}"/>`;
    chartTips[id] = (i) => {
      const parts = series.filter((s) => s.values[i]).map((s) => `<div class="tr"><i style="background:${s.color}"></i>${esc(s.name)}<b>${esc(fmt(s.values[i]))}</b></div>`);
      return `<div class="tt-h">${esc(tipTitle(i))}</div>${parts.join('')}${series.length > 1 ? `<div class="tr tot">Total<b>${esc(fmt(totals[i]))}</b></div>` : ''}`;
    };
    return `<svg viewBox="0 0 ${W} ${H}" class="chart bars">${g}${bars}${line}${xl}${hov}</svg>`;
  }
  const chartTips = {};

  function table(title, map, totalN, { limit = 12, label = (k) => esc(k), money: showMoney = true } = {}) {
    const entries = Object.entries(map).sort((a, b) => b[1].n - a[1].n);
    if (!entries.length) return `<div class="card"><h3>${title}</h3><div class="empty">No sales in this range</div></div>`;
    const max = entries[0][1].n;
    const rowsHtml = entries.slice(0, limit).map(([k, v]) => `
      <div class="row"><div class="bar" style="width:${(v.n / max) * 100}%"></div>
        <span class="rk">${label(k)}</span><span class="rn">${num(v.n)}</span><span class="rp">${totalN ? pct(v.n / totalN) : ''}</span>${showMoney ? `<span class="ru">${money(v.usd)}</span>` : ''}
      </div>`).join('');
    const more = entries.length > limit ? `<div class="more">+ ${entries.length - limit} more</div>` : '';
    return `<div class="card"><h3>${title}</h3><div class="rows">${rowsHtml}</div>${more}</div>`;
  }

  // ---------- Panel ----------
  let host = null, root = null;
  function makeHost() {
    host = document.createElement('div');
    host.setAttribute('data-di-keep', '');
    host.id = 'dodo-insights-host';
    root = host.attachShadow({ mode: 'open' });
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('mousemove', onMove);
    root.addEventListener('mouseleave', () => { const t = root.querySelector('.tt'); if (t) t.style.display = 'none'; clearHover(); }, true);
    return host;
  }


  // Dodo's dashboard is light now (Dec 2026). Charts were drawn for the old dark theme,
  // so swap the greys that only read on dark backgrounds. Brand lime stays (Dodo uses #ABE711).
  const isDark = () => document.documentElement.classList.contains('dark');
  const LIGHT_SWAP = [[/#4b4b4b/gi, '#cfcfcf'], [/#e4e4e7/gi, '#a1a1aa'], [/#555(?![0-9a-f])/gi, '#c4c4c4'], [/#ffb86a/gi, '#fb9a3c']];
  const themeColors = (html) => isDark() ? html : LIGHT_SWAP.reduce((h, [re, to]) => h.replace(re, to), html);

  // Dodo's new cards: a grey frame holding the title, and a white panel with the content.
  function polish() {
    for (const card of root.querySelectorAll('.card, .kpi')) {
      if (card.querySelector(':scope > .cb')) continue;
      const kids = [...card.childNodes];
      const head = card.firstElementChild && (card.firstElementChild.matches('h3, .ch') ? card.firstElementChild : null);
      const body = document.createElement('div');
      body.className = 'cb';
      for (const k of kids) if (k !== head) body.appendChild(k);
      if (head) head.classList.add('chd');
      card.appendChild(body);
    }
  }
  function paint(html) { root.innerHTML = themeColors(html); polish(); }

  function syncLine() {
    const s = state.sync;
    const meta = state.data?.meta || {};
    if (s.type === 'progress') {
      if (s.phase === 'details') {
        const p = s.total ? s.done / s.total : 0;
        const eta = s.etaSec > 90 ? `${Math.round(s.etaSec / 60)} min` : `${s.etaSec}s`;
        return `<div class="sync on"><div class="pb"><div style="width:${(p * 100).toFixed(1)}%"></div></div>Loading payment details ${num(s.done)} / ${num(s.total)} · about ${eta} left (Dodo allows 240 calls/min). Numbers fill in as it goes.</div>`;
      }
      return `<div class="sync on"><div class="pb ind"><div></div></div>Reading ${s.phase === 'refunds' ? 'refunds' : 'payments'}… ${s.done ? num(s.done) : ''}</div>`;
    }
    if (s.type === 'error') return `<div class="sync err">⚠️ ${esc(s.message)} ${/key|401|permission/i.test(s.message) ? '<button class="btn" data-act="settings">Open settings</button>' : ''}</div>`;
    if (state.keyCheck?.status === 'good' && !meta.syncedAt) return `<div class="sync good">✓ ${esc(state.keyCheck.message)}</div>`;
    if (meta.syncedAt) return `<div class="sync">Synced ${timeAgo(meta.syncedAt)} · ${num(state.data.payments.length)} payments cached</div>`;
    return '';
  }
  function timeAgo(iso) {
    const s = (Date.now() - new Date(iso)) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }

  function namesHtml() {
    const ids = [...new Set((state.data?.payments || []).map((p) => p.b).filter(Boolean))];
    if (!ids.length) return '';
    return `<h3 style="margin-top:14px">Brand names</h3><p class="muted">Dodo only gives ids. Name your brands here; names stay in this browser.</p>
      ${ids.map((id) => `<div class="keyrow"><input type="text" data-brand="${esc(id)}" value="${esc(customNames.brands[id] || '')}" placeholder="${esc(baseBrandName(id))}" autocomplete="off" spellcheck="false"></div>`).join('')}
      <div class="keyrow"><button class="btn" data-act="savenames">Save names</button></div>`;
  }
  function settingsHtml(first) {
    return `<div class="card setup">
      <h3>${first ? 'Connect your Dodo account' : 'Settings'}</h3>
      <p>Paste a Dodo API key (Developer → API Keys). A <b>read-only</b> key with <code>payments:read</code> is enough; add <code>products:read</code> to show product names. The key is stored only in this browser and sent only to live.dodopayments.com.</p>
      <div class="keyrow"><input type="password" id="di-key" placeholder="${state.hasKey ? '•••••••• (saved — paste to replace)' : 'Paste API key'}" autocomplete="off" spellcheck="false"><button class="btn pri" data-act="savekey" ${state.keyCheck?.status === 'checking' ? 'disabled' : ''}>${state.keyCheck?.status === 'checking' ? 'Checking…' : 'Save & sync'}</button></div>
      ${state.keyCheck && state.keyCheck.status !== 'good' ? `<div class="kc ${state.keyCheck.status}">${state.keyCheck.status === 'bad' ? '✗ ' : ''}${esc(state.keyCheck.message)}</div>` : ''}
      ${state.hasKey ? `<div class="keyrow"><button class="btn" data-act="resync">Re-download everything</button><button class="btn danger" data-act="forget">Remove key & cached data</button></div>` : ''}
      ${namesHtml()}
      <p class="muted">First sync reads every payment's details once (country, plan, USD amount), so it takes a few minutes. After that only new payments are fetched.</p>
    </div>`;
  }

  function render() {
    if (!root) return;
    const keepScroll = root.querySelector('.daily-wrap')?.scrollTop;
    if (!state.data) { paint(`<style>${CSS}</style><div class="wrap"><div class="empty">Loading…</div></div>`); return; }
    if (!state.hasKey) { paint(`<style>${CSS}</style><div class="wrap">${settingsHtml(true)}${syncLine()}</div>`); restoreKeyInput(); return; }

    const c = compute();
    const H = {
      usdOf, feeOf, refundUsd, dayKey, hourOf, addDays, daysBetween, weekdayOf, weekStart, prettyDay, brandName, tzShort, countryName, flag,
      money, num, pct, esc, barChart, niceMax, niceScale, chartTips, WD, MONTHS, prettyMethod,
      productName: (id) => productName(id, state.data.productNames),
    };
    let XH;
    try {
      const xopts = { adSpend: state.adSpend || 0 };
      XH = globalThis.DIExtra.html(c, globalThis.DIExtra.compute(c, H, xopts), H, xopts);
    } catch (err) {
      console.error('[Dodo Insights+]', err);
      XH = { nav: '', top: `<div class="note">Some extra stats failed to load: ${esc(err.message)}</div>`, bottom: '' };
    }
    const brands = new Map();
    for (const p of state.data.payments) if (p.s === 'succeeded') brands.set(p.b, true);
    const brandOpts = [`<option value="all">All products</option>`, ...[...brands.keys()].map((b) => `<option value="${esc(b)}" ${state.brand === b ? 'selected' : ''}>${esc(brandName(b))}</option>`)].join('');
    const ranges = [['today', 'Today'], ['7', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['mtd', 'This month'], ['lastmonth', 'Last month'], ['all', 'All time']];
    const rangeOpts = ranges.map(([v, l]) => `<option value="${v}" ${state.range === v ? 'selected' : ''}>${l}</option>`).join('');
    const ICON = {
      cal: '<path d="M8 2v4M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/>',
      box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
      clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
      sync: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
      gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
      down: '<path d="m6 9 6 6 6-6"/>',
      csv: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    };
    const ic = (k, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
    const sel = (ctl, icon, optsHtml) => `<label class="sel">${ic(icon)}<select data-ctl="${ctl}">${optsHtml}</select>${ic('down', 'chev')}</label>`;
    const syncing = state.sync.type === 'progress';
    const groups = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([v, l]) => `<button class="seg ${state.group === v ? 'on' : ''}" data-group="${v}">${l}</button>`).join('');

    const P = c.prev;
    const cur = c.cur;
    const est = cur.estimated ? `<div class="note">≈ ${num(cur.estimated)} of ${num(cur.sales)} sales still use an estimated exchange rate until their details load.</div>` : '';
    const rangeText = c.start === c.end ? prettyDay(c.start) : `${prettyDay(c.start)} – ${prettyDay(c.end)}${c.end === c.today ? ' (today partial)' : ''}`;
    const prevText = P ? `vs ${prettyDay(c.prevStart)} – ${prettyDay(c.prevEnd)}` : '';

    const kpis = [
      kpi('Sales', num(cur.sales), `${(cur.sales / cur.days).toFixed(1)}/day`, P && delta(cur.sales, P.sales)),
      kpi('Gross volume', money(cur.gross), 'incl. tax, USD', P && delta(cur.gross, P.gross), 'Settlement amount in USD, before Dodo fees'),
      kpi('Net revenue', money(cur.net), `tax ${money(cur.tax, { cents: 0 })} · fees ≈${money(cur.fees, { cents: 0 })} · refunds ${money(cur.refundsUsd, { cents: 0 })}`, P && delta(cur.net, P.net), 'Gross − tax − refunds − estimated Dodo fees (4% + 40¢, +1.5% outside the US). Fees are an estimate; your actual Dodo pricing may differ.'),
      kpi('Avg order', money(cur.aov), `${money(cur.gross / cur.days)}/day`, P && delta(cur.aov, P.aov)),
      kpi('Refunds', num(cur.refundsN), cur.sales ? `${pct(cur.refundsN / cur.sales)} of sales · ${money(cur.refundsUsd)}` : money(cur.refundsUsd), P && delta(cur.refundsN, P.refundsN, true)),
      kpi('Payment success', pct(cur.successRate), `${num(cur.failed)} failed · ${num(cur.abandoned)} not completed`, P && delta(cur.successRate, P.successRate), 'Succeeded ÷ all payment attempts'),
      kpi('New customers', num(cur.newCust), `${num(cur.repeat)} repeat buyers`, P && delta(cur.newCust, P.newCust)),
      kpi('This month pace', money(c.pace.gross), `${money(c.pace.mtd.gross)} so far · ~${num(c.pace.sales)} sales`, '', 'Month-to-date gross projected to the full month at the current daily rate'),
    ].join('');

    const labels = c.bucketList.map((b) => prettyBucket(b, c.group));
    const tipTitle = (i) => {
      const b = c.bucketList[i];
      if (c.group === 'day') return `${WD[weekdayOf(b)]} ${prettyDay(b)}${b === c.today ? ' (so far)' : ''}`;
      if (c.group === 'week') return `Week of ${prettyDay(b)}`;
      return prettyBucket(b, 'month');
    };
    const sSeries = c.brandOrder.filter((b) => state.brand === 'all' || b === state.brand).map((b) => ({ name: brandName(b), color: c.brandColor[b], values: c.salesSeries[b] }));
    const rSeries = c.brandOrder.filter((b) => state.brand === 'all' || b === state.brand).map((b) => ({ name: brandName(b), color: c.brandColor[b], values: c.revSeries[b] }));
    const cardFoot = () => `<div class="cf"><span>${state.data.meta?.syncedAt ? `Updated ${timeAgo(state.data.meta.syncedAt)}` : 'Not synced yet'}</span><button class="ib sm" data-act="sync" title="Sync now">${ic('sync')}</button></div>`;
    const moneyAxis = (v, axis) => (axis ? (v >= 1000 ? '$' + (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : '$' + Math.round(v)) : money(v));
    const legend = sSeries.length > 1 ? `<div class="legend">${sSeries.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}${c.group === 'day' && labels.length > 7 ? '<span><i class="ln"></i>7-day average</span>' : ''}</div>` : (c.group === 'day' && labels.length > 7 ? '<div class="legend"><span><i class="ln"></i>7-day average</span></div>' : '');
    const unit = { day: 'day', week: 'week', month: 'month' }[c.group];

    const hourLabels = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
    const tzS = tzShort(state.tz);

    // Daily table (newest first)
    const brandCols = c.brandOrder.filter((b) => state.brand === 'all' || b === state.brand);
    const tRows = [...c.bucketList].reverse().map((b) => {
      const r = c.rows[b];
      return `<tr><td>${esc(c.group === 'day' ? `${WD[weekdayOf(b)]} ${prettyDay(b)}` : tipTitle(c.bucketList.indexOf(b)))}</td>${brandCols.length > 1 ? brandCols.map((br) => `<td class="n">${r.byBrand[br] || ''}</td>`).join('') : ''}<td class="n b">${r.sales}</td><td class="n">${money(r.gross, { cents: 0 })}</td><td class="n">${money(r.gross - r.tax - r.refunds - r.fees, { cents: 0 })}</td><td class="n">${r.refunds ? money(r.refunds, { cents: 0 }) : ''}</td><td class="n dim">${r.failed || ''}</td><td class="n dim">${r.abandoned || ''}</td></tr>`;
    }).join('');
    const thBrands = brandCols.length > 1 ? brandCols.map((b) => `<th class="n">${esc(brandName(b))}</th>`).join('') : '';

    const statusMap = Object.fromEntries(Object.entries(c.statuses).map(([k, v]) => [k, { n: v, usd: 0 }]));

    paint(`<style>${CSS}${globalThis.DIExtra?.css || ''}</style>
    <div class="wrap">
      <div class="top">
        <h2 class="h2">Insights+</h2>
        <div class="right">
          <div class="segs">${groups}</div>
          ${sel('range', 'cal', rangeOpts)}
          ${sel('brand', 'box', brandOpts)}
          ${sel('tz', 'clock', `<option value="${esc(localTz())}" ${state.tz !== 'UTC' ? 'selected' : ''}>Local (${esc(tzShort(localTz()))})</option><option value="UTC" ${state.tz === 'UTC' ? 'selected' : ''}>UTC</option>`)}
          <button class="ib ${syncing ? 'spin' : ''}" data-act="sync" title="Sync now" ${syncing ? 'disabled' : ''}>${ic('sync')}</button>
          <button class="ib ${state.showSettings ? 'on' : ''}" data-act="settings" title="Settings">${ic('gear')}</button>
        </div>
      </div>
      <div class="range">${rangeText} <span>${prevText}</span></div>
      ${syncLine()}
      ${state.showSettings ? settingsHtml(false) : ''}
      ${XH.nav}
      <div class="kpis">${kpis}</div>
      ${est}
      <div class="grid2 main">
        <section class="card chartcard"><div class="ch"><h3>Gross Volume</h3>${P ? `<div class="legend"><span><i style="background:#A6E500"></i>This period</span><span><i style="background:#4b4b4b"></i>Previous</span></div>` : ''}</div>
          <div class="big">${money(cur.gross)} ${P ? delta(cur.gross, P.gross) : ''}</div>
          ${globalThis.DIExtra.lineChart(H, 'rev', { labels, series: [{ name: 'Gross volume', color: '#A6E500', values: c.bucketList.map((_, i) => rSeries.reduce((a, s0) => a + (s0.values[i] || 0), 0)), area: true }, ...(P ? [{ name: 'Previous period', color: '#4b4b4b', values: c.prevRev, under: true }] : [])], fmt: moneyAxis, tipTitle, height: 210, W: 560 })}
          ${cardFoot()}</section>
        <section class="card chartcard"><div class="ch"><h3>Sales</h3>${legend}</div>
          <div class="big">${num(cur.sales)} ${P ? delta(cur.sales, P.sales) : ''}</div>
          ${barChart('sales', { labels, series: sSeries, avgLine: c.group === 'day' ? 7 : 0, tipTitle, height: 210, W: 560 })}
          ${cardFoot()}</section>
      </div>
      ${XH.top}
      <section class="sec" id="sec-breakdowns"><div class="sech"><h2>Breakdowns</h2><p>For the selected range.</p></div>
      <div class="grid2">
        <div class="card"><div class="ch"><h3>Sales by hour (${tzS})</h3></div>${barChart('hour', { labels: hourLabels, series: [{ name: 'Sales', color: '#A6E500', values: c.hours }], height: 200, W: 560, tipTitle: (i) => `${hourLabels[i]}:00–${hourLabels[i]}:59 ${tzS}` })}</div>
        <div class="card"><div class="ch"><h3>Average sales by weekday</h3></div>${barChart('wd', { labels: [1, 2, 3, 4, 5, 6, 0].map((d) => WD[d]), series: [{ name: 'Avg sales', color: '#8E51FF', values: [1, 2, 3, 4, 5, 6, 0].map((d) => +c.wdAvg[d].toFixed(1)) }], fmt: (v) => (Math.round(v * 10) / 10).toString(), height: 200, W: 560 })}</div>
      </div>
      <div class="grid3">
        ${table('Countries', c.countries, cur.sales, { label: (k) => (k === '…' ? 'Loading…' : k === '??' ? 'Unknown' : `${flag(k)} ${esc(countryName(k))}`) })}
        ${table('Plans', c.plans, cur.sales)}
        ${table('Payment methods', c.methods, cur.sales)}
        ${table('Campaigns & tags', c.campaigns, cur.sales)}
        ${table('Card networks', c.networks, cur.sales)}
        ${table('Payment attempts', statusMap, cur.attempts, { money: false, label: (k) => esc({ succeeded: '✅ Succeeded', failed: '❌ Failed', requires_payment_method: '⏸ Not completed', requires_customer_action: '🔐 Needs 3DS', cancelled: 'Cancelled', processing: 'Processing' }[k] || k) })}
      </div></section>
      ${XH.bottom}
      <div class="card sec" id="sec-daily">
        <div class="ch"><h3>${{ day: 'Daily', week: 'Weekly', month: 'Monthly' }[c.group]} breakdown</h3><button class="btn" data-act="csv">${ic('csv')}Export CSV</button></div>
        <div class="daily-wrap"><table class="daily"><thead><tr><th>${unit[0].toUpperCase() + unit.slice(1)}</th>${thBrands}<th class="n">Sales</th><th class="n">Gross</th><th class="n">Net</th><th class="n">Refunds</th><th class="n">Failed</th><th class="n">Not completed</th></tr></thead><tbody>${tRows}</tbody></table></div>
      </div>
      <div class="foot">Insights+ (unofficial) · ${num(c.detailed)} / ${num(c.succeeded)} sales with full details · Net ≈ gross − tax − refunds − estimated Dodo fees (4% + 40¢, +1.5% international)</div>
      <div class="tt"></div>
    </div>`);
    if (keepScroll) root.querySelector('.daily-wrap').scrollTop = keepScroll;
    restoreKeyInput();
    state.lastCompute = c;
  }

  // Re-renders replace the DOM; keep whatever is typed in the key box.
  let typedKey = '';
  function restoreKeyInput() {
    const inp = root.getElementById('di-key');
    if (!inp) return;
    inp.value = typedKey || state.keyCheck?.key || '';
    inp.addEventListener('input', () => { typedKey = inp.value; if (state.keyCheck?.status === 'bad') { state.keyCheck = null; root.querySelector('.kc')?.remove(); } });
  }

  let hoverSvg = null;
  function clearHover() {
    if (!hoverSvg) return;
    const xh = hoverSvg.querySelector('.xh');
    if (xh) xh.style.display = 'none';
    const g = hoverSvg.querySelector('.xdots');
    if (g) g.innerHTML = '';
    hoverSvg = null;
  }
  function onMove(e) {
    const t = root.querySelector('.tt');
    if (!t) return;
    const el = e.composedPath()[0];
    if (!(el instanceof Element) || !el.classList.contains('hz')) { t.style.display = 'none'; clearHover(); return; }
    const fn = chartTips[el.dataset.chart];
    if (!fn) return;
    const svg = el.ownerSVGElement;
    if (svg && svg !== hoverSvg) clearHover();
    hoverSvg = svg;
    const xh = svg?.querySelector('.xh');
    if (xh && el.dataset.cx) {
      xh.setAttribute('x1', el.dataset.cx); xh.setAttribute('x2', el.dataset.cx); xh.style.display = 'block';
      const g = svg.querySelector('.xdots');
      if (g) g.innerHTML = (el.dataset.pts || '').split(';').filter(Boolean).map((pt) => { const [yy, col] = pt.split('|'); return `<circle cx="${el.dataset.cx}" cy="${yy}" r="5" fill="${col}" stroke="${isDark() ? '#0d0d0d' : '#fff'}" stroke-width="2"/>`; }).join('');
    }
    t.innerHTML = themeColors(fn(Number(el.dataset.i)));
    t.style.display = 'block';
    const wrap = root.querySelector('.wrap').getBoundingClientRect();
    let x = e.clientX - wrap.left + 14, y = e.clientY - wrap.top + 14;
    if (x + t.offsetWidth > wrap.width) x = e.clientX - wrap.left - t.offsetWidth - 14;
    t.style.left = x + 'px';
    t.style.top = y + 'px';
  }

  async function onClick(e) {
    const el = e.composedPath().find((n) => n instanceof Element && (n.dataset?.range || n.dataset?.group || n.dataset?.act || n.dataset?.jump));
    if (!el) return;
    if (el.dataset.jump) { root.getElementById(el.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (el.dataset.range) { state.range = el.dataset.range; savePrefs(); render(); maybeSync(); return; }
    if (el.dataset.group) { state.group = el.dataset.group; savePrefs(); render(); return; }
    const act = el.dataset.act;
    if (act === 'settings') { state.showSettings = !state.showSettings; render(); }
    else if (act === 'sync') maybeSync(true);
    else if (act === 'savenames') {
      const brands = {};
      for (const inp of root.querySelectorAll('input[data-brand]')) { const v = inp.value.trim(); if (v) brands[inp.dataset.brand] = v; }
      customNames = { brands };
      chrome.storage.local.set({ customNames });
      render();
    }
    else if (act === 'spend') {
      const v = parseFloat(root.getElementById('di-spend')?.value);
      state.adSpend = Number.isFinite(v) && v > 0 ? v : 0;
      savePrefs();
      render();
      root.getElementById('sec-unit')?.scrollIntoView({ block: 'start' });
    }
    else if (act === 'savekey') {
      const v = root.getElementById('di-key').value.trim();
      if (!v) { state.keyCheck = { status: 'bad', message: 'Paste a key first.' }; render(); return; }
      state.keyCheck = { status: 'checking', message: 'Checking the key with Dodo…', key: v };
      render();
      send({ type: 'checkKey', key: v });
    } else if (act === 'resync') {
      await chrome.storage.local.remove(['payments', 'refunds', 'meta']);
      state.showSettings = false;
      await loadData();
      render();
      maybeSync(true);
    } else if (act === 'forget') {
      if (!confirm('Remove the API key and all cached payment data from this browser?')) return;
      await chrome.storage.local.clear();
      state.showSettings = false;
      await loadData();
      render();
    } else if (act === 'csv') exportCsv();
  }
  function onChange(e) {
    const el = e.composedPath()[0];
    const ctl = el?.dataset?.ctl;
    if (ctl !== 'brand' && ctl !== 'tz' && ctl !== 'range') return; // e.g. the API key box losing focus
    if (ctl === 'range') { state.range = el.value; savePrefs(); render(); maybeSync(); return; }
    if (ctl === 'brand') state.brand = el.value;
    if (ctl === 'tz') state.tz = el.value;
    savePrefs();
    render();
  }

  async function onKeyCheck(r) {
    const key = state.keyCheck?.key;
    if (!key) return;
    if (!r.ok) {
      state.keyCheck = { status: 'bad', message: r.message, key };
      render();
      return;
    }
    await chrome.storage.local.set({ apiKey: key });
    const msgs = ['Key works.'].concat(r.warnings || []);
    state.keyCheck = { status: 'good', message: msgs.join(' ') };
    state.showSettings = false;
    await loadData();
    render();
    maybeSync(true);
  }

  function exportCsv() {
    const c = state.lastCompute;
    if (!c) return;
    const brandCols = c.brandOrder.filter((b) => state.brand === 'all' || b === state.brand);
    const lines = [['period', ...brandCols.map(brandName), 'sales', 'gross_usd', 'tax_usd', 'est_fees_usd', 'refunds_usd', 'net_usd', 'failed', 'not_completed'].join(',')];
    for (const b of c.bucketList) {
      const r = c.rows[b];
      lines.push([b, ...brandCols.map((br) => r.byBrand[br] || 0), r.sales, r.gross.toFixed(2), r.tax.toFixed(2), r.fees.toFixed(2), r.refunds.toFixed(2), (r.gross - r.tax - r.refunds - r.fees).toFixed(2), r.failed, r.abandoned].join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `dodo-${state.group}-${c.start}_${c.end}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // Decide what to fetch: only what the selected range needs, and only new payments
  // when the cache already covers it.
  function maybeSync(force = false) {
    if (!state.hasKey || state.sync.type === 'progress') return;
    const meta = state.data?.meta || {};
    const { start } = rangeKeys();
    let neededISO = null;
    if (start) {
      const len = daysBetween(start, rangeKeys().end) + 1;
      neededISO = addDays(start, -len - 1) + 'T00:00:00Z';
    }
    const covered = meta.coveredSince === 'all' || (neededISO && meta.coveredSince && meta.coveredSince <= neededISO);
    const fresh = meta.syncedAt && Date.now() - new Date(meta.syncedAt) < 5 * 60e3;
    if (covered && fresh && !force) return;
    let since = neededISO;
    if (covered && meta.syncedAt) {
      const recent = new Date(new Date(meta.syncedAt) - 3 * 864e5).toISOString();
      since = neededISO && neededISO > recent ? neededISO : recent;
    }
    state.sync = { type: 'progress', phase: 'list', done: 0 };
    render();
    send({ type: 'sync', sinceISO: since });
  }

  // ---------- Mounting into Dodo's page ----------
  // Dodo's Analytics page (Dec 2026 redesign) uses Base UI tabs:
  //   <div Tabs root> [ <div role=tablist> buttons… <span data-slot=tab-indicator>, <div role=tabpanel> ]
  // The URL still carries the tab (?tab=recovery, none for Revenue).
  const isOurs = () => location.pathname === '/analytics' && new URLSearchParams(location.search).get('tab') === 'insights';
  const tabSlug = (name) => name.trim().toLowerCase().replace(/\s+/g, '-');

  function analyticsTablist() {
    for (const list of document.querySelectorAll('[role=tablist]')) {
      const names = [...list.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim());
      if (names.includes('Recovery') || names.includes('Revenue')) return list;
    }
    return null;
  }

  function addTabs() {
    const list = analyticsTablist();
    if (!list || list.querySelector('[data-di-tab]')) return;
    const native = [...list.querySelectorAll('[role=tab]')];
    const model = native.find((t) => !t.hasAttribute('data-active')) || native[0];
    if (!model) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = model.className;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', 'false');
    b.setAttribute('data-orientation', 'horizontal');
    b.setAttribute('data-size', model.getAttribute('data-size') || 'default');
    b.setAttribute('data-slot', 'tabs-trigger');
    b.setAttribute('data-di-tab', '');
    b.tabIndex = -1;
    b.textContent = 'Insights+';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isOurs()) history.pushState(history.state, '', TAB_HREF);
      tick();
    }, true);
    native[native.length - 1].after(b);
    if (list.__diBound) return;
    list.__diBound = true;
    // Leaving our tab: Base UI ignores a click on the tab it thinks is already selected,
    // so set the URL ourselves and hand the page back.
    list.addEventListener('click', (e) => {
      const t = e.target.closest('[role=tab]:not([data-di-tab])');
      if (!t || !isOurs()) return;
      const slug = tabSlug(t.textContent);
      const url = slug === 'revenue' ? '/analytics' : `/analytics?tab=${slug}`;
      setTimeout(() => {
        if (isOurs()) history.pushState(history.state, '', url);
        tick();
      }, 0);
    }, true);
  }

  function activate() {
    const list = analyticsTablist();
    const container = list?.parentElement; // Tabs root: tablist + tabpanel
    if (!container) return false;
    container.setAttribute('data-di-active', '');
    list.setAttribute('data-di-keep', '');
    const mine = list.querySelector('[data-di-tab]');
    if (mine) { mine.setAttribute('data-active', ''); mine.setAttribute('aria-selected', 'true'); }
    if (!host) makeHost();
    if (host.parentElement !== container) {
      container.appendChild(host);
      if (!state.data) loadData().then(() => { render(); maybeSync(); });
      else { render(); maybeSync(); }
    }
    return true;
  }

  function deactivate() {
    document.querySelectorAll('[data-di-active]').forEach((n) => n.removeAttribute('data-di-active'));
    const mine = document.querySelector('[data-di-tab]');
    if (mine) { mine.removeAttribute('data-active'); mine.setAttribute('aria-selected', 'false'); }
    if (host?.parentElement) host.remove();
  }

  function injectPageCss() {
    if (document.getElementById('dodo-insights-css')) return;
    const st = document.createElement('style');
    st.id = 'dodo-insights-css';
    st.textContent = `[data-di-active] > :not([data-di-keep]) { display: none !important; }
      #dodo-insights-host { display: block; width: 100%; min-width: 0; flex: none; padding: 0 0 56px; }
      [data-di-active] [role=tab][data-active]:not([data-di-tab]) { color: var(--muted-foreground) !important; background: transparent !important; }
      [data-di-active] [role=tab][data-di-tab] { color: var(--foreground) !important; background: var(--accent) !important; }
      [data-di-active] [data-slot=tab-indicator] { opacity: 0 !important; }`;
    document.head.appendChild(st);
  }

  let lastUrl = '';
  function tick() {
    if (location.pathname !== '/analytics') { if (host?.parentElement) deactivate(); lastUrl = location.href; return; }
    injectPageCss();
    addTabs();
    if (isOurs()) activate();
    else if (host?.parentElement || document.querySelector('[data-di-active]')) deactivate();
    lastUrl = location.href;
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; tick(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => { if (location.href !== lastUrl) tick(); }, 400);
  window.addEventListener('popstate', tick);
  setInterval(() => { if (host?.parentElement && state.sync.type !== 'progress') render(); }, 60e3);

  // ---------- Styles (inside the shadow root) ----------
  // Dodo design tokens (read from app.dodopayments.com, Nov 2026)
  const CSS = `
  :host { all: initial;
    /* Follow Dodo's own theme variables (light by default, dark if Dodo switches). */
    --bg: var(--background, #fff); --bg2: var(--muted, #f7f7f7); --bg3: var(--muted, #f7f7f7); --hov: var(--accent, #eee);
    --bd: var(--border, #e1e1e1); --bd2: var(--border, #e1e1e1); --bd3: color-mix(in srgb, var(--border, #e1e1e1) 65%, transparent);
    --tx: var(--foreground, #171717); --tx2: var(--muted-foreground, #525252); --tx3: color-mix(in srgb, var(--foreground, #171717) 72%, var(--background, #fff));
    --brand: var(--brand-content, #87c41c); --brand-fill: #c6fe1e; --red: var(--destructive, #d92d20);
    --compare: var(--border, #e1e1e1); --grid: color-mix(in srgb, var(--border, #e1e1e1) 70%, transparent);
    --panel-shadow: 0 1px 1px rgba(0,0,0,.05), 0 3px 3px rgba(0,0,0,.05);
    --ctl-shadow: inset 0 -1px 0 rgba(0,0,0,.06), 0 1px 1px rgba(0,0,0,.03), 0 2px 4px rgba(0,0,0,.04);
    --display: "Geist Variable", Geist, "Inter Variable", Inter, system-ui, sans-serif; --body: "Inter Variable", Inter, -apple-system, system-ui, sans-serif; }
  .wrap { position: relative; font-family: var(--body); color: var(--tx); font-size: 14px; line-height: 1.45; -webkit-font-smoothing: antialiased; }
  * { box-sizing: border-box; }
  .top { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; margin: 0 0 6px; }
  .h2 { margin: 0; font: 500 20px/28px var(--display); color: var(--tx); }
  .right { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .segs { display: flex; height: 32px; align-items: center; gap: 2px; background: var(--bg3); border: 1px solid var(--bd); border-radius: 8px; padding: 2px; }
  .seg { height: 100%; border: 0; border-radius: 6px; padding: 0 12px; background: transparent; color: var(--tx2); font: 500 14px var(--body); cursor: pointer; transition: color .15s, background .15s; }
  .seg:hover { color: var(--tx); }
  .seg.on { background: var(--bg); color: var(--tx); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
  .sel { position: relative; display: inline-flex; align-items: center; height: 36px; background: var(--bg); border: 1px solid rgba(0,0,0,.08); box-shadow: var(--ctl-shadow); border-radius: 8px; color: var(--tx); }
  .sel:hover { background: var(--hov); }
  .sel .ic { position: absolute; left: 12px; width: 16px; height: 16px; pointer-events: none; }
  .sel .chev { position: absolute; right: 10px; width: 16px; height: 16px; pointer-events: none; color: var(--tx); }
  .sel select { appearance: none; -webkit-appearance: none; height: 100%; background: transparent; border: 0; outline: none; color: var(--tx); font: 500 14px var(--body); padding: 0 34px 0 36px; cursor: pointer; }
  .sel select option { background: var(--bg); color: var(--tx); }
  .ib { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border: 1px solid rgba(0,0,0,.08); box-shadow: var(--ctl-shadow); border-radius: 8px; background: var(--bg); color: var(--tx2); cursor: pointer; transition: color .15s, background .15s; }
  .ib:hover, .ib.on { color: var(--tx); background: var(--hov); }
  .ib .ic { width: 16px; height: 16px; }
  .ib.sm { width: 24px; height: 24px; border-radius: 6px; border: 0; box-shadow: none; background: transparent; } .ib.sm .ic { width: 13px; height: 13px; }
  .ib[disabled] { cursor: default; }
  .ib.spin .ic { animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
  .btn { display: inline-flex; align-items: center; gap: 8px; height: 36px; background: var(--bg); border: 1px solid rgba(0,0,0,.08); box-shadow: var(--ctl-shadow); color: var(--tx); border-radius: 8px; padding: 0 12px; font: 500 14px var(--body); cursor: pointer; }
  .btn:hover { background: var(--hov); }
  .btn .ic { width: 15px; height: 15px; }
  .btn.pri { background: var(--brand-fill); border-color: transparent; color: #171717; font-weight: 600; } .btn.pri:hover { background: #b8f00a; }
  .btn.danger { color: var(--red); }
  .btn[disabled] { opacity: .5; cursor: default; }
  .range { color: var(--tx2); font: 400 13px var(--body); margin: 0 0 14px; }
  .range span { margin-left: 4px; }
  .sync { color: var(--tx2); font-size: 12px; margin: -6px 0 14px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .sync.on { color: var(--tx3); } .sync.err { color: var(--red); } .sync.good, .kc.good { color: var(--brand); }
  .kc { font-size: 13px; margin: -2px 0 8px; } .kc.bad { color: var(--red); } .kc.checking { color: var(--tx3); }
  .pb { width: 160px; height: 4px; background: var(--bd3); border-radius: 2px; overflow: hidden; flex: none; }
  .pb div { height: 100%; background: var(--brand); transition: width .4s; }
  .pb.ind div { width: 30%; animation: ind 1.1s infinite ease-in-out; }
  @keyframes ind { 0% { transform: translateX(-100%); } 100% { transform: translateX(340%); } }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
  @media (max-width: 1100px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .kpi, .card { background: var(--bg2); border: 1px solid var(--bd); border-radius: 16px; padding: 4px !important; min-width: 0; display: flex; flex-direction: column; }
  .kpi > .cb, .card > .cb { flex: 1; min-width: 0; background: var(--bg); border-radius: 12px; box-shadow: var(--panel-shadow); padding: 16px; display: flex; flex-direction: column; }
  .kpi > .chd, .card > .chd { padding: 8px 16px; margin: 0 !important; }
  .card > .chd.ch { display: flex; }
  .kpi { padding: 20px 24px; }
  .kpi h3, .card h3 { margin: 0; display: flex; align-items: center; gap: 6px; font: 500 16px/24px var(--display); color: var(--tx); }
  .hint { display: inline-flex; color: var(--tx2); cursor: help; } .info { width: 15px; height: 15px; }
  .kv { font: 500 24px/32px var(--display); color: var(--tx); margin: 0 0 6px; letter-spacing: -.005em; font-variant-numeric: tabular-nums; }
  .ks { color: var(--tx2); font-size: 12px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .d { font: 600 12px var(--display); padding: 1px 6px; border-radius: 6px; }
  .d.up { color: var(--brand); background: color-mix(in srgb, var(--brand) 12%, transparent); }
  .d.down { color: var(--red); background: color-mix(in srgb, var(--red) 10%, transparent); }
  .d.flat { color: var(--tx2); background: var(--bg3); }
  .note { color: #b7791f; font-size: 12px; margin: -6px 0 14px; }
  .card { padding: 20px 24px 22px; margin-bottom: 16px; }
  .ch { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
  .chartcard > .cb { padding-bottom: 0; }
  .big { font: 500 24px/32px var(--display); color: var(--tx); margin: 0 0 18px; display: flex; align-items: center; gap: 10px; font-variant-numeric: tabular-nums; }
  .chartcard .chart { margin-bottom: 14px; }
  .cf { display: flex; align-items: center; gap: 8px; border-top: 1px solid var(--bd3); margin-top: auto; padding: 12px 0 14px; color: var(--tx2); font-size: 12px; }
  .legend { display: flex; gap: 14px; color: var(--tx2); font-size: 12px; flex-wrap: wrap; }
  .legend i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; vertical-align: 0; }
  .legend i.ln { height: 2px; width: 14px; border-radius: 1px; background: var(--tx2); vertical-align: 3px; }
  .chart { width: 100%; height: auto; display: block; overflow: visible; }
  .chart .grid { stroke: var(--grid); stroke-width: 1; }
  .chart .grid.base { stroke: var(--bd); }
  .chart .ax { fill: var(--tx2); font-size: 12px; font-family: var(--body); }
  .chart .avg { fill: none; stroke: var(--tx2); stroke-width: 1.5; opacity: .8; stroke-linejoin: round; stroke-dasharray: 4 4; }
  .chart .hz { fill: transparent; }
  .chart.bars .hz:hover { fill: color-mix(in srgb, var(--tx) 5%, transparent); }
  .chart .xh { stroke: var(--tx2); stroke-width: 1; display: none; pointer-events: none; }
  .chart .xdots { pointer-events: none; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
  .grid2 .card, .grid3 .card { margin-bottom: 0; }
  .grid2, .grid3 { margin-bottom: 16px; }
  @media (max-width: 1100px) { .grid2, .grid3 { grid-template-columns: 1fr; } }
  .rows { margin-top: 4px; display: flex; flex-direction: column; gap: 2px; }
  .row { position: relative; display: grid; grid-template-columns: 1fr 44px 46px 76px; gap: 8px; align-items: center; padding: 7px 8px; border-radius: 6px; overflow: hidden; font-size: 13px; }
  .row .bar { position: absolute; inset: 0 auto 0 0; background: color-mix(in srgb, var(--brand-fill) 28%, transparent); border-radius: 6px; }
  .row span { position: relative; }
  .rk { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--tx3); }
  .rn { text-align: right; font-weight: 600; color: var(--tx); font-variant-numeric: tabular-nums; }
  .rp { text-align: right; color: var(--tx2); font-size: 12px; }
  .ru { text-align: right; color: var(--tx3); font-variant-numeric: tabular-nums; }
  .more, .empty { color: var(--tx2); font-size: 12px; margin-top: 8px; }
  .daily-wrap { max-height: 440px; overflow: auto; }
  table.daily { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 13px; }
  .daily th { position: sticky; top: 0; background: var(--bg); color: var(--tx2); font: 500 12px var(--body); text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--bd2); }
  .daily td { padding: 10px 12px; border-bottom: 1px solid var(--bd3); color: var(--tx3); }
  .daily tr:hover td { background: var(--bg2); }
  .n { text-align: right !important; }
  .b { color: var(--tx) !important; font-weight: 600; }
  .dim { color: var(--tx2) !important; }
  .foot { color: var(--tx2); font-size: 11px; margin-top: 4px; }
  .tt { position: absolute; display: none; pointer-events: none; z-index: 10; background: var(--bg); border: 1px solid var(--bd); border-radius: 8px; padding: 8px 10px; min-width: 160px; box-shadow: 0 8px 24px rgba(0,0,0,.12); font: 12px var(--body); }
  .tt-h { color: var(--tx); font-weight: 600; margin-bottom: 6px; }
  .tr { display: flex; align-items: center; gap: 6px; color: var(--tx2); line-height: 20px; }
  .tr i { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
  .tr b { margin-left: auto; color: var(--tx); padding-left: 14px; font-weight: 600; }
  .tr.tot { border-top: 1px solid var(--bd2); margin-top: 4px; padding-top: 4px; }
  .setup p { color: var(--tx2); margin: 8px 0; max-width: 720px; font-size: 13px; }
  .setup code { background: var(--bg3); padding: 1px 5px; border-radius: 4px; color: var(--tx); }
  .muted { color: var(--tx2) !important; font-size: 12px; }
  .keyrow { display: flex; gap: 8px; margin: 12px 0; flex-wrap: wrap; }
  .keyrow input { flex: 1; min-width: 260px; max-width: 520px; height: 36px; background: var(--bg); border: 1px solid var(--bd); color: var(--tx); border-radius: 8px; padding: 0 12px; font: 13px ui-monospace, Menlo, monospace; outline: none; }
  .keyrow input:focus { border-color: var(--brand); }
  `;

  tick();
  // Pick up a sync that's already running (e.g. after a page reload).
  send({ type: 'status' });
})();
