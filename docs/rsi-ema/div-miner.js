/* RSI divergence auto-refining miner for the RSI + EMA app.
 * It is separate from the backtest form and results. It runs cycles over the
 * checked timeframes: random search, scan losing trades of saved sets, set stop
 * and target from those losses, then refine every parameter. It keeps running
 * until the user presses Stop. Saved sets stay in localStorage.
 * When a GitHub token is set, every saved set with all its trades is also
 * copied to the miner-data branch of the repo, so no strategy data is lost.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'niftyDivMiner.v1';
  const GH_OWNER = 'abdulkalam07863';
  const GH_REPO = 'nifty-backtester';
  const GH_BRANCH = 'miner-data';
  const GH_DIR = 'docs/rsi-ema/data/strategies';
  const GH_TOKEN_KEY = 'niftyDivMiner.ghToken';
  const GH_PENDING_KEY = 'niftyDivMiner.ghPending';
  const GH_INDEX_CACHE_KEY = 'niftyDivMiner.ghIndex';
  const ALL_TFS = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D'];
  const RF_MIN = 1.1;
  // Each timeframe keeps its own top sets. Dropped sets go to the GitHub archive.
  const MAX_PER_TF = 5;
  const MAX_FAILED_PER_TF = 5;
  const RANDOM_WHEN_EMPTY = 20;
  const RANDOM_TOPUP = 8;
  const CHILDREN_PER_ENTRY = 24;
  const FAILED_PER_TF = 3;
  const CHILDREN_PER_FAILED = 20;
  const CHILDREN_PER_MANUAL = 60;
  const PAUSE_MS = 60;

  const DOMAINS = {
    rsiPeriod: [5, 7, 9, 14, 21, 28],
    pivotWidth: [2, 3, 4, 5, 7, 9, 12],
    dir: ['both', 'long', 'short'],
    exitMode: ['signal', 'atr_trail'],
    prevCandle: [false, true],
    sl: [0, 20, 35, 50, 80, 120, 180, 260],
    tgt: [0, 30, 50, 80, 120, 180, 260, 400],
    atrMult: [1.5, 2, 2.5, 3, 4],
    atrPeriod: [7, 10, 14, 21],
  };
  const GENOME_KEYS = ['rsiPeriod', 'pivotWidth', 'dir', 'exitMode', 'prevCandle',
    'sl', 'tgt', 'atrMult', 'atrPeriod'];

  let saved = [];
  let running = false;
  let stopRequested = false;
  let cycle = 0;
  let cycleRuns = 0;
  let totalRuns = 0;
  let failedByTf = new Map();
  let cycleRefined = 0;
  let renderPending = false;
  let sortKey = 'tf';
  let sortDir = 'asc';
  let ghToken = '';
  let archiveIndex = {};
  let archiveQueue = [];
  let archiveBusy = false;
  let archiveTimer = null;
  let archiveError = '';
  let archiveBranchOk = false;

  // ------------------------------------------------------------ helpers
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function yieldUi() { return sleep(0); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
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
  function signCls(v) { return Number(v) > 0 ? 'pos' : (Number(v) < 0 ? 'neg' : 'neutral'); }

  // ------------------------------------------------------------ storage
  function resultKeyOfStats(s) {
    if (!s) return '';
    const v = (x) => (x === null || x === undefined ? 'x' : String(x));
    return [v(s.trades), v(s.net_pnl), v(s.total_points), v(s.win_rate),
      v(s.profit_factor), v(s.return_pct), v(s.max_drawdown_pct), v(s.avg_trade)].join('|');
  }
  function resultSigOf(e) {
    return (e && e.resultSig) || resultKeyOfStats(e && e.stats);
  }
  function isRuined(s) {
    if (!s) return false;
    if (Number(s.max_drawdown_pct) <= -100) return true;
    if (s.final_equity !== undefined && s.final_equity !== null) return !(Number(s.final_equity) > 0);
    return false;
  }
  // Remove sets that wiped the account and copies with the same trade result.
  // Remove sets that wiped the account and copies with the same trade result.
  // Dropped sets go to the GitHub archive first.
  function cleanSaved() {
    const list = saved.slice().sort((a, b) => scoreOfEntry(b) - scoreOfEntry(a));
    const seen = new Set();
    const keep = [];
    const drop = [];
    for (const e of list) {
      if (!e || !e.tf || !e.stats || isRuined(e.stats)) { if (e) drop.push(e); continue; }
      const key = e.tf + '::' + resultSigOf(e);
      if (seen.has(key)) { drop.push(e); continue; }
      seen.add(key);
      keep.push(e);
    }
    // Keep the best sets for each timeframe. Extra sets stay in the archive.
    keep.sort((a, b) => scoreOfEntry(b) - scoreOfEntry(a));
    const perTf = new Map();
    const finalKeep = [];
    for (const e of keep) {
      const n = (perTf.get(e.tf) || 0) + 1;
      if (n > MAX_PER_TF) { drop.push(e); continue; }
      perTf.set(e.tf, n);
      finalKeep.push(e);
    }
    if (finalKeep.length !== saved.length) {
      saved = finalKeep;
      persist();
    }
    drop.forEach(enqueueArchive);
  }
  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      saved = Array.isArray(arr) ? arr : [];
    } catch (e) { saved = []; }
    cleanSaved();
  }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------ GitHub archive
  // Every saved set, with its full trade list, goes to one JSON file on the
  // miner-data branch. Files are only added or updated, never deleted.
  function archiveFileFor(e) {
    return GH_DIR + '/' + e.tf + '/' + String(e.id).replace(/[^A-Za-z0-9._-]+/g, '_') + '.json';
  }
  function b64Utf8(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  function archiveMeta(e) {
    const s = e.stats || {};
    return {
      file: archiveFileFor(e), tf: e.tf, ts: e.ts || Date.now(),
      resultSig: resultSigOf(e), trades: Number(s.trades) || 0,
      return_pct: s.return_pct, net_pnl: s.net_pnl,
      archived_at: new Date().toISOString(),
    };
  }
  function persistArchiveQueue() {
    try { localStorage.setItem(GH_PENDING_KEY, JSON.stringify(archiveQueue)); } catch (e) { /* ignore */ }
  }
  function persistArchiveCache() {
    try { localStorage.setItem(GH_INDEX_CACHE_KEY, JSON.stringify({ strategies: archiveIndex })); } catch (e) { /* ignore */ }
  }
  function setArchiveStatus() {
    const el = $('divMineArchiveStatus');
    if (!el) return;
    const n = Object.keys(archiveIndex).length;
    if (!ghToken) {
      el.textContent = 'GitHub archive is off. Paste a token to save every strategy with its trades.';
    } else if (archiveBusy) {
      el.textContent = 'Saving to GitHub archive… ' + n + ' saved · ' + archiveQueue.length + ' waiting.';
    } else if (archiveError) {
      el.textContent = 'GitHub archive error: ' + archiveError + ' · ' + n + ' saved · ' +
        archiveQueue.length + ' waiting.';
    } else {
      el.textContent = 'GitHub archive on (' + GH_BRANCH + ' branch): ' + n + ' strategies saved with trades' +
        (archiveQueue.length ? ' · ' + archiveQueue.length + ' waiting' : '') + '.';
    }
  }
  function loadArchiveState() {
    try { ghToken = localStorage.getItem(GH_TOKEN_KEY) || ''; } catch (e) { ghToken = ''; }
    try {
      const raw = localStorage.getItem(GH_INDEX_CACHE_KEY);
      const o = raw ? JSON.parse(raw) : null;
      archiveIndex = (o && o.strategies && typeof o.strategies === 'object') ? o.strategies : {};
    } catch (e) { archiveIndex = {}; }
    try {
      const raw = localStorage.getItem(GH_PENDING_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      archiveQueue = Array.isArray(arr) ? arr : [];
    } catch (e) { archiveQueue = []; }
  }
  async function ghRequest(method, path, body) {
    const res = await fetch('https://api.github.com' + path, {
      method: method,
      headers: {
        'Authorization': 'Bearer ' + ghToken,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    return { ok: res.ok, status: res.status, data: data };
  }
  function ghErrorText(r, fallback) {
    const msg = r && r.data && r.data.message ? r.data.message : (fallback || 'request failed');
    return 'GitHub ' + (r ? r.status : '?') + ': ' + msg;
  }
  function tokenHint() {
    return ' (check that the token is fine-grained for ' + GH_OWNER + '/' + GH_REPO +
      ' with Contents read and write)';
  }
  async function ghEnsureBranch() {
    if (archiveBranchOk) return true;
    const base = '/repos/' + GH_OWNER + '/' + GH_REPO;
    const chk = await ghRequest('GET', base + '/git/ref/heads/' + GH_BRANCH);
    if (chk.ok) { archiveBranchOk = true; return true; }
    if (chk.status === 401 || chk.status === 403) {
      throw new Error(ghErrorText(chk, 'token rejected') + tokenHint());
    }
    const main = await ghRequest('GET', base + '/git/ref/heads/main');
    if (!main.ok || !main.data || !main.data.object) {
      throw new Error(ghErrorText(main.ok ? chk : main, 'could not open the ' + GH_BRANCH + ' branch') +
        tokenHint());
    }
    const made = await ghRequest('POST', base + '/git/refs', {
      ref: 'refs/heads/' + GH_BRANCH, sha: main.data.object.sha,
    });
    if (!made.ok) {
      // Another writer may have created the branch first. Check before failing.
      if (made.status === 422) {
        const again = await ghRequest('GET', base + '/git/ref/heads/' + GH_BRANCH);
        if (again.ok) { archiveBranchOk = true; return true; }
      }
      throw new Error(ghErrorText(made, 'could not create the ' + GH_BRANCH + ' branch') + tokenHint());
    }
    archiveBranchOk = true;
    return true;
  }
  async function ghFileSha(path) {
    const r = await ghRequest('GET', '/repos/' + GH_OWNER + '/' + GH_REPO + '/contents/' + path +
      '?ref=' + encodeURIComponent(GH_BRANCH));
    if (r.ok && r.data && r.data.sha) return r.data.sha;
    if (r.status === 404) return null;
    throw new Error(ghErrorText(r, 'could not read ' + path) + tokenHint());
  }
  async function ghPutFile(path, contentObj, message, sha) {
    const body = {
      message: message, content: b64Utf8(JSON.stringify(contentObj, null, 2)), branch: GH_BRANCH,
    };
    if (sha) body.sha = sha;
    const r = await ghRequest('PUT', '/repos/' + GH_OWNER + '/' + GH_REPO + '/contents/' + path, body);
    if (!r.ok) {
      const msg = r.data && r.data.message ? r.data.message : 'request failed';
      throw new Error('GitHub ' + r.status + ': ' + msg);
    }
    return r.data;
  }
  async function refreshArchiveFromRemote() {
    const url = 'https://raw.githubusercontent.com/' + GH_OWNER + '/' + GH_REPO + '/' +
      GH_BRANCH + '/' + GH_DIR + '/index.json?t=' + Date.now();
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const doc = await res.json();
      if (doc && doc.strategies && typeof doc.strategies === 'object') {
        archiveIndex = doc.strategies;
        persistArchiveCache();
      }
    } catch (e) { /* keep the local cache */ }
  }
  // Old sets do not store trades. Re-run them once so the archive has them.
  async function prepareArchiveEntry(e) {
    const out = JSON.parse(JSON.stringify(e));
    if ((!out.trades || !out.trades.length) && out.params && window.NiftyRsiEmaEngine) {
      try {
        const r = await window.NiftyRsiEmaEngine.run(out.params);
        if (r && r.trades && r.trades.length) out.trades = r.trades;
        if ((!out.timing || !out.timing.best) && r) {
          const timing = timingBestWorst(r.trades || []);
          if (timing) out.timing = timing;
        }
      } catch (err) { /* keep the entry as it is */ }
    }
    return out;
  }
  function enqueueArchive(e) {
    if (!ghToken || !e || !e.id || !e.tf || !e.stats) return;
    const prev = archiveIndex[e.id];
    if (prev && prev.resultSig === resultSigOf(e)) return;
    if (!archiveQueue.some((q) => q.id === e.id)) {
      archiveQueue.push(e);
      persistArchiveQueue();
    }
    setArchiveStatus();
    if (archiveTimer) clearTimeout(archiveTimer);
    archiveTimer = setTimeout(flushArchive, 1500);
  }
  function enqueueAllSaved() {
    if (!ghToken) return;
    saved.slice().forEach(enqueueArchive);
  }
  async function saveArchiveIndex() {
    const path = GH_DIR + '/index.json';
    for (let attempt = 0; attempt < 3; attempt++) {
      const sha = await ghFileSha(path);
      if (attempt > 0) {
        // Another writer changed the index. Merge its entries before the retry.
        try {
          const url = 'https://raw.githubusercontent.com/' + GH_OWNER + '/' + GH_REPO + '/' +
            GH_BRANCH + '/' + path + '?t=' + Date.now();
          const res = await fetch(url, { cache: 'no-store' });
          if (res.ok) {
            const doc = await res.json();
            if (doc && doc.strategies && typeof doc.strategies === 'object') {
              for (const id of Object.keys(doc.strategies)) {
                if (!archiveIndex[id]) archiveIndex[id] = doc.strategies[id];
              }
            }
          }
        } catch (e) { /* ignore */ }
      }
      const doc = {
        version: 1, updated: new Date().toISOString(),
        strategies: archiveIndex,
      };
      try {
        await ghPutFile(path, doc, 'Update mined strategy archive index (' +
          Object.keys(archiveIndex).length + ' strategies)', sha);
        return;
      } catch (err) {
        if (attempt === 2) throw err;
      }
    }
  }
  async function flushArchive() {
    if (archiveBusy || !ghToken || !archiveQueue.length) { setArchiveStatus(); return; }
    if (!window.NiftyRsiEmaEngine) return;
    archiveBusy = true;
    archiveError = '';
    setArchiveStatus();
    try {
      if (!(await ghEnsureBranch())) {
        throw new Error('could not open the ' + GH_BRANCH + ' branch');
      }
      const batch = archiveQueue.slice();
      let indexChanged = false;
      for (const orig of batch) {
        try {
          const e = await prepareArchiveEntry(orig);
          const path = archiveFileFor(e);
          const meta = archiveMeta(e);
          const prev = archiveIndex[e.id];
          const sha = await ghFileSha(path);
          if (!(sha && prev && prev.resultSig === meta.resultSig)) {
            await ghPutFile(path, e, 'Save mined strategy ' + e.tf + ' (' +
              (Number(e.stats && e.stats.trades) || 0) + ' trades)', sha);
          }
          archiveIndex[e.id] = meta;
          indexChanged = true;
          archiveQueue = archiveQueue.filter((q) => q.id !== orig.id || q.ts !== orig.ts);
          persistArchiveQueue();
          persistArchiveCache();
        } catch (err) {
          archiveError = err && err.message ? err.message : String(err);
          break; // keep this and the rest in the queue for the next try
        }
        setArchiveStatus();
      }
      if (indexChanged) await saveArchiveIndex();
    } catch (err) {
      archiveError = err && err.message ? err.message : String(err);
    } finally {
      archiveBusy = false;
    }
    setArchiveStatus();
    // A save that arrives while busy, or a failed upload, is not lost.
    if (archiveQueue.length) {
      if (archiveTimer) clearTimeout(archiveTimer);
      archiveTimer = setTimeout(flushArchive, archiveError ? 60000 : 1500);
    }
  }
  async function saveGhToken() {
    const el = $('divMineGhToken');
    const val = el ? String(el.value || '').trim() : '';
    ghToken = val;
    try {
      if (val) localStorage.setItem(GH_TOKEN_KEY, val);
      else localStorage.removeItem(GH_TOKEN_KEY);
    } catch (e) { /* ignore */ }
    archiveBranchOk = false;
    archiveError = '';
    if (archiveTimer) { clearTimeout(archiveTimer); archiveTimer = null; }
    setArchiveStatus();
    if (!val) return;
    await refreshArchiveFromRemote();
    enqueueAllSaved();
    flushArchive();
  }

  // ------------------------------------------------------------ genome
  function defaultGenome() {
    return {
      rsiPeriod: 14, pivotWidth: 5, dir: 'both', exitMode: 'signal',
      prevCandle: false, sl: 0, tgt: 0, atrMult: 2, atrPeriod: 14,
    };
  }
  function canon(g) {
    const o = Object.assign(defaultGenome(), g || {});
    o.rsiPeriod = DOMAINS.rsiPeriod.includes(Number(o.rsiPeriod)) ? Number(o.rsiPeriod) : 14;
    o.pivotWidth = DOMAINS.pivotWidth.includes(Number(o.pivotWidth)) ? Number(o.pivotWidth) : 5;
    if (!DOMAINS.dir.includes(o.dir)) o.dir = 'both';
    if (!DOMAINS.exitMode.includes(o.exitMode)) o.exitMode = 'signal';
    o.prevCandle = !!o.prevCandle;
    o.sl = Number(o.sl) > 0 ? Math.round(Number(o.sl)) : 0;
    o.tgt = Number(o.tgt) > 0 ? Math.round(Number(o.tgt)) : 0;
    o.atrMult = Number(o.atrMult) > 0 ? Number(o.atrMult) : 2;
    o.atrPeriod = Number(o.atrPeriod) >= 1 ? Math.round(Number(o.atrPeriod)) : 14;
    if (o.exitMode !== 'atr_trail') { o.atrMult = 2; o.atrPeriod = 14; }
    return o;
  }
  function sigOf(g) { return GENOME_KEYS.map((k) => String(g[k])).join('|'); }

  function randomGenome() {
    const g = defaultGenome();
    for (const k of GENOME_KEYS) g[k] = pick(DOMAINS[k]);
    return canon(g);
  }
  function mutate(g) {
    const out = Object.assign({}, canon(g));
    const n = Math.random() < 0.75 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const k = pick(GENOME_KEYS);
      const dom = DOMAINS[k];
      let v = pick(dom);
      if (dom.length > 1 && v === out[k]) v = dom[(dom.indexOf(v) + 1) % dom.length];
      out[k] = v;
    }
    return canon(out);
  }

  function genomeToParams(g, base, tf) {
    const c = canon(g);
    const p = Object.assign({}, base);
    p.timeframe = tf;
    p.direction = c.dir;
    p.exit_mode = c.exitMode;
    p.use_prev_candle = c.prevCandle;
    p.use_divergence = true;
    p.div_rsi_period = c.rsiPeriod;
    p.div_pivot_width = c.pivotWidth;
    for (let i = 1; i <= 5; i++) {
      p['rsi_use' + i] = false;
      p['ema_use' + i] = false;
    }
    p.use_sl = false;
    p.sl_points = Number(base.sl_points) > 0 ? Number(base.sl_points) : 50;
    p.use_target = false;
    p.target_points = Number(base.target_points) > 0 ? Number(base.target_points) : 100;
    p.div_sl_points = c.sl > 0 ? c.sl : 0;
    p.div_target_points = c.tgt > 0 ? c.tgt : 0;
    p.atr_trail_period = c.atrPeriod;
    p.atr_trail_mult = c.atrMult;
    return p;
  }

  function summarize(g, tf) {
    const c = canon(g);
    const bits = [
      tfLabel(tf), 'Divergence RSI ' + c.rsiPeriod, 'pivot ' + c.pivotWidth,
      c.dir === 'both' ? 'long & short' : c.dir,
      c.exitMode === 'atr_trail' ? 'ATR trail ' + c.atrPeriod + '×' + c.atrMult : 'opposite divergence exit',
    ];
    if (c.prevCandle) bits.push('prev candle H/L');
    if (c.sl > 0) bits.push('SL ' + c.sl);
    if (c.tgt > 0) bits.push('target ' + c.tgt);
    return bits.join(' · ');
  }

  // Loss to win size: average loss divided by average win.
  // 1 means an average loss equals an average win. Above 1 is worse.
  function lossWinRatio(s) {
    const aw = Number(s && s.avg_win) || 0;
    const al = Math.abs(Number(s && s.avg_loss) || 0);
    if (al <= 0) return 0;
    if (aw <= 0) return null;
    return al / aw;
  }
  // Score factor that rewards small losses against wins.
  function balanceFactor(s) {
    const aw = Number(s && s.avg_win) || 0;
    const al = Math.abs(Number(s && s.avg_loss) || 0);
    if (al <= 0) return 1;
    if (aw <= 0) return 0.2;
    return Math.min(1.25, (2 * aw) / (aw + al));
  }
  function scoreOf(s) {
    return (Number(s.return_pct) * Math.sqrt(Number(s.trades) || 0) * balanceFactor(s)) /
      (1 + Math.abs(Number(s.max_drawdown_pct) || 0) / 50);
  }
  function qualifies(s, minTrades) {
    if (!s || !(Number(s.trades) >= minTrades)) return false;
    if (!(Number(s.net_pnl) > 0)) return false;
    if (s.profit_factor === null || s.profit_factor === undefined) return false;
    if (isRuined(s)) return false;
    const aw = Number(s.avg_win) || 0;
    const al = Math.abs(Number(s.avg_loss) || 0);
    // Reject sets whose average loss is more than 2.5x the average win.
    if (aw > 0 && al > aw * 2.5) return false;
    return Number(s.profit_factor) >= RF_MIN;
  }
  function pickStats(s) {
    return {
      net_pnl: s.net_pnl, total_points: s.total_points, return_pct: s.return_pct,
      cagr_pct: s.cagr_pct, max_drawdown_pct: s.max_drawdown_pct, trades: s.trades,
      win_rate: s.win_rate, profit_factor: s.profit_factor, avg_trade: s.avg_trade,
      avg_win: s.avg_win, avg_loss: s.avg_loss,
      wins: s.wins, losses: s.losses, buy_hold_pct: s.buy_hold_pct,
      final_equity: s.final_equity,
    };
  }
  function scoreOfEntry(e) { return Number(e && e.score) || 0; }

  // Scan the losing trades of one run. Stop and target come from the losses and wins.
  function deriveRisk(trades) {
    let lossSum = 0, lossN = 0, winSum = 0, winN = 0;
    for (const t of trades || []) {
      const pts = Number(t.pnl_points) || 0;
      if (pts < 0) { lossSum += -pts; lossN++; }
      else if (pts > 0) { winSum += pts; winN++; }
    }
    const avgLoss = lossN ? lossSum / lossN : 0;
    const avgWin = winN ? winSum / winN : 0;
    const r5 = (v) => Math.max(10, Math.round(v / 5) * 5);
    return {
      losses: lossN,
      avgLoss: avgLoss,
      avgWin: avgWin,
      // First stop: cut a loss near the size of an average win (about 1:1).
      derivedSl: avgWin > 0 ? r5(avgWin) : (avgLoss > 0 ? r5(avgLoss / 2) : null),
      // Second stop: cut a loss near the size of an average loss.
      derivedSlWide: avgLoss > 0 ? r5(avgLoss) : null,
      // Keep the target at the average win size. Do not shrink wins to cut losses.
      derivedTgt: avgWin > 0 ? r5(avgWin) : null,
    };
  }

  function effectiveSl(p) {
    if (!p) return null;
    if (p.use_divergence && Number(p.div_sl_points) > 0) return Number(p.div_sl_points);
    return p.use_sl ? Number(p.sl_points) : null;
  }
  function effectiveTgt(p) {
    if (!p) return null;
    if (p.use_divergence && Number(p.div_target_points) > 0) return Number(p.div_target_points);
    return p.use_target ? Number(p.target_points) : null;
  }
  function timingBestWorst(trades) {
    const map = new Map();
    for (const t of trades || []) {
      const s = String((t && t.entry_time) || '');
      const m = /(\d{2}):(\d{2})/.exec(s);
      const key = m ? m[1] + ':' + m[2] : 'Daily';
      let g = map.get(key);
      if (!g) { g = { time: key, trades: 0, wins: 0, losses: 0, net_points: 0 }; map.set(key, g); }
      g.trades++;
      const pts = Number(t.pnl_points) || 0;
      g.net_points += pts;
      if (pts > 0) g.wins++; else if (pts < 0) g.losses++;
    }
    const list = Array.from(map.values()).map((g) => Object.assign({}, g, {
      win_rate: g.trades ? (100 * g.wins / g.trades) : 0,
    }));
    if (!list.length) return null;
    list.sort((a, b) => (b.net_points - a.net_points) || (b.trades - a.trades));
    const best = list[0];
    const worst = list.length > 1 ? list[list.length - 1] : null;
    return { best: best, worst: worst };
  }

  let backfillStarted = false;
  // Old saved sets do not store trades. Re-run each one to rebuild its timing.
  async function backfillTiming() {
    if (backfillStarted) return;
    if (!window.NiftyRsiEmaEngine) return;
    backfillStarted = true;
    let changed = false;
    const list = saved.slice();
    for (const e of list) {
      const noTrades = !e.trades || !e.trades.length;
      if (e.timing && e.timing.best && !noTrades) continue;
      if (!e.params) continue;
      try {
        const r = await window.NiftyRsiEmaEngine.run(e.params);
        if (r && r.trades && r.trades.length) { e.trades = r.trades; changed = true; }
        const timing = timingBestWorst(r && r.trades);
        if (timing) { e.timing = timing; changed = true; }
        if (changed) renderSaved();
      } catch (err) { /* skip this set */ }
      await yieldUi();
    }
    if (changed) persist();
    if (ghToken) { enqueueAllSaved(); flushArchive(); }
  }

  function exitText(p) {
    if (String(p.exit_mode) === 'atr_trail') {
      return 'ATR trail ' + p.atr_trail_period + '×' + p.atr_trail_mult;
    }
    return 'opposite divergence exit';
  }
  // List the parameters that changed from the parent to the child.
  function paramChanges(oldParams, newParams) {
    const op = oldParams || {};
    const np = newParams || {};
    const out = [];
    const dirText = (d) => (String(d) === 'both' || !d ? 'long & short' : String(d));
    if (Number(op.div_rsi_period) !== Number(np.div_rsi_period)) {
      out.push('RSI ' + op.div_rsi_period + ' → ' + np.div_rsi_period);
    }
    if (Number(op.div_pivot_width) !== Number(np.div_pivot_width)) {
      out.push('Pivot ' + op.div_pivot_width + ' → ' + np.div_pivot_width);
    }
    if (String(op.direction || 'both') !== String(np.direction || 'both')) {
      out.push('Side ' + dirText(op.direction) + ' → ' + dirText(np.direction));
    }
    if (String(op.exit_mode || 'signal') !== String(np.exit_mode || 'signal')) {
      out.push('Exit ' + exitText(op) + ' → ' + exitText(np));
    } else if (String(np.exit_mode) === 'atr_trail' &&
      (Number(op.atr_trail_period) !== Number(np.atr_trail_period) ||
        Number(op.atr_trail_mult) !== Number(np.atr_trail_mult))) {
      out.push('ATR trail ' + op.atr_trail_period + '×' + op.atr_trail_mult + ' → ' +
        np.atr_trail_period + '×' + np.atr_trail_mult);
    }
    if (!!op.use_prev_candle !== !!np.use_prev_candle) {
      out.push('Prev candle ' + (op.use_prev_candle ? 'on' : 'off') + ' → ' +
        (np.use_prev_candle ? 'on' : 'off'));
    }
    const osl = effectiveSl(op), nsl = effectiveSl(np);
    if (Number(osl) !== Number(nsl) || (osl === null) !== (nsl === null)) {
      out.push('SL ' + (osl === null ? 'off' : fmtPlain(osl, 0)) + ' → ' +
        (nsl === null ? 'off' : fmtPlain(nsl, 0)));
    }
    const otgt = effectiveTgt(op), ntgt = effectiveTgt(np);
    if (Number(otgt) !== Number(ntgt) || (otgt === null) !== (ntgt === null)) {
      out.push('Target ' + (otgt === null ? 'off' : fmtPlain(otgt, 0)) + ' → ' +
        (ntgt === null ? 'off' : fmtPlain(ntgt, 0)));
    }
    return out;
  }

  function refineInfo(parentSummary, oldStats, oldParams, newStats, newParams) {
    const op = oldParams || {};
    const np = newParams || {};
    return {
      parentSummary: parentSummary || '',
      changes: paramChanges(op, np),
      oldSl: effectiveSl(op),
      newSl: effectiveSl(np),
      oldTgt: effectiveTgt(op),
      newTgt: effectiveTgt(np),
      oldLosses: Number(oldStats && oldStats.losses) || 0,
      newLosses: Number(newStats && newStats.losses) || 0,
      oldWinRate: Number(oldStats && oldStats.win_rate) || 0,
      newWinRate: Number(newStats && newStats.win_rate) || 0,
      oldAvgLoss: Math.abs(Number(oldStats && oldStats.avg_loss) || 0),
      newAvgLoss: Math.abs(Number(newStats && newStats.avg_loss) || 0),
      oldRatio: lossWinRatio(oldStats),
      newRatio: lossWinRatio(newStats),
    };
  }

  // ------------------------------------------------------------ saved sets
  function pruneTf(tf) {
    const mine = saved.filter((e) => e.tf === tf)
      .sort((a, b) => scoreOfEntry(b) - scoreOfEntry(a));
    if (mine.length <= MAX_PER_TF) return;
    const keep = new Set(mine.slice(0, MAX_PER_TF).map((e) => e.id));
    saved.filter((e) => e.tf === tf && !keep.has(e.id)).forEach(enqueueArchive);
    saved = saved.filter((e) => e.tf !== tf || keep.has(e.id));
  }

  function addToSaved(cand, base) {
    const id = cand.tf + '|' + sigOf(cand.genome) + '@' + base.start + '..' + base.end;
    const resultSig = resultKeyOfStats(cand.stats);
    // A different genome can give exactly the same trades. Keep only one copy.
    const dupIdx = saved.findIndex((x) => x.id !== id && x.tf === cand.tf && resultSigOf(x) === resultSig);
    if (dupIdx >= 0) {
      if (cand.score <= scoreOfEntry(saved[dupIdx])) return false;
      enqueueArchive(saved[dupIdx]);
      saved.splice(dupIdx, 1);
    }
    const entry = {
      id: id, ts: Date.now(), tf: cand.tf, score: cand.score,
      genome: cand.genome, params: cand.params,
      summary: summarize(cand.genome, cand.tf),
      stats: pickStats(cand.stats), resultSig: resultSig,
      trades: cand.trades || [],
    };
    if (cand.refine) entry.refine = cand.refine;
    const timing = timingBestWorst(cand.trades);
    if (timing) entry.timing = timing;
    const idx = saved.findIndex((x) => x.id === id);
    if (idx >= 0) {
      if (cand.score <= scoreOfEntry(saved[idx])) return false;
      saved[idx] = entry;
    } else {
      saved.push(entry);
    }
    enqueueArchive(entry);
    pruneTf(cand.tf);
    persist();
    scheduleRender();
    return true;
  }

  function bestForTf(tf) {
    const list = saved.filter((e) => e.tf === tf);
    if (!list.length) return null;
    return list.sort((a, b) => scoreOfEntry(b) - scoreOfEntry(a))[0];
  }

  function noteFailed(tf, cand) {
    const risk = deriveRisk(cand.trades || []);
    const list = failedByTf.get(tf) || [];
    const sig = sigOf(cand.genome);
    if (list.some((f) => f.sig === sig)) return;
    list.push({
      sig: sig, genome: cand.genome, stats: pickStats(cand.stats),
      score: Number(cand.score) || 0, risk: risk,
    });
    list.sort((a, b) => b.score - a.score);
    if (list.length > MAX_FAILED_PER_TF) list.length = MAX_FAILED_PER_TF;
    failedByTf.set(tf, list);
  }

  // ------------------------------------------------------------ evaluation
  async function runParent(genome, ctx) {
    cycleRuns++; totalRuns++;
    try {
      const r = await window.NiftyRsiEmaEngine.run(genomeToParams(genome, ctx.base, ctx.tf));
      if (r && r.stats) return { stats: r.stats, trades: r.trades || [], params: r.meta && r.meta.params };
    } catch (e) { /* skip failed runs */ }
    return null;
  }

  async function evaluate(genome, ctx, seen, opts) {
    opts = opts || {};
    const g = canon(genome);
    const sig = ctx.tf + '|' + sigOf(g);
    if (seen) {
      if (seen.has(sig)) return null;
      seen.add(sig);
    }
    cycleRuns++; totalRuns++;
    let res;
    try {
      res = await window.NiftyRsiEmaEngine.run(genomeToParams(g, ctx.base, ctx.tf));
    } catch (e) {
      return null;
    }
    const s = res.stats;
    const q = qualifies(s, ctx.minTrades);
    const cand = {
      tf: ctx.tf, genome: g, params: res.meta.params, stats: s,
      trades: res.trades || [], score: scoreOf(s), qualifies: q,
    };
    if (q && opts.save !== false) addToSaved(cand, ctx.base);
    return cand;
  }

  // Scan the losing trades of a parent, then try refined children.
  // Children test loss-based stops, then each parameter in turn.
  // Accept a child only when its score (return, drawdown, trades) is better.
  async function refineEntry(parentGenome, parentSummary, parentStats, parentParams, ctx, seen, children, acceptAny) {
    const pr = await runParent(parentGenome, ctx);
    if (!pr) return { improved: 0, tried: 0, error: 'parent run failed' };
    const risk = deriveRisk(pr.trades);
    if (!risk.losses) return { improved: 0, tried: 0, noLosses: true };
    let curG = canon(parentGenome);
    let curStats = pr.stats;
    let curParams = pr.params || genomeToParams(curG, ctx.base, ctx.tf);
    let curScore = scoreOf(curStats);
    let improved = 0, tried = 0;
    // The parent itself is not a child. Mark it so it is never re-run.
    if (seen) seen.add(ctx.tf + '|' + sigOf(curG));

    async function tryChild(raw) {
      if (stopRequested || tried >= children) return;
      const cg = canon(raw);
      const sig = ctx.tf + '|' + sigOf(cg);
      if (seen && seen.has(sig)) return;
      tried++;
      const c = await evaluate(cg, ctx, seen, { save: false });
      if (!c) return;
      if (!c.qualifies) { noteFailed(ctx.tf, c); return; }
      const curQualifies = qualifies(curStats, ctx.minTrades);
      const better = !curQualifies || c.score > curScore * 1.001;
      if (better) {
        const fromSummary = summarize(curG, ctx.tf);
        c.refine = refineInfo(fromSummary, curStats, curParams, c.stats, c.params);
        if (addToSaved(c, ctx.base)) improved++;
        curG = c.genome; curStats = c.stats; curParams = c.params; curScore = c.score;
      }
    }

    // 1. Stops and target taken from the losing and winning trades.
    if (risk.derivedSl) await tryChild(Object.assign({}, curG, { sl: risk.derivedSl }));
    if (risk.derivedSlWide && risk.derivedSlWide !== risk.derivedSl) {
      await tryChild(Object.assign({}, curG, { sl: risk.derivedSlWide }));
    }
    if (risk.derivedSl && risk.derivedTgt) {
      await tryChild(Object.assign({}, curG, { sl: risk.derivedSl, tgt: risk.derivedTgt }));
    }
    if (curG.exitMode !== 'atr_trail') {
      await tryChild(Object.assign({}, curG, { exitMode: 'atr_trail', atrMult: 2, atrPeriod: 14 }));
      await tryChild(Object.assign({}, curG, { exitMode: 'atr_trail', atrMult: 3, atrPeriod: 14 }));
    }

    // 2. One parameter at a time, nearest values first, then farther values.
    for (const key of GENOME_KEYS) {
      if (stopRequested || tried >= children) break;
      const dom = DOMAINS[key];
      const cur = curG[key];
      if (dom.length < 2) continue;
      // ATR values do nothing without the ATR trail exit.
      if ((key === 'atrMult' || key === 'atrPeriod') && curG.exitMode !== 'atr_trail') continue;
      // Stop and target can hold a value derived from losses that is not in the list.
      // Order the list by distance from the current value in that case.
      const curAt = dom.indexOf(cur);
      const numericKey = key === 'sl' || key === 'tgt';
      const dist = numericKey
        ? (v) => Math.abs(Number(v) - Number(cur))
        : (v) => {
            if (curAt < 0) return 0;
            const i = dom.indexOf(v);
            return Math.min(Math.abs(i - curAt), dom.length - Math.abs(i - curAt));
          };
      const vals = dom.filter((v) => v !== cur).sort((a, b) => dist(a) - dist(b));
      for (const v of vals) {
        if (stopRequested || tried >= children) break;
        await tryChild(Object.assign({}, curG, { [key]: v }));
      }
      await yieldUi();
    }

    // 3. If runs remain, try random mixes of the best set so far.
    // Guard the loop: a mix that was already tried is skipped and does not add to tried.
    let mixTries = 0;
    const maxMixTries = Math.max(20, children * 8);
    while (!stopRequested && tried < children && mixTries < maxMixTries) {
      mixTries++;
      await tryChild(mutate(curG));
      if (mixTries % 2 === 0) await yieldUi();
    }
    return { improved: improved, tried: tried };
  }

  // ------------------------------------------------------------ cycles
  function setStatus(text) {
    const el = $('divMineStatus');
    if (el) el.textContent = text || '';
  }

  function updateProgress(tf, phase) {
    const best = bestForTf(tf);
    const bestTxt = best
      ? 'best ' + fmtNum(best.stats.return_pct, 1) + '% · ' + best.stats.trades + ' trades · win ' +
        fmtPlain(best.stats.win_rate, 1) + '% · PF ' +
        (best.stats.profit_factor === null ? '—' : fmtPlain(best.stats.profit_factor, 2))
      : 'no saved set yet';
    setStatus('Cycle ' + cycle + ' · ' + tf + ' · ' + phase + ' · ' + cycleRuns +
      ' runs this cycle · ' + bestTxt + ' · ' + saved.length + ' saved');
  }

  function summaryLine() {
    const parts = ALL_TFS.map((tf) => {
      const b = bestForTf(tf);
      return b ? tf + ' ' + fmtNum(b.stats.return_pct, 1) + '% / ' + b.stats.trades + ' trades' : null;
    }).filter(Boolean);
    return 'Cycle ' + cycle + ' done · ' + totalRuns + ' total runs · ' + saved.length + ' saved' +
      (cycleRefined ? ' · refined +' + cycleRefined : '') +
      (parts.length ? ' · best: ' + parts.join(', ') : '');
  }

  async function runCycle(ctx, tfs) {
    cycle++;
    cycleRuns = 0;
    cycleRefined = 0;
    const seen = new Set();
    for (const tf of tfs) {
      if (stopRequested) break;
      const tfCtx = Object.assign({}, ctx, { tf: tf });
      setStatus('Cycle ' + cycle + ' · ' + tf + ' · searching…');
      await yieldUi();

      const tfSaved = () => saved.filter((e) => e.tf === tf)
        .sort((a, b) => scoreOfEntry(b) - scoreOfEntry(a));
      const have = tfSaved().length;
      const nRand = have === 0 ? RANDOM_WHEN_EMPTY : (have < 2 ? RANDOM_TOPUP : 0);
      for (let i = 0; i < nRand && !stopRequested; i++) {
        const c = await evaluate(randomGenome(), tfCtx, seen, { save: true });
        if (c && !c.qualifies) noteFailed(tf, c);
        if (i % 3 === 2) { updateProgress(tf, 'random search'); await yieldUi(); }
      }

      // Scan losing trades of saved sets, then refine them.
      const entries = tfSaved().slice(0, MAX_PER_TF);
      for (let ei = 0; ei < entries.length && !stopRequested; ei++) {
        const e = entries[ei];
        updateProgress(tf, 'scanning losses of saved set ' + (ei + 1) + '/' + entries.length);
        const r = await refineEntry(e.genome, e.summary, e.stats, e.params, tfCtx, seen,
          CHILDREN_PER_ENTRY, false);
        if (r && r.improved) cycleRefined += r.improved;
        await yieldUi();
      }

      // Scan failed sets (not yet profitable), then refine them too.
      const failed = (failedByTf.get(tf) || []).slice(0, FAILED_PER_TF);
      for (let fi = 0; fi < failed.length && !stopRequested; fi++) {
        const f = failed[fi];
        updateProgress(tf, 'refining near-miss set ' + (fi + 1) + '/' + failed.length);
        const parentParams = genomeToParams(f.genome, ctx.base, tf);
        const rf = await refineEntry(f.genome, summarize(f.genome, tf) + ' (failed)', f.stats,
          parentParams, tfCtx, seen, CHILDREN_PER_FAILED, true);
        if (rf && rf.improved) cycleRefined += rf.improved;
        await yieldUi();
      }
    }
    renderSaved();
    setStatus(summaryLine());
  }

  function selectedTfs() {
    const out = [];
    const box = $('divMinerTfs');
    if (!box) return ALL_TFS.slice();
    box.querySelectorAll('input[type="checkbox"]').forEach((el) => {
      if (el.checked && el.dataset.divTf) out.push(el.dataset.divTf);
    });
    return ALL_TFS.filter((tf) => out.includes(tf));
  }

  async function runLoop() {
    if (running) return;
    if (!window.NiftyRsiEmaEngine || !window.NiftyRsiEmaApp) {
      setStatus('App is still loading. Try again in a second.');
      return;
    }
    const tfs = selectedTfs();
    if (!tfs.length) { setStatus('Check at least one timeframe.'); return; }
    const base = Object.assign({}, window.NiftyRsiEmaApp.getParams());
    if (!base.start || !base.end || base.start > base.end) {
      setStatus('Set valid From and To dates first.');
      return;
    }
    if (!(Number(base.capital) > 0) || !(Number(base.qty) > 0)) {
      setStatus('Set a positive capital and lots first.');
      return;
    }
    const minTrades = Math.max(1, Math.round(Number($('divMineMinTrades') && $('divMineMinTrades').value) || 15));
    const ctx = { base: base, minTrades: minTrades, tf: tfs[0] };
    running = true;
    stopRequested = false;
    $('divMineStartBtn').disabled = true;
    $('divMineStopBtn').disabled = false;
    try {
      while (!stopRequested) {
        await runCycle(ctx, tfs);
        if (stopRequested) break;
        setStatus(summaryLine() + ' · next cycle starts…');
        await sleep(PAUSE_MS);
      }
    } catch (err) {
      setStatus('Miner error: ' + (err && err.message ? err.message : String(err)));
    } finally {
      running = false;
      $('divMineStartBtn').disabled = false;
      $('divMineStopBtn').disabled = true;
    }
    setStatus('Stopped after cycle ' + cycle + ' · ' + totalRuns + ' total runs · ' + saved.length + ' saved.');
  }

  function start() { return runLoop(); }
  function stop() {
    if (!running) return;
    stopRequested = true;
    setStatus('Stopping after the current run…');
  }

  // ------------------------------------------------------------ render
  function metricOf(e, key) {
    const s = e && e.stats ? e.stats : {};
    if (key === 'trades') return Number(s.trades) || 0;
    if (key === 'win_rate') return Number(s.win_rate) || 0;
    if (key === 'profit_factor') return s.profit_factor === null || s.profit_factor === undefined ? -Infinity : Number(s.profit_factor);
    if (key === 'return_pct') return Number(s.return_pct) || 0;
    if (key === 'net_pnl') return Number(s.net_pnl) || 0;
    if (key === 'score') return scoreOfEntry(e);
    if (key === 'tf') return ALL_TFS.indexOf(e.tf);
    return 0;
  }
  function sortSaved() {
    saved.sort((a, b) => {
      if (sortKey === 'tf') {
        const ta = ALL_TFS.indexOf(a.tf);
        const tb = ALL_TFS.indexOf(b.tf);
        if (ta !== tb) return ta - tb;
        return scoreOfEntry(b) - scoreOfEntry(a);
      }
      const av = metricOf(a, sortKey);
      const bv = metricOf(b, sortKey);
      let cmp = 0;
      if (av < bv) cmp = -1; else if (av > bv) cmp = 1;
      if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
      // tie-break by timeframe then score
      const ta = ALL_TFS.indexOf(a.tf);
      const tb = ALL_TFS.indexOf(b.tf);
      if (ta !== tb) return ta - tb;
      return scoreOfEntry(b) - scoreOfEntry(a);
    });
  }

  function refineNote(e) {
    const r = e && e.refine;
    if (!r) return '';
    const pair = (a, b, fmt) => {
      const show = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) ? '—' : fmt(v);
      return show(a) + ' → ' + show(b);
    };
    const changeLine = (r.changes && r.changes.length)
      ? r.changes.join(' · ')
      : 'SL ' + pair(r.oldSl, r.newSl, (v) => fmtPlain(v, 0)) +
        ' · Target ' + pair(r.oldTgt, r.newTgt, (v) => fmtPlain(v, 0));
    return changeLine + '\n' +
      'Losses ' + pair(r.oldLosses, r.newLosses, (v) => String(Math.round(Number(v) || 0))) +
      ' · Win ' + pair(r.oldWinRate, r.newWinRate, (v) => fmtPlain(v, 1) + '%') + '\n' +
      'Avg loss ' + pair(r.oldAvgLoss, r.newAvgLoss, (v) => fmtPlain(v, 0)) +
      ' · Loss/Win ' + pair(r.oldRatio, r.newRatio, (v) => fmtPlain(v, 2));
  }

  function scheduleRender() {
    if (renderPending) return;
    renderPending = true;
    setTimeout(() => { renderPending = false; renderSaved(); }, 0);
  }

  function renderSaved() {
    sortSaved();
    const tbody = $('divMineTable') && $('divMineTable').querySelector('tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    if ($('divMineClearBtn')) $('divMineClearBtn').disabled = saved.length === 0;
    if ($('divMineDownloadBtn')) $('divMineDownloadBtn').disabled = saved.length === 0;

    const tfParts = ALL_TFS.map((tf) => {
      const b = bestForTf(tf);
      return b ? tf + ': ' + fmtNum(b.stats.return_pct, 1) + '% / ' + b.stats.trades + ' trades' : null;
    }).filter(Boolean);
    $('divMineSummary').textContent = saved.length
      ? saved.length + ' saved set' + (saved.length > 1 ? 's' : '') + ' across ' +
        new Set(saved.map((e) => e.tf)).size + ' timeframe(s)' +
        (tfParts.length ? ' · best per timeframe: ' + tfParts.join(' · ') : '')
      : 'No mined divergence sets yet. Press Start auto refine to begin.';

    if (!saved.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 11; td.className = 'empty';
      td.textContent = 'Mined RSI divergence sets that pass min trades, net P&L > 0 and PF ≥ ' +
        RF_MIN + ' appear here, grouped by timeframe.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    const frag = document.createDocumentFragment();
    saved.forEach((e, idx) => {
      const tr = document.createElement('tr');
      const cells = [String(idx + 1), tfLabel(e.tf), e.summary];
      cells.forEach((val, ci) => {
        const td = document.createElement('td');
        td.textContent = val;
        if (ci === 2) td.style.whiteSpace = 'normal';
        tr.appendChild(td);
      });
      const refCell = document.createElement('td');
      refCell.style.whiteSpace = 'pre-line';
      if (e.refine) {
        refCell.textContent = (e.refine.parentSummary ? 'From: ' + e.refine.parentSummary + '\n' : '') + refineNote(e);
        refCell.title = 'Refined from: ' + (e.refine.parentSummary || 'saved set');
      } else {
        refCell.textContent = '—';
      }
      tr.appendChild(refCell);
      const timingCell = document.createElement('td');
      timingCell.style.whiteSpace = 'pre-line';
      if (e.timing && e.timing.best) {
        const b = e.timing.best;
        const w = e.timing.worst;
        timingCell.textContent = 'Best ' + b.time + ': ' + fmtNum(b.net_points, 1) + ' pts · ' +
          fmtPlain(b.win_rate, 1) + '% win · ' + b.trades + ' trades' +
          (w ? '\nWorst ' + w.time + ': ' + fmtNum(w.net_points, 1) + ' pts · ' +
            fmtPlain(w.win_rate, 1) + '% win · ' + w.trades + ' trades' : '');
        timingCell.title = 'Best and worst entry time of day by net points';
      } else {
        timingCell.textContent = '—';
      }
      tr.appendChild(timingCell);
      const statCells = [
        String(e.stats.trades),
        fmtPlain(e.stats.win_rate, 1) + '%',
        e.stats.profit_factor === null ? '—' : fmtPlain(e.stats.profit_factor, 2),
        fmtNum(e.stats.return_pct, 1) + '%',
        fmtMoney(e.stats.net_pnl),
      ];
      statCells.forEach((val, ci) => {
        const td = document.createElement('td');
        td.textContent = val;
        td.className = 'num' + ((ci === 3 || ci === 4) ? ' ' + signCls(e.stats.return_pct) : '');
        tr.appendChild(td);
      });
      const act = document.createElement('td');
      const refineBtn = document.createElement('button');
      refineBtn.type = 'button'; refineBtn.className = 'btn ghost small-btn'; refineBtn.textContent = 'Refine';
      refineBtn.title = 'Refine this set by scanning its failed trades';
      refineBtn.addEventListener('click', () => { refineOne(e); });
      const useBtn = document.createElement('button');
      useBtn.type = 'button'; useBtn.className = 'btn ghost small-btn'; useBtn.textContent = 'Use';
      useBtn.title = 'Load these parameters into the backtest form and run it';
      useBtn.addEventListener('click', () => useSaved(e));
      const delBtn = document.createElement('button');
      delBtn.type = 'button'; delBtn.className = 'btn ghost small-btn'; delBtn.textContent = '×';
      delBtn.title = 'Remove this set';
      delBtn.addEventListener('click', () => {
        saved = saved.filter((x) => x.id !== e.id);
        persist(); renderSaved();
      });
      act.appendChild(refineBtn); act.appendChild(useBtn); act.appendChild(delBtn);
      tr.appendChild(act);
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
  }

  async function refineOne(entry) {
    if (running) { setStatus('Stop the miner first, then refine a set.'); return; }
    if (!window.NiftyRsiEmaEngine || !window.NiftyRsiEmaApp) {
      setStatus('Backtest app is not ready.');
      return;
    }
    const ctxBase = buildCtx();
    if (!ctxBase) {
      setStatus('Set valid From and To dates and positive capital and lots first.');
      return;
    }
    const ctx = Object.assign({}, ctxBase, { tf: entry.tf });
    const seen = new Set();
    setStatus('Refining ' + tfLabel(entry.tf) + ' set from every angle and side…');
    try {
      const res = await refineEntry(entry.genome, entry.summary, entry.stats, entry.params,
        ctx, seen, CHILDREN_PER_MANUAL, true);
      if (res.noLosses) setStatus('Refined ' + tfLabel(entry.tf) + ': this set has no losing trades to refine.');
      else if (res.error) setStatus('Refined ' + tfLabel(entry.tf) + ': could not rerun the set (' + res.error + ').');
      else if (res.improved > 0) setStatus('Refined ' + tfLabel(entry.tf) + ': ' + res.improved + ' improved set(s) saved.');
      else setStatus('Refined ' + tfLabel(entry.tf) + ': no better set found in ' + res.tried + ' tries. The saved set stays.');
    } catch (err) {
      setStatus('Refine error: ' + (err && err.message ? err.message : String(err)));
    }
    renderSaved();
  }

  function buildCtx() {
    const app = window.NiftyRsiEmaApp;
    if (!app) return null;
    const base = Object.assign({}, app.getParams());
    if (!base.start || !base.end || base.start > base.end) return null;
    if (!(Number(base.capital) > 0) || !(Number(base.qty) > 0)) return null;
    const minTrades = Math.max(1, Math.round(Number($('divMineMinTrades') && $('divMineMinTrades').value) || 15));
    return { base: base, minTrades: minTrades };
  }

  function paramsToGenome(p) {
    return canon({
      rsiPeriod: Number(p.div_rsi_period) || 14,
      pivotWidth: Number(p.div_pivot_width) || 5,
      dir: p.direction || 'both',
      exitMode: p.exit_mode || 'signal',
      prevCandle: !!p.use_prev_candle,
      sl: Number(p.div_sl_points) || 0,
      tgt: Number(p.div_target_points) || 0,
      atrMult: Number(p.atr_trail_mult) || 2,
      atrPeriod: Number(p.atr_trail_period) || 14,
    });
  }

  async function seedFromCurrent() {
    if (running) { setStatus('Stop the miner first, then put a strategy in.'); return false; }
    if (!window.NiftyRsiEmaEngine || !window.NiftyRsiEmaApp) {
      setStatus('Backtest app is not ready.');
      return;
    }
    const base = Object.assign({}, window.NiftyRsiEmaApp.getParams());
    if (!base.start || !base.end || base.start > base.end) {
      setStatus('Set valid From and To dates first.');
      return;
    }
    if (!(Number(base.capital) > 0) || !(Number(base.qty) > 0)) {
      setStatus('Set a positive capital and lots first.');
      return;
    }
    if (!base.use_divergence) {
      setStatus('Turn on "Use RSI divergence" in the backtest form first (miner works on divergence strategies).');
      return false;
    }
    const tf = base.timeframe;
    const genome = paramsToGenome(base);
    const minTrades = Math.max(1, Math.round(Number($('divMineMinTrades') && $('divMineMinTrades').value) || 15));
    setStatus('Adding current ' + tfLabel(tf) + ' strategy to miner…');
    try {
      const r = await window.NiftyRsiEmaEngine.run(genomeToParams(genome, base, tf));
      if (!r || !r.stats) { setStatus('Backtest failed for this strategy.'); return false; }
      const cand = {
        tf: tf, genome: genome, params: r.meta && r.meta.params, stats: r.stats,
        trades: r.trades || [], score: scoreOf(r.stats), qualifies: qualifies(r.stats, minTrades),
      };
      addToSaved(cand, base);
      const savedEntry = saved.find((x) => x.tf === tf && sigOf(x.genome) === sigOf(genome));
      if (savedEntry) await refineOne(savedEntry);
      else setStatus('Added current ' + tfLabel(tf) + ' strategy to miner. Press Start auto refine to refine it from every angle and side.');
      return true;
    } catch (err) {
      setStatus('Seed error: ' + (err && err.message ? err.message : String(err)));
      return false;
    }
    renderSaved();
    return false;
  }

  async function autoRefineCurrent() {
    const ok = await seedFromCurrent();
    if (!ok) return;
    if (!running) runLoop();
  }

  async function useSaved(e) {
    if (!window.NiftyRsiEmaApp || !window.NiftyRsiEmaApp.applyParams) {
      setStatus('Backtest app is not ready.');
      return;
    }
    window.NiftyRsiEmaApp.applyParams(e.params);
    setStatus('Loaded ' + e.tf + ' divergence set into the backtest form. Running backtest…');
    try { await window.NiftyRsiEmaApp.run(); } catch (err) { /* app shows the error */ }
    setStatus('Backtest ran with set: ' + e.summary);
  }

  // ------------------------------------------------------------ CSV
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function savedCsv() {
    if (!saved.length) return '';
    const headers = ['rank', 'timeframe', 'summary', 'trades', 'win_rate_pct', 'profit_factor',
      'return_pct', 'net_pnl', 'cagr_pct', 'max_drawdown_pct', 'avg_trade', 'refined_from',
      'old_sl', 'new_sl', 'old_target', 'new_target', 'old_losses', 'new_losses',
      'old_win_rate', 'new_win_rate', 'old_avg_loss', 'new_avg_loss',
      'old_loss_win_ratio', 'new_loss_win_ratio',
      'best_timing', 'best_timing_net_points', 'worst_timing', 'worst_timing_net_points',
      'saved_at', 'params'];
    const rows = [headers.map(csvCell).join(',')];
    sortedList().forEach((e, i) => {
      const s = e.stats || {};
      const r = e.refine || null;
      rows.push([
        i + 1, e.tf, e.summary, s.trades, s.win_rate, s.profit_factor, s.return_pct, s.net_pnl,
        s.cagr_pct, s.max_drawdown_pct, s.avg_trade,
        r ? (r.parentSummary || '') : '',
        r ? r.oldSl : '', r ? r.newSl : '', r ? r.oldTgt : '', r ? r.newTgt : '',
        r ? r.oldLosses : '', r ? r.newLosses : '', r ? r.oldWinRate : '', r ? r.newWinRate : '',
        r ? r.oldAvgLoss : '', r ? r.newAvgLoss : '', r ? r.oldRatio : '', r ? r.newRatio : '',
        e.timing && e.timing.best ? e.timing.best.time : '',
        e.timing && e.timing.best ? e.timing.best.net_points : '',
        e.timing && e.timing.worst ? e.timing.worst.time : '',
        e.timing && e.timing.worst ? e.timing.worst.net_points : '',
        e.ts ? new Date(e.ts).toISOString() : '', JSON.stringify(e.genome || {}),
      ].map(csvCell).join(','));
    });
    return rows.join('\r\n') + '\r\n';
  }
  function sortedList() {
    sortSaved();
    return saved.slice();
  }
  function downloadCsv() {
    const csv = savedCsv();
    if (!csv) return;
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nifty_divergence_mined_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function updateSortIndicators() {
    document.querySelectorAll('#divMineTable thead th.sortable').forEach((th) => {
      const base = th.textContent.replace(/[▲▼]$/, '').trim();
      const key = th.getAttribute('data-sort');
      th.textContent = base + (key === sortKey ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');
    });
  }

  // ------------------------------------------------------------ init
  function init() {
    if (!$('divMineStartBtn')) return;
    loadArchiveState();
    if ($('divMineGhToken')) $('divMineGhToken').value = ghToken;
    loadSaved();
    renderSaved();
    setArchiveStatus();
    if (ghToken) {
      refreshArchiveFromRemote().then(() => {
        setArchiveStatus();
        enqueueAllSaved();
        flushArchive();
      });
    }
    if ($('divMineGhTokenSave')) $('divMineGhTokenSave').addEventListener('click', saveGhToken);
    backfillTiming();
    $('divMineStartBtn').addEventListener('click', runLoop);
    $('divMineStopBtn').addEventListener('click', stop);
    if ($('divMineSeedBtn')) $('divMineSeedBtn').addEventListener('click', seedFromCurrent);
    if ($('divAutoRefineBtn')) $('divAutoRefineBtn').addEventListener('click', autoRefineCurrent);
    updateSortIndicators();
    document.querySelectorAll('#divMineTable thead th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (sortKey === key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else { sortKey = key; sortDir = (key === 'tf') ? 'asc' : 'desc'; }
        updateSortIndicators();
        renderSaved();
      });
    });
    if ($('divMineDownloadBtn')) $('divMineDownloadBtn').addEventListener('click', downloadCsv);
    if ($('divMineClearBtn')) {
      $('divMineClearBtn').addEventListener('click', () => {
        if (!saved.length) return;
        if (typeof window.confirm === 'function' &&
            !window.confirm('Remove all ' + saved.length + ' saved divergence sets from this browser? ' +
              'The GitHub archive is not changed.')) return;
        saved = [];
        persist();
        renderSaved();
      });
    }
  }

  window.NiftyDivMiner = {
    start: start,
    stop: stop,
    isRunning: () => running,
    loadSaved: loadSaved,
    getSaved: () => sortedList(),
    clear: () => { saved = []; failedByTf = new Map(); persist(); renderSaved(); },
    downloadCsv: downloadCsv,
    refineOne: refineOne,
    seedFromCurrent: seedFromCurrent,
    autoRefineCurrent: autoRefineCurrent,
    _internals: {
      randomGenome: randomGenome, mutate: mutate, canon: canon, sigOf: sigOf,
      genomeToParams: genomeToParams, summarize: summarize, qualify: qualifies,
      scoreOf: scoreOf, deriveRisk: deriveRisk, runCycle: runCycle, ALL_TFS: ALL_TFS,
      resultKeyOfStats: resultKeyOfStats, resultSigOf: resultSigOf, addToSaved: addToSaved,
      cleanSaved: cleanSaved,
    },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
