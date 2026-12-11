// Dodo Insights+ background worker.
// Talks to the Dodo API (the dashboard page can't, because of CORS) and keeps a
// local cache of payments in chrome.storage.local. The API key never leaves
// this browser except in requests to live.dodopayments.com.

const API = 'https://live.dodopayments.com';
// Dodo allows 240 requests per minute (and 40 per second). Stay just under it.
const MIN_GAP_MS = 265;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nextSlot = 0;
async function slot() {
  const now = Date.now();
  const t = Math.max(now, nextSlot);
  nextSlot = t + MIN_GAP_MS;
  if (t > now) await sleep(t - now);
}

async function api(path, key) {
  for (let attempt = 0; attempt < 7; attempt++) {
    await slot();
    let r;
    try {
      r = await fetch(API + path, { headers: { Authorization: 'Bearer ' + key } });
    } catch (e) {
      await sleep(800 * 2 ** attempt);
      continue;
    }
    if (r.status === 401) throw new Error('Dodo rejected the API key (401). Check it in Settings.');
    if (r.status === 403) {
      const body = await r.text();
      const err = new Error('API key is missing a permission: ' + body.slice(0, 200));
      err.forbidden = true;
      throw err;
    }
    const text = await r.text();
    if (r.ok && text) {
      try { return JSON.parse(text); } catch { /* retry */ }
    }
    // Rate limited (or an empty reply): pause every worker, not just this one.
    const reset = Number(r.headers.get('x-ratelimit-reset')) || 0;
    const wait = Math.max(reset * 1000, r.status === 429 ? 5000 : 800) * 2 ** Math.min(attempt, 3);
    nextSlot = Math.max(nextSlot, Date.now() + wait);
    await sleep(wait);
  }
  throw new Error('Dodo API kept failing for ' + path.split('?')[0]);
}

const ports = new Set();
let lastStatus = { type: 'idle' };
function broadcast(msg) {
  lastStatus = msg;
  for (const p of ports) { try { p.postMessage(msg); } catch { /* port gone */ } }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'dodo-insights') return;
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port));
  port.onMessage.addListener((msg) => {
    if (msg.type === 'sync') {
      sync(msg.sinceISO ?? null).catch((e) => broadcast({ type: 'error', message: String(e.message || e) }));
    } else if (msg.type === 'checkKey') {
      checkKey(String(msg.key || '').trim()).then((r) => { try { port.postMessage({ type: 'keyCheck', ...r }); } catch { /* port gone */ } });
    } else if (msg.type === 'status') {
      port.postMessage(syncing ? lastStatus : { type: 'idle' });
    }
  });
});

// Validates a key before it is saved: one cheap call per permission we use.
async function checkKey(key) {
  if (!key) return { ok: false, message: 'Paste a key first.' };
  if (/\s/.test(key)) return { ok: false, message: 'The key has spaces or line breaks in it. Copy it again.' };
  const probe = async (path) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      let r;
      try { r = await fetch(API + path, { headers: { Authorization: 'Bearer ' + key } }); } catch { return { net: true }; }
      if (r.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
      let body = '';
      try { body = await r.text(); } catch { /* ignore */ }
      return { status: r.status, body };
    }
    return { status: 429 };
  };
  const pay = await probe('/payments?page_size=1');
  if (pay.net) return { ok: false, message: "Couldn't reach Dodo (network error). Check your connection and try again." };
  if (pay.status === 401) {
    // Is it a Test Mode key?
    const test = await fetch('https://test.dodopayments.com/payments?page_size=1', { headers: { Authorization: 'Bearer ' + key } }).catch(() => null);
    if (test && test.ok) return { ok: false, message: 'This is a Test Mode key. Switch Dodo to Live Mode and create the key there.' };
    return { ok: false, message: 'Dodo rejected this key (401). It may be mistyped, deleted, or expired.' };
  }
  if (pay.status === 403) return { ok: false, message: 'This key can\'t read payments. Give it the "Payments: read" permission.' };
  if (pay.status === 429) return { ok: false, message: 'Dodo is rate limiting right now. Wait a minute and try again.' };
  if (pay.status < 200 || pay.status >= 300) return { ok: false, message: `Dodo returned an error (${pay.status}). Try again in a minute.` };
  const warnings = [];
  const ref = await probe('/refunds?page_size=1');
  if (ref.status === 403) warnings.push('No refunds permission: refunds will show as 0.');
  const prod = await probe('/products?page_size=1');
  if (prod.status === 403) warnings.push('No products permission: plan names come from a built-in list.');
  let account = '';
  try { const it = JSON.parse(pay.body).items?.[0]; if (it?.business_id) account = it.business_id; } catch { /* ignore */ }
  return { ok: true, warnings, account, refundsOk: ref.status !== 403 };
}

const KEEP_META = /^(checkout_variant|sale|ref|via|source|campaign|plan|coupon|utm_.*)$/i;

function slimFromList(p, prev) {
  const md = {};
  for (const [k, v] of Object.entries(p.metadata || {})) {
    if (KEEP_META.test(k) && v != null && v !== '') md[k] = String(v).slice(0, 80);
  }
  const s = {
    id: p.payment_id,
    s: p.status,
    t: p.created_at,
    b: p.brand_id,
    a: p.total_amount,
    c: p.currency,
    rs: p.refund_status || null,
    ds: p.dispute_status || null,
    pm: p.payment_method_type || p.payment_method || 'unknown',
    cn: p.card_network || null,
    e: (p.customer?.email || '').toLowerCase(),
    cid: p.customer?.customer_id || null,
    md,
  };
  if (prev && prev.d) {
    for (const k of ['d', 'u', 'ut', 'uc', 'tax', 'cc', 'ic', 'pr', 'dc', 'err', 'errm']) if (k in prev) s[k] = prev[k];
  }
  return s;
}

