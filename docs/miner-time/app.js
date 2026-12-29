/* Miner trades by time: loads trades saved by the RSI divergence miner and
 * groups them by entry time of day. It shows which time is most profitable
 * and which time is worst. Data comes from this browser's miner list and the
 * miner-data branch archive on GitHub. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'niftyDivMiner.v1';
  const GH_OWNER = 'abdulkalam07863';
  const GH_REPO = 'nifty-backtester';
  const GH_BRANCH = 'miner-data';
  const GH_DIR = 'docs/rsi-ema/data/strategies';
  const ALL_TFS = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D'];

  let localEntries = [];
  let archiveEntries = [];
  let sets = [];
  let loading = false;
  let sort = { key: 'net_points', dir: 'desc' };
  let lastTiming = [];
  let lastBestTime = null;
  let lastWorstTime = null;

  function tfLabel(tf) { return tf === '1D' ? '1D (Daily)' : tf; }
  function fmtNum(v, d) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    const s = n > 0 ? '+' : (n < 0 ? '−' : '');
    return s + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtPlain(v, d) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtMoney(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    const s = n > 0 ? '+' : (n < 0 ? '−' : '');
    return s + '₹' + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }
  function cls(v) { return Number(v) > 0 ? 'pos' : (Number(v) < 0 ? 'neg' : 'neutral'); }

  function setStatus(text, mode) {
    const el = $('statusChip');
    if (!el) return;
    el.textContent = text || 'Idle';
    el.className = 'chip accent' + (mode === 'busy' ? ' busy' : (mode === 'err' ? ' err' : ''));
  }
  function showError(msg) {
    const box = $('errorBox');
    if (!box) return;
    if (!msg) { box.classList.add('hidden'); box.textContent = ''; return; }
    box.textContent = msg;
    box.classList.remove('hidden');
  }
  function setSourceStatus(text) {
    const el = $('sourceStatus');
    if (el) el.textContent = text || '';
  }

  // ------------------------------------------------------------ data loading
  function entryTimeKey(t) {
    const s = String((t && t.entry_time) || '');
    const m = /(\d{2}):(\d{2})/.exec(s);
    return m ? m[1] + ':' + m[2] : 'Daily';
  }
  function isIntradayTime(key) { return /^\d{2}:\d{2}$/.test(key); }

  function resultKeyOfStats(s) {
    if (!s) return '';
    const v = (x) => (x === null || x === undefined ? 'x' : String(x));
    return [v(s.trades), v(s.net_pnl), v(s.total_points), v(s.win_rate),
      v(s.profit_factor), v(s.return_pct), v(s.max_drawdown_pct), v(s.avg_trade)].join('|');
  }
  function resultSigOf(e) {
    return (e && e.resultSig) || resultKeyOfStats(e && e.stats);
  }

  function loadLocalEntries() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function loadArchiveEntries(onProgress) {
    const rawBase = 'https://raw.githubusercontent.com/' + GH_OWNER + '/' + GH_REPO + '/' +
      GH_BRANCH + '/';
    let index;
    try {
      index = await fetchJson(rawBase + GH_DIR + '/index.json?t=' + Date.now());
    } catch (e) {
      return { entries: [], note: 'No GitHub archive yet (miner-data branch has no saved sets).' };
    }
    const strategies = (index && index.strategies && typeof index.strategies === 'object')
      ? index.strategies : {};
    const files = Object.keys(strategies)
      .map((id) => strategies[id] && strategies[id].file).filter(Boolean);
    if (!files.length) return { entries: [], note: 'GitHub archive index is empty.' };
    const entries = [];
    let cursor = 0;
    let done = 0;
    async function worker() {
      while (true) {
        const i = cursor++;
        if (i >= files.length) return;
        try {
          const doc = await fetchJson(rawBase + files[i] + '?t=' + Date.now());
          if (doc && Array.isArray(doc.trades)) entries.push(doc);
        } catch (e) { /* skip one bad archive file */ }
        done++;
        if (onProgress) onProgress(done, files.length);
      }
    }
    const workers = [];
    for (let w = 0; w < Math.min(5, files.length); w++) workers.push(worker());
    await Promise.all(workers);
    return { entries: entries, note: files.length + ' archived set(s) in GitHub.' };
  }

  // Old saved sets can miss trades. Re-run them once with the local engine.
  async function ensureTrades(entries, phase) {
    if (!window.NiftyRsiEmaEngine) return;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.trades && e.trades.length) continue;
      if (!e.params) continue;
      setStatus(phase + ' ' + (i + 1) + '/' + entries.length, 'busy');
      try {
        const r = await window.NiftyRsiEmaEngine.run(e.params);
        if (r && Array.isArray(r.trades)) e.trades = r.trades;
      } catch (err) { /* keep the set without trades */ }
    }
  }

  function mergeEntries(local, archive) {
    const byId = new Map();
    function add(e, source) {
      if (!e || !e.tf) return;
      const key = e.id || (e.tf + '|' + JSON.stringify(e.params || {}));
      const prev = byId.get(key);
      if (prev) {
        if ((!prev.trades || !prev.trades.length) && e.trades && e.trades.length) prev.trades = e.trades;
        const parts = prev.source.split(' + ');
        if (!parts.includes(source)) prev.source = prev.source + ' + ' + source;
        if (!prev.summary && e.summary) prev.summary = e.summary;
      } else {
        byId.set(key, Object.assign({}, e, { source: source }));
      }
    }
    (local || []).forEach((e) => add(e, 'Browser'));
    (archive || []).forEach((e) => add(e, 'GitHub'));

    // Different sets with the exact same trade result would double-count trades.
    const seen = new Set();
    const out = [];
    for (const e of byId.values()) {
      if (!e.trades || !e.trades.length) continue;
      const sig = e.tf + '::' + resultSigOf(e);
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(e);
    }
    return out;
  }

  async function reloadData() {
    if (loading) return;
    loading = true;
    if ($('reloadBtn')) $('reloadBtn').disabled = true;
    showError('');
    setStatus('Loading…', 'busy');
    try {
      localEntries = loadLocalEntries();
      await ensureTrades(localEntries, 'Rebuilding browser set trades');
      let archive = { entries: [], note: 'GitHub archive is off.' };
      if ($('includeArchive') && $('includeArchive').checked) {
        setStatus('Loading GitHub archive…', 'busy');
        archive = await loadArchiveEntries((d, t) => setStatus('Loading archive ' + d + '/' + t, 'busy'));
        await ensureTrades(archive.entries, 'Rebuilding archived trades');
      }
      archiveEntries = archive.entries;
      sets = mergeEntries(localEntries, archiveEntries);
      setSourceStatus('Browser sets: ' + localEntries.length + ' · GitHub archive: ' +
        archiveEntries.length + '. ' + (archive.note || ''));
      renderAll();
      setStatus('Ready', '');
    } catch (err) {
      showError('Could not load miner trades: ' + (err && err.message ? err.message : String(err)));
      setStatus('Error', 'err');
    } finally {
      loading = false;
      if ($('reloadBtn')) $('reloadBtn').disabled = false;
    }
  }

  // ------------------------------------------------------------ stats
  function timingStats(trades) {
    const map = new Map();
    for (const t of trades || []) {
      const key = entryTimeKey(t);
      let g = map.get(key);
      if (!g) {
        g = { time: key, trades: 0, wins: 0, losses: 0, net_points: 0, net_pnl: 0, grossWin: 0, grossLoss: 0 };
        map.set(key, g);
      }
      g.trades++;
      const pts = Number(t.pnl_points) || 0;
      const amt = Number(t.pnl_amount) || 0;
      if (pts > 0) g.wins++; else if (pts < 0) g.losses++;
      g.net_points += pts;
      g.net_pnl += amt;
      if (amt > 0) g.grossWin += amt; else if (amt < 0) g.grossLoss += amt;
    }
    return Array.from(map.values()).map((g) => Object.assign({}, g, {
      win_rate: g.trades ? (100 * g.wins / g.trades) : 0,
      avg_points: g.trades ? (g.net_points / g.trades) : 0,
      profit_factor: g.grossLoss < 0 ? (g.grossWin / Math.abs(g.grossLoss)) : null,
    }));
  }

  function currentFilter() {
    const tf = $('tfFilter') ? $('tfFilter').value : 'all';
    const side = $('sideFilter') ? $('sideFilter').value : 'all';
    const useSets = sets.filter((e) => tf === 'all' || e.tf === tf);
    const trades = [];
    for (const e of useSets) {
      for (const t of e.trades || []) {
        if (side !== 'all' && t.side !== side) continue;
        trades.push(t);
      }
    }
    return { useSets: useSets, trades: trades };
  }

  function statCard(label, value, sub, clsName) {
    const div = document.createElement('div');
    div.className = 'stat';
    const l = document.createElement('div'); l.className = 'label'; l.textContent = label;
    const v = document.createElement('div'); v.className = 'value ' + (clsName || 'neutral'); v.textContent = value;
    div.appendChild(l); div.appendChild(v);
    if (sub) { const s = document.createElement('div'); s.className = 'sub'; s.textContent = sub; div.appendChild(s); }
    return div;
  }

  function bestWorstOf(list) {
    const intraday = list.filter((g) => isIntradayTime(g.time));
    let best = null;
    let worst = null;
    for (const g of intraday) {
      if (!best || g.net_points > best.net_points) best = g;
      if (!worst || g.net_points < worst.net_points) worst = g;
    }
    if (intraday.length < 2) worst = null;
    return { best: best, worst: worst };
  }

  function sortedTiming(list) {
    const key = sort.key;
    const dir = sort.dir === 'asc' ? 1 : -1;
    const out = list.slice();
    out.sort((a, b) => {
      let d;
      if (key === 'time') d = String(a.time).localeCompare(String(b.time));
      else if (key === 'profit_factor') {
        const av = a.profit_factor === null ? -Infinity : Number(a.profit_factor);
        const bv = b.profit_factor === null ? -Infinity : Number(b.profit_factor);
        d = av - bv;
      } else d = (Number(a[key]) || 0) - (Number(b[key]) || 0);
      return (d * dir) || (b.net_points - a.net_points) || (b.trades - a.trades);
    });
    return out;
  }

  function updateSortIndicators() {
    document.querySelectorAll('#timingTable thead th.sortable').forEach((th) => {
      const base = th.getAttribute('data-label') || th.textContent.replace(/[▲▼]$/, '').trim();
      const key = th.getAttribute('data-sort');
      th.textContent = base + (key === sort.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
    });
  }

  function renderStats(useSets, trades, list, best, worst) {
    const grid = $('statsGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const totalTrades = trades.length;
    const totalPts = list.reduce((a, g) => a + g.net_points, 0);
    const totalPnl = list.reduce((a, g) => a + g.net_pnl, 0);
    const cards = [
      ['Strategies used', String(useSets.length), sets.length + ' loaded in total', 'neutral'],
      ['Trades', String(totalTrades), list.length + ' time slot' + (list.length === 1 ? '' : 's'), 'neutral'],
      ['Net points', fmtNum(totalPts, 1), 'sum of selected trades', cls(totalPts)],
      ['Net P&L', fmtMoney(totalPnl), 'on selected trades', cls(totalPnl)],
      ['Best time', best ? best.time : '—',
        best ? fmtNum(best.net_points, 1, ' pts') + ' · ' + fmtPlain(best.win_rate, 1) + '% win · ' + best.trades + ' trades' : 'No intraday trades',
        best ? cls(best.net_points) : 'neutral'],
      ['Worst time', worst ? worst.time : '—',
        worst ? fmtNum(worst.net_points, 1, ' pts') + ' · ' + fmtPlain(worst.win_rate, 1) + '% win · ' + worst.trades + ' trades' : 'Need two or more intraday times',
        worst ? cls(worst.net_points) : 'neutral'],
    ];
    cards.forEach(([label, value, sub, clsName]) => grid.appendChild(statCard(label, value, sub, clsName)));
  }

  function renderTiming(list, best, worst) {
    const tbody = $('timingTable') && $('timingTable').querySelector('tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    updateSortIndicators();
    if ($('downloadTiming')) $('downloadTiming').disabled = list.length === 0;
    if (!list.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 9; td.className = 'empty';
      td.textContent = sets.length
        ? 'No trades at this filter. Try another timeframe, side or lower the minimum trades.'
        : 'No miner sets loaded. Save a set in the RSI divergence miner and press Reload data.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const g of list) {
      const tr = document.createElement('tr');
      const isBest = !!best && g.time === best.time;
      const isWorst = !!worst && g.time === worst.time;
      if (isBest) tr.className = 'timing-best';
      else if (isWorst) tr.className = 'timing-worst';
      const timeTd = document.createElement('td');
      timeTd.textContent = g.time;
      if (isBest) {
        const tag = document.createElement('span');
        tag.className = 'timing-tag best'; tag.textContent = 'Best';
        timeTd.appendChild(tag);
      } else if (isWorst) {
        const tag = document.createElement('span');
        tag.className = 'timing-tag worst'; tag.textContent = 'Worst';
        timeTd.appendChild(tag);
      }
      tr.appendChild(timeTd);
      const cells = [
        String(g.trades), String(g.wins), String(g.losses),
        fmtPlain(g.win_rate, 1) + '%', fmtNum(g.net_points, 2),
        fmtNum(g.avg_points, 2),
        g.profit_factor === null ? '—' : fmtPlain(g.profit_factor, 2),
        fmtMoney(g.net_pnl),
      ];
      cells.forEach((val, ci) => {
        const td = document.createElement('td');
        td.className = 'num';
        if (ci === 4) td.className += ' ' + cls(g.net_points);
        if (ci === 7) td.className += ' ' + cls(g.net_pnl);
        td.textContent = val;
        tr.appendChild(td);
      });
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  function renderSets(useSets) {
    const tbody = $('setsTable') && $('setsTable').querySelector('tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    if ($('setsSummary')) {
      $('setsSummary').textContent = useSets.length
        ? useSets.length + ' strateg' + (useSets.length === 1 ? 'y' : 'ies') + ' in the selected timeframe filter'
        : 'No loaded miner strategies with trades.';
    }
    if (!useSets.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 8; td.className = 'empty';
      td.textContent = 'No loaded strategies for this filter.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }
    const order = (e) => (ALL_TFS.indexOf(e.tf) + 1 || 99);
    const list = useSets.slice().sort((a, b) =>
      (order(a) - order(b)) || ((Number(b.stats && b.stats.net_pnl) || 0) - (Number(a.stats && a.stats.net_pnl) || 0)));
    const frag = document.createDocumentFragment();
    for (const e of list) {
      const s = e.stats || {};
      const tr = document.createElement('tr');
      const cells = [
        tfLabel(e.tf), e.summary || '—',
        String(s.trades !== undefined ? s.trades : (e.trades || []).length),
        fmtPlain(s.win_rate, 1) + '%',
        s.profit_factor === null || s.profit_factor === undefined ? '—' : fmtPlain(s.profit_factor, 2),
        fmtNum(s.return_pct, 1) + '%',
        fmtMoney(s.net_pnl),
        e.source || '—',
      ];
      cells.forEach((val, ci) => {
        const td = document.createElement('td');
        if (ci >= 2 && ci <= 6) td.className = 'num';
        if (ci === 1) td.style.whiteSpace = 'normal';
        if (ci === 5 || ci === 6) td.className += ' ' + cls(ci === 5 ? s.return_pct : s.net_pnl);
        td.textContent = val;
        tr.appendChild(td);
      });
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  function renderAll() {
    const f = currentFilter();
    const all = timingStats(f.trades);
    const minT = Math.max(1, Math.round(Number($('minTrades') && $('minTrades').value) || 1));
    const shown = all.filter((g) => g.trades >= minT);
    const bw = bestWorstOf(shown);
    lastTiming = sortedTiming(shown);
    lastBestTime = bw.best ? bw.best.time : null;
    lastWorstTime = bw.worst ? bw.worst.time : null;

    if ($('metaLine')) {
      $('metaLine').textContent = sets.length
        ? f.useSets.length + ' se' + (f.useSets.length === 1 ? 't' : 'ts') + ' · ' +
          f.trades.length + ' trade' + (f.trades.length === 1 ? '' : 's') + ' · grouped by entry time of day (UTC)'
        : 'No miner sets found yet.';
    }
    if ($('dataChip')) $('dataChip').textContent = 'Sets: ' + f.useSets.length;
    if ($('timingSummary')) {
      $('timingSummary').textContent = shown.length
        ? 'Best time: ' + (bw.best ? bw.best.time + ' (' + fmtNum(bw.best.net_points, 1, ' pts') + ', ' +
          fmtPlain(bw.best.win_rate, 1) + '% win, ' + bw.best.trades + ' trades)' : 'no intraday trades') +
          (bw.worst ? ' · Worst time: ' + bw.worst.time + ' (' + fmtNum(bw.worst.net_points, 1, ' pts') + ', ' +
            fmtPlain(bw.worst.win_rate, 1) + '% win, ' + bw.worst.trades + ' trades)' : '')
        : 'No trades at this filter.';
    }
    renderStats(f.useSets, f.trades, shown, bw.best, bw.worst);
    renderTiming(lastTiming, bw.best, bw.worst);
    renderSets(f.useSets);
  }

  // ------------------------------------------------------------ CSV
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function downloadTimingCsv() {
    if (!lastTiming.length) return;
    const headers = ['entry_time', 'trades', 'wins', 'losses', 'win_rate_pct', 'net_points',
      'avg_points', 'profit_factor', 'net_pnl', 'tag'];
    const rows = [headers.join(',')];
    for (const g of lastTiming) {
      const tag = g.time === lastBestTime ? 'best' : (g.time === lastWorstTime ? 'worst' : '');
      rows.push([
        csvCell(g.time), g.trades, g.wins, g.losses,
        g.win_rate.toFixed(2), g.net_points.toFixed(2), g.avg_points.toFixed(2),
        g.profit_factor === null ? '' : g.profit_factor.toFixed(3),
        g.net_pnl.toFixed(2), tag,
      ].join(','));
    }
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nifty_miner_trades_by_time_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ------------------------------------------------------------ init
  function init() {
    const tfSel = $('tfFilter');
    if (tfSel) {
      ALL_TFS.forEach((tf) => {
        const opt = document.createElement('option');
        opt.value = tf;
        opt.textContent = tfLabel(tf);
        tfSel.appendChild(opt);
      });
    }
    if ($('reloadBtn')) $('reloadBtn').addEventListener('click', reloadData);
    if ($('includeArchive')) $('includeArchive').addEventListener('change', reloadData);
    if ($('tfFilter')) $('tfFilter').addEventListener('change', renderAll);
    if ($('sideFilter')) $('sideFilter').addEventListener('change', renderAll);
    if ($('minTrades')) {
      $('minTrades').addEventListener('change', renderAll);
      $('minTrades').addEventListener('input', renderAll);
    }
    if ($('downloadTiming')) $('downloadTiming').addEventListener('click', downloadTimingCsv);
    document.querySelectorAll('#timingTable thead th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (sort.key === key) sort.dir = sort.dir === 'asc' ? 'desc' : 'asc';
        else sort = { key: key, dir: key === 'time' ? 'asc' : 'desc' };
        const f = currentFilter();
        const minT = Math.max(1, Math.round(Number($('minTrades') && $('minTrades').value) || 1));
        const shown = timingStats(f.trades).filter((g) => g.trades >= minT);
        const bw = bestWorstOf(shown);
        lastTiming = sortedTiming(shown);
        lastBestTime = bw.best ? bw.best.time : null;
        lastWorstTime = bw.worst ? bw.worst.time : null;
        renderTiming(lastTiming, bw.best, bw.worst);
      });
    });
    updateSortIndicators();
    renderAll();
    reloadData();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
