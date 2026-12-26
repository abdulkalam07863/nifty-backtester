/* Strategy miner: searches parameter sets with the browser engine, keeps the best
 * sets in localStorage, and refines them each time the user presses Mine. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'niftyMiner.v1';
  const BUDGET = 300;          // engine runs for random search and hill climb
  const REFINE_BUDGET = 120;   // extra engine runs for Phase 3 failure refinement
  const RANDOM_N = 100;        // pure random runs before local search starts
  const TIME_LIMIT_MS = 90000; // hard stop for search phases
  const REFINE_TIME_LIMIT_MS = 60000; // hard stop for Phase 3
  const AUTO_BUDGET = 120;         // child runs for automatic load refinement
  const AUTO_TIME_LIMIT_MS = 45000; // hard stop for automatic load refinement
  const AUTO_STORE_KEY = 'niftyMiner.autoRefined.v1';
  const RF_MIN = 1.1;          // minimum profit factor to save a set
  const ENGINE_REV = 4;        // bump when engine math changes; old saved stats are refreshed on load

  // ------------------------------------------------------------ search space
  const ENGINE_TF = (window.NiftyEngine && window.NiftyEngine.TIMEFRAMES) || [];
  const TF = ENGINE_TF.length ? ENGINE_TF.slice() : ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D'];
  const STRATEGIES = ['supertrend', 'mtf_rsi', 'cpr', 'pivot'];
  const DIR = ['both', 'long', 'short'];
  const EXITS = ['fast', 'slow', 'supertrend_trail', 'atr_trail', 'candle_buffer'];
  const ST1_ON = [true, false];
  const ST1_MULT = [1.5, 2.0, 2.5, 3.0, 3.5, 4.1, 5.0, 6.0, 7.5];
  const ST1_PERIOD = [5, 7, 10, 14, 20, 28];
  const ST2_ON = [true, false];
  const ST2_MULT = [3.0, 4.5, 5.6, 7.0, 8.5];
  const ST2_PERIOD = [10, 14, 20];
  const EMA_PROFILES = [[9, 21, 50], [20, 50, 100], [5, 13, 26], [13, 34, 89], [10, 20, 50], [50, 100, 200], [8, 21, 55], [13, 50, 200]];
  const EMA_MODES = ['all', 'e1', 'e2', 'e3', 'none'];
  const RSI_MODES = ['off', 'day', 'both'];
  const RSI_LEVELS = [[50, 50], [52, 48], [55, 45], [58, 42], [60, 40], [62, 38], [65, 35]];
  const RSI_PERIOD = [7, 14, 21];
  const SL = [0, 20, 30, 50, 75, 100];       // 0 = off
  const TGT = [0, 30, 50, 75, 100, 150, 200]; // 0 = off
  const ATR_MULT = [1.5, 2.0, 2.5, 3.0, 4.0];
  const ATR_PERIOD = [10, 14, 21];
  const MTF_ON = [true, false];
  const MTF_TF = ['1D', '240m', '60m', '30m', '15m', '5m'];
  const MTF_PERIOD = [7, 14, 21];
  const MTF_LEVELS = [[50, 50], [55, 45], [60, 40], [62, 38], [65, 35]];
  const LEVEL_TF = ['1D', '240m', '60m', '30m', '15m', '10m', '5m', '3m', '2m', '1m'];
  // CPR width % = (Top CPR - Bottom CPR) / Pivot * 100. 0 = no width filter.
  const CPR_WIDTHS = [0, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.75, 1.0, 1.5];
  const PIVOT_RULES = ['p', 'r1', 'r2'];

  const MTF_SLOT_KEYS = [];
  const CPR_SLOT_KEYS = [];
  const PIVOT_SLOT_KEYS = [];
  for (let i = 1; i <= 5; i++) {
    MTF_SLOT_KEYS.push('m' + i + 'on', 'm' + i + 'tf', 'm' + i + 'p', 'm' + i + 'lvl');
    CPR_SLOT_KEYS.push('c' + i + 'on', 'c' + i + 'tf', 'c' + i + 'w');
    PIVOT_SLOT_KEYS.push('p' + i + 'on', 'p' + i + 'tf', 'p' + i + 'rule');
  }

  const GENOME_KEYS = ['strategy', 'tf', 'dir', 'st1on', 'exit', 'st1m', 'st1p', 'st2on', 'st2m', 'st2p',
    'emaProfile', 'emaMode', 'rsiMode', 'rsiLevelDay', 'rsiLevel15', 'rsiP', 'sl', 'tgt', 'atrM', 'atrP']
    .concat(MTF_SLOT_KEYS, CPR_SLOT_KEYS, PIVOT_SLOT_KEYS);
  const GENOME_DOMAINS = {
    strategy: STRATEGIES, tf: TF, dir: DIR, st1on: ST1_ON, exit: EXITS, st1m: ST1_MULT, st1p: ST1_PERIOD,
    st2on: ST2_ON, st2m: ST2_MULT, st2p: ST2_PERIOD, emaProfile: EMA_PROFILES, emaMode: EMA_MODES,
    rsiMode: RSI_MODES, rsiLevelDay: RSI_LEVELS, rsiLevel15: RSI_LEVELS, rsiP: RSI_PERIOD, sl: SL, tgt: TGT,
    atrM: ATR_MULT, atrP: ATR_PERIOD,
  };
  for (let i = 1; i <= 5; i++) {
    GENOME_DOMAINS['m' + i + 'on'] = MTF_ON;
    GENOME_DOMAINS['m' + i + 'tf'] = MTF_TF;
    GENOME_DOMAINS['m' + i + 'p'] = MTF_PERIOD;
    GENOME_DOMAINS['m' + i + 'lvl'] = MTF_LEVELS;
    GENOME_DOMAINS['c' + i + 'on'] = MTF_ON;
    GENOME_DOMAINS['c' + i + 'tf'] = LEVEL_TF;
    GENOME_DOMAINS['c' + i + 'w'] = CPR_WIDTHS;
    GENOME_DOMAINS['p' + i + 'on'] = MTF_ON;
    GENOME_DOMAINS['p' + i + 'tf'] = LEVEL_TF;
    GENOME_DOMAINS['p' + i + 'rule'] = PIVOT_RULES;
  }

  const SUPER_KEYS = ['tf', 'dir', 'st1on', 'exit', 'st1m', 'st1p', 'st2on', 'st2m', 'st2p',
    'emaProfile', 'emaMode', 'rsiMode', 'rsiLevelDay', 'rsiLevel15', 'rsiP', 'sl', 'tgt', 'atrM', 'atrP'];
  const MTF_KEYS = ['tf', 'dir', 'sl', 'tgt'].concat(MTF_SLOT_KEYS);
  const CPR_KEYS = ['tf', 'dir', 'sl', 'tgt'].concat(CPR_SLOT_KEYS);
  const PIVOT_KEYS = ['tf', 'dir', 'sl', 'tgt'].concat(PIVOT_SLOT_KEYS);

  let saved = [];
  let currentUserId = null;
  let winRateThreshold = 0;
  let currentSort = 'win_rate';
  let loadPromise = null;
  let loadedFor = null;
  let refreshPromise = null;
  let refreshProgress = null;
  let currentMineMode = 'mixed';
  let mining = false;
  let stopRequested = false;
  let autoRefineRunning = false;

  // ------------------------------------------------------------ storage + ordering
  const db = (typeof firebase !== 'undefined' && firebase.firestore) ? firebase.firestore() : null;

  function loadLocalSaved() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function statNum(e, key) {
    return Number(e && e.stats && e.stats[key]) || 0;
  }
  function statPF(e) {
    const v = e && e.stats ? e.stats.profit_factor : null;
    return (v === null || v === undefined || v === '') ? 0 : (Number(v) || 0);
  }

  // Default order: highest win rate first. Other orders: highest return, highest PF, highest P&L.
  function compareSaved(a, b, sortKey) {
    if (sortKey === 'pf') {
      const d = statPF(b) - statPF(a);
      if (d) return d;
      const w = statNum(b, 'win_rate') - statNum(a, 'win_rate');
      if (w) return w;
    } else if (sortKey === 'pnl') {
      const d = statNum(b, 'net_pnl') - statNum(a, 'net_pnl');
      if (d) return d;
      const w = statNum(b, 'win_rate') - statNum(a, 'win_rate');
      if (w) return w;
      const p = statPF(b) - statPF(a);
      if (p) return p;
    } else if (sortKey === 'return') {
      const d = statNum(b, 'return_pct') - statNum(a, 'return_pct');
      if (d) return d;
      const w = statNum(b, 'win_rate') - statNum(a, 'win_rate');
      if (w) return w;
      const p = statPF(b) - statPF(a);
      if (p) return p;
    } else {
      const d = statNum(b, 'win_rate') - statNum(a, 'win_rate');
      if (d) return d;
      const p = statPF(b) - statPF(a);
      if (p) return p;
      const r = statNum(b, 'return_pct') - statNum(a, 'return_pct');
      if (r) return r;
    }
    const s = Number((b && b.score) || 0) - Number((a && a.score) || 0);
    if (s) return s;
    return statNum(b, 'trades') - statNum(a, 'trades');
  }

  function sortSavedInPlace(sortKey) {
    const key = (sortKey === 'pf' || sortKey === 'return' || sortKey === 'pnl') ? sortKey : 'win_rate';
    currentSort = key;
    if (saved.length) saved.sort((a, b) => compareSaved(a, b, key));
  }

  // The set with the highest win rate, independent of the current table order.
  function bestByWinRate() {
    if (!saved.length) return null;
    return saved.slice().sort((a, b) => compareSaved(a, b, 'win_rate'))[0];
  }

  async function doLoadSaved() {
    let items = null;
    let fromLocal = false;
    currentUserId = null;
    let user = null;
    try { user = await window.NiftyAuth.me(); } catch (e) { user = null; }
    if (user) currentUserId = user.id;
    const key = user ? user.id : 'local';
    if (loadedFor === key) return;
    if (user && db) {
      try {
        const doc = await db.collection('users').doc(user.id).collection('miner').doc('saved').get();
        if (doc.exists) {
          const arr = doc.data() && doc.data().items;
          if (Array.isArray(arr)) items = arr;
        }
      } catch (e) { /* fall through to local */ }
    }
    if (!items) { items = loadLocalSaved(); fromLocal = true; }
    // Keep stats already refreshed by the current engine even if the cloud copy is older.
    if (items && items.length) {
      const loc = loadLocalSaved();
      if (loc.length) {
        const map = new Map();
        loc.forEach((x) => { if (x && x.id) map.set(x.id, x); });
        items = items.map((it) => {
          const l = it && it.id ? map.get(it.id) : null;
          return (l && l.ver === ENGINE_REV && it.ver !== ENGINE_REV) ? l : it;
        });
      }
    }
    saved = items;
    loadedFor = key;
    sortSavedInPlace(currentSort);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch (e) {}
    if (fromLocal && saved.length && currentUserId && db) persist();
  }

  function loadSaved() {
    if (loadPromise) return loadPromise;
    loadPromise = doLoadSaved().finally(() => { loadPromise = null; });
    return loadPromise;
  }

  // Recompute stats for saved sets made with older engine math so the table and
  // the default set show results that match the current engine.
  async function doRefreshSaved() {
    if (!window.NiftyEngine || typeof window.NiftyEngine.run !== 'function') return 0;
    const stale = saved.filter((e) => e && e.params && e.ver !== ENGINE_REV);
    if (!stale.length) return 0;
    let done = 0;
    let changed = false;
    for (const e of stale) {
      try {
        const res = await window.NiftyEngine.run(e.params);
        const ns = pickStats(res.stats);
        if (JSON.stringify(ns) !== JSON.stringify(e.stats)) {
          e.stats = ns;
          changed = true;
        }
        const np = res && res.meta && res.meta.params;
        if (np && JSON.stringify(np) !== JSON.stringify(e.params)) {
          e.params = np;
          e.summary = summarize(np);
          changed = true;
        }
      } catch (err) { /* keep the old stats if this run fails */ }
      e.ver = ENGINE_REV;
      changed = true;
      done++;
      if (refreshProgress) { try { refreshProgress(done, stale.length); } catch (err) {} }
      if (done % 4 === 0) await sleep(0);
    }
    if (changed) {
      sortSavedInPlace(currentSort);
      persist();
      renderSaved(false);
    }
    return done;
  }

  function refreshSaved(onProgress) {
    if (typeof onProgress === 'function') refreshProgress = onProgress;
    if (refreshPromise) return refreshPromise;
    refreshPromise = doRefreshSaved().finally(() => { refreshPromise = null; refreshProgress = null; });
    return refreshPromise;
  }

  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch (e) { /* storage full or blocked */ }
    if (currentUserId && db) {
      db.collection('users').doc(currentUserId).collection('miner').doc('saved')
        .set({ items: saved }, { merge: true })
        .catch(() => { /* ignore */ });
    }
  }

  // ------------------------------------------------------------ genome helpers
  function pick(arr, rnd) { return arr[Math.floor(rnd() * arr.length)]; }
  function rnd01() { return Math.random(); }

  function defaultGenome(strategy) {
    const st = (strategy === 'mtf_rsi' || strategy === 'cpr' || strategy === 'pivot') ? strategy : 'supertrend';
    const g = {
      strategy: st,
      tf: '5m', dir: 'both', st1on: true, exit: 'fast',
      st1m: 2, st1p: 10, st2on: false, st2m: 5.6, st2p: 10,
      emaProfile: [9, 21, 50], emaMode: 'none',
      rsiMode: 'off', rsiLevelDay: [50, 50], rsiLevel15: [50, 50], rsiP: 14,
      sl: 0, tgt: 0, atrM: 2, atrP: 14,
    };
    for (let i = 1; i <= 5; i++) {
      g['m' + i + 'on'] = i === 1;
      g['m' + i + 'tf'] = i === 1 ? '1D' : '15m';
      g['m' + i + 'p'] = 14;
      g['m' + i + 'lvl'] = [50, 50];
      g['c' + i + 'on'] = i === 1;
      g['c' + i + 'tf'] = i === 1 ? '1D' : '15m';
      g['c' + i + 'w'] = 0.5;
      g['p' + i + 'on'] = i === 1;
      g['p' + i + 'tf'] = i === 1 ? '1D' : '15m';
      g['p' + i + 'rule'] = 'p';
    }
    return g;
  }

  function normalizeGenome(g) {
    const base = defaultGenome(g && g.strategy);
    const o = Object.assign({}, base, g || {});
    if (g && g.rsiLevel && !g.rsiLevelDay) { o.rsiLevelDay = g.rsiLevel; o.rsiLevel15 = g.rsiLevel; }
    if (!STRATEGIES.includes(o.strategy)) o.strategy = 'supertrend';
    return o;
  }

  const MODE_KEYS = {
    mixed: SUPER_KEYS,
    supertrend: ['tf', 'dir', 'st1on', 'exit', 'st1m', 'st1p', 'st2on', 'st2m', 'st2p', 'sl', 'tgt', 'atrM', 'atrP'],
    ema: ['tf', 'dir', 'emaProfile', 'emaMode', 'sl', 'tgt'],
    rsi: ['tf', 'dir', 'rsiMode', 'rsiLevelDay', 'rsiLevel15', 'rsiP', 'sl', 'tgt'],
    cpr: CPR_KEYS,
    pivot: PIVOT_KEYS,
  };
  function modeKeys(mode) {
    const m = String(mode || 'mixed').toLowerCase();
    return MODE_KEYS[m] || SUPER_KEYS;
  }
  function activeKeys(g) {
    if (g.strategy === 'mtf_rsi') return MTF_KEYS;
    if (g.strategy === 'cpr') return CPR_KEYS;
    if (g.strategy === 'pivot') return PIVOT_KEYS;
    return modeKeys(currentMineMode);
  }

  function domainFor(mode, key) {
    const m = String(mode || 'mixed').toLowerCase();
    if (key === 'rsiMode') {
      if (m === 'rsi') return ['day', 'both'];
      if (m === 'supertrend' || m === 'ema') return ['off'];
      return RSI_MODES;
    }
    if (key === 'emaMode') {
      if (m === 'ema') return ['all', 'e1', 'e2', 'e3'];
      if (m === 'supertrend' || m === 'rsi') return ['none'];
      return EMA_MODES;
    }
    if (key === 'st1on') {
      if (m === 'ema' || m === 'rsi') return [false];
      return ST1_ON;
    }
    if (key === 'st2on') {
      if (m === 'ema' || m === 'rsi') return [false];
      return ST2_ON;
    }
    return GENOME_DOMAINS[key];
  }

  function randomGenomeFor(strategy, mode) {
    const m = (strategy === 'mtf_rsi' || strategy === 'cpr' || strategy === 'pivot')
      ? strategy : (mode || currentMineMode || 'mixed');
    const g = defaultGenome(strategy);
    if (strategy === 'cpr' || strategy === 'pivot') {
      const keys = strategy === 'cpr' ? CPR_KEYS : PIVOT_KEYS;
      for (const k of keys) {
        const dom = GENOME_DOMAINS[k];
        if (dom) g[k] = pick(dom, rnd01);
      }
      let any = false;
      const pfx = strategy === 'cpr' ? 'c' : 'p';
      for (let i = 1; i <= 5; i++) if (g[pfx + i + 'on']) any = true;
      if (!any) g[pfx + '1on'] = true;
      return g;
    }
    if (strategy === 'mtf_rsi') {
      for (const k of MTF_KEYS) g[k] = pick(GENOME_DOMAINS[k], rnd01);
      let any = false;
      for (let i = 1; i <= 5; i++) if (g['m' + i + 'on']) any = true;
      if (!any) g.m1on = true;
      return g;
    }
    // Supertrend / EMA / RSI modes
    if (m === 'rsi' || m === 'ema' || m === 'supertrend') {
      if (m !== 'supertrend') { g.st1on = false; g.st2on = false; }
      if (m !== 'ema') { g.emaMode = 'none'; }
      if (m !== 'rsi') { g.rsiMode = 'off'; }
    }
    const keys = modeKeys(m);
    for (const k of keys) {
      const dom = domainFor(m, k);
      if (dom) g[k] = pick(dom, rnd01);
    }
    if (m === 'supertrend' && !g.st1on && !g.st2on) g.st1on = true;
    if (m === 'ema' && (g.emaMode === 'none')) g.emaMode = 'all';
    if (m === 'rsi' && (g.rsiMode === 'off')) g.rsiMode = 'day';
    return g;
  }

  function randomGenome() {
    if (currentMineMode === 'cpr') return randomGenomeFor('cpr', currentMineMode);
    if (currentMineMode === 'pivot') return randomGenomeFor('pivot', currentMineMode);
    // In mixed mode, search every strategy family, not just Supertrend and RSI.
    if (currentMineMode === 'mixed') {
      const r = Math.random();
      if (r < 0.25) return randomGenomeFor('supertrend', currentMineMode);
      if (r < 0.5) return randomGenomeFor('mtf_rsi', currentMineMode);
      if (r < 0.75) return randomGenomeFor('cpr', currentMineMode);
      return randomGenomeFor('pivot', currentMineMode);
    }
    if (currentMineMode === 'rsi' || currentMineMode === 'ema' || currentMineMode === 'supertrend') {
      return randomGenomeFor('supertrend', currentMineMode);
    }
    return randomGenomeFor(Math.random() < 0.5 ? 'supertrend' : 'mtf_rsi', currentMineMode);
  }

  function mutate(g) {
    const cur = normalizeGenome(g);
    const mode = currentMineMode;
    const fixedMode = mode === 'cpr' || mode === 'pivot';
    if (!fixedMode && Math.random() < 0.12) {
      return randomGenomeFor(cur.strategy === 'supertrend' ? 'mtf_rsi' : 'supertrend', mode);
    }
    const out = Object.assign({}, cur);
    const keys = activeKeys(cur);
    const n = Math.random() < 0.75 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const k = keys[Math.floor(Math.random() * keys.length)];
      const dom = domainFor(mode, k);
      let v = pick(dom, rnd01);
      if (dom.length > 1 && v === out[k]) v = dom[(dom.indexOf(v) + 1) % dom.length];
      out[k] = v;
    }
    if (out.strategy === 'mtf_rsi') {
      let any = false;
      for (let i = 1; i <= 5; i++) if (out['m' + i + 'on']) any = true;
      if (!any) out.m1on = true;
    } else if (out.strategy === 'cpr' || out.strategy === 'pivot') {
      const pfx = out.strategy === 'cpr' ? 'c' : 'p';
      let any = false;
      for (let i = 1; i <= 5; i++) if (out[pfx + i + 'on']) any = true;
      if (!any) out[pfx + '1on'] = true;
    } else {
      // keep non-active family genes off according to mode
      if (mode === 'rsi' || mode === 'ema' || mode === 'supertrend') {
        if (mode !== 'supertrend') { out.st1on = false; out.st2on = false; }
        if (mode !== 'ema') { out.emaMode = 'none'; }
        if (mode !== 'rsi') { out.rsiMode = 'off'; }
      }
      if (mode === 'rsi' && out.rsiMode === 'off') out.rsiMode = 'day';
      if (mode === 'ema' && out.emaMode === 'none') out.emaMode = 'all';
      if (mode === 'supertrend' && !out.st1on && !out.st2on) out.st1on = true;
    }
    return out;
  }

  // Copy of a genome with every gene that does not affect the result set to a fixed value.
  // Two genomes that produce the same run get the same signature and are not saved twice.
  function canon(g, mode) {
    const m = String(mode || currentMineMode || 'mixed').toLowerCase();
    const o = normalizeGenome(g);
    if (o.strategy === 'cpr' || o.strategy === 'pivot') {
      const isCpr = o.strategy === 'cpr';
      const pfx = isCpr ? 'c' : 'p';
      o.st1on = false; o.exit = 'fast'; o.st1m = 0; o.st1p = 0;
      o.st2on = false; o.st2m = 0; o.st2p = 0;
      o.emaProfile = [0, 0, 0]; o.emaMode = 'none';
      o.rsiMode = 'off'; o.rsiLevelDay = [0, 0]; o.rsiLevel15 = [0, 0]; o.rsiP = 0;
      o.atrM = 0; o.atrP = 0;
      for (let i = 1; i <= 5; i++) {
        o['m' + i + 'on'] = false; o['m' + i + 'tf'] = '1D'; o['m' + i + 'p'] = 0; o['m' + i + 'lvl'] = [0, 0];
      }
      let any = false;
      for (let i = 1; i <= 5; i++) if (o[pfx + i + 'on']) any = true;
      if (!any) o[pfx + '1on'] = true;
      for (let i = 1; i <= 5; i++) {
        if (!o[pfx + i + 'on']) {
          o[pfx + i + 'tf'] = '1D';
          if (isCpr) o[pfx + i + 'w'] = 0; else o[pfx + i + 'rule'] = 'p';
        } else {
          if (!LEVEL_TF.includes(o[pfx + i + 'tf'])) o[pfx + i + 'tf'] = '1D';
          if (isCpr) { if (!(Number(o[pfx + i + 'w']) >= 0)) o[pfx + i + 'w'] = 0.5; }
          else if (!PIVOT_RULES.includes(o[pfx + i + 'rule'])) o[pfx + i + 'rule'] = 'p';
        }
      }
      return o;
    }
    if (o.strategy === 'mtf_rsi') {
      o.st1on = false; o.exit = 'fast'; o.st1m = 0; o.st1p = 0;
      o.st2on = false; o.st2m = 0; o.st2p = 0;
      o.emaProfile = [0, 0, 0]; o.emaMode = 'none';
      o.rsiMode = 'off'; o.rsiLevelDay = [0, 0]; o.rsiLevel15 = [0, 0]; o.rsiP = 0;
      o.atrM = 0; o.atrP = 0;
      for (let i = 1; i <= 5; i++) {
        o['c' + i + 'on'] = false; o['c' + i + 'tf'] = '1D'; o['c' + i + 'w'] = 0;
        o['p' + i + 'on'] = false; o['p' + i + 'tf'] = '1D'; o['p' + i + 'rule'] = 'p';
      }
      let any = false;
      for (let i = 1; i <= 5; i++) if (o['m' + i + 'on']) any = true;
      if (!any) o.m1on = true;
      for (let i = 1; i <= 5; i++) {
        if (!o['m' + i + 'on']) {
          o['m' + i + 'tf'] = '1D'; o['m' + i + 'p'] = 0; o['m' + i + 'lvl'] = [0, 0];
        } else {
          if (!MTF_TF.includes(o['m' + i + 'tf'])) o['m' + i + 'tf'] = '1D';
          if (!(o['m' + i + 'p'] >= 2)) o['m' + i + 'p'] = 14;
          const lv = o['m' + i + 'lvl'];
          if (!Array.isArray(lv) || (Number(lv[0]) === 0 && Number(lv[1]) === 0)) o['m' + i + 'lvl'] = [50, 50];
        }
      }
      return o;
    }
    for (let i = 1; i <= 5; i++) {
      o['m' + i + 'on'] = false; o['m' + i + 'tf'] = '1D';
      o['m' + i + 'p'] = 0; o['m' + i + 'lvl'] = [0, 0];
      o['c' + i + 'on'] = false; o['c' + i + 'tf'] = '1D'; o['c' + i + 'w'] = 0;
      o['p' + i + 'on'] = false; o['p' + i + 'tf'] = '1D'; o['p' + i + 'rule'] = 'p';
    }
    // Indicator-mode overrides: keep only the selected family active.
    if (m === 'rsi' || m === 'ema') { o.st1on = false; o.st2on = false; }
    if (m === 'supertrend' || m === 'rsi') { o.emaMode = 'none'; }
    if (m === 'supertrend' || m === 'ema') { o.rsiMode = 'off'; }
    if (m === 'rsi' && o.rsiMode === 'off') o.rsiMode = 'day';
    if (m === 'ema' && o.emaMode === 'none') o.emaMode = 'all';
    if (m === 'supertrend' && !o.st1on && !o.st2on) o.st1on = true;
    // ST trail exits need the fast Supertrend entry filter for valid trailing fills.
    if (o.exit === 'supertrend_trail') o.st1on = true;
    if (!o.st1on) { o.st1m = 0; o.st1p = 0; }
    else { if (!(o.st1m > 0)) o.st1m = 4.1; if (!(o.st1p > 0)) o.st1p = 10; }
    if (!o.st2on) { o.st2m = 0; o.st2p = 0; }
    else { if (!(o.st2m > 0)) o.st2m = 5.6; if (!(o.st2p > 0)) o.st2p = 10; }
    if (o.exit !== 'atr_trail') { o.atrM = 0; o.atrP = 0; }
    else { if (!(o.atrM > 0)) o.atrM = 2; if (!(o.atrP > 0)) o.atrP = 14; }
    if (o.exit === 'candle_buffer' && !(o.sl > 0)) o.sl = 25;
    if (o.rsiMode === 'off') { o.rsiLevelDay = [0, 0]; o.rsiLevel15 = [0, 0]; o.rsiP = 0; }
    else {
      if (!(o.rsiP > 0)) o.rsiP = 14;
      for (const key of ['rsiLevelDay', 'rsiLevel15']) {
        const rl = o[key];
        if (!Array.isArray(rl) || (Number(rl[0]) === 0 && Number(rl[1]) === 0)) o[key] = [50, 50];
      }
    }
    const ep = o.emaProfile;
    const epOk = Array.isArray(ep) && ep.some((x) => Number(x) > 0);
    if (o.emaMode === 'none') o.emaProfile = [0, 0, 0];
    else if (!epOk) o.emaProfile = [9, 21, 50];
    else if (o.emaMode === 'e1') o.emaProfile = [ep[0] > 0 ? ep[0] : 9, 0, 0];
    else if (o.emaMode === 'e2') o.emaProfile = [0, ep[1] > 0 ? ep[1] : 21, 0];
    else if (o.emaMode === 'e3') o.emaProfile = [0, 0, ep[2] > 0 ? ep[2] : 50];
    else if (!(ep[1] > 0 && ep[2] > 0)) o.emaProfile = [ep[0] > 0 ? ep[0] : 9, 21, 50];
    return o;
  }

  function sigOf(g) {
    const c = canon(g, currentMineMode);
    return GENOME_KEYS.map((k) => String(c[k])).join('|');
  }

  function refineInfo(parentSummary, pr, newParams, newStats) {
    const oldP = (pr && pr.params) ? pr.params : {};
    const newP = newParams || {};
    return {
      parentSummary: parentSummary || '',
      oldSl: oldP.sl_points === undefined ? null : oldP.sl_points,
      newSl: newP.sl_points === undefined ? null : newP.sl_points,
      oldTgt: oldP.target_points === undefined ? null : oldP.target_points,
      newTgt: newP.target_points === undefined ? null : newP.target_points,
      oldLosses: Number(pr && pr.stats && pr.stats.losses) || 0,
      newLosses: Number(newStats && newStats.losses) || 0,
      oldWinRate: Number(pr && pr.stats && pr.stats.win_rate) || 0,
      newWinRate: Number(newStats && newStats.win_rate) || 0,
    };
  }

  function nearestDomain(key, val) {
    const arr = GENOME_DOMAINS[key];
    if (!Array.isArray(arr) || !arr.length) return val;
    let bestV = arr[0], bestD = Math.abs(arr[0] - val);
    for (const v of arr) {
      const d = Math.abs(v - val);
      if (d < bestD) { bestD = d; bestV = v; }
    }
    return bestV;
  }

  // Risk values and baseline stats from one strategy's own trades.
  function deriveRisk(pr) {
    const pTrades = (pr && Array.isArray(pr.trades)) ? pr.trades : [];
    const pWins = pTrades.filter((t) => Number(t.pnl_points) > 0);
    const pLosses = pTrades.filter((t) => Number(t.pnl_points) < 0);
    const avgWin = pWins.length
      ? pWins.reduce((a, t) => a + Number(t.pnl_points), 0) / pWins.length : 0;
    const avgLoss = pLosses.length
      ? pLosses.reduce((a, t) => a + Math.abs(Number(t.pnl_points)), 0) / pLosses.length : 0;
    return {
      losses: pLosses.length,
      avgWin: avgWin,
      avgLoss: avgLoss,
      derivedSl: avgLoss > 0 ? nearestDomain('sl', avgLoss) : null,
      derivedTgt: avgWin > 0 ? nearestDomain('tgt', avgWin) : null,
      baselineLosses: Number(pr && pr.stats && pr.stats.losses) || 0,
      baselineWinRate: Number(pr && pr.stats && pr.stats.win_rate) || 0,
    };
  }

  function genomeToParams(g, base, mode) {
    const m = String(mode || (base && base.indicator_mode) || currentMineMode || 'mixed').toLowerCase();
    const c = canon(g, m);
    const p = Object.assign({}, base);
    p.strategy = c.strategy;
    p.timeframe = c.tf;
    p.direction = c.dir;

    const baseSl = Number(base.sl_points) > 0 ? Number(base.sl_points) : 50;
    const baseTgt = Number(base.target_points) > 0 ? Number(base.target_points) : 100;

    if (c.strategy === 'mtf_rsi') {
      p.exit_mode = 'fast';
      p.use_st1 = false;
      p.st1_mult = Number(base.st1_mult) > 0 ? Number(base.st1_mult) : 4.1;
      p.st1_period = Number(base.st1_period) > 0 ? Number(base.st1_period) : 10;
      p.use_st2 = false;
      p.st2_mult = Number(base.st2_mult) > 0 ? Number(base.st2_mult) : 5.6;
      p.st2_period = Number(base.st2_period) > 0 ? Number(base.st2_period) : 10;
      p.use_ema1 = false; p.use_ema2 = false; p.use_ema3 = false;
      p.use_rsi_day = false; p.use_rsi_15 = false;
      for (let i = 1; i <= 5; i++) {
        const on = !!c['m' + i + 'on'];
        const lv = c['m' + i + 'lvl'] || [50, 50];
        p['mtf_rsi_use' + i] = on;
        p['mtf_rsi_tf' + i] = on ? c['m' + i + 'tf'] : '1D';
        p['mtf_rsi_period' + i] = on && c['m' + i + 'p'] > 0 ? c['m' + i + 'p'] : 14;
        p['mtf_rsi_long' + i] = on ? lv[0] : 50;
        p['mtf_rsi_short' + i] = on ? lv[1] : 50;
      }
      p.use_sl = c.sl > 0;
      p.sl_points = c.sl > 0 ? c.sl : baseSl;
      p.use_target = c.tgt > 0;
      p.target_points = c.tgt > 0 ? c.tgt : baseTgt;
      p.atr_trail_period = Number(base.atr_trail_period) > 0 ? Number(base.atr_trail_period) : 14;
      p.atr_trail_mult = Number(base.atr_trail_mult) > 0 ? Number(base.atr_trail_mult) : 2.0;
      p.indicator_mode = m;
      if (m === 'rsi' || m === 'ema' || m === 'supertrend') {
        if (m !== 'supertrend') { p.use_st1 = false; p.use_st2 = false; }
        if (m !== 'ema') { p.use_ema1 = false; p.use_ema2 = false; p.use_ema3 = false; }
        if (m !== 'rsi') { p.use_rsi_day = false; p.use_rsi_15 = false; }
      }
      return p;
    }

    if (c.strategy === 'cpr' || c.strategy === 'pivot') {
      const isCpr = c.strategy === 'cpr';
      p.exit_mode = 'fast';
      p.use_st1 = false; p.use_st2 = false;
      p.use_ema1 = false; p.use_ema2 = false; p.use_ema3 = false;
      p.use_rsi_day = false; p.use_rsi_15 = false;
      for (let i = 1; i <= 5; i++) p['mtf_rsi_use' + i] = false;
      for (let i = 1; i <= 5; i++) {
        if (isCpr) {
          const on = !!c['c' + i + 'on'];
          p['cpr_use' + i] = on;
          p['cpr_tf' + i] = on ? c['c' + i + 'tf'] : '1D';
          p['cpr_width' + i] = on ? c['c' + i + 'w'] : 0.5;
          // Keep the inactive Pivot family off so loaded sets stay consistent.
          p['pivot_use' + i] = false;
          p['pivot_tf' + i] = '1D';
          p['pivot_rule' + i] = 'p';
        } else {
          const on = !!c['p' + i + 'on'];
          p['pivot_use' + i] = on;
          p['pivot_tf' + i] = on ? c['p' + i + 'tf'] : '1D';
          p['pivot_rule' + i] = on ? c['p' + i + 'rule'] : 'p';
          // Keep the inactive CPR family off so loaded sets stay consistent.
          p['cpr_use' + i] = false;
          p['cpr_tf' + i] = '1D';
          p['cpr_width' + i] = 0.5;
        }
      }
      p.use_sl = c.sl > 0;
      p.sl_points = c.sl > 0 ? c.sl : baseSl;
      p.use_target = c.tgt > 0;
      p.target_points = c.tgt > 0 ? c.tgt : baseTgt;
      p.atr_trail_period = Number(base.atr_trail_period) > 0 ? Number(base.atr_trail_period) : 14;
      p.atr_trail_mult = Number(base.atr_trail_mult) > 0 ? Number(base.atr_trail_mult) : 2.0;
      p.indicator_mode = c.strategy;
      return p;
    }

    p.exit_mode = c.exit;
    p.use_st1 = c.st1on !== false;
    p.st1_mult = c.st1on && c.st1m > 0 ? c.st1m : (Number(base.st1_mult) > 0 ? Number(base.st1_mult) : 4.1);
    p.st1_period = c.st1on && c.st1p > 0 ? c.st1p : (Number(base.st1_period) > 0 ? Number(base.st1_period) : 10);
    p.use_st2 = !!c.st2on;
    p.st2_mult = c.st2on && c.st2m > 0 ? c.st2m : (Number(base.st2_mult) > 0 ? Number(base.st2_mult) : 5.6);
    p.st2_period = c.st2on && c.st2p > 0 ? c.st2p : (Number(base.st2_period) > 0 ? Number(base.st2_period) : 10);

    const ep = c.emaProfile;
    p.ema1 = Math.max(1, ep[0]); p.ema2 = Math.max(1, ep[1]); p.ema3 = Math.max(1, ep[2]);
    p.use_ema1 = c.emaMode === 'all' || c.emaMode === 'e1';
    p.use_ema2 = c.emaMode === 'all' || c.emaMode === 'e2';
    p.use_ema3 = c.emaMode === 'all' || c.emaMode === 'e3';

    const rlDay = c.rsiLevelDay || [50, 50];
    const rl15 = c.rsiLevel15 || [50, 50];
    p.rsi_period = c.rsiP > 0 ? c.rsiP : 14;
    p.use_rsi_day = c.rsiMode !== 'off';
    p.use_rsi_15 = c.rsiMode === 'both';
    p.rsi_day_long = rlDay[0]; p.rsi_day_short = rlDay[1];
    p.rsi_15_long = rl15[0]; p.rsi_15_short = rl15[1];

    const isCandle = c.exit === 'candle_buffer';
    p.use_sl = c.sl > 0;
    p.sl_points = c.sl > 0 ? c.sl : (isCandle ? 25 : baseSl);
    p.use_target = c.tgt > 0;
    p.target_points = c.tgt > 0 ? c.tgt : baseTgt;
    p.atr_trail_period = c.atrP > 0 ? c.atrP : 14;
    p.atr_trail_mult = c.atrM > 0 ? c.atrM : 2.0;
    p.indicator_mode = m;
    if (m === 'rsi' || m === 'ema' || m === 'supertrend') {
      if (m !== 'supertrend') { p.use_st1 = false; p.use_st2 = false; }
      if (m !== 'ema') { p.use_ema1 = false; p.use_ema2 = false; p.use_ema3 = false; }
      if (m !== 'rsi') { p.use_rsi_day = false; p.use_rsi_15 = false; }
    }
    return p;
  }

  // ------------------------------------------------------------ scoring
  function qualifies(s, minTrades) {
    if (!s || !(s.trades >= minTrades)) return false;
    if (!(s.net_pnl > 0)) return false;
    if (s.profit_factor === null || s.profit_factor === undefined) return false;
    return s.profit_factor >= RF_MIN;
  }
  // Profit weighted for sample size and drawdown so few lucky trades do not win.
  function scoreOf(s) {
    return (s.return_pct * Math.sqrt(s.trades)) / (1 + Math.abs(s.max_drawdown_pct) / 50);
  }
  function rankOf(c) {
    if (c.qualifies) return c.score;
    return -1e6 + (c.stats ? c.stats.return_pct : -1e6) * 0.001;
  }

  function pickStats(s) {
    return {
      net_pnl: s.net_pnl, return_pct: s.return_pct, cagr_pct: s.cagr_pct,
      max_drawdown_pct: s.max_drawdown_pct, trades: s.trades, win_rate: s.win_rate,
      profit_factor: s.profit_factor, avg_trade: s.avg_trade,
      wins: s.wins, losses: s.losses, buy_hold_pct: s.buy_hold_pct,
    };
  }

  // ------------------------------------------------------------ labels
  // Friendly strategy name for the table and CSV.
  function strategyName(p) {
    if (!p) return '';
    const st = String(p.strategy || '').toLowerCase();
    const im = String(p.indicator_mode || '').toLowerCase();
    if (st === 'cpr' || im === 'cpr') return 'CPR';
    if (st === 'pivot' || im === 'pivot') return 'Pivot';
    if (st === 'mtf_rsi') return 'RSI';
    const stOn = !!(p.use_st1 || p.use_st2);
    const emaOn = !!(p.use_ema1 || p.use_ema2 || p.use_ema3);
    const rsiOn = !!(p.use_rsi_day || p.use_rsi_15);
    const n = (stOn ? 1 : 0) + (emaOn ? 1 : 0) + (rsiOn ? 1 : 0);
    if (n >= 3) return 'Mixed All';
    if (n === 2) return 'Mixed';
    if (emaOn) return 'EMA';
    if (rsiOn) return 'RSI';
    return 'SuperTrend';
  }

  function exitText(mode) {
    return mode === 'fast' ? 'Fast ST flip'
      : mode === 'slow' ? 'Slow ST flip'
      : mode === 'supertrend_trail' ? 'ST trail'
      : mode === 'atr_trail' ? 'ATR trail'
      : mode === 'candle_buffer' ? 'Candle buffer'
      : mode;
  }

  function summarize(p) {
    if (p.strategy === 'cpr' || p.strategy === 'pivot' || p.indicator_mode === 'cpr' || p.indicator_mode === 'pivot') {
      const isCpr = p.strategy === 'cpr' || p.indicator_mode === 'cpr';
      const parts = [p.timeframe, isCpr ? 'CPR' : 'Pivot', p.direction];
      const f = [];
      for (let i = 1; i <= 5; i++) {
        if (isCpr) {
          if (!p['cpr_use' + i]) continue;
          const w = Number(p['cpr_width' + i]);
          f.push('CPR ' + p['cpr_tf' + i] + (w > 0 ? ' width≤' + p['cpr_width' + i] + '%' : ' any width'));
        } else {
          if (!p['pivot_use' + i]) continue;
          const rule = p['pivot_rule' + i] === 'r1' ? 'R1/S1' : (p['pivot_rule' + i] === 'r2' ? 'R2/S2' : 'P');
          f.push('Pivot ' + p['pivot_tf' + i] + ' ' + rule);
        }
      }
      if (f.length) parts.push(f.join(' + '));
      if (p.use_sl) parts.push('SL ' + p.sl_points);
      if (p.use_target) parts.push('target ' + p.target_points);
      return parts.join(' · ');
    }
    if (p.strategy === 'mtf_rsi') {
      const parts = [p.timeframe, 'MTF RSI', p.direction];
      const f = [];
      for (let i = 1; i <= 5; i++) {
        if (!p['mtf_rsi_use' + i]) continue;
        f.push('RSI' + p['mtf_rsi_period' + i] + ' ' + p['mtf_rsi_tf' + i] +
          ' >' + p['mtf_rsi_long' + i] + '/<' + p['mtf_rsi_short' + i]);
      }
      if (f.length) parts.push(f.join(' + '));
      if (p.use_sl) parts.push('SL ' + p.sl_points);
      if (p.use_target) parts.push('target ' + p.target_points);
      return parts.join(' · ');
    }
    const parts = [p.timeframe, exitText(p.exit_mode), p.direction];
    let st = p.use_st1 ? ('ST ' + p.st1_mult + '/' + p.st1_period) : 'ST off';
    if (p.use_st2) st += ' + ST ' + p.st2_mult + '/' + p.st2_period;
    parts.push(st);
    if (p.use_ema1 || p.use_ema2 || p.use_ema3) {
      const e = [];
      if (p.use_ema1) e.push(p.ema1);
      if (p.use_ema2) e.push(p.ema2);
      if (p.use_ema3) e.push(p.ema3);
      parts.push('EMA ' + e.join('/'));
    } else {
      parts.push('EMA off');
    }
    if (p.use_rsi_day || p.use_rsi_15) {
      const bits = [];
      if (p.use_rsi_day) bits.push('1D >' + p.rsi_day_long + '/<' + p.rsi_day_short);
      if (p.use_rsi_15) bits.push('15m >' + p.rsi_15_long + '/<' + p.rsi_15_short);
      parts.push('RSI' + p.rsi_period + ' (' + bits.join(', ') + ')');
    } else {
      parts.push('RSI off');
    }
    if (p.exit_mode === 'candle_buffer') parts.push('buffer ' + p.sl_points);
    else if (p.use_sl) parts.push('SL ' + p.sl_points);
    if (p.use_target) parts.push('target ' + p.target_points);
    if (p.exit_mode === 'atr_trail') parts.push('ATR ' + p.atr_trail_period + '×' + p.atr_trail_mult);
    return parts.join(' · ');
  }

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

  // Short old → new note for a refined saved set.
  function refineNote(e) {
    const r = e && e.refine;
    if (!r) return '';
    const pair = (a, b, fmt) => {
      const show = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) ? '—' : fmt(v);
      return show(a) + ' → ' + show(b);
    };
    return 'SL ' + pair(r.oldSl, r.newSl, (v) => fmtPlain(v, 0)) +
      ' · Target ' + pair(r.oldTgt, r.newTgt, (v) => fmtPlain(v, 0)) + '\n' +
      'Losses ' + pair(r.oldLosses, r.newLosses, (v) => String(Math.round(Number(v) || 0))) +
      ' · Win ' + pair(r.oldWinRate, r.newWinRate, (v) => fmtPlain(v, 1) + '%');
  }

  // ------------------------------------------------------------ CSV
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function savedCsv() {
    if (!saved.length) return '';
    const headers = ['rank', 'summary', 'strategy', 'strategy_name', 'timeframe', 'start', 'end',
      'trades', 'win_rate_pct', 'profit_factor', 'return_pct', 'net_pnl',
      'cagr_pct', 'max_drawdown_pct', 'avg_trade', 'wins', 'losses', 'buy_hold_pct',
      'refined_from', 'old_sl', 'new_sl', 'old_target', 'new_target',
      'old_losses', 'new_losses', 'old_win_rate', 'new_win_rate', 'saved_at'];
    const seen = new Set(headers);
    const paramKeys = [];
    saved.forEach((e) => {
      Object.keys(e.params || {}).forEach((k) => {
        if (!seen.has(k)) { seen.add(k); paramKeys.push(k); }
      });
    });
    headers.push(...paramKeys);
    const rows = [headers.map(csvCell).join(',')];
    saved.forEach((e, i) => {
      const p = e.params || {};
      const s = e.stats || {};
      rows.push([
        i + 1, e.summary, p.strategy || 'supertrend', strategyName(p), p.timeframe || '', p.start || '', p.end || '',
        s.trades, s.win_rate, s.profit_factor, s.return_pct, s.net_pnl,
        s.cagr_pct, s.max_drawdown_pct, s.avg_trade, s.wins, s.losses, s.buy_hold_pct,
        e.refine ? (e.refine.parentSummary || '') : '',
        e.refine ? e.refine.oldSl : '', e.refine ? e.refine.newSl : '',
        e.refine ? e.refine.oldTgt : '', e.refine ? e.refine.newTgt : '',
        e.refine ? e.refine.oldLosses : '', e.refine ? e.refine.newLosses : '',
        e.refine ? e.refine.oldWinRate : '', e.refine ? e.refine.newWinRate : '',
        e.ts ? new Date(e.ts).toISOString() : '',
      ].concat(paramKeys.map((k) => p[k])).map(csvCell).join(','));
    });
    return rows.join('\r\n') + '\r\n';
  }

  function downloadSavedCsv() {
    const csv = savedCsv();
    if (!csv) return;
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nifty_mined_strategies_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ------------------------------------------------------------ render
  function setMineStatus(text) {
    const el = $('mineStatus');
    if (el) el.textContent = text || '';
  }

  function renderSaved(bestNow) {
    const tbody = $('mineTable') ? $('mineTable').querySelector('tbody') : null;
    if (!tbody) return;
    tbody.innerHTML = '';
    $('mineClearBtn').disabled = saved.length === 0;
    if ($('mineDownloadBtn')) $('mineDownloadBtn').disabled = saved.length === 0;
    if ($('mineSortWinRateBtn')) $('mineSortWinRateBtn').disabled = saved.length === 0;
    if ($('mineSortPnlBtn')) $('mineSortPnlBtn').disabled = saved.length === 0;
    if ($('mineSortPFBtn')) $('mineSortPFBtn').disabled = saved.length === 0;
    if ($('mineSortReturnBtn')) $('mineSortReturnBtn').disabled = saved.length === 0;
    if ($('mineClearFilterBtn')) $('mineClearFilterBtn').disabled = winRateThreshold === 0;
    const best = saved[0];
    const visible = saved.filter((e) => Number((e.stats && e.stats.win_rate) || 0) >= winRateThreshold);
    $('mineSummary').textContent = saved.length
      ? saved.length + ' saved set' + (saved.length > 1 ? 's' : '') +
        (winRateThreshold > 0 ? ' · showing ' + visible.length + ' with win ≥ ' + fmtPlain(winRateThreshold, 1) + '%' : '') +
        ' · best: ' + fmtNum(best.stats.return_pct, 1) + '% return · ' +
        best.stats.trades + ' trades · win ' + fmtPlain(best.stats.win_rate, 1) + '% · PF ' +
        fmtPlain(best.stats.profit_factor, 2) +
        (bestNow ? ' · new best found' : '')
      : 'No mined strategies yet. Press Mine strategies to search.';

    if (!saved.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 10; td.className = 'empty';
      td.textContent = 'Mined sets that pass the filter (min trades, profit factor ≥ ' + RF_MIN + ') appear here and stay saved in this browser.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    if (!visible.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 10; td.className = 'empty';
      td.textContent = 'No mined sets with win rate ≥ ' + fmtPlain(winRateThreshold, 1) + '%. Lower the threshold or clear the filter.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    const frag = document.createDocumentFragment();
    visible.forEach((e, idx) => {
      const tr = document.createElement('tr');
      [String(idx + 1), e.summary].forEach((val) => {
        const td = document.createElement('td');
        td.textContent = val;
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
      const cells = [
        strategyName(e.params),
        String(e.stats.trades),
        fmtPlain(e.stats.win_rate, 1) + '%',
        e.stats.profit_factor === null ? '—' : fmtPlain(e.stats.profit_factor, 2),
        fmtNum(e.stats.return_pct, 1) + '%',
        fmtMoney(e.stats.net_pnl),
      ];
      cells.forEach((val, ci) => {
        const td = document.createElement('td');
        td.textContent = val;
        if (ci === 1 || ci === 2 || ci === 3) td.className = 'num';
        if (ci === 4 || ci === 5) td.className = 'num ' + signCls(e.stats.return_pct);
        tr.appendChild(td);
      });
      const act = document.createElement('td');
      const useBtn = document.createElement('button');
      useBtn.type = 'button'; useBtn.className = 'btn ghost small-btn'; useBtn.textContent = 'Use';
      useBtn.title = 'Load these parameters into the form and run the backtest';
      useBtn.addEventListener('click', () => useSaved(e));
      const delBtn = document.createElement('button');
      delBtn.type = 'button'; delBtn.className = 'btn ghost small-btn'; delBtn.textContent = '×';
      delBtn.title = 'Remove this set';
      delBtn.addEventListener('click', () => {
        saved = saved.filter((x) => x.id !== e.id);
        persist(); renderSaved(false);
      });
      act.appendChild(useBtn); act.appendChild(delBtn);
      tr.appendChild(act);
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
  }

  function applySavedSort(key) {
    sortSavedInPlace(key);
    persist();
    renderSaved(false);
    return saved.slice();
  }

  // Sort the saved mined strategies by highest win rate (default order).
  function sortMinedByWinRate() { return applySavedSort('win_rate'); }
  const sortByWinRate = sortMinedByWinRate;
  const sortByHighestWinRate = sortMinedByWinRate;
  const sortSavedByWinRate = sortMinedByWinRate;

  // Sort the saved mined strategies by highest net P&L.
  function sortMinedByPnl() { return applySavedSort('pnl'); }
  const sortByPnl = sortMinedByPnl;
  const sortByHighestPnl = sortMinedByPnl;
  const sortSavedByPnl = sortMinedByPnl;
  const sortMinedByHighestPnl = sortMinedByPnl;
  const sortMinedStrategiesByPnl = sortMinedByPnl;

  // Sort the saved mined strategies by highest return %.
  function sortMinedByReturn() { return applySavedSort('return'); }
  const sortByReturn = sortMinedByReturn;
  const sortByHighestReturn = sortMinedByReturn;
  const sortSavedByReturn = sortMinedByReturn;
  const sortMinedByHighestReturn = sortMinedByReturn;
  const sortMinedStrategiesByReturn = sortMinedByReturn;

  // Sort the saved mined strategies by highest profit factor.
  function sortMinedByPF() { return applySavedSort('pf'); }
  const sortByPF = sortMinedByPF;
  const sortByHighestPF = sortMinedByPF;
  const sortSavedByPF = sortMinedByPF;
  const sortMinedByHighestPF = sortMinedByPF;
  const sortMinedStrategiesByPF = sortMinedByPF;

  function filterMinedByWinRate(threshold) {
    const n = Number(threshold);
    winRateThreshold = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
    if ($('mineMinWinRate')) $('mineMinWinRate').value = winRateThreshold;
    renderSaved(false);
    return saved.filter((e) => Number((e.stats && e.stats.win_rate) || 0) >= winRateThreshold).slice();
  }
  function clearWinRateFilter() {
    winRateThreshold = 0;
    if ($('mineMinWinRate')) $('mineMinWinRate').value = 0;
    renderSaved(false);
    return saved.slice();
  }

  function sortMinedStrategies(sortBy) {
    const key = String(sortBy || '').toLowerCase();
    if (key === 'win_rate' || key === 'winrate' || key === 'win' || key === 'highest_winrate' || key === 'highest_win_rate') {
      return sortMinedByWinRate();
    }
    if (key === 'pnl' || key === 'net_pnl' || key === 'p&l' || key === 'profit' || key === 'highest_pnl' || key === 'highest_net_pnl') {
      return sortMinedByPnl();
    }
    if (key === 'return' || key === 'return_pct' || key === 'return%' || key === 'highest_return' || key === 'highest_return_pct') {
      return sortMinedByReturn();
    }
    if (key === 'pf' || key === 'profit_factor' || key === 'profitfactor' || key === 'highest_pf' || key === 'highest_profit_factor') {
      return sortMinedByPF();
    }
    return saved.slice();
  }

  async function useSaved(e) {
    if (!window.NiftyApp || !window.NiftyApp.applyParams) return;
    window.NiftyApp.applyParams(e.params);
    setMineStatus('Loaded set #' + (saved.indexOf(e) + 1) + ' into the form. Running backtest…');
    try { await window.NiftyApp.run(); } catch (err) { setMineStatus('Backtest failed: ' + (err.message || err)); return; }
    setMineStatus('Running set #' + (saved.indexOf(e) + 1) + ': ' + e.summary);
  }

  // Collect every trade produced by running all saved mined strategies.
  async function collectTradesFromSaved(savedList, base) {
    const out = [];
    const list = Array.isArray(savedList) ? savedList : [];
    for (const e of list) {
      if (!e || !e.genome) continue;
      try {
        const g = canon(normalizeGenome(e.genome), currentMineMode);
        const r = await window.NiftyEngine.run(genomeToParams(g, base, currentMineMode));
        if (r && Array.isArray(r.trades)) out.push(...r.trades);
      } catch (err) { /* skip failed runs */ }
    }
    return out;
  }
  async function collectLosingTradesFromSaved(savedList, base) {
    const trades = await collectTradesFromSaved(savedList, base);
    return trades.filter((t) => Number(t.pnl_points) < 0);
  }
  function reducesLossesOrRaisesWinRate(candidate, baseline) {
    if (!candidate || !candidate.stats) return false;
    const baseLosses = baseline && baseline.stats ? Number(baseline.stats.losses) || 0 : 0;
    const baseWinRate = baseline && baseline.stats ? Number(baseline.stats.win_rate) || 0 : 0;
    const candLosses = Number(candidate.stats.losses) || 0;
    const candWinRate = Number(candidate.stats.win_rate) || 0;
    return (baseLosses > 0 && candLosses < baseLosses) || candWinRate > baseWinRate;
  }

  // ------------------------------------------------------------ mining
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function addToSaved(cand, base) {
    const id = sigOf(cand.genome) + '#' + currentMineMode + '@' + base.start + '..' + base.end;
    const entry = {
      id: id, ts: Date.now(), score: cand.score, ver: ENGINE_REV,
      params: cand.params, genome: cand.genome, summary: summarize(cand.params),
      stats: pickStats(cand.stats),
    };
    if (cand.refine) entry.refine = cand.refine;
    const idx = saved.findIndex((x) => x.id === id);
    if (idx >= 0) {
      if (cand.score <= saved[idx].score) return false;
      saved[idx] = entry;
    } else {
      saved.push(entry);
    }
    sortSavedInPlace(currentSort);
    persist();
    return true;
  }

  async function runMining() {
    if (mining) return;
    if (autoRefinePromise) { try { await autoRefinePromise; } catch (err) { /* ignore */ } }
    const app = window.NiftyApp;
    if (!app || !app.getParams) { setMineStatus('App is still loading. Try again in a second.'); return; }
    const base = app.getParams();
    currentMineMode = String(base.indicator_mode || 'mixed').toLowerCase();
    if (!base.start || !base.end) { setMineStatus('Set the From and To dates first.'); return; }
    if (base.start > base.end) { setMineStatus('From date must be on or before To date.'); return; }
    if (Number(base.capital) <= 0 || Number(base.qty) <= 0) { setMineStatus('Set a positive capital and lots first.'); return; }

    const minTradesEl = $('mineMinTrades');
    const minTrades = Math.max(1, Math.round(Number(minTradesEl && minTradesEl.value) || 15));

    mining = true; stopRequested = false;
    const mineBtn = $('mineBtn'), stopBtn = $('mineStopBtn');
    mineBtn.disabled = true; stopBtn.disabled = false;
    const t0 = Date.now();
    const seen = new Set();
    const parents = [];
    let best = null;
    let evals = 0;
    let errors = 0;

    // Seed local search with saved genomes from the same mode.
    const fixedMode = currentMineMode === 'cpr' || currentMineMode === 'pivot';
    for (const e of saved) {
      if (!e.genome || parents.length >= 8) continue;
      const st = e.genome.strategy;
      if (fixedMode && st !== currentMineMode) continue;
      if (!fixedMode && (st === 'cpr' || st === 'pivot')) continue;
      parents.push({ genome: normalizeGenome(e.genome), score: e.score, qualifies: true });
    }

    function note(cand) {
      if (cand.qualifies) {
        if (!best || cand.score > best.score) best = cand;
        addToSaved(cand, base);
      }
    }

    async function evaluate(genome, opts) {
      opts = opts || {};
      genome = canon(genome, currentMineMode);
      const sig = sigOf(genome);
      if (seen.has(sig)) return null;
      seen.add(sig);
      evals++;
      let res;
      try {
        res = await window.NiftyEngine.run(genomeToParams(genome, base, currentMineMode));
      } catch (err) {
        errors++;
        return null;
      }
      const s = res.stats;
      const q = qualifies(s, minTrades);
      const cand = {
        genome: genome, params: res.meta.params, stats: Object.assign({}, s),
        score: q ? scoreOf(s) : null, qualifies: q,
      };
      if (opts.save !== false) note(cand);
      return cand;
    }

    function progress() {
      const secs = ((Date.now() - t0) / 1000).toFixed(0);
      const bestTxt = best
        ? 'best ' + fmtNum(best.stats.return_pct, 1) + '% · ' + best.stats.trades + ' trades · PF ' + fmtPlain(best.stats.profit_factor, 2)
        : 'no profitable set yet';
      setMineStatus('Mining… ' + evals + '/' + (BUDGET + REFINE_BUDGET) + ' runs · ' + bestTxt + ' · ' + saved.length + ' saved · ' + secs + 's');
    }

    const top = [];
    const pushTop = (c) => {
      if (!c) return;
      top.push(c);
      top.sort((a, b) => rankOf(b) - rankOf(a));
      if (top.length > 8) top.length = 8;
    };

    // Phase 1: random search across the space (both strategies and all parameters).
    for (let i = 0; i < RANDOM_N && !stopRequested; i++) {
      const c = await evaluate(randomGenome());
      pushTop(c);
      if (i % 2 === 1) { progress(); await sleep(0); }
      if (Date.now() - t0 > TIME_LIMIT_MS) break;
    }

    // Phase 2: hill climb from the best candidates and from saved genomes.
    for (const p of parents) top.push(p);
    top.sort((a, b) => rankOf(b) - rankOf(a));
    if (top.length > 8) top.length = 8;

    while (evals < BUDGET && !stopRequested && top.length && Date.now() - t0 <= TIME_LIMIT_MS) {
      const pi = Math.floor(Math.random() * top.length);
      const parent = top[pi];
      const childGenome = mutate(parent.genome);
      const c = await evaluate(childGenome);
      if (c) {
        pushTop(c);
        if (c.qualifies && rankOf(c) > rankOf(parent)) top[pi] = c;
      }
      if (evals % 3 === 0) { progress(); await sleep(0); }
    }

    const bestBeforePhase3 = best;
    // Phase 3: failure-driven refinement. It has its own run budget and time
    // limit, so it still runs after Phase 2 uses the main budget. For each
    // saved strategy, collect that strategy's own losing trades, set its risk
    // parameters from those losses, then try mutations. A child is kept only
    // when it reduces losses or raises the win rate compared with its parent.
    const p3t0 = Date.now();
    const p3Start = evals;
    let refined = 0;
    const parentRunCache = new Map();
    async function runParent(genome) {
      const sig = sigOf(genome);
      if (parentRunCache.has(sig)) return parentRunCache.get(sig);
      let out = null;
      try {
        const r = await window.NiftyEngine.run(genomeToParams(genome, base, currentMineMode));
        if (r && Array.isArray(r.trades) && r.stats) out = { trades: r.trades, stats: r.stats, params: r.meta && r.meta.params };
      } catch (err) { errors++; }
      parentRunCache.set(sig, out);
      return out;
    }
    // Refine both saved (profitable) strategies and the best failed (non-qualifying)
    // candidates, so losing trades and failing strategies are both addressed.
    const failedCandidates = top.filter((c) => c && !c.qualifies && c.genome).map((c) => ({
      genome: c.genome,
      summary: (c.params ? summarize(c.params) : '') + ' (failed)',
      score: c.score,
    }));
    const parentsToRefine = saved.slice().concat(failedCandidates);
    // Track non-qualifying children found during Phase 3 so Phase 4 can mine
    // every parameter for failing strategies too, not only saved sets.
    const phase3Failed = [];
    const phase3FailedSeen = new Set();
    let parentIdx = 0;
    let turns = 0;
    const maxTurns = REFINE_BUDGET * 2; // guards against parents that fail to run
    while (evals - p3Start < REFINE_BUDGET && turns < maxTurns &&
           !stopRequested && Date.now() - p3t0 <= REFINE_TIME_LIMIT_MS) {
      turns++;
      const parentEntry = parentsToRefine.length ? parentsToRefine[parentIdx % parentsToRefine.length] : null;
      parentIdx++;
      const baseParent = parentEntry && parentEntry.genome
        ? normalizeGenome(parentEntry.genome) : randomGenome();
      let parentGenome = canon(baseParent, currentMineMode);
      const pr = await runParent(parentGenome);
      if (!pr) continue;
      // Use this strategy's own trades, not the trades of all saved sets.
      const risk = deriveRisk(pr);
      const baselineLosses = risk.baselineLosses;
      const baselineWinRate = risk.baselineWinRate;
      const derivedSl = risk.derivedSl;
      const derivedTgt = risk.derivedTgt;
      if (derivedSl !== null) parentGenome.sl = derivedSl;
      if (derivedTgt !== null) parentGenome.tgt = derivedTgt;
      parentGenome = canon(parentGenome, currentMineMode);
      for (let k = 0; k < 4 && evals - p3Start < REFINE_BUDGET && !stopRequested &&
           Date.now() - p3t0 <= REFINE_TIME_LIMIT_MS; k++) {
        let childGenome = mutate(parentGenome);
        // Keep the risk values derived from this strategy's own trades.
        if (derivedSl !== null) childGenome.sl = derivedSl;
        if (derivedTgt !== null) childGenome.tgt = derivedTgt;
        childGenome = canon(childGenome, currentMineMode);
        const c = await evaluate(childGenome, { save: false });
        if (c) {
          if (!c.qualifies && c.genome) {
            const fsig = sigOf(c.genome);
            if (!phase3FailedSeen.has(fsig) && phase3Failed.length < 20) {
              phase3FailedSeen.add(fsig);
              phase3Failed.push({ genome: c.genome, summary: (c.params ? summarize(c.params) : '') + ' (failed)', score: c.score });
            }
          }
          pushTop(c);
          const reducesLosses = baselineLosses > 0 && Number(c.stats.losses) < baselineLosses;
          const raisesWinRate = Number(c.stats.win_rate) > baselineWinRate;
          const keep = c.qualifies && (reducesLosses || raisesWinRate);
          if (keep) {
            refined++;
            c.refine = refineInfo(parentEntry && parentEntry.summary, pr, c.params, c.stats);
            if (!best || c.score > (best.score || 0)) best = c;
            parentGenome = c.genome;
            addToSaved(c, base);
          }
        }
        if (evals % 2 === 0) { progress(); await sleep(0); }
      }
      if (evals % 5 === 0) { progress(); await sleep(0); }
    }

    // Phase 4: mine every parameter. Coordinate descent over each parameter's
    // full domain for the best refined candidates, so no parameter is left
    // untried. A change is kept only when it reduces losses or raises win rate.
    // Seed coordinate descent from saved sets AND from failed (non-qualifying)
    // candidates, so every parameter is mined for failing strategies too.
    const descentSeedEntries = [];
    const descentSeedSeen = new Set();
    function addDescentSeed(e) {
      if (!e || !e.genome) return;
      const s = sigOf(e.genome);
      if (descentSeedSeen.has(s)) return;
      descentSeedSeen.add(s);
      descentSeedEntries.push(e);
    }
    for (const e of saved) addDescentSeed(e);
    for (const e of failedCandidates) addDescentSeed(e);
    for (const e of phase3Failed) addDescentSeed(e);
    const descentSeeds = descentSeedEntries.slice(0, 12);
    for (const seed of descentSeeds) {
      if (stopRequested) break;
      if (evals - p3Start >= REFINE_BUDGET && Date.now() - p3t0 > REFINE_TIME_LIMIT_MS) break;
      let curGenome = seed && seed.genome ? canon(normalizeGenome(seed.genome), currentMineMode) : null;
      if (!curGenome) continue;
      let curRun = null;
      try {
        const r = await window.NiftyEngine.run(genomeToParams(curGenome, base, currentMineMode));
        if (r && r.stats) curRun = { stats: r.stats, params: r.meta && r.meta.params };
      } catch (err) { errors++; }
      if (!curRun) continue;
      let curStats = curRun.stats;
      let curParams = curRun.params || genomeToParams(curGenome, base, currentMineMode);
      let improvedPass = true;
      let passes = 0;
      while (improvedPass && !stopRequested &&
             evals - p3Start < REFINE_BUDGET && Date.now() - p3t0 <= REFINE_TIME_LIMIT_MS && passes < 3) {
        improvedPass = false;
        passes++;
        const keys = activeKeys(curGenome);
        for (const k of keys) {
          if (stopRequested) break;
          if (evals - p3Start >= REFINE_BUDGET || Date.now() - p3t0 > REFINE_TIME_LIMIT_MS) break;
          const dom = domainFor(currentMineMode, k);
          if (!Array.isArray(dom) || dom.length <= 1) continue;
          for (const v of dom) {
            if (stopRequested) break;
            if (evals - p3Start >= REFINE_BUDGET || Date.now() - p3t0 > REFINE_TIME_LIMIT_MS) break;
            if (v === curGenome[k]) continue;
            const child = Object.assign({}, curGenome);
            child[k] = v;
            const cg = canon(child, currentMineMode);
            const c = await evaluate(cg, { save: false });
            if (!c) continue;
            const newLosses = Number(c.stats.losses) || 0;
            const newWr = Number(c.stats.win_rate) || 0;
            const baseLosses = Number(curStats.losses) || 0;
            const baseWr = Number(curStats.win_rate) || 0;
            const reducesLosses = baseLosses > 0 && newLosses < baseLosses;
            const raisesWinRate = newWr > baseWr;
            const higherScore = c.qualifies && (!curStats || (Number(c.score) || 0) > (Number(curGenome && curGenome._score) || 0));
            if (c.qualifies && (reducesLosses || raisesWinRate)) {
              refined++;
              c.refine = refineInfo(seed.summary, { stats: curStats, params: curParams }, c.params, c.stats);
              if (!best || (Number(c.score) || 0) > (Number(best.score) || 0)) best = c;
              curGenome = c.genome;
              curStats = c.stats;
              curParams = c.params;
              addToSaved(c, base);
              improvedPass = true;
              if (evals % 2 === 0) { progress(); await sleep(0); }
            }
          }
        }
        if (evals % 3 === 0) { progress(); await sleep(0); }
      }
    }

    // Verify the refined best strategy by re-running it and checking its trades.
    if (best && best.genome) {
      try {
        const vr = await window.NiftyEngine.run(genomeToParams(best.genome, base, currentMineMode));
        const vtrades = (vr && vr.trades) ? vr.trades : [];
        const vstats = vr ? vr.stats : null;
        const verified = !!vstats && vtrades.length === Number(vstats.trades || 0) &&
          vtrades.every((t) => Number.isFinite(t.pnl_points) && t.entry_price > 0 && t.exit_price > 0);
        const improves = bestBeforePhase3 ?
          (Number(vstats.losses) < Number((bestBeforePhase3.stats && bestBeforePhase3.stats.losses) || Infinity) ||
           Number(vstats.win_rate) > Number((bestBeforePhase3.stats && bestBeforePhase3.stats.win_rate) || 0)) : true;
        if (!verified || !improves) {
          best = bestBeforePhase3;
          setMineStatus('Refinement did not pass trade verification or did not improve; kept previous best.');
        }
      } catch (e) {
        best = bestBeforePhase3;
        errors++;
      }
    }

    progress();
    if (best) persist();
    renderSaved(!!(best && saved.length && saved[0] && saved[0].ts >= t0));
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const stopTxt = stopRequested ? ' (stopped)' : '';
    if (best) {
      setMineStatus('Done' + stopTxt + ' in ' + secs + 's · ' + evals + ' runs · best ' +
        fmtNum(best.stats.return_pct, 1) + '% return · ' + best.stats.trades + ' trades · win ' +
        fmtPlain(best.stats.win_rate, 1) + '% · PF ' + fmtPlain(best.stats.profit_factor, 2) +
        ' · ' + saved.length + ' saved · ' + refined + ' refined. Press Mine again to refine the best sets.');
    } else {
      setMineStatus('Done' + stopTxt + ' in ' + secs + 's · ' + evals + ' runs · no set passed the filter (' +
        minTrades + '+ trades, profit factor ≥ ' + RF_MIN + ')' + (errors ? ' · ' + errors + ' runs failed' : '') +
        '. Lower min trades or widen the date range.');
    }
    mining = false;
    mineBtn.disabled = false; stopBtn.disabled = true;
  }

  // ------------------------------------------------------------ auto refine on load
  let autoRefinePromise = null;

  function autoStateSig(base, dataEnd) {
    return [ENGINE_REV, String(base.start), String(base.end),
      String(base.indicator_mode || 'mixed').toLowerCase(), String(dataEnd || '')].join('|');
  }
  function loadAutoDone(sig) {
    try {
      const raw = localStorage.getItem(AUTO_STORE_KEY);
      const st = raw ? JSON.parse(raw) : null;
      if (st && st.sig === sig && Array.isArray(st.ids)) return new Set(st.ids);
    } catch (e) { /* ignore */ }
    return new Set();
  }
  function saveAutoDone(sig, ids) {
    try { localStorage.setItem(AUTO_STORE_KEY, JSON.stringify({ sig: sig, ids: Array.from(ids) })); } catch (e) { /* ignore */ }
  }

  // Check saved strategies on app load. Each saved set is checked and refined
  // at most once for the same engine, date range, mode and data version.
  async function doAutoRefine() {
    if (!window.NiftyEngine || typeof window.NiftyEngine.run !== 'function') return null;
    if (mining || autoRefineRunning) return null;
    const app = window.NiftyApp;
    if (!app || typeof app.getParams !== 'function') return null;
    const base = app.getParams();
    if (!base.start || !base.end || base.start > base.end) return null;
    if (!(Number(base.capital) > 0) || !(Number(base.qty) > 0)) return null;
    const mode = String(base.indicator_mode || 'mixed').toLowerCase();
    let dataEnd = '';
    try {
      if (window.NiftyAuth && typeof window.NiftyAuth.fetchMeta === 'function') {
        const meta = await window.NiftyAuth.fetchMeta();
        dataEnd = (meta && meta.data_end) || '';
      }
    } catch (e) { dataEnd = ''; }
    const sig = autoStateSig(base, dataEnd);
    const done = loadAutoDone(sig);
    const candidates = saved.filter((e) => e && e.genome && !done.has(e.id));
    if (!candidates.length) return { checked: 0, withLosses: 0, refined: 0 };
    currentMineMode = mode;
    autoRefineRunning = true;
    const t0 = Date.now();
    let checked = 0, withLosses = 0, refined = 0, childRuns = 0, errors = 0;
    const parentRunCache = new Map();
    setMineStatus('Checking saved strategies for losing trades… 0/' + candidates.length);
    try {
      for (const entry of candidates) {
        if (Date.now() - t0 > AUTO_TIME_LIMIT_MS) break;
        let parentGenome = canon(normalizeGenome(entry.genome), currentMineMode);
        const psig = sigOf(parentGenome);
        let pr;
        if (parentRunCache.has(psig)) pr = parentRunCache.get(psig);
        else {
          try {
            const r = await window.NiftyEngine.run(genomeToParams(parentGenome, base, currentMineMode));
            pr = (r && Array.isArray(r.trades) && r.stats)
              ? { trades: r.trades, stats: r.stats, params: r.meta && r.meta.params } : null;
          } catch (err) { pr = null; errors++; }
          parentRunCache.set(psig, pr);
        }
        checked++;
        if (pr) {
          const risk = deriveRisk(pr);
          if (risk.losses > 0) {
            withLosses++;
            if (risk.derivedSl !== null) parentGenome.sl = risk.derivedSl;
            if (risk.derivedTgt !== null) parentGenome.tgt = risk.derivedTgt;
            parentGenome = canon(parentGenome, currentMineMode);
            for (let k = 0; k < 4 && childRuns < AUTO_BUDGET && Date.now() - t0 <= AUTO_TIME_LIMIT_MS; k++) {
              let childGenome = mutate(parentGenome);
              if (risk.derivedSl !== null) childGenome.sl = risk.derivedSl;
              if (risk.derivedTgt !== null) childGenome.tgt = risk.derivedTgt;
              childGenome = canon(childGenome, currentMineMode);
              childRuns++;
              let r;
              try { r = await window.NiftyEngine.run(genomeToParams(childGenome, base, currentMineMode)); }
              catch (err) { errors++; continue; }
              const s = r && r.stats;
              if (!s) continue;
              const reducesLosses = risk.baselineLosses > 0 && Number(s.losses) < risk.baselineLosses;
              const raisesWinRate = Number(s.win_rate) > risk.baselineWinRate;
              if (qualifies(s, 1) && (reducesLosses || raisesWinRate)) {
                refined++;
                const params = (r.meta && r.meta.params) ? r.meta.params : genomeToParams(childGenome, base, currentMineMode);
                const cand = {
                  genome: childGenome, params: params, stats: Object.assign({}, s),
                  score: scoreOf(s), qualifies: true,
                  refine: refineInfo(entry.summary, pr, params, s),
                };
                addToSaved(cand, base);
                done.add(sigOf(childGenome) + '#' + currentMineMode + '@' + base.start + '..' + base.end);
                parentGenome = childGenome;
              }
            }
          }
        }
        done.add(entry.id);
        saveAutoDone(sig, done);
        if (checked % 2 === 0 || checked === candidates.length) {
          setMineStatus('Auto refinement: ' + checked + '/' + candidates.length + ' checked · ' +
            withLosses + ' with losses · ' + refined + ' improved');
          await sleep(0);
        }
        if (checked % 5 === 0) renderSaved(false);
      }
    } finally {
      autoRefineRunning = false;
    }
    if (checked) { sortSavedInPlace(currentSort); persist(); renderSaved(false); }
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    setMineStatus('Auto refinement done in ' + secs + 's · ' + checked + ' checked · ' +
      withLosses + ' with losses · ' + refined + ' improved' + (errors ? ' · ' + errors + ' failed' : ''));
    return { checked: checked, withLosses: withLosses, refined: refined, childRuns: childRuns, errors: errors };
  }

  function autoRefine() {
    if (autoRefinePromise) return autoRefinePromise;
    autoRefinePromise = doAutoRefine().catch(() => null).finally(() => { autoRefinePromise = null; });
    return autoRefinePromise;
  }

  // ------------------------------------------------------------ init
  async function init() {
    if (!$('mineBtn')) return;
    $('mineBtn').addEventListener('click', runMining);
    $('mineStopBtn').addEventListener('click', () => { stopRequested = true; setMineStatus('Stopping after the current run…'); });
    if ($('mineDownloadBtn')) $('mineDownloadBtn').addEventListener('click', downloadSavedCsv);
    if ($('mineSortWinRateBtn')) $('mineSortWinRateBtn').addEventListener('click', () => { sortMinedByWinRate(); setMineStatus('Sorted mined strategies by highest win rate.'); });
    if ($('mineSortPnlBtn')) $('mineSortPnlBtn').addEventListener('click', () => { sortMinedByPnl(); setMineStatus('Sorted mined strategies by highest net P&L.'); });
    if ($('mineSortPFBtn')) $('mineSortPFBtn').addEventListener('click', () => { sortMinedByPF(); setMineStatus('Sorted mined strategies by highest profit factor.'); });
    if ($('mineSortReturnBtn')) $('mineSortReturnBtn').addEventListener('click', () => { sortMinedByReturn(); setMineStatus('Sorted mined strategies by highest return.'); });
    if ($('mineFilterWinRateBtn')) $('mineFilterWinRateBtn').addEventListener('click', () => {
      const v = $('mineMinWinRate') ? $('mineMinWinRate').value : 0;
      const out = filterMinedByWinRate(v);
      setMineStatus('Showing ' + out.length + ' of ' + saved.length + ' mined sets with win rate ≥ ' + fmtPlain(winRateThreshold, 1) + '%.');
    });
    if ($('mineClearFilterBtn')) $('mineClearFilterBtn').addEventListener('click', () => {
      clearWinRateFilter();
      setMineStatus('Cleared win-rate filter.');
    });
    $('mineClearBtn').addEventListener('click', () => {
      if (!saved.length) return;
      if (typeof window.confirm === 'function' && !window.confirm('Remove all ' + saved.length + ' saved mined strategies?')) return;
      saved = []; persist(); renderSaved(false);
    });
    await loadSaved();
    await refreshSaved();
    renderSaved(false);
  }

  // Reload saved strategies when the user signs in.
  window.addEventListener('nifty:authed', async function () {
    await loadSaved();
    await refreshSaved();
    renderSaved(false);
  });

  // Exposed for tests and for the console.
  window.NiftyMiner = {
    run: runMining,
    autoRefine: autoRefine,
    loadSaved: loadSaved,
    refreshSaved: refreshSaved,
    getSaved: () => saved.slice(),
    bestByWinRate: bestByWinRate,
    clear: () => { saved = []; persist(); renderSaved(false); },
    downloadCsv: downloadSavedCsv,
    sortByWinRate: sortByWinRate,
    sortMinedByWinRate: sortMinedByWinRate,
    sortMinedStrategiesByWinRate: sortMinedByWinRate,
    sortMinedByHighestWinRate: sortMinedByWinRate,
    sortSavedByWinRate: sortMinedByWinRate,
    sortByHighestWinRate: sortMinedByWinRate,
    sortByPnl: sortByPnl,
    sortMinedByPnl: sortMinedByPnl,
    sortMinedStrategiesByPnl: sortMinedByPnl,
    sortMinedByHighestPnl: sortMinedByPnl,
    sortSavedByPnl: sortMinedByPnl,
    sortByHighestPnl: sortMinedByPnl,
    sortByPF: sortByPF,
    sortMinedByPF: sortMinedByPF,
    sortMinedStrategiesByPF: sortMinedByPF,
    sortMinedByHighestPF: sortMinedByPF,
    sortSavedByPF: sortMinedByPF,
    sortByHighestPF: sortByHighestPF,
    sortByReturn: sortByReturn,
    sortMinedByReturn: sortMinedByReturn,
    sortMinedStrategiesByReturn: sortMinedByReturn,
    sortMinedByHighestReturn: sortMinedByReturn,
    sortSavedByReturn: sortMinedByReturn,
    sortByHighestReturn: sortMinedByReturn,
    sortMinedStrategies: sortMinedStrategies,
    filterMinedByWinRate: filterMinedByWinRate,
    clearWinRateFilter: clearWinRateFilter,
    _internals: {
      genomeToParams: genomeToParams, summarize: summarize, scoreOf: scoreOf, qualifies: qualifies,
      randomGenome: randomGenome, randomGenomeFor: randomGenomeFor, mutate: mutate, sigOf: sigOf,
      canon: canon, defaultGenome: defaultGenome, normalizeGenome: normalizeGenome, savedCsv: savedCsv,
      strategyName: strategyName, ENGINE_REV: ENGINE_REV,
      collectTradesFromSaved: collectTradesFromSaved,
      collectLosingTradesFromSaved: collectLosingTradesFromSaved,
      reducesLossesOrRaisesWinRate: reducesLossesOrRaisesWinRate,
      setCurrentMineMode: function (m) { currentMineMode = String(m || 'mixed').toLowerCase(); },
    },
  };

  // Expose the same sort helpers through the app API.
  if (window.NiftyApp) {
    window.NiftyApp.sortByWinRate = sortByWinRate;
    window.NiftyApp.sortMinedByWinRate = sortMinedByWinRate;
    window.NiftyApp.sortMinedStrategiesByWinRate = sortMinedByWinRate;
    window.NiftyApp.sortMinedByHighestWinRate = sortByWinRate;
    window.NiftyApp.sortSavedByWinRate = sortMinedByWinRate;
    window.NiftyApp.sortByHighestWinRate = sortMinedByWinRate;
    window.NiftyApp.sortByPnl = sortByPnl;
    window.NiftyApp.sortMinedByPnl = sortMinedByPnl;
    window.NiftyApp.sortMinedStrategiesByPnl = sortMinedByPnl;
    window.NiftyApp.sortMinedByHighestPnl = sortByPnl;
    window.NiftyApp.sortSavedByPnl = sortMinedByPnl;
    window.NiftyApp.sortByHighestPnl = sortMinedByPnl;
    window.NiftyApp.sortByPF = sortByPF;
    window.NiftyApp.sortMinedByPF = sortMinedByPF;
    window.NiftyApp.sortMinedStrategiesByPF = sortMinedByPF;
    window.NiftyApp.sortMinedByHighestPF = sortMinedByPF;
    window.NiftyApp.sortSavedByPF = sortMinedByPF;
    window.NiftyApp.sortByHighestPF = sortMinedByPF;
    window.NiftyApp.sortByReturn = sortByReturn;
    window.NiftyApp.sortMinedByReturn = sortMinedByReturn;
    window.NiftyApp.sortMinedStrategiesByReturn = sortMinedByReturn;
    window.NiftyApp.sortMinedByHighestReturn = sortMinedByReturn;
    window.NiftyApp.sortSavedByReturn = sortMinedByReturn;
    window.NiftyApp.sortByHighestReturn = sortMinedByReturn;
    window.NiftyApp.sortMinedStrategies = sortMinedStrategies;
    window.NiftyApp.filterMinedByWinRate = filterMinedByWinRate;
    window.NiftyApp.clearWinRateFilter = clearWinRateFilter;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