function addDetail(s, d) {
  s.d = 1;
  s.u = d.settlement_amount ?? null;
  s.ut = d.settlement_tax ?? 0;
  s.uc = d.settlement_currency || 'USD';
  s.tax = d.tax ?? 0;
  s.cc = d.billing?.country || null;
  s.ic = d.card_issuing_country || null;
  s.pr = (d.product_cart || []).map((x) => [x.product_id, x.quantity || 1]);
  s.dc = d.discount_id || null;
  s.err = d.error_code || null;
  s.errm = d.error_message ? String(d.error_message).slice(0, 100) : null;
}

let syncing = null;
function sync(sinceISO) {
  if (!syncing) syncing = runSync(sinceISO).finally(() => { syncing = null; });
  return syncing;
}

async function runSync(sinceISO) {
  const { apiKey } = await chrome.storage.local.get('apiKey');
  if (!apiKey) throw new Error('No API key yet. Add one in Settings.');
  const store = await chrome.storage.local.get(['payments', 'refunds', 'meta', 'productNames']);
  const payments = store.payments || {};
  const refunds = store.refunds || {};
  const meta = store.meta || {};
  const since = sinceISO ? '&created_at_gte=' + encodeURIComponent(sinceISO) : '';

  // 1. Payments list (cheap: 100 per call).
  const need = [];
  for (let page = 0; ; page++) {
    broadcast({ type: 'progress', phase: 'list', done: page * 100 });
    const j = await api(`/payments?page_size=100&page_number=${page}${since}`, apiKey);
    const items = j.items || [];
    for (const p of items) {
      const prev = payments[p.payment_id];
      const s = slimFromList(p, prev);
      const changed = !prev || prev.s !== s.s || prev.rs !== s.rs;
      // Succeeded: amounts/country/plan. Failed: decline reason and country.
      if ((s.s === 'succeeded' || s.s === 'failed') && (!s.d || changed)) need.push(s.id);
      payments[s.id] = s;
    }
    if (items.length < 100) break;
  }

  // 2. Refunds list.
  for (let page = 0; ; page++) {
    broadcast({ type: 'progress', phase: 'refunds', done: page * 100 });
    let j;
    try { j = await api(`/refunds?page_size=100&page_number=${page}${since}`, apiKey); }
    catch (e) { if (e.forbidden) break; throw e; }
    const items = j.items || [];
    for (const r of items) {
      refunds[r.refund_id] = { id: r.refund_id, p: r.payment_id, a: r.amount, c: r.currency, s: r.status, t: r.created_at, partial: !!r.is_partial };
    }
    if (items.length < 100) break;
  }

  // 3. Product names, if the key is allowed to read them.
  let productNames = store.productNames || {};
  if (!meta.productsChecked || Date.now() - meta.productsChecked > 864e5) {
    try {
      for (let page = 0; ; page++) {
        const j = await api(`/products?page_size=100&page_number=${page}`, apiKey);
        for (const p of j.items || []) productNames[p.product_id] = p.name;
        if ((j.items || []).length < 100) break;
      }
    } catch (e) {
      if (!e.forbidden) throw e;
    }
    meta.productsChecked = Date.now();
  }

  await chrome.storage.local.set({ payments, refunds, productNames, meta });

  // Cached payments that never got details (older failed ones, or a sync that was cut short).
  const queued = new Set(need);
  for (const p of Object.values(payments)) {
    if ((p.s === 'succeeded' || p.s === 'failed') && !p.d && !queued.has(p.id)) { need.push(p.id); queued.add(p.id); }
  }

  // 4. Details (country, plan, USD amount, tax). One call per payment, newest first.
  need.sort((x, y) => (payments[y].t > payments[x].t ? 1 : -1));
  const total = need.length;
  let done = 0;
  const started = Date.now();
  let lastSave = Date.now();
  let i = 0;
  let skipped = 0;
  const worker = async () => {
    while (i < need.length) {
      const id = need[i++];
      try {
        addDetail(payments[id], await api('/payments/' + id, apiKey));
      } catch (e) {
        if (!String(e.message).startsWith('Dodo API kept failing')) throw e;
        skipped++; // stays without details; the next sync retries it
      }
      done++;
      if (done % 10 === 0 || done === total) {
        const rate = done / ((Date.now() - started) / 1000);
        broadcast({ type: 'progress', phase: 'details', done, total, etaSec: Math.round((total - done) / Math.max(rate, 0.1)) });
      }
      if (Date.now() - lastSave > 8000) {
        lastSave = Date.now();
        await chrome.storage.local.set({ payments });
        broadcast({ type: 'partial' });
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  meta.syncedAt = new Date().toISOString();
  if (!sinceISO) meta.coveredSince = 'all';
  else if (meta.coveredSince !== 'all' && (!meta.coveredSince || sinceISO < meta.coveredSince)) meta.coveredSince = sinceISO;
  await chrome.storage.local.set({ payments, meta });
  broadcast({ type: 'done', fetchedDetails: total - skipped, skipped });
}
