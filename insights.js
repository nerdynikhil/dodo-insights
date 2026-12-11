// Dodo Insights+ — finance & growth sections. Loaded before content.js, which
// calls DIExtra.compute() and DIExtra.html() with its data and helpers.
globalThis.DIExtra = (() => {
  'use strict';

  const REGIONS = {
    'North America': 'US CA',
    'Latin America': 'MX BR AR CL CO PE UY PY BO EC VE CR PA GT HN SV NI DO PR JM TT CU',
    'UK & Ireland': 'GB IE',
    'Western Europe': 'DE FR NL BE LU AT CH IT ES PT MC LI AD SM MT',
    'Nordics': 'SE NO DK FI IS',
    'Eastern Europe': 'PL CZ SK HU RO BG HR SI RS BA ME MK AL GR CY EE LV LT UA MD BY RU GE AM AZ XK',
    'Middle East & Africa': 'TR IL AE SA QA KW BH OM JO LB EG MA TN DZ NG KE ZA GH ET TZ UG SN CI CM',
    'South Asia': 'IN PK BD LK NP',
    'East & SE Asia': 'CN JP KR TW HK MO SG MY TH VN ID PH KH MM LA MN KZ UZ KG',
    'Oceania': 'AU NZ',
  };
  const REGION_OF = {};
  for (const [r, list] of Object.entries(REGIONS)) for (const cc of list.split(' ')) REGION_OF[cc] = r;
  const regionOf = (cc) => REGION_OF[cc] || (cc ? 'Other' : 'Unknown');

  const modFmt = {};
  function minuteOfDay(iso, tz) {
    const f = modFmt[tz] || (modFmt[tz] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }));
    const [h, m] = f.format(new Date(iso)).split(':').map(Number);
    return (h % 24) * 60 + m;
  }
  const median = (arr) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const mask = (e) => {
    if (!e) return '—';
    const [u, d] = e.split('@');
    return `${u.slice(0, 2)}•••@${d || ''}`;
  };
  const safeDiv = (a, b) => (b ? a / b : 0);

  // ------------------------------------------------------------------ compute
  function compute(c, H, opts) {
    const { enriched, fx, byId, firstBuy, brandOk, refunds, allBrands } = c.x;
    const { start, end, today, tz } = c;
    const yday = H.addDays(today, -1);
    const inRange = (k) => k >= start && k <= end;

    // All-time succeeded sales for the selected brand(s), with USD amounts.
    const succ = [];
    const byDay = new Map();
    for (const e of enriched) {
      if (e.p.s !== 'succeeded' || !brandOk(e.p.b)) continue;
      const u = H.usdOf(e.p, fx);
      const s = { p: e.p, key: e.key, g: u.gross, tax: u.tax, fee: H.feeOf(u.gross, e.p.cc) };
      succ.push(s);
      if (!byDay.has(e.key)) byDay.set(e.key, []);
      byDay.get(e.key).push(s);
    }
    const R = succ.filter((s) => inRange(s.key));
    const attemptsR = enriched.filter((e) => inRange(e.key) && brandOk(e.p.b));
    const refAll = [];
    for (const r of refunds) {
      if (r.s !== 'succeeded') continue;
      const p = byId[r.p];
      if (p ? !brandOk(p.b) : !allBrands) continue;
      refAll.push({ r, p, key: H.dayKey(r.t, tz), usd: H.refundUsd(r, p, fx) });
    }

    function period(a, b) {
      let n = 0, g = 0, t = 0, f = 0, rf = 0, rn = 0;
      for (const s of succ) if (s.key >= a && s.key <= b) { n++; g += s.g; t += s.tax; f += s.fee; }
      for (const x of refAll) if (x.key >= a && x.key <= b) { rf += x.usd; rn++; }
      return { n, g, t, f, rf, rn, net: g - t - f - rf, days: H.daysBetween(a, b) + 1 };
    }

    // ---- Live pacing (today vs same time on earlier days)
    const nowMin = minuteOfDay(new Date().toISOString(), tz);
    const modCache = new Map();
    const mod = (s) => { let v = modCache.get(s.p.id); if (v == null) { v = minuteOfDay(s.p.t, tz); modCache.set(s.p.id, v); } return v; };
    const until = (key) => { let n = 0, g = 0; for (const s of byDay.get(key) || []) if (mod(s) <= nowMin) { n++; g += s.g; } return { n, g }; };
    const full = (key) => { let n = 0, g = 0; for (const s of byDay.get(key) || []) { n++; g += s.g; } return { n, g }; };
    const live = { today: until(today), yday: until(yday), lastWeek: until(H.addDays(today, -7)), ydayFull: full(yday) };
    let a7n = 0, a7g = 0, shareNum = 0, shareDen = 0;
    for (let i = 1; i <= 14; i++) {
      const k = H.addDays(today, -i);
      const u = until(k), f = full(k);
      if (i <= 7) { a7n += u.n; a7g += u.g; }
      shareNum += u.g; shareDen += f.g;
    }
    live.avg7 = { n: a7n / 7, g: a7g / 7 };
    live.share = shareDen ? shareNum / shareDen : nowMin / 1440;
    live.projG = live.share > 0.04 ? live.today.g / live.share : null;
    live.projN = live.share > 0.04 ? live.today.n / live.share : null;

    // ---- Run-rate (complete days only)
    const l7 = period(H.addDays(today, -7), yday);
    const l30 = period(H.addDays(today, -30), yday);
    const p30 = period(H.addDays(today, -60), H.addDays(today, -31));
    const runRate = { l7, l30, p30, arr7: (l7.net / 7) * 365, arr30: (l30.net / 30) * 365, gArr30: (l30.g / 30) * 365, netMargin: safeDiv(l30.net, l30.g) };

    // ---- Forecast with weekday seasonality (trailing 28 complete days)
    const wdG = Array(7).fill(0), wdN = Array(7).fill(0);
    for (let i = 1; i <= 28; i++) {
      const k = H.addDays(today, -i);
      const f = full(k);
      wdG[H.weekdayOf(k)] += f.g / 4;
      wdN[H.weekdayOf(k)] += f.n / 4;
    }
    const monthStart = today.slice(0, 8) + '01';
    const monthEnd = H.addDays(H.addDays(monthStart, 32).slice(0, 8) + '01', -1);
    const mtd = period(monthStart, today);
    const todayFull = full(today);
    const todayRest = live.projG != null ? Math.max(0, live.projG - todayFull.g) : wdG[H.weekdayOf(today)] * (1 - live.share);
    let restG = todayRest, restN = live.projN != null ? Math.max(0, live.projN - todayFull.n) : 0;
    for (let k = H.addDays(today, 1); k <= monthEnd; k = H.addDays(k, 1)) { restG += wdG[H.weekdayOf(k)]; restN += wdN[H.weekdayOf(k)]; }
    let next30 = 0;
    for (let i = 1; i <= 30; i++) next30 += wdG[H.weekdayOf(H.addDays(today, i))];
    const lastMonthStart = H.addDays(monthStart, -1).slice(0, 8) + '01';
    const lastMonth = period(lastMonthStart, H.addDays(monthStart, -1));
    const forecast = { monthG: mtd.g + restG, monthN: mtd.n + restN, monthNet: (mtd.g + restG) * (runRate.netMargin || 0.8), next30, next30Net: next30 * (runRate.netMargin || 0.8), lastMonth, mtd };

    // ---- Growth tables
    const thisWeek = H.weekStart(today);
    const weeks = [];
    for (let i = 12; i >= 0; i--) {
      const a = H.addDays(thisWeek, -7 * i);
      const b = i === 0 ? today : H.addDays(a, 6);
      weeks.push({ a, b, partial: i === 0, ...period(a, b) });
    }
    for (const w of weeks) {
      let a = 0, ok = 0;
      for (const e of enriched) if (e.key >= w.a && e.key <= w.b && brandOk(e.p.b)) { a++; if (e.p.s === 'succeeded') ok++; }
      w.attempts = a; w.success = a ? ok / a : null; w.aov = w.n ? w.g / w.n : null;
    }
    weeks.forEach((w, i) => { const pw = weeks[i - 1]; w.wow = pw && pw.g ? (w.partial ? null : w.g / pw.g - 1) : null; });
    const earliest = succ.reduce((m, s) => (m && m < s.key ? m : s.key), null) || today;
    const months = [];
    for (let m = earliest.slice(0, 8) + '01'; m <= today; m = H.addDays(m, 32).slice(0, 8) + '01') {
      const e = H.addDays(H.addDays(m, 32).slice(0, 8) + '01', -1);
      months.push({ m: m.slice(0, 7), partial: e > today, ...period(m, e > today ? today : e) });
    }
    months.forEach((x, i) => { const pm = months[i - 1]; x.mom = pm && pm.g && !x.partial ? x.g / pm.g - 1 : null; });
    const complete = months.filter((x) => !x.partial);
    let cmgr = null;
    if (complete.length >= 4) {
      const a = complete[complete.length - 4].g, b = complete[complete.length - 1].g;
      if (a > 0) cmgr = (b / a) ** (1 / 3) - 1;
    }
    // Cumulative gross by day of month: this month vs the two before.
    const cum = [0, 1, 2].map((back) => {
      let ms = monthStart;
      for (let i = 0; i < back; i++) ms = H.addDays(ms, -1).slice(0, 8) + '01';
      const me = H.addDays(H.addDays(ms, 32).slice(0, 8) + '01', -1);
      const vals = [];
      let acc = 0;
      for (let k = ms, d = 0; k <= me; k = H.addDays(k, 1), d++) {
        if (k > today) break;
        acc += full(k).g;
        vals[d] = acc;
      }
      return { label: ms.slice(0, 7), vals };
    });

    // ---- P&L for the selected range
    const pr = { n: 0, g: 0, t: 0, f: 0, rf: 0, rn: 0, dn: 0, dg: 0 };
    for (const s of R) { pr.n++; pr.g += s.g; pr.t += s.tax; pr.f += s.fee; if (s.p.ds) { pr.dn++; pr.dg += s.g; } }
    for (const x of refAll) if (inRange(x.key)) { pr.rf += x.usd; pr.rn++; }
    pr.net = pr.g - pr.t - pr.f - pr.rf;
    pr.days = H.daysBetween(start, end) + 1;
    pr.spend = (opts.adSpend || 0) * pr.days;
    pr.contribution = pr.net - pr.spend;

    // ---- Unit economics
    const newR = R.filter((s) => s.p.e && firstBuy[s.p.e]?.id === s.p.id);
    const buyersR = new Set(R.map((s) => s.p.e || s.p.id));
    const custAll = new Map();
    for (const s of succ) {
      const k = s.p.e || s.p.cid || s.p.id;
      if (!custAll.has(k)) custAll.set(k, { e: s.p.e, n: 0, g: 0, brands: new Set(), first: s.p.t, firstKey: s.key, times: [] });
      const cu = custAll.get(k);
      cu.n++; cu.g += s.g; cu.brands.add(s.p.b); cu.times.push(s.p.t);
      if (s.p.t < cu.first) { cu.first = s.p.t; cu.firstKey = s.key; }
    }
    const customers = [...custAll.values()];
    const ltv = safeDiv(customers.reduce((a, x) => a + x.g, 0), customers.length);
    const netPerSale = safeDiv(pr.net, pr.n);
    const unit = {
      newCust: newR.length,
      buyers: buyersR.size,
      spend: pr.spend,
      cac: pr.spend && newR.length ? pr.spend / newR.length : null,
      roas: pr.spend ? pr.g / pr.spend : null,
      netRoas: pr.spend ? pr.net / pr.spend : null,
      contribPerNew: newR.length ? pr.contribution / newR.length : null,
      breakevenCac: netPerSale,
      ltv,
      ordersPerCust: safeDiv(succ.length, customers.length),
      netPerSale,
      aov: safeDiv(pr.g, pr.n),
    };

    // ---- Customers
    const repeaters = customers.filter((x) => x.n >= 2);
    const multiBrand = customers.filter((x) => x.brands.size >= 2);
    const pairs = {};
    for (const cu of multiBrand) {
      const names = [...cu.brands].map(H.brandName).sort();
      const key = names.join(' + ');
      pairs[key] = (pairs[key] || 0) + 1;
    }
    const gaps = [];
    for (const cu of repeaters) {
      const t = cu.times.sort();
      gaps.push((new Date(t[1]) - new Date(t[0])) / 864e5);
    }
    const newRev = newR.reduce((a, s) => a + s.g, 0);
    const topCustomers = [...customers].sort((a, b) => b.g - a.g).slice(0, 8);
    const cohorts = {};
    for (const cu of customers) {
      const m = cu.firstKey.slice(0, 7);
      (cohorts[m] ||= { m, n: 0, first: 0, later: 0, rep: 0 });
      const co = cohorts[m];
      co.n++;
      if (cu.n >= 2) co.rep++;
    }
    for (const s of succ) {
      const cu = custAll.get(s.p.e || s.p.cid || s.p.id);
      const co = cohorts[cu.firstKey.slice(0, 7)];
      if (s.p.t === cu.first) co.first += s.g; else co.later += s.g;
    }
    const cust = {
      total: customers.length,
      repeatRate: safeDiv(repeaters.length, customers.length),
      repeaters: repeaters.length,
      multiBrand: multiBrand.length,
      multiRate: safeDiv(multiBrand.length, customers.length),
      pairs,
      medianGap: median(gaps),
      newRev,
      retRev: pr.g - newRev,
      newN: newR.length,
      retN: R.length - newR.length,
      topCustomers,
      cohorts: Object.values(cohorts).sort((a, b) => (a.m < b.m ? 1 : -1)),
    };

    // ---- Pricing: per product, tier mix, discounts, US reference price
    const usPrices = {};
    for (const s of succ) {
      if (s.p.cc !== 'US' || !s.p.pr?.length || s.p.dc) continue;
      const pid = s.p.pr[0][0];
      (usPrices[pid] ||= []).push(s.g);
    }
    const refPrice = Object.fromEntries(Object.entries(usPrices).map(([k, v]) => [k, median(v)]));
    const prod = {};
    for (const s of R) {
      const pid = s.p.pr?.[0]?.[0] || '?';
      (prod[pid] ||= { pid, n: 0, g: 0, ref: 0, disc: 0, real: [] });
      const x = prod[pid];
      x.n++; x.g += s.g;
      if (s.p.rs) x.ref++;
      if (s.p.dc) x.disc++;
      if (refPrice[pid]) x.real.push(s.g / refPrice[pid]);
    }
    const products = Object.values(prod).map((x) => ({ ...x, name: x.pid === '?' ? 'Loading…' : H.productName(x.pid), aov: safeDiv(x.g, x.n), refRate: safeDiv(x.ref, x.n), realization: x.real.length ? x.real.reduce((a, b) => a + b, 0) / x.real.length : null, refPrice: refPrice[x.pid] })).sort((a, b) => b.g - a.g);
    const TB = { pdt_0Nq84t8cBOAGORC4l1j5b: 1, pdt_0Nq850ISyPpQ6NLjbv72y: 3, pdt_0Nq853dHZaIutdzbrRGNe: 5 };
    const tiers = { 1: 0, 3: 0, 5: 0 };
    let tbTotal = 0;
    for (const s of R) { const t = TB[s.p.pr?.[0]?.[0]]; if (t) { tiers[t]++; tbTotal++; } }
    const discR = R.filter((s) => s.p.dc), fullR = R.filter((s) => !s.p.dc);
    const pricing = {
      products,
      tiers, tbTotal,
      upsell: safeDiv(tiers[3] + tiers[5], tbTotal),
      discShare: safeDiv(discR.length, R.length),
      discAov: safeDiv(discR.reduce((a, s) => a + s.g, 0), discR.length),
      fullAov: safeDiv(fullR.reduce((a, s) => a + s.g, 0), fullR.length),
      discRev: discR.reduce((a, s) => a + s.g, 0),
    };

    // ---- Geography
    const geo = {};
    const g0 = (cc) => (geo[cc] ||= { cc, n: 0, g: 0, ref: 0, real: [], ok: 0, fail: 0 });
    for (const s of R) {
      const x = g0(s.p.cc || '??');
      x.n++; x.g += s.g;
      if (s.p.rs) x.ref++;
      const pid = s.p.pr?.[0]?.[0];
      if (pid && refPrice[pid]) x.real.push(s.g / refPrice[pid]);
    }
    for (const e of attemptsR) {
      if (!e.p.cc) continue;
      if (e.p.s === 'succeeded') g0(e.p.cc).ok++;
      else if (e.p.s === 'failed') g0(e.p.cc).fail++;
    }
    const countries = Object.values(geo).filter((x) => x.n).map((x) => ({ ...x, aov: safeDiv(x.g, x.n), realization: x.real.length ? x.real.reduce((a, b) => a + b, 0) / x.real.length : null, success: x.ok + x.fail ? x.ok / (x.ok + x.fail) : null, refRate: safeDiv(x.ref, x.n), share: safeDiv(x.g, pr.g) })).sort((a, b) => b.g - a.g);
    const regions = {};
    for (const x of countries) {
      const r = regionOf(x.cc === '??' ? null : x.cc);
      (regions[r] ||= { r, n: 0, g: 0, countries: 0 });
      regions[r].n += x.n; regions[r].g += x.g; regions[r].countries++;
    }
    const settle = {}, local = {};
    for (const s of R) {
      if (s.p.uc) settle[s.p.uc] = (settle[s.p.uc] || 0) + s.g;
      (local[s.p.c] ||= { n: 0, g: 0 });
      local[s.p.c].n++; local[s.p.c].g += s.g;
    }
    const top1 = countries[0];
    const top3share = countries.slice(0, 3).reduce((a, x) => a + x.share, 0);
    const hhi = countries.reduce((a, x) => a + (x.share * 100) ** 2, 0);
    const geoOut = { countries, regions: Object.values(regions).sort((a, b) => b.g - a.g), settle, local, top1, top3share, hhi, intlShare: safeDiv(countries.filter((x) => x.cc !== 'US').reduce((a, x) => a + x.g, 0), pr.g) };

    // ---- Checkout & payments (attempts)
    const byMethod = {}, byVariant = {}, declines = {};
    let notCompleted = 0, needs3ds = 0;
    for (const e of attemptsR) {
      const p = e.p;
      const m = H.prettyMethod(p.pm);
      (byMethod[m] ||= { k: m, a: 0, ok: 0, fail: 0 });
      byMethod[m].a++;
      if (p.s === 'succeeded') byMethod[m].ok++;
      else if (p.s === 'failed') byMethod[m].fail++;
      if (p.s === 'requires_payment_method') notCompleted++;
      if (p.s === 'requires_customer_action') needs3ds++;
      if (p.s === 'failed') declines[p.err || (p.d ? 'unknown' : 'loading…')] = (declines[p.err || (p.d ? 'unknown' : 'loading…')] || 0) + 1;
      const v = p.md?.checkout_variant;
      if (v) {
        (byVariant[v] ||= { k: v, a: 0, ok: 0, g: 0 });
        byVariant[v].a++;
        if (p.s === 'succeeded') { byVariant[v].ok++; byVariant[v].g += H.usdOf(p, fx).gross; }
      }
    }
    const checkout = {
      attempts: attemptsR.length,
      ok: R.length,
      notCompleted, needs3ds,
      methods: Object.values(byMethod).sort((a, b) => b.a - a.a),
      variants: Object.values(byVariant).sort((a, b) => (a.k < b.k ? -1 : 1)),
      declines: Object.entries(declines).sort((a, b) => b[1] - a[1]),
    };

    // ---- Risk
    const mism = R.filter((s) => s.p.ic && s.p.cc && s.p.ic !== s.p.cc);
    const refDelays = [];
    for (const x of refAll) if (inRange(x.key) && x.p) refDelays.push((new Date(x.r.t) - new Date(x.p.t)) / 36e5);
    const risk = {
      disputes: pr.dn, disputeRate: safeDiv(pr.dn, pr.n), disputeUsd: pr.dg,
      mismatch: mism.length, mismatchRate: safeDiv(mism.length, R.filter((s) => s.p.ic && s.p.cc).length),
      refundRate: safeDiv(pr.rn, pr.n), refundUsdRate: safeDiv(pr.rf, pr.g),
      medianRefundH: median(refDelays),
      within24: safeDiv(refDelays.filter((h) => h <= 24).length, refDelays.length),
      within7d: safeDiv(refDelays.filter((h) => h <= 168).length, refDelays.length),
      refundN: refDelays.length,
    };

    // ---- Timing heatmap and best days
    const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const s of R) heat[H.weekdayOf(s.key)][H.hourOf(s.p.t, tz)]++;
    const days = [...byDay.entries()].map(([k, list]) => ({ k, n: list.length, g: list.reduce((a, s) => a + s.g, 0) })).sort((a, b) => b.g - a.g);
    const timing = { heat, bestDays: days.slice(0, 7) };

    const brandMix = {};
    for (const s of R) brandMix[s.p.b] = (brandMix[s.p.b] || 0) + s.g;

    return { brandMix, live, runRate, forecast, weeks, months, cmgr, cum, pnl: pr, unit, cust, pricing, geo: geoOut, checkout, risk, timing, nowMin };
  }

  // ------------------------------------------------------------------ render
  function html(c, X, H, opts) {
    const { money, num, pct, esc } = H;
    const m0 = (v) => money(v, { cents: 0 });
    const signPct = (v) => (v == null ? '—' : `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%</span>`);
    const vs = (a, b) => (b ? signPct(a / b - 1) : '—');
    const tile = (l, v, s = '', hint = '') => `<div class="st"${hint ? ` title="${esc(hint)}"` : ''}><div class="sl">${l}</div><div class="sv">${v}</div>${s ? `<div class="ss">${s}</div>` : ''}</div>`;
    const tiles = (arr) => `<div class="sts">${arr.join('')}</div>`;
    const tableH = (cols, rows, cls = '') => `<div class="tw ${cls}"><table class="dt"><thead><tr>${cols.map((c0) => `<th class="${c0.n ? 'n' : ''}">${c0.h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v, i) => `<td class="${cols[i].n ? 'n' : ''}">${v}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="dim">No data in this range</td></tr>`}</tbody></table></div>`;
    const section = (id, title, sub, inner) => `<section class="sec" id="${id}"><div class="sech"><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${inner}</section>`;
    const card = (title, inner, extra = '') => `<div class="card"><div class="ch"><h3>${title}</h3>${extra}</div>${inner}</div>`;
    const flagName = (cc) => (cc === '??' ? 'Unknown' : `${H.flag(cc)} ${esc(H.countryName(cc))}`);
    const realCell = (r) => (r == null ? '—' : `<span class="${r < 0.6 ? 'neg' : r < 0.9 ? 'mid' : 'pos'}">${pct(r)}</span>`);
    const rangeLabel = c.start === c.end ? H.prettyDay(c.start) : `${H.prettyDay(c.start)} – ${H.prettyDay(c.end)}`;

    const nav = `<div class="nav">${[['sec-live', 'Today'], ['sec-growth', 'Growth'], ['sec-pnl', 'P&L'], ['sec-mix', 'Mix'], ['sec-unit', 'Unit economics'], ['sec-cust', 'Customers'], ['sec-price', 'Pricing'], ['sec-geo', 'Geography'], ['sec-checkout', 'Checkout'], ['sec-risk', 'Risk'], ['sec-timing', 'Timing'], ['sec-daily', 'Table']].map(([id, l]) => `<button class="nv" data-jump="${id}">${l}</button>`).join('')}</div>`;

    // Today / pacing
    const L = X.live;
    const nowTxt = `${String(Math.floor(X.nowMin / 60)).padStart(2, '0')}:${String(X.nowMin % 60).padStart(2, '0')} ${c.tz === 'UTC' ? 'UTC' : 'IST'}`;
    const liveSec = section('sec-live', 'Today, live', `Up to ${nowTxt}, compared with the same time on earlier days. Not affected by the range filter.`, tiles([
      tile('Sales so far', num(L.today.n), `${m0(L.today.g)} gross`),
      tile('vs yesterday, same time', vs(L.today.g, L.yday.g), `${num(L.yday.n)} sales · ${m0(L.yday.g)}`),
      tile('vs last week, same day & time', vs(L.today.g, L.lastWeek.g), `${num(L.lastWeek.n)} sales · ${m0(L.lastWeek.g)}`),
      tile('vs 7-day avg, same time', vs(L.today.g, L.avg7.g), `${L.avg7.n.toFixed(1)} sales · ${m0(L.avg7.g)}`),
      tile('Projected end of day', L.projG != null ? m0(L.projG) : '—', L.projN != null ? `~${num(L.projN)} sales · ${pct(L.share)} of a usual day done` : 'Too early to project', 'Today so far ÷ the share of a normal day’s revenue usually made by this time (last 14 days)'),
      tile('Yesterday (full day)', m0(L.ydayFull.g), `${num(L.ydayFull.n)} sales`),
    ]));

    // Growth
    const RR = X.runRate, F = X.forecast;
    const growthTiles = tiles([
      tile('Net run-rate (30d)', m0(RR.arr30), `${m0(RR.l30.net)} net last 30 days × 12.2`, 'Last 30 complete days of net revenue, annualized'),
      tile('Net run-rate (7d)', m0(RR.arr7), `${m0(RR.l7.net)} net last 7 days`, 'Last 7 complete days of net revenue, annualized'),
      tile('Gross run-rate (30d)', m0(RR.gArr30), `net margin ${pct(RR.netMargin)}`),
      tile('Last 30d vs prior 30d', vs(RR.l30.g, RR.p30.g), `${m0(RR.l30.g)} vs ${m0(RR.p30.g)} gross`),
      tile('Month-end forecast', m0(F.monthG), `~${num(F.monthN)} sales · net ≈${m0(F.monthNet)} · last month ${m0(F.lastMonth.g)}`, 'Month to date + each remaining day at its weekday average (last 28 days) + rest of today'),
      tile('Next 30 days forecast', m0(F.next30), `net ≈${m0(F.next30Net)}`, 'Weekday averages of the last 28 complete days'),
      tile('CMGR (3 months)', X.cmgr == null ? '—' : signPct(X.cmgr), X.cmgr == null ? 'needs 4 complete months of data' : 'compound monthly growth, gross', 'Compound monthly growth rate over the last 3 complete months'),
      tile('Month to date', m0(F.mtd.g), `${num(F.mtd.n)} sales · net ${m0(F.mtd.net)}`),
    ]);
    const cumLabels = Array.from({ length: 31 }, (_, i) => String(i + 1));
    const cumColors = ['#A6E500', '#8E51FF', '#4b4b4b'];
    const cumChart = lineChart(H, 'cum', { labels: cumLabels, series: X.cum.map((s0, i) => ({ name: monthName(H, s0.label), color: cumColors[i], values: s0.vals, dash: i === 2, area: i === 0, under: i > 0 })), fmt: (v, axis) => (axis ? (v >= 1000 ? '$' + (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : '$' + Math.round(v)) : m0(v)), tipTitle: (i) => `Day ${i + 1}` });
    const weekRows = [...X.weeks].reverse().map((w) => [`${H.prettyDay(w.a)} – ${H.prettyDay(w.b)}${w.partial ? ' <span class="dim">(so far)</span>' : ''}`, num(w.n), m0(w.g), m0(w.net), signPct(w.wow), (w.n / w.days).toFixed(1), m0(w.g / w.days)]);
    const monthRows = [...X.months].reverse().map((m) => [`${monthName(H, m.m)}${m.partial ? ' <span class="dim">(so far)</span>' : ''}`, num(m.n), m0(m.g), m0(m.t), m0(m.f), m0(m.rf), m0(m.net), signPct(m.mom), m0(m.g / m.days)]);
    const growthSec = section('sec-growth', 'Growth', 'Run-rate, forecast and week/month trends. Uses complete days; not affected by the range filter.', growthTiles + `
      ${card('Cumulative gross by day of month', cumChart, legendHtml(X.cum.map((s0, i) => ({ name: monthName(H, s0.label), color: cumColors[i] }))))}
      <div class="grid2">
        ${card('Gross per week', H.barChart('wk', { labels: X.weeks.map((w) => H.prettyDay(w.a)), series: [{ name: 'Gross', color: '#A6E500', values: X.weeks.map((w) => w.g) }], fmt: moneyFmt(H), height: 210, W: 560, tipTitle: (i) => `Week of ${H.prettyDay(X.weeks[i].a)}${X.weeks[i].partial ? ' (so far)' : ''}${X.weeks[i].wow != null ? ` · WoW ${(X.weeks[i].wow * 100).toFixed(0)}%` : ''}` }))}
        ${card('Monthly P&L', H.barChart('mpl', { labels: X.months.map((m) => monthName(H, m.m).slice(0, 3)), series: [
          { name: 'Net', color: '#A6E500', values: X.months.map((m) => Math.max(0, m.net)) },
          { name: 'Dodo fees', color: '#FFB86A', values: X.months.map((m) => m.f) },
          { name: 'Tax', color: '#8E51FF', values: X.months.map((m) => m.t) },
          { name: 'Refunds', color: '#FF637E', values: X.months.map((m) => m.rf) },
        ], fmt: moneyFmt(H), height: 210, W: 560, tipTitle: (i) => `${monthName(H, X.months[i].m)}${X.months[i].partial ? ' (so far)' : ''} · gross ${m0(X.months[i].g)}` }), legendHtml([{ name: 'Net', color: '#A6E500' }, { name: 'Fees', color: '#FFB86A' }, { name: 'Tax', color: '#8E51FF' }, { name: 'Refunds', color: '#FF637E' }]))}
        ${card('Average order per week', lineChart(H, 'aovw', { labels: X.weeks.map((w) => H.prettyDay(w.a)), series: [{ name: 'AOV', color: '#A6E500', values: X.weeks.map((w) => w.aov), area: true }], fmt: (v) => money(v), tipTitle: (i) => `Week of ${H.prettyDay(X.weeks[i].a)}`, height: 200, W: 560 }))}
        ${card('Payment success per week', lineChart(H, 'succw', { labels: X.weeks.map((w) => H.prettyDay(w.a)), series: [{ name: 'Success', color: '#8E51FF', values: X.weeks.map((w) => w.success), area: true }], fmt: (v) => pct(v), tipTitle: (i) => `Week of ${H.prettyDay(X.weeks[i].a)} · ${num(X.weeks[i].attempts)} attempts`, height: 200, W: 560, max: 1 }))}
      </div>
      <div class="grid2">
        ${card('Weekly (Mon–Sun)', tableH([{ h: 'Week' }, { h: 'Sales', n: 1 }, { h: 'Gross', n: 1 }, { h: 'Net', n: 1 }, { h: 'WoW', n: 1 }, { h: 'Sales/day', n: 1 }, { h: 'Gross/day', n: 1 }], weekRows, 'scroll'))}
        ${card('Monthly', tableH([{ h: 'Month' }, { h: 'Sales', n: 1 }, { h: 'Gross', n: 1 }, { h: 'Tax', n: 1 }, { h: 'Fees≈', n: 1 }, { h: 'Refunds', n: 1 }, { h: 'Net', n: 1 }, { h: 'MoM', n: 1 }, { h: 'Gross/day', n: 1 }], monthRows, 'scroll'))}
      </div>`);

    // P&L
    const P = X.pnl;
    const wfRows = [
      ['Gross volume', P.g, 'g'],
      ['Sales tax / VAT', -P.t, 'neg'],
      ['Refunds', -P.rf, 'neg'],
      ['Dodo fees (est.)', -P.f, 'neg'],
      ['Net revenue', P.net, 's'],
    ];
    if (opts.adSpend) wfRows.push(['Ad spend', -P.spend, 'neg'], ['Contribution', P.contribution, 's']);
    const wfMax = Math.max(P.g, 1);
    const wf = `<div class="wf">${wfRows.map(([l, v, t]) => `<div class="wfr ${t}"><span class="wfl">${l}</span><div class="wfb"><div style="width:${(Math.abs(v) / wfMax) * 100}%"></div></div><span class="wfv">${v < 0 ? '−' : ''}${m0(Math.abs(v))}</span><span class="wfp">${pct(Math.abs(v) / (P.g || 1))}</span></div>`).join('')}</div>`;
    const pnlSec = section('sec-pnl', 'P&L', `${rangeLabel}. Refunds are counted on the day they were issued.`, `<div class="grid2">
      ${card('Gross to net', wf + (opts.adSpend ? '' : '<div class="dim sm">Add your daily ad spend under Unit economics to see contribution.</div>'))}
      ${card('Ratios', tiles([
        tile('Net margin', pct(P.g ? P.net / P.g : 0), 'net ÷ gross'),
        tile('Effective tax rate', pct(P.g ? P.t / P.g : 0), m0(P.t)),
        tile('Fee rate (est.)', pct(P.g ? P.f / P.g : 0), `${m0(P.f)} · 4% + 40¢ (+1.5% intl)`),
        tile('Refunds', pct(P.g ? P.rf / P.g : 0), `${num(P.rn)} refunds · ${m0(P.rf)}`),
        tile('Net per sale', money(P.n ? P.net / P.n : 0), `gross ${money(P.n ? P.g / P.n : 0)}`),
        tile('Net per day', m0(P.net / P.days), `${P.days} days`),
      ]))}
    </div>`);

    // Mix (donuts)
    const PAL = ['#A6E500', '#8E51FF', '#E4E4E7', '#FF637E', '#7C86FF', '#FFB86A', '#00BBA7', '#6E6E73'];
    const topN = (entries, n = 6) => {
      const s0 = entries.filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]);
      const out = s0.slice(0, n);
      const rest = s0.slice(n).reduce((a, e) => a + e[1], 0);
      if (rest > 0) out.push(['Other', rest]);
      return out.map(([name, value], i) => ({ name, value, color: name === 'Other' ? '#555' : PAL[i % PAL.length] }));
    };
    const brandColors = c.brandColor || {};
    const mixBrand = Object.entries(X.brandMix).filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]).map(([b, v]) => ({ name: H.brandName(b), value: v, color: brandColors[b] || '#777' }));
    const Pn = X.pnl;
    const where = [
      { name: 'Net to you', value: Math.max(0, Pn.net - (opts.adSpend ? Pn.spend : 0)), color: '#A6E500' },
      ...(opts.adSpend ? [{ name: 'Ad spend', value: Math.min(Pn.spend, Math.max(0, Pn.net)), color: '#7C86FF' }] : []),
      { name: 'Dodo fees', value: Pn.f, color: '#FFB86A' },
      { name: 'Tax / VAT', value: Pn.t, color: '#8E51FF' },
      { name: 'Refunds', value: Pn.rf, color: '#FF637E' },
    ];
    const K0 = X.checkout;
    const mixSec = section('sec-mix', 'Mix', `${rangeLabel}. Hover a slice for numbers.`, `<div class="donuts">
      ${card('Revenue by app', donut(H, 'd-brand', mixBrand, { fmt: m0, center: m0(Pn.g), sub: 'gross' }))}
      ${card('Where each gross dollar goes', donut(H, 'd-where', where, { fmt: m0, center: pct(Pn.g ? Math.max(0, Pn.net - (opts.adSpend ? Pn.spend : 0)) / Pn.g : 0), sub: opts.adSpend ? 'kept after ads' : 'kept' }))}
      ${card('Revenue by region', donut(H, 'd-region', topN(X.geo.regions.map((r) => [r.r, r.g])), { fmt: m0, center: num(X.geo.regions.length), sub: 'regions' }))}
      ${card('Toolbox plan mix', donut(H, 'd-tier', [1, 3, 5].map((t, i) => ({ name: `${t} Mac${t > 1 ? 's' : ''}`, value: X.pricing.tiers[t], color: ['#A6E500', '#8E51FF', '#7C86FF'][i] })), { fmt: (v) => `${num(v)} sales`, center: num(X.pricing.tbTotal), sub: 'Toolbox sales' }))}
      ${card('New vs returning revenue', donut(H, 'd-new', [{ name: 'New customers', value: X.cust.newRev, color: '#A6E500' }, { name: 'Returning', value: Math.max(0, X.cust.retRev), color: '#8E51FF' }], { fmt: m0, center: num(X.cust.newN), sub: 'new customers' }))}
      ${card('Sales by payment method', donut(H, 'd-pm', topN(K0.methods.map((m) => [m.k, m.ok])), { fmt: (v) => `${num(v)} sales`, center: num(K0.ok), sub: 'sales' }))}
      ${card('Settlement currency', donut(H, 'd-settle', topN(Object.entries(X.geo.settle)), { fmt: m0, center: Object.keys(X.geo.settle).length, sub: 'currencies' }))}
      ${card('Discounted vs full price', donut(H, 'd-disc', [{ name: 'Full price', value: Pn.g - X.pricing.discRev, color: '#A6E500' }, { name: 'With discount', value: X.pricing.discRev, color: '#FFB86A' }], { fmt: m0, center: pct(X.pricing.discShare), sub: 'of sales discounted' }))}
    </div>`);

    // Unit economics
    const U = X.unit;
    const spendInput = `<div class="spend"><label>Ad spend, USD per day (all channels)</label><input id="di-spend" type="number" min="0" step="1" value="${opts.adSpend || ''}" placeholder="e.g. 450"><button class="btn" data-act="spend">Apply</button></div>`;
    const unitSec = section('sec-unit', 'Unit economics', `${rangeLabel}. Enter your average daily ad spend to get acquisition cost and ROAS; it stays in this browser.`, spendInput + tiles([
      tile('CAC', U.cac == null ? '—' : money(U.cac), `${num(U.newCust)} new customers`, 'Ad spend ÷ new customers'),
      tile('Break-even CAC', money(U.breakevenCac), 'net revenue per sale', 'The most you can pay per sale before ads lose money on the first purchase'),
      tile('ROAS', U.roas == null ? '—' : U.roas.toFixed(2) + '×', 'gross ÷ ad spend'),
      tile('Net ROAS', U.netRoas == null ? '—' : `<span class="${U.netRoas >= 1 ? 'pos' : 'neg'}">${U.netRoas.toFixed(2)}×</span>`, 'net ÷ ad spend; below 1× loses money'),
      tile('Contribution per new customer', U.contribPerNew == null ? '—' : money(U.contribPerNew), 'net − ad spend, per new customer'),
      tile('Ad spend in range', U.spend ? m0(U.spend) : '—', opts.adSpend ? `${money(opts.adSpend)}/day` : 'not set'),
      tile('LTV to date', money(U.ltv), `${U.ordersPerCust.toFixed(2)} orders per customer (all time)`, 'All-time gross ÷ unique customers'),
      tile('Avg order', money(U.aov), `${num(U.buyers)} unique buyers in range`),
    ]));

    // Customers
    const C = X.cust;
    const pairRows = Object.entries(C.pairs).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [esc(k), num(v)]);
    const topRows = C.topCustomers.map((x) => [esc(mask(x.e)), num(x.n), m0(x.g), esc([...x.brands].map(H.brandName).join(', '))]);
    const cohortRows = C.cohorts.map((co) => [monthName(H, co.m), num(co.n), m0(co.first), m0(co.later), pct(co.n ? co.rep / co.n : 0), money(co.n ? (co.first + co.later) / co.n : 0)]);
    const custSec = section('sec-cust', 'Customers', 'Customers are matched by email. Repeat and cross-sell figures are all time.', tiles([
      tile('New vs returning (range)', `${num(C.newN)} / ${num(C.retN)}`, `${m0(C.newRev)} new · ${m0(C.retRev)} returning`),
      tile('Customers, all time', num(C.total), `${num(C.repeaters)} bought more than once`),
      tile('Repeat purchase rate', pct(C.repeatRate), C.medianGap == null ? '' : `median ${C.medianGap < 1 ? Math.round(C.medianGap * 24) + ' h' : C.medianGap.toFixed(1) + ' days'} to 2nd order`),
      tile('Cross-app buyers', num(C.multiBrand), `${pct(C.multiRate)} of customers own 2+ apps`),
    ]) + `<div class="grid2">
      ${card('Top customers (lifetime)', tableH([{ h: 'Customer' }, { h: 'Orders', n: 1 }, { h: 'Gross', n: 1 }, { h: 'Apps' }], topRows))}
      ${card('Monthly cohorts', tableH([{ h: 'First bought' }, { h: 'Customers', n: 1 }, { h: '1st orders', n: 1 }, { h: 'Later', n: 1 }, { h: 'Repeat', n: 1 }, { h: 'Rev/cust', n: 1 }], cohortRows, 'scroll'))}
    </div>
    ${card('Cross-app buyers: which apps they own', tableH([{ h: 'Apps' }, { h: 'Customers', n: 1 }], pairRows))}`);

    // Pricing
    const PR = X.pricing;
    const prodRows = PR.products.map((x) => [esc(x.name), num(x.n), m0(x.g), money(x.aov), x.refPrice ? money(x.refPrice) : '—', realCell(x.realization), pct(x.refRate), pct(x.n ? x.disc / x.n : 0)]);
    const tierBar = PR.tbTotal ? `<div class="tier">${[1, 3, 5].map((t, i) => `<div style="flex:${PR.tiers[t] || 0.0001};background:${['#A6E500', '#8E51FF', '#7C86FF'][i]}" title="${t} Mac${t > 1 ? 's' : ''}: ${PR.tiers[t]}"></div>`).join('')}</div><div class="legend">${[1, 3, 5].map((t, i) => `<span><i style="background:${['#A6E500', '#8E51FF', '#7C86FF'][i]}"></i>${t} Mac${t > 1 ? 's' : ''} · ${num(PR.tiers[t])} (${pct(PR.tiers[t] / PR.tbTotal)})</span>`).join('')}</div>` : '<div class="dim sm">No Toolbox sales in range.</div>';
    const priceSec = section('sec-price', 'Pricing & products', `${rangeLabel}. "US price" is the median full-price US sale; "Realization" is what a sale brings in vs that (PPP and discounts pull it down).`, `<div class="grid2">
      ${card('Toolbox plan mix', tierBar + tiles([
        tile('Upsell rate', pct(PR.upsell), 'chose 3 or 5 Macs'),
        tile('Discounted sales', pct(PR.discShare), `${m0(PR.discRev)} revenue`),
        tile('AOV with discount', money(PR.discAov), `without: ${money(PR.fullAov)}`),
      ]))}
      ${card('Products', tableH([{ h: 'Product' }, { h: 'Sales', n: 1 }, { h: 'Gross', n: 1 }, { h: 'AOV', n: 1 }, { h: 'US price', n: 1 }, { h: 'Realization', n: 1 }, { h: 'Refunds', n: 1 }, { h: 'Discount', n: 1 }], prodRows))}
    </div>`);

    // Geography
    const G = X.geo;
    const geoRows = G.countries.slice(0, 40).map((x) => [flagName(x.cc), num(x.n), m0(x.g), pct(x.share), money(x.aov), realCell(x.realization), x.success == null ? '—' : pct(x.success), pct(x.refRate)]);
    const regionRows = G.regions.map((x) => [esc(x.r), num(x.countries), num(x.n), m0(x.g), pct(G.countries.length ? x.g / (X.pnl.g || 1) : 0)]);
    const settleRows = Object.entries(G.settle).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, m0(v), pct(v / (X.pnl.g || 1))]);
    const localRows = Object.entries(G.local).sort((a, b) => b[1].n - a[1].n).slice(0, 12).map(([k, v]) => [k, num(v.n), m0(v.g)]);
    const geoSec = section('sec-geo', 'Geography', `${rangeLabel}. Payment success = succeeded ÷ (succeeded + failed) for payments from that country.`, tiles([
      tile('Countries with sales', num(G.countries.filter((x) => x.cc !== '??').length)),
      tile('Outside the US', pct(G.intlShare), 'share of gross'),
      tile('Top country', G.top1 ? flagName(G.top1.cc) : '—', G.top1 ? `${pct(G.top1.share)} of gross` : ''),
      tile('Top 3 countries', pct(G.top3share), `concentration (HHI) ${Math.round(G.hhi).toLocaleString('en-US')}`, 'HHI above 2,500 = highly concentrated'),
    ]) + card('Countries', tableH([{ h: 'Country' }, { h: 'Sales', n: 1 }, { h: 'Gross', n: 1 }, { h: 'Share', n: 1 }, { h: 'AOV', n: 1 }, { h: 'Realization', n: 1 }, { h: 'Pay success', n: 1 }, { h: 'Refunds', n: 1 }], geoRows, 'scroll tall')) + `<div class="grid3">
      ${card('Regions', tableH([{ h: 'Region' }, { h: 'Countries', n: 1 }, { h: 'Sales', n: 1 }, { h: 'Gross', n: 1 }, { h: 'Share', n: 1 }], regionRows))}
      ${card('Settlement currency', tableH([{ h: 'Currency' }, { h: 'Gross (USD)', n: 1 }, { h: 'Share', n: 1 }], settleRows))}
      ${card('Customer currency', tableH([{ h: 'Currency' }, { h: 'Sales', n: 1 }, { h: 'Gross (USD)', n: 1 }], localRows))}
    </div>`);

    // Checkout
    const K = X.checkout;
    const methodRows = K.methods.map((x) => [esc(x.k), num(x.a), num(x.ok), num(x.fail), pct(x.a ? x.ok / x.a : 0)]);
    const varRows = K.variants.map((x) => [esc(x.k), num(x.a), num(x.ok), pct(x.a ? x.ok / x.a : 0), m0(x.g), money(x.ok ? x.g / x.ok : 0)]);
    const decRows = K.declines.slice(0, 10).map(([k, v]) => [esc(String(k).replace(/_/g, ' ').toLowerCase()), num(v)]);
    const checkoutSec = section('sec-checkout', 'Checkout & payments', `${rangeLabel}. An attempt is any payment Dodo created; "not completed" means the buyer reached payment and left.`, tiles([
      tile('Payment attempts', num(K.attempts)),
      tile('Succeeded', pct(K.attempts ? K.ok / K.attempts : 0), `${num(K.ok)} sales`),
      tile('Not completed', pct(K.attempts ? K.notCompleted / K.attempts : 0), `${num(K.notCompleted)} attempts`),
      tile('Stuck on 3-D Secure', num(K.needs3ds)),
    ]) + card('Checkout funnel', funnel(H, [
      ['Payment started', K.attempts, '#8E51FF'],
      ['Payment submitted', K.attempts - K.notCompleted, '#E4E4E7'],
      ['Succeeded', K.ok, '#A6E500'],
    ])) + `<div class="grid2">
      ${card('By payment method', tableH([{ h: 'Method' }, { h: 'Attempts', n: 1 }, { h: 'Sales', n: 1 }, { h: 'Failed', n: 1 }, { h: 'Success', n: 1 }], methodRows, 'scroll'))}
      <div>
      ${card('Checkout A/B test', tableH([{ h: 'Variant' }, { h: 'Attempts', n: 1 }, { h: 'Sales', n: 1 }, { h: 'Success', n: 1 }, { h: 'Gross', n: 1 }, { h: 'AOV', n: 1 }], varRows) + '<div class="dim sm">From <code>metadata.checkout_variant</code>. True conversion needs checkout sessions, which this key can’t read.</div>')}
      ${card('Decline reasons', tableH([{ h: 'Reason' }, { h: 'Failed', n: 1 }], decRows))}
      </div>
    </div>`);

    // Risk
    const RK = X.risk;
    const riskSec = section('sec-risk', 'Risk', `${rangeLabel}. Card networks start penalizing above ~0.75% disputes.`, tiles([
      tile('Disputes', num(RK.disputes), `<span class="${RK.disputeRate > 0.0075 ? 'neg' : 'pos'}">${(RK.disputeRate * 100).toFixed(2)}%</span> of sales · ${m0(RK.disputeUsd)}`),
      tile('Refund rate', pct(RK.refundRate), `${pct(RK.refundUsdRate)} of gross`),
      tile('Median time to refund', RK.medianRefundH == null ? '—' : RK.medianRefundH < 48 ? `${Math.round(RK.medianRefundH)} h` : `${(RK.medianRefundH / 24).toFixed(1)} days`, `${pct(RK.within24)} within 24 h · ${pct(RK.within7d)} within 7 days`),
      tile('Card country ≠ billing country', pct(RK.mismatchRate), `${num(RK.mismatch)} sales (travel, VPNs, or fraud)`),
    ]));

    // Timing
    const T = X.timing;
    const heatMax = Math.max(1, ...T.heat.flat());
    const order = [1, 2, 3, 4, 5, 6, 0];
    const heatHtml = `<div class="heat"><div class="hrow hh"><span></span>${Array.from({ length: 24 }, (_, h) => `<span>${h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>`).join('')}</div>${order.map((d) => `<div class="hrow"><span class="hl">${H.WD[d]}</span>${T.heat[d].map((v, h) => `<span class="hc" style="background:rgba(166,229,0,${v ? 0.08 + 0.92 * (v / heatMax) : 0.03})" title="${H.WD[d]} ${String(h).padStart(2, '0')}:00 — ${v} sales"></span>`).join('')}</div>`).join('')}</div>`;
    const bestRows = T.bestDays.map((d) => [`${H.WD[H.weekdayOf(d.k)]} ${H.prettyDay(d.k)} ${d.k.slice(0, 4)}`, num(d.n), m0(d.g)]);
    const timingSec = section('sec-timing', 'Timing', `${rangeLabel}. When people buy (${c.tz === 'UTC' ? 'UTC' : 'IST'}); useful for ad scheduling and launch timing.`, `<div class="grid2">
      ${card('Sales heatmap: weekday × hour', heatHtml)}
      ${card('Best days ever (gross)', tableH([{ h: 'Day' }, { h: 'Sales', n: 1 }, { h: 'Gross', n: 1 }], bestRows))}
    </div>`);

    return { nav, top: liveSec + growthSec + pnlSec + mixSec + unitSec, bottom: custSec + priceSec + geoSec + checkoutSec + riskSec + timingSec };
  }

  function moneyFmt(H) {
    return (v, axis) => (axis ? (v >= 1000 ? '$' + (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : '$' + Math.round(v)) : H.money(v, { cents: 0 }));
  }

  function funnel(H, steps) {
    const top = steps[0][1] || 1;
    return `<div class="fun">${steps.map(([l, v, col], i) => {
      const prev = i ? steps[i - 1][1] : null;
      return `<div class="fr"><span class="fl">${l}</span><div class="fb"><div style="width:${(v / top) * 100}%;background:${col}"></div></div><span class="fv">${H.num(v)}</span><span class="fp">${H.pct(v / top)}${prev ? ` <em>(${H.pct(prev ? v / prev : 0)} of previous)</em>` : ''}</span></div>`;
    }).join('')}</div>`;
  }

  // Donut chart with legend; slices get tooltips through chartTips.
  function donut(H, id, items, { fmt, center = '', sub = '' } = {}) {
    const list = items.filter((x) => x.value > 0);
    const total = list.reduce((a, x) => a + x.value, 0);
    if (!total) return '<div class="dim sm">No data in this range.</div>';
    const cx = 90, cy = 90, R0 = 84, r0 = 56;
    let a = -Math.PI / 2;
    const pt = (rad, ang) => `${(cx + rad * Math.cos(ang)).toFixed(2)},${(cy + rad * Math.sin(ang)).toFixed(2)}`;
    const arcs = list.map((x, i) => {
      const frac = x.value / total;
      const a1 = a + Math.max(frac, 1e-4) * 2 * Math.PI * (frac >= 1 ? 0.99999 : 1);
      const large = a1 - a > Math.PI ? 1 : 0;
      const gap = list.length > 1 ? 0.012 : 0;
      const s0 = a + gap / 2, s1 = Math.max(s0, a1 - gap / 2);
      const d = `M${pt(R0, s0)} A${R0},${R0} 0 ${large} 1 ${pt(R0, s1)} L${pt(r0, s1)} A${r0},${r0} 0 ${large} 0 ${pt(r0, s0)} Z`;
      a = a1;
      return `<path d="${d}" fill="${x.color}" class="hz arc" data-chart="${id}" data-i="${i}"/>`;
    }).join('');
    H.chartTips[id] = (i) => { const x = list[i]; return `<div class="tt-h">${H.esc(x.name)}</div><div class="tr">${H.esc(fmt(x.value))}<b>${H.pct(x.value / total)}</b></div>`; };
    const legend = list.map((x) => `<div class="dl"><i style="background:${x.color}"></i><span class="dn">${H.esc(x.name)}</span><b>${H.pct(x.value / total)}</b><span class="dv">${H.esc(fmt(x.value))}</span></div>`).join('');
    return `<div class="donut"><svg viewBox="0 0 180 180">${arcs}<text x="90" y="88" text-anchor="middle" class="dc">${H.esc(String(center))}</text><text x="90" y="106" text-anchor="middle" class="ds">${H.esc(sub)}</text></svg><div class="dlg">${legend}</div></div>`;
  }

  function monthName(H, ym) { return `${H.MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`; }
  function legendHtml(items) { return `<div class="legend">${items.map((s) => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join('')}</div>`; }

  // Smooth (monotone) path through points; never overshoots, like Dodo's curves.
  function monotone(pts) {
    const n = pts.length;
    if (n < 2) return n ? `M${pts[0][0]},${pts[0][1]}` : '';
    const dx = [], m = [], t = [];
    for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / (dx[i] || 1); }
    t[0] = m[0]; t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i] / 3;
      d += `C${(pts[i][0] + h).toFixed(1)},${(pts[i][1] + h * t[i]).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)},${(pts[i + 1][1] - h * t[i + 1]).toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
    }
    return d;
  }

  // Dodo-style line/area chart: faint gradient fill, grey comparison line,
  // crosshair and dots on hover. series: [{name,color,values,area,dash,under}]
  function lineChart(H, id, { labels, series, fmt, tipTitle, height = 240, every, max: fixedMax, W = 1000 }) {
    const Ht = height, padL = 56, padR = 10, padT = 12, padB = 28;
    const n = labels.length;
    const sc = fixedMax ? { max: fixedMax, step: fixedMax / 4 } : H.niceScale(Math.max(0, ...series.flatMap((s) => s.values.filter((v) => v != null))));
    const max = sc.max;
    const cw = (W - padL - padR) / Math.max(n - 1, 1);
    const x = (i) => (n === 1 ? (W + padL - padR) / 2 : padL + i * cw);
    const y = (v) => padT + (Ht - padT - padB) * (1 - v / max);
    let g = '';
    for (let v = 0; v <= max + 1e-9; v += sc.step) g += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="grid${v === 0 ? ' base' : ''}"/><text x="${padL - 10}" y="${y(v) + 4}" class="ax" text-anchor="end">${H.esc(fmt(v, true))}</text>`;
    let defs = '', body = '';
    const ordered = [...series.filter((s) => s.under), ...series.filter((s) => !s.under)];
    ordered.forEach((s, si) => {
      const pts = [];
      s.values.forEach((v, i) => { if (v != null) pts.push([x(i), y(v)]); });
      if (!pts.length) return;
      const d = monotone(pts);
      if (s.area) {
        const gid = `g-${id}-${si}`;
        defs += `<linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="${s.color}" stop-opacity="0.16"/><stop offset="100%" stop-color="${s.color}" stop-opacity="0"/></linearGradient>`;
        body += `<path d="${d} L${pts[pts.length - 1][0].toFixed(1)},${y(0)} L${pts[0][0].toFixed(1)},${y(0)} Z" fill="url(#${gid})"/>`;
      }
      body += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="6 6"' : ''}/>`;
    });
    const nLabels = Math.min(n, W < 800 ? 5 : 7);
    const idxs = every ? Array.from({ length: Math.ceil(n / every) }, (_, k) => k * every) : Array.from({ length: nLabels }, (_, k) => Math.round((k * (n - 1)) / Math.max(nLabels - 1, 1)));
    let xl = '';
    for (const i of [...new Set(idxs)]) xl += `<text x="${x(i)}" y="${Ht - 6}" class="ax" text-anchor="${i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}">${H.esc(labels[i])}</text>`;
    let hov = '';
    for (let i = 0; i < n; i++) {
      const pts = series.filter((s) => s.values[i] != null).map((s) => `${y(s.values[i]).toFixed(1)}|${s.color}`).join(';');
      hov += `<rect x="${x(i) - cw / 2}" y="${padT}" width="${n === 1 ? W : cw}" height="${Ht - padT - padB}" class="hz" data-chart="${id}" data-i="${i}" data-cx="${x(i).toFixed(1)}" data-pts="${pts}"/>`;
    }
    H.chartTips[id] = (i) => `<div class="tt-h">${H.esc(tipTitle(i))}</div>${series.filter((s) => s.values[i] != null).map((s) => `<div class="tr"><i style="background:${s.color}"></i>${H.esc(s.name)}<b>${H.esc(fmt(s.values[i]))}</b></div>`).join('')}`;
    return `<svg viewBox="0 0 ${W} ${Ht}" class="chart lines"><defs>${defs}</defs>${g}${body}<line class="xh" y1="${padT}" y2="${y(0)}"/><g class="xdots"></g>${xl}${hov}</svg>`;
  }

  const css = `
  .nav { display: flex; gap: 2px; flex-wrap: wrap; padding: 2px; margin: 0 0 16px; background: var(--bg3); border: 1px solid var(--bd); border-radius: 8px; width: fit-content; max-width: 100%; }
  .nv { height: 28px; background: transparent; border: 0; color: var(--tx2); border-radius: 6px; padding: 0 12px; font: 500 14px var(--body); cursor: pointer; transition: color .15s, background .15s; }
  .nv:hover { color: var(--tx); background: var(--bg); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
  .sec { margin: 36px 0 8px; scroll-margin-top: 24px; }
  .sech { margin-bottom: 16px; }
  .sech h2 { margin: 0; font: 500 20px/28px var(--display); color: var(--tx); }
  .sech p { margin: 2px 0 0; color: var(--tx2); font-size: 13px; }
  .sts { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; margin-bottom: 16px; }
  .card .sts { margin: 14px 0 0; gap: 12px; }
  .st { background: var(--bg); border: 1px solid var(--bd); border-radius: 12px; padding: 16px 20px; min-width: 0; box-shadow: var(--panel-shadow); }
  .card .st { border-color: var(--bd2); padding: 14px 16px; box-shadow: none; background: var(--bg2); }
  .sl { color: var(--tx2); font: 500 13px var(--body); }
  .sv { color: var(--tx); font: 500 22px/30px var(--display); margin: 8px 0 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
  .ss { color: var(--tx2); font-size: 12px; }
  .pos { color: var(--brand); } .neg { color: var(--red); } .mid { color: #c2730a; }
  .sm { font-size: 12px; margin-top: 10px; }
  .tw { overflow: auto; margin: 4px -4px 0; }
  .tw.scroll { max-height: 380px; } .tw.tall { max-height: 540px; }
  table.dt { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 13px; }
  .dt th { position: sticky; top: 0; background: var(--bg); color: var(--tx2); font: 500 12px var(--body); text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--bd2); white-space: nowrap; }
  .dt td { padding: 9px 10px; border-bottom: 1px solid var(--bd3); color: var(--tx3); white-space: nowrap; }
  .dt tr:last-child td { border-bottom: 0; }
  .dt tr:hover td { background: var(--bg2); }
  .wf { display: flex; flex-direction: column; gap: 10px; margin-top: 8px; }
  .wfr { display: grid; grid-template-columns: 150px 1fr 90px 52px; gap: 12px; align-items: center; font-size: 13px; }
  .wfl { color: var(--tx3); } .wfr.s .wfl, .wfr.s .wfv { color: var(--tx); font-weight: 600; }
  .wfb { height: 10px; background: var(--bg3); border-radius: 5px; overflow: hidden; }
  .wfb div { height: 100%; border-radius: 5px; background: var(--red); opacity: .7; }
  .wfr.g .wfb div { background: var(--tx2); opacity: .5; } .wfr.s .wfb div { background: var(--brand); opacity: 1; }
  .wfv { text-align: right; font-variant-numeric: tabular-nums; } .wfp { text-align: right; color: var(--tx2); font-size: 12px; }
  .spend { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; color: var(--tx2); font-size: 13px; }
  .spend input { width: 130px; height: 32px; background: var(--bg); border: 1px solid var(--bd); color: var(--tx); border-radius: 8px; padding: 0 10px; font: 13px var(--body); outline: none; }
  .spend input:focus { border-color: var(--brand); }
  .tier { display: flex; height: 10px; border-radius: 5px; overflow: hidden; margin: 14px 0 10px; gap: 2px; }
  .heat { margin-top: 10px; font-size: 11px; color: var(--tx2); }
  .hrow { display: grid; grid-template-columns: 36px repeat(24, 1fr); gap: 3px; margin-bottom: 3px; }
  .hl { color: var(--tx2); line-height: 20px; }
  .hc { height: 20px; border-radius: 4px; }
  code { background: var(--bg3); padding: 1px 5px; border-radius: 4px; color: var(--tx); font-size: 12px; }
  .grid2 > div > .card + .card { margin-top: 16px; }
  .donuts { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 16px; }
  .donuts .card { margin-bottom: 0; }
  .donut { display: flex; gap: 20px; align-items: center; margin-top: 4px; }
  .donut svg { width: 148px; height: 148px; flex: none; overflow: visible; }
  .donut .arc { cursor: pointer; transition: opacity .15s; }
  .donut svg:hover .arc { opacity: .45; } .donut svg .arc:hover { opacity: 1; }
  .dc { fill: var(--tx); font: 500 20px var(--display); }
  .ds { fill: var(--tx2); font: 500 11px var(--body); }
  .dlg { display: flex; flex-direction: column; gap: 8px; min-width: 0; flex: 1; font-size: 13px; }
  .dl { display: grid; grid-template-columns: 8px 1fr auto; gap: 0 8px; align-items: center; }
  .dl i { width: 8px; height: 8px; border-radius: 50%; }
  .dn { color: var(--tx3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dl b { color: var(--tx); font: 600 13px var(--display); }
  .dv { grid-column: 2 / 4; color: var(--tx2); font-size: 12px; }
  .fun { display: flex; flex-direction: column; gap: 10px; margin-top: 6px; }
  .fr { display: grid; grid-template-columns: 150px 1fr 70px 200px; gap: 12px; align-items: center; font-size: 13px; }
  .fl { color: var(--tx3); } .fv { text-align: right; color: var(--tx); font: 600 13px var(--display); font-variant-numeric: tabular-nums; }
  .fp { color: var(--tx3); font-size: 12px; } .fp em { color: var(--tx2); font-style: normal; }
  .fb { height: 24px; background: var(--bg3); border-radius: 6px; overflow: hidden; } .fb div { height: 100%; border-radius: 6px; }
  `;

  return { compute, html, css, lineChart: (H, id, o) => lineChart(H, id, o) };
})();
