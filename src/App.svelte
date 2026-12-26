<script>
  import Chart from './lib/Chart.svelte';
  import { tick } from 'svelte';
  import { recentSignal } from './lib/indicators.js';
  import { SCORE_RULES, metricPoints } from './lib/score.js';
  import { computePortfolio } from './lib/portfolio.js';
  import { buildExport, parseImport } from './lib/dataio.js';
  import { searchStocks } from './lib/stocksearch.js';
  import caStocks from '../data/canadian-stocks.json';
  import { invoke } from '@tauri-apps/api/core';

  const DEFAULT_WATCHLIST =
    'AAPL, MSFT, GOOGL, AMZN, META, JNJ, PG, KO, JPM, WMT, XOM, UNH, V, HD, PFE, CVX, ADBE, CSCO, ABBV, BAC, MRK, TMO, ABT, DHR, COST, AVGO, NKE, MCD, TXN, QCOM';

  let ticker = $state(localStorage.getItem('ticker') ?? 'AAPL');
  let tf = $state('daily'); // daily | hourly | 4h | weekly | monthly
  $effect(() => {
    localStorage.setItem('ticker', ticker);
  });
  // the screener list doubles as the user's watchlist: remember edits
  let entries = $state(
    (localStorage.getItem('watchlist') ?? DEFAULT_WATCHLIST)
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  );
  // favorites: starred screen-list tickers, pinned to the top of the list
  let favs = $state(JSON.parse(localStorage.getItem('favs') ?? '[]'));
  $effect(() => {
    localStorage.setItem('favs', JSON.stringify(favs));
  });
  const isFav = (e) => favs.includes(e.trim().toUpperCase());
  const favRank = (e) => (isFav(e) ? 0 : 1);
  let ordered = $derived(
    entries.map((e, i) => ({ e, i })).sort((a, b) => favRank(a.e) - favRank(b.e))
  );
  function toggleFav(e) {
    const u = e.trim().toUpperCase();
    if (!u) return;
    favs = favs.includes(u) ? favs.filter((f) => f !== u) : [...favs, u];
  }
  let newTicker = $state('');
  $effect(() => {
    localStorage.setItem('watchlist', entries.join(', '));
  });

  // the Canadian stock list powers the autocomplete under the ticker input
  let tickerFocus = $state(false);
  let suggestions = $derived(searchStocks(caStocks.stocks, tickerFocus ? ticker : ''));

  function addTicker() {
    const t = newTicker.trim().toUpperCase();
    if (t && !entries.includes(t)) entries.push(t);
    newTicker = '';
  }
  let status = $state('Enter a ticker and press Load.');
  let analysis = $state(null);
  let rows = $state([]);
  let busy = $state(false);

  let sortKey = $state('score');
  let sortDir = $state(-1);

  const columns = [
    { key: 'score', label: 'Score', get: (r) => r.score, tip: 'Average of the metric scores below (0–100). Each present metric earns 100 pts (good), 50 pts (mid) or 0 (poor); dividend yield counts half as much (50/25). Missing metrics are skipped, so the score is over the metrics this stock has.' },
    { key: 'ticker', label: 'Ticker', get: (r) => r.ticker },
    { key: 'signal', label: 'Signal', get: (r) => (r.signal ? r.signal.t : null), tip: 'Value signal from the 3-indicator confluence. ▲ undervalued: close < SMA50 + RSI < 30 + MACD hist < 0. ▼ overvalued: close > SMA200 + RSI > 70 + MACD hist > 0. Shown with its date only when the signal appeared in the last 7 days.' },
    { key: 'name', label: 'Name', get: (r) => r.name },
    { key: 'pe', label: 'P/E', get: (r) => r.metrics.pe, tip: 'Price-to-earnings — what you pay per $1 of profit. Lower is cheaper. Good: below 15 (100 pts). Mid: 15–25 (50 pts). Above 25 or negative earnings: 0 pts.' },
    { key: 'pb', label: 'P/B', get: (r) => r.metrics.pb, tip: 'Price-to-book — what you pay per $1 of company assets. Lower is cheaper. Good: below 3 (100 pts). Mid: 3–5 (50 pts). Above 5: 0 pts.' },
    { key: 'roe', label: 'ROE', get: (r) => r.metrics.roe, tip: 'Return on equity — how much profit the company makes on shareholders\u2019 money. Higher is better. Good: above 15% (100 pts). Mid: 5–15% (50 pts). Below 5%: 0 pts.' },
    { key: 'de', label: 'D/E', get: (r) => r.metrics.de, tip: 'Debt-to-equity — how leveraged the company is. Lower is safer. Good: below 80% (100 pts). Mid: 80–150% (50 pts). Above 150%: 0 pts.' },
    { key: 'margin', label: 'Margin', get: (r) => r.metrics.margin, tip: 'Profit margin — share of revenue kept as profit. Higher is better. Good: above 10% (100 pts). Mid: 3–10% (50 pts). Below 3%: 0 pts.' },
    { key: 'dy', label: 'Div', get: (r) => r.metrics.dy, tip: 'Dividend yield — annual dividend as % of price. Weighted half (max 50 pts). Good: above 2% (50 pts). Mid: 0.5–2% (25 pts). At or below 0.5%: 0 pts.' },
  ];

  // Thresholds live in lib/score.js (mirrors value_score in server.rs).
  function ptsTip(r, key, label) {
    const v = r.metrics[key];
    if (v == null) return `${label}: missing — skipped from the score`;
    const pts = metricPoints(key, v);
    const rating = pts === SCORE_RULES[key].max ? 'good' : pts > 0 ? 'mid' : 'poor';
    const used = Object.keys(SCORE_RULES).filter((k) => r.metrics[k] != null).length;
    return `${label}: ${rating} · ${pts} pts · ${(pts / used).toFixed(1)} toward the score`;
  }

  function sortBy(key) {
    if (sortKey === key) sortDir = -sortDir;
    else {
      sortKey = key;
      sortDir = -1;
    }
  }

  let sortGet = $derived(columns.find((c) => c.key === sortKey).get);

  let sorted = $derived(
    [...rows].sort((a, b) => {
      const va = sortGet(a);
      const vb = sortGet(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; // missing values stay at the bottom
      if (vb == null) return -1;
      return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * sortDir;
    })
  );

  const fmt = (v, pct = false) =>
    v == null ? 'n/a' : pct ? (v * 100).toFixed(2) + '%' : v.toFixed(2);

  async function load() {
    const t = ticker.trim().toUpperCase();
    if (!t || busy) return;
    busy = true;
    status = `Loading ${t}...`;
    try {
      const data = await invoke('analyze', { ticker: t, tf });
      analysis = data;
      const m = data.metrics;
      status =
        `${data.name} (${data.ticker}) — score ${data.score ?? 'n/a'}/100  |  ` +
        `P/E ${fmt(m.pe)}  P/B ${fmt(m.pb)}  ROE ${fmt(m.roe, true)}  D/E ${fmt(m.de)}  Margin ${fmt(m.margin, true)}  Div ${fmt(m.dy, true)}`;
    } catch (e) {
      analysis = null;
      status = `Error: ${e}`;
    }
    busy = false;
  }

  function openTicker(t) {
    ticker = t;
    view = { name: 'main' };
    // the reloaded chart sits at the top of the page
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    load();
  }

  // --- trade journal (per-ticker, saved in localStorage) ---
  let view = $state({ name: 'main' });
  let trades = $state([]);
  let side = $state('Buy');
  let qty = $state('');
  let price = $state('');
  let date = $state(new Date().toISOString().slice(0, 10));

  $effect(() => {
    if (view.name === 'trade') {
      trades = JSON.parse(localStorage.getItem(`trades:${view.ticker}`) ?? '[]');
      currentPrice = null;
      dividends = [];
      sellFrom = null;
      (async () => {
        try {
          const d = await invoke('analyze', { ticker: view.ticker });
          currentPrice = d.candles?.at(-1)?.c ?? null;
          dividends = d.dividends ?? [];
        } catch {
          // price unavailable; buy P/L shows n/a
        }
      })();
    }
  });

  function openTrade() {
    const t = ticker.trim().toUpperCase();
    if (!t) return;
    view = { name: 'trade', ticker: t };
  }

  function closeTrade() {
    view = { name: 'main' };
  }

  // trades modal: Escape closes it, and the page behind stays put
  $effect(() => {
    document.body.style.overflow = view.name === 'trade' ? 'hidden' : '';
  });

  // main-view sidebar: show the trades entered for the current ticker
  $effect(() => {
    if (view.name !== 'main') return;
    trades = JSON.parse(localStorage.getItem(`trades:${ticker}`) ?? '[]');
  });

  function saveTrades() {
    localStorage.setItem(`trades:${view.ticker}`, JSON.stringify(trades));
  }

  let editingId = $state(null);
  // buy lot a pending sell is tied to: set by a row's Sell button so the
  // sale marks only that row as sold (see computePortfolio's `from`)
  let sellFrom = $state(null);

  function resetForm() {
    side = 'Buy';
    qty = '';
    price = '';
    date = new Date().toISOString().slice(0, 10);
    editingId = null;
    sellFrom = null;
  }

  // Load a trade into the entry form to edit it; the form then saves instead of adds.
  function editTrade(t) {
    side = t.side;
    qty = String(t.qty);
    price = String(t.price);
    date = t.date;
    editingId = t.id;
    document.querySelector('.backdrop')?.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function submitTrade() {
    if (!(Number(qty) > 0) || !(Number(price) > 0)) return;
    if (editingId) {
      trades = trades.map((t) => (t.id === editingId ? { ...t, side, qty: Number(qty), price: Number(price), date } : t));
    } else {
      const t = { id: crypto.randomUUID(), side, qty: Number(qty), price: Number(price), date };
      if (side === 'Sell' && sellFrom) t.from = sellFrom;
      trades = [...trades, t];
    }
    saveTrades();
    resetForm();
  }

  function removeTrade(id) {
    if (editingId === id) resetForm();
    trades = trades.filter((t) => t.id !== id);
    saveTrades();
  }

  let currentPrice = $state(null);
  let dividends = $state([]);

  let tradeRows = $derived(computePortfolio(trades, dividends, currentPrice));

  // Sell pre-fills the entry form as a Sell of the lot's remaining shares (price
  // defaulted to the live price) and focuses the price field, so the user can set
  // the price and — for a historical trade — the date before pressing Add trade.
  // The sale is tied to this lot, so adding it marks only this row as sold.
  function sellPosition(r) {
    editingId = null;
    sellFrom = r.t.id;
    side = 'Sell';
    qty = String(r.held);
    price = currentPrice != null ? String(currentPrice) : '';
    date = new Date().toISOString().slice(0, 10);
    // focus once the pre-filled values have landed in the inputs
    tick().then(() => {
      const el = document.getElementById('trade-price');
      el?.focus();
      el?.select();
    });
  }

  let totalPl = $derived(tradeRows.rows.reduce((s, r) => s + (r.pl ?? 0), 0) + tradeRows.divTotal);

  // Tooltip spelling out how each trade's P/L was derived from its live numbers.
  const signed = (v) => `${v >= 0 ? '+' : ''}${fmt(v)}`;
  function plDetail(r) {
    if (r.t.side === 'Buy') {
      if (r.pl == null) return 'No live price — P/L unavailable';
      if (r.held === 0) return 'Lot sold — its realized P/L is on the sell row';
      return `Live: (current ${fmt(currentPrice)} - entry ${fmt(r.t.price)}) x ${r.held} sh still held = ${signed(r.pl)}`;
    }
    return `Realized: (sell ${fmt(r.t.price)} - cost ${fmt(r.basis)}) x ${r.t.qty} sh = ${signed(r.pl)}`;
  }

  async function screen() {
    const tickers = entries.map((t) => t.trim().toUpperCase()).filter(Boolean);
    if (!tickers.length || busy) return;
    busy = true;
    status = `Screening ${tickers.length} tickers...`;
    try {
      rows = await invoke('screen', { tickers });
      status = `Screening signals for ${rows.length} tickers...`;
      // attach the latest value signal per ticker, if it fired in the last week
      const since = Math.floor(Date.now() / 1000) - 7 * 86400;
      await Promise.all(
        rows.map(async (r) => {
          try {
            const candles = await invoke('history', { ticker: r.ticker });
            const sig = recentSignal(
              candles.map((c) => c.c),
              candles.map((c) => c.t),
              since
            );
            if (sig) r.signal = sig;
          } catch {
            // no history for this ticker: no signal shown
          }
        })
      );
      status = `Screener done — ${rows.length} results.`;
    } catch (e) {
      status = `Error: ${e}`;
    }
    busy = false;
  }

  // --- data export / import: watchlist, ticker and every trade journal ---
  let importInput = null;

  function exportData() {
    const items = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k === 'ticker' || k === 'watchlist' || k.startsWith('trades:')) items[k] = localStorage.getItem(k);
    }
    // minute-precision stamp: two exports the same day never overwrite each other
    const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '-');
    invoke('save_export', { name: `trading-data-${stamp}.json`, body: JSON.stringify(buildExport(items), null, 2) })
      .then((path) => { status = `Exported to ${path}`; })
      .catch((e) => { status = `Export failed: ${e}`; });
  }

  async function importData(event) {
    const file = event.target.files?.[0];
    event.target.value = ''; // let the same file be picked again
    if (!file) return;
    let entries;
    try {
      entries = parseImport(await file.text());
    } catch (e) {
      status = `Import failed: ${e.message}`;
      return;
    }
    if (!confirm('Import watchlist and trades from this file? Saved data for the same tickers is overwritten.')) return;
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
    location.reload(); // simplest way to make every view pick up the new data
  }

  // on launch: load the saved ticker's chart, then run the screener
  // (chained, not concurrent: both share the `busy` guard)
  load().then(screen);
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && view.name === 'trade' && closeTrade()} />

<main>
  <div class="view layout">
    <aside class="card sidebar">
      <h2>Trades</h2>
      {#each [...trades].sort((a, b) => b.date.localeCompare(a.date)) as t (t.id)}
        <div class="trade">
          <span class={t.side === 'Buy' ? 'pos' : 'neg'}>{t.side}</span>
          <span>{t.qty} @ {fmt(t.price)}</span>
          <span class="tdate">{t.date}</span>
        </div>
      {:else}
        <p class="tnone">No trades yet.</p>
      {/each}
      <button class="screenbtn" onclick={openTrade}>Manage trades</button>
    </aside>

    <div class="col">
      <div class="bar">
        <label>Ticker:
          <span class="tickwrap">
            <input
              bind:value={ticker}
              disabled={busy}
              onkeydown={(e) => e.key === 'Enter' && load()}
              onfocus={() => (tickerFocus = true)}
              onblur={() => (tickerFocus = false)}
            />
            {#if suggestions.length}
              <div class="suggest" role="listbox" aria-label="Canadian stocks">
                {#each suggestions as s (s.symbol)}
                  <!-- pointerdown beats blur, so the click lands before the list closes -->
                  <button
                    class="link"
                    role="option"
                    aria-selected="false"
                    onpointerdown={(e) => { e.preventDefault(); tickerFocus = false; openTicker(s.symbol); }}
                  ><span class="sym">{s.symbol}</span><span class="sname">{s.name ?? ''}</span></button>
                {/each}
              </div>
            {/if}
          </span>
        </label>
        <button onclick={load} disabled={busy}>Load chart</button>
        <span class="tfgrp" role="group" aria-label="Time scale">
          {#each [['hourly', '1h'], ['4h', '4h'], ['daily', 'D'], ['weekly', 'W'], ['monthly', 'M']] as [v, label] (v)}
            <button class={`tf${tf === v ? ' on' : ''}`} disabled={busy} onclick={() => { tf = v; load(); }}>{label}</button>
          {/each}
        </span>
        <button onclick={openTrade}>Trade</button>
        <button onclick={exportData} title="Export the watchlist, current ticker and all trade journals to a file">Export</button>
        <button onclick={() => importInput.click()} title="Import the watchlist and trade journals from an export file">Import</button>
        <input type="file" accept=".json,application/json" hidden bind:this={importInput} onchange={importData} />
      </div>

      {#key status}
        <p class="status">{status}</p>
      {/key}

      {#if analysis}
        {#key analysis.ticker}
        <section class="card">
          <h2>
            {analysis.name} <span class="score">{analysis.score ?? 'n/a'}/100</span>
            <span class="tfmark">{{ daily: '', hourly: '1h', '4h': '4h', weekly: 'W', monthly: 'M' }[tf]}</span>
          </h2>
          <Chart candles={analysis.candles} tf={tf} trades={trades} dividends={analysis.dividends} nextDiv={analysis.nextDiv} />
        </section>
        {/key}
      {/if}

      {#if rows.length}
        <section class="card">
          <h2>Screener</h2>
          <table>
            <thead>
              <tr>
                {#each columns as c}
                  <th title={c.tip}><button class="sort" onclick={() => sortBy(c.key)}>{c.label}{sortKey === c.key ? (sortDir < 0 ? ' ▼' : ' ▲') : ''}</button></th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each sorted as r (r.ticker)}
                <tr>
                  <td>{r.score ?? 'n/a'}</td>
                  <td><button class="link" onclick={() => openTicker(r.ticker)}>{r.ticker}</button></td>
                  <td>
                    {#if r.signal}
                      <span class={r.signal.side === 'under' ? 'pos' : 'neg'}>
                        {r.signal.side === 'under' ? '▲' : '▼'} {new Date(r.signal.t * 1000).toISOString().slice(0, 10)}
                      </span>
                    {/if}
                  </td>
                  <td>{r.name}</td>
                  <td title={ptsTip(r, 'pe', 'P/E')}>{fmt(r.metrics.pe)}</td>
                  <td title={ptsTip(r, 'pb', 'P/B')}>{fmt(r.metrics.pb)}</td>
                  <td title={ptsTip(r, 'roe', 'ROE')}>{fmt(r.metrics.roe, true)}</td>
                  <td title={ptsTip(r, 'de', 'D/E')}>{fmt(r.metrics.de)}</td>
                  <td title={ptsTip(r, 'margin', 'Margin')}>{fmt(r.metrics.margin, true)}</td>
                  <td title={ptsTip(r, 'dy', 'Div')}>{fmt(r.metrics.dy, true)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </section>
      {/if}
    </div>

    <aside class="card sidebar">
      <h2>Screen list</h2>
      {#each ordered as { e, i }, k (i)}
        <div class="entry">
          <input bind:value={entries[i]} aria-label={`Ticker ${k + 1}`} />
          <button class="sort loadbtn" onclick={() => openTicker(e)} title={`Load ${e.trim() || 'ticker'} chart`}>‹</button>
          <button
            class={`sort favbtn${isFav(e) ? ' on' : ''}`}
            onclick={() => toggleFav(e)}
            title={isFav(e) ? `Unfavorite ${e.trim()}` : `Favorite ${e.trim()}`}
          >{isFav(e) ? '★' : '☆'}</button>
          <button class="sort" onclick={() => entries.splice(i, 1)} title={`Remove ${e}`}>×</button>
        </div>
      {/each}
      <div class="entry">
        <input placeholder="Add ticker" bind:value={newTicker} onkeydown={(e) => e.key === 'Enter' && addTicker()} aria-label="New ticker" />
        <button onclick={addTicker} title="Add ticker">+</button>
      </div>
      <button class="screenbtn" onclick={screen} disabled={busy}>Screen</button>
    </aside>
  </div>

  {#if view.name === 'trade'}
  <div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && closeTrade()}>
    <div class="card view modal" role="dialog" aria-modal="true" aria-label="{view.ticker} trades">
      <div class="modalhead">
        <h2>{view.ticker} — trades</h2>
        <button class="sort" onclick={closeTrade} aria-label="Close trades">✕</button>
      </div>
      <p class="status">
        Current price: {currentPrice != null ? fmt(currentPrice) : 'n/a'}
        {#if dividends.length}
          · Dividends: {dividends.length} paid in last 2y · {tradeRows.divCount} while held · +{fmt(tradeRows.divTotal)}
        {:else}
          · No dividends in the last 2 years
        {/if}
      </p>
      <div class="bar">
        <label>Side
          <select bind:value={side}>
            <option>Buy</option>
            <option>Sell</option>
          </select>
        </label>
        <label>Qty
          <input type="number" min="1" step="any" bind:value={qty} />
        </label>
        <label>Price
          <input type="number" id="trade-price" min="0.01" step="any" bind:value={price} />
        </label>
        <label>Date
          <input type="date" bind:value={date} />
        </label>
        <button onclick={submitTrade} disabled={!(Number(qty) > 0) || !(Number(price) > 0)}>{editingId ? 'Save changes' : 'Add trade'}</button>
        {#if editingId}
          <button class="sort" onclick={resetForm}>Cancel</button>
        {/if}
      </div>
      <table>
        <thead>
          <tr><th>Date</th><th>Side</th><th>Qty</th><th>Price</th><th>Total</th><th>Div earned</th><th>P/L</th><th></th></tr>
        </thead>
        <tbody>
          {#each tradeRows.rows as r (r.t.id)}
            <tr class={r.t.id === editingId ? 'editing' : ''}>
              <td>{r.t.date}</td>
              <td>{r.t.side}</td>
              <td>{r.t.qty}</td>
              <td>{fmt(r.t.price)}</td>
              <td>{fmt(r.t.qty * r.t.price)}</td>
              <td title={r.t.side === 'Buy' ? 'Dividends earned by these shares since purchase' : ''}>{r.t.side === 'Buy' ? fmt(r.earned) : '—'}</td>
              <td class={r.pl == null ? '' : r.pl < 0 ? 'neg' : 'pos'} title={plDetail(r)}>{r.pl != null ? fmt(r.pl) : 'n/a'}</td>
              <td>
                <span class="rowacts">
                  <button
                    class="sort"
                    onclick={() => sellPosition(r)}
                    disabled={!(r.t.side === 'Buy' && r.held > 0)}
                    title={r.t.side === 'Buy' && r.held > 0
                      ? `Sell ${r.held} sh of this trade — fills the form; confirm the price and date`
                      : 'No shares left to sell from this trade'}
                  >Sell</button>
                  <button class="sort" onclick={() => editTrade(r.t)} title="Edit trade">✎</button>
                  <button class="sort" onclick={() => removeTrade(r.t.id)} title="Delete trade">×</button>
                </span>
              </td>
            </tr>
          {:else}
            <tr><td colspan="8">No trades yet.</td></tr>
          {/each}
        </tbody>
        <tfoot>
          <tr>
            <td></td>
            <td></td>
            <td>{tradeRows.qty}</td>
            <td></td>
            <td></td>
            <td></td>
            <td class={totalPl < 0 ? 'neg' : 'pos'}>{fmt(totalPl)}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
  {/if}
</main>

<style>
  /* Inter is a variable font: one file per subset covers every weight. */
  @font-face {
    font-family: "Inter";
    font-style: normal;
    font-weight: 400 700;
    font-display: swap;
    src: url("/fonts/inter-latin.woff2") format("woff2");
    unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
  }
  @font-face {
    font-family: "Inter";
    font-style: normal;
    font-weight: 400 700;
    font-display: swap;
    src: url("/fonts/inter-latin-ext.woff2") format("woff2");
    unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
  }
  :global(html) {
    color-scheme: dark;
    /* hide the page scrollbar; wheel/keyboard scrolling still works */
    scrollbar-width: none;
  }
  :global(html::-webkit-scrollbar) {
    display: none;
  }
  :global(body) {
    margin: 0;
    background: #0d1016;
    /* clip, not hidden: no scroll container, so a horizontal scrollbar can
       never appear from stray overflow (clip keeps the vertical axis alone) */
    overflow-x: clip;
  }
  main {
    padding: 16px;
    font-family: "Inter", system-ui, sans-serif;
    color: #ddd;
  }
  .bar {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .bar label {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 14px;
  }
  .bar input,
  .bar select {
    font: inherit;
    background: #1b1f27;
    border: 1px solid #3a4150;
    color: #eee;
    padding: 6px 8px;
    border-radius: 6px;
    transition: border-color 0.15s ease;
  }
  .bar input:hover,
  .bar select:hover {
    border-color: #4a5568;
  }
  /* ticker autocomplete dropdown */
  .tickwrap {
    position: relative;
    display: inline-flex;
  }
  .suggest {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 20;
    width: 340px;
    max-height: 280px;
    overflow-y: auto;
    background: #1b1f27;
    border: 1px solid #3a4150;
    border-radius: 6px;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  .suggest button.link {
    display: flex;
    gap: 8px;
    justify-content: space-between;
    align-items: baseline;
    width: 100%;
    font-size: 13px;
    color: #ddd;
    padding: 5px 8px;
    border-radius: 4px;
    text-align: left;
  }
  .suggest button.link:hover {
    background: #242a35;
    color: #ddd;
    text-decoration: none;
  }
  .suggest .sym {
    color: #6ea8fe;
    font-weight: 600;
    white-space: nowrap;
  }
  .suggest .sname {
    color: #9aa4b5;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* main view: trades sidebar left, chart + screener middle, screen list right */
  .layout {
    display: flex;
    gap: 16px;
    align-items: flex-start;
  }
  .col {
    flex: 1;
    min-width: 0;
  }
  .sidebar {
    width: 220px;
    flex: none;
    margin-top: 0;
    position: sticky;
    top: 16px;
  }
  .sidebar h2 {
    font-size: 16px;
  }
  .entry {
    display: flex;
    gap: 6px;
    margin-bottom: 6px;
  }
  /* hover-revealed load arrow: quick fade+slide in, still animated */
  .entry .loadbtn {
    color: #6ea8fe;
    opacity: 0;
    transform: translateX(-4px);
    transition: opacity 0.1s ease, transform 0.1s ease;
    pointer-events: none;
  }
  .entry:hover .loadbtn,
  .entry:focus-within .loadbtn {
    opacity: 1;
    transform: none;
    pointer-events: auto;
  }
  .favbtn.on {
    color: #e5c07b;
  }
  .entry input {
    flex: 1;
    min-width: 0;
    font: inherit;
    font-size: 13px;
    background: #1b1f27;
    border: 1px solid #3a4150;
    color: #eee;
    padding: 5px 8px;
    border-radius: 6px;
  }
  .entry input:hover {
    border-color: #4a5568;
  }
  .entry button {
    padding: 5px 10px;
  }
  .screenbtn {
    width: 100%;
    margin-top: 4px;
  }
  .trade {
    display: flex;
    gap: 6px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    margin-bottom: 6px;
  }
  .trade .tdate {
    margin-left: auto;
    color: #9aa4b5;
  }
  .tnone {
    font-size: 13px;
    color: #9aa4b5;
    margin: 0 0 8px;
  }
  button {
    font: inherit;
    font-size: 14px;
    background: #2c5cff;
    border: 0;
    color: white;
    padding: 7px 14px;
    border-radius: 6px;
    cursor: pointer;
    transition: background 0.15s ease, color 0.12s ease, transform 0.1s ease;
  }
  button:not(.sort):not(.link):not(.tf):hover:not(:disabled) {
    background: #4773ff;
  }
  button:not(.sort):not(.link):not(.tf):active:not(:disabled) {
    transform: scale(0.97);
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible {
    outline: 2px solid #6ea8fe;
    outline-offset: 2px;
  }
  .status {
    font-size: 14px;
    color: #9aa4b5;
    min-height: 1.4em;
    animation: fade 0.16s ease-out;
  }
  .card {
    background: #14171e;
    border: 1px solid #262c38;
    border-radius: 10px;
    padding: 14px;
    margin-top: 12px;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 18px;
    font-weight: 600;
  }
  .score {
    color: #4cd97b;
  }
  button.link {
    background: none;
    border: 0;
    color: #6ea8fe;
    font: inherit;
    cursor: pointer;
    padding: 0;
    text-align: left;
  }
  button.link:hover {
    text-decoration: underline;
    color: #9cc0ff;
  }
  tfoot td {
    font-weight: 600;
    border-top: 1px solid #3a4150;
  }
  .pos {
    color: #4cd97b;
  }
  .neg {
    color: #e04545;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
    font-variant-numeric: tabular-nums;
  }
  th, td {
    text-align: right;
    padding: 5px 10px;
    border-bottom: 1px solid #262c38;
  }
  th:nth-child(-n + 4), td:nth-child(-n + 4) {
    text-align: left;
  }
  tbody tr {
    transition: background 0.12s ease;
  }
  tbody tr:hover {
    background: #1a2029;
  }
  tr.editing td {
    background: #1a2438;
  }
  .rowacts {
    display: inline-flex;
    gap: 6px;
  }
  button.sort {
    background: none;
    border: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: 0;
  }
  button.sort:hover {
    color: #cdd6e4;
  }
  th {
    color: #9aa4b5;
    font-weight: 600;
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  .view {
    animation: rise 0.28s cubic-bezier(0.16, 1, 0.3, 1);
  }
  /* trades modal: overlay on the main view */
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 40px 16px;
    overflow-y: auto;
    z-index: 10;
  }
  .modal {
    width: 100%;
    max-width: 760px;
    margin-top: 0;
  }
  .modalhead {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 10px;
  }
  .modalhead h2 {
    margin: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .view,
    .status {
      animation: none;
    }
    button:not(.sort):not(.link):not(.tf):active:not(:disabled) {
      transform: none;
    }
    .entry .loadbtn {
      transition: none;
    }
  }
  .tfgrp {
    display: flex;
    gap: 4px;
  }
  button.tf {
    background: #1b1f27;
    border: 1px solid #3a4150;
    color: #9aa4b5;
    padding: 6px 12px;
  }
  button.tf.on {
    background: #2c5cff;
    border-color: #2c5cff;
    color: #fff;
  }
  button.tf:not(:disabled):hover {
    background: #242a35;
  }
  button.tf.on:not(:disabled):hover {
    background: #4773ff;
  }
  .tfmark {
    margin-left: 8px;
    font-size: 13px;
    font-weight: 700;
    color: #9aa4b5;
  }
</style>