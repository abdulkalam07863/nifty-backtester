/* Strategy miner: searches parameter sets with the browser engine, keeps the best
 * sets in localStorage, and refines them each time the user presses Mine. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'niftyMiner.v1';
  const MAX_SAVED = 20;
  const BUDGET = 300;          // engine runs per press
  const RANDOM_N = 100;        // pure random runs before local search starts
  const TIME_LIMIT_MS = 90000; // hard stop for one press
  const RF_MIN = 1.1;          // minimum profit factor to save a set

  // ------------------------------------------------------------ search space
  const TF = ['5m', '15m', '30m', '60m', '1D'];
  const DIR = ['both', 'long', 'short'];
  const EXITS = ['fast', 'slow', 'supertrend_trail', 'atr_trail', 'candle_buffer'];
  const ST1_MULT = [2.0, 3.0, 3.5, 4.1, 5.0, 6.0, 7.5];
  const ST1_PERIOD = [7, 10, 14, 20, 28];
  const ST2_ON = [true, false];
  const ST2_MULT = [3.0, 4.5, 5.6, 7.0, 8.5];
  const ST2_PERIOD = [10, 14, 20];
  const EMA_PROFILES = [[9, 21, 50], [20, 50, 100], [5, 13, 26], [13, 34, 89], [10, 20, 50], [50, 100, 200]];
  const EMA_MODES = ['all', 'e1', 'e2', 'e3', 'none'];
  const RSI_MODES = ['off', 'day', 'both'];
  const RSI_LEVELS = [[50, 50], [55, 45], [60, 40], [62, 38], [65, 35]];
  const RSI_PERIOD = [7, 14, 21];
  const SL = [0, 20, 30, 50, 75, 100];       // 0 = off
  const TGT = [0, 30, 50, 75, 100, 150, 200]; // 0 = off
  const ATR_MULT = [1.5, 2.0, 2.5, 3.0, 4.0];
  const ATR_PERIOD = [10, 14, 21];

  const GENOME_KEYS = ['tf', 'dir', 'exit', 'st1m', 'st1p', 'st2on', 'st2m', 'st2p',
    'emaProfile', 'emaMode', 'rsiMode', 'rsiLevel', 'rsiP', 'sl', 'tgt', 'atrM', 'atrP'];
  const GENOME_DOMAINS = {
    tf: TF, dir: DIR, exit: EXITS, st1m: ST1_MULT, st1p: ST1_PERIOD, st2on: ST2_ON,
    st2m: ST2_MULT, st2p: ST2_PERIOD, emaProfile: EMA_PROFILES, emaMode: EMA_MODES,
    rsiMode: RSI_MODES, rsiLevel: RSI_LEVELS, rsiP: RSI_PERIOD, sl: SL, tgt: TGT,
    atrM: ATR_MULT, atrP: ATR_PERIOD,
  };

  let saved = loadSaved();
  let mining = false;
  let stopRequested = false;

  // ------------------------------------------------------------ storage
  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch (e) { /* storage full or blocked */ }
  }

  // ------------------------------------------------------------ genome helpers
  function pick(arr, rnd) { return arr[Math.floor(rnd() * arr.length)]; }
  function rnd01() { return Math.random(); }

  function randomGenome() {
    const g = {};
    for (const k of GENOME_KEYS) g[k] = pick(GENOME_DOMAINS[k], rnd01);
    return g;
  }

  function mutate(g) {
    const out = Object.assign({}, g);
    const n = Math.random() < 0.75 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const k = GENOME_KEYS[Math.floor(Math.random() * GENOME_KEYS.length)];
      const dom = GENOME_DOMAINS[k];
      let v = pick(dom, rnd01);
      if (dom.length > 1 && v === out[k]) v = dom[(dom.indexOf(v) + 1) % dom.length];
      out[k] = v;
    }
    return out;
  }

  // Copy of a genome with every gene that does not affect the result set to a fixed value.
  // Two genomes that produce the same run get the same signature and are not saved twice.
  function canon(g) {
    const o = Object.assign({}, g);
    if (!o.st2on) { o.st2m = 0; o.st2p = 0; }
    if (o.exit !== 'atr_trail') { o.atrM = 0; o.atrP = 0; }
    if (o.exit === 'candle_buffer' && !(o.sl > 0)) o.sl = 25;
    if (o.rsiMode === 'off') { o.rsiLevel = [0, 0]; o.rsiP = 0; }
    const ep = o.emaProfile;
    if (o.emaMode === 'none') o.emaProfile = [0, 0, 0];
    else if (o.emaMode === 'e1') o.emaProfile = [ep[0], 0, 0];
    else if (o.emaMode === 'e2') o.emaProfile = [0, ep[1], 0];
    else if (o.emaMode === 'e3') o.emaProfile = [0, 0, ep[2]];
    return o;
  }

  function sigOf(g) {
    const c = canon(g);
    return GENOME_KEYS.map((k) => String(c[k])).join('|');
  }

  function genomeToParams(g, base) {
    const p = Object.assign({}, base);
    p.strategy = 'supertrend';
    p.timeframe = g.tf;
    p.direction = g.dir;
    p.exit_mode = g.exit;

    p.use_st1 = true;
    p.st1_mult = g.st1m;
    p.st1_period = g.st1p;
    p.use_st2 = g.st2on;
    p.st2_mult = g.st2m > 0 ? g.st2m : 5.6;
    p.st2_period = g.st2p > 0 ? g.st2p : 10;

    const ep = g.emaProfile;
    p.ema1 = Math.max(1, ep[0]); p.ema2 = Math.max(1, ep[1]); p.ema3 = Math.max(1, ep[2]);
    p.use_ema1 = g.emaMode === 'all' || g.emaMode === 'e1';
    p.use_ema2 = g.emaMode === 'all' || g.emaMode === 'e2';
    p.use_ema3 = g.emaMode === 'all' || g.emaMode === 'e3';

    const rl = g.rsiLevel;
    p.rsi_period = g.rsiP > 0 ? g.rsiP : 14;
    p.use_rsi_day = g.rsiMode !== 'off';
    p.use_rsi_15 = g.rsiMode === 'both';
    p.rsi_day_long = rl[0]; p.rsi_day_short = rl[1];
    p.rsi_15_long = rl[0]; p.rsi_15_short = rl[1];

    const isCandle = g.exit === 'candle_buffer';
    p.use_sl = g.sl > 0;
    p.sl_points = g.sl > 0 ? g.sl : (isCandle ? 25 : (Number(base.sl_points) > 0 ? Number(base.sl_points) : 50));
    p.use_target = g.tgt > 0;
    p.target_points = g.tgt > 0 ? g.tgt : (Number(base.target_points) > 0 ? Number(base.target_points) : 100);
    p.atr_trail_period = g.atrP > 0 ? g.atrP : 14;
    p.atr_trail_mult = g.atrM > 0 ? g.atrM : 2.0;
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
  function exitText(mode) {
    return mode === 'fast' ? 'Fast ST flip'
      : mode === 'slow' ? 'Slow ST flip'
      : mode === 'supertrend_trail' ? 'ST trail'
      : mode === 'atr_trail' ? 'ATR trail'
      : mode === 'candle_buffer' ? 'Candle buffer'
      : mode;
  }

  function summarize(p) {
    const parts = [p.timeframe, exitText(p.exit_mode), p.direction];
    let st = 'ST ' + p.st1_mult + '/' + p.st1_period;
    if (p.use_st2) st += ' + ' + p.st2_mult + '/' + p.st2_period;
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
      const f = [];
      if (p.use_rsi_day) f.push('1D');
      if (p.use_rsi_15) f.push('15m');
      parts.push('RSI' + p.rsi_period + ' ' + p.rsi_day_long + '/' + p.rsi_day_short + ' (' + f.join('+') + ')');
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
    const best = saved[0];
    $('mineSummary').textContent = saved.length
      ? saved.length + ' saved set' + (saved.length > 1 ? 's' : '') +
        ' · best: ' + fmtNum(best.stats.return_pct, 1) + '% return · ' +
        best.stats.trades + ' trades · win ' + fmtPlain(best.stats.win_rate, 1) + '% · PF ' +
        fmtPlain(best.stats.profit_factor, 2) +
        (bestNow ? ' · new best found' : '')
      : 'No mined strategies yet. Press Mine strategies to search.';

    if (!saved.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 8; td.className = 'empty';
      td.textContent = 'Mined sets that pass the filter (min trades, profit factor ≥ ' + RF_MIN + ') appear here and stay saved in this browser.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    const frag = document.createDocumentFragment();
    saved.forEach((e, idx) => {
      const tr = document.createElement('tr');
      const cells = [
        String(idx + 1),
        e.summary,
        String(e.stats.trades),
        fmtPlain(e.stats.win_rate, 1) + '%',
        e.stats.profit_factor === null ? '—' : fmtPlain(e.stats.profit_factor, 2),
        fmtNum(e.stats.return_pct, 1) + '%',
        fmtMoney(e.stats.net_pnl),
      ];
      cells.forEach((val, ci) => {
        const td = document.createElement('td');
        td.textContent = val;
        if (ci === 2 || ci === 3 || ci === 4) td.className = 'num';
        if (ci === 5 || ci === 6) td.className = 'num ' + signCls(e.stats.return_pct);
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

  async function useSaved(e) {
    if (!window.NiftyApp || !window.NiftyApp.applyParams) return;
    window.NiftyApp.applyParams(e.params);
    setMineStatus('Loaded set #' + (saved.indexOf(e) + 1) + ' into the form. Running backtest…');
    try { await window.NiftyApp.run(); } catch (err) { setMineStatus('Backtest failed: ' + (err.message || err)); return; }
    setMineStatus('Running set #' + (saved.indexOf(e) + 1) + ': ' + e.summary);
  }

  // ------------------------------------------------------------ mining
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function addToSaved(cand, base) {
    const id = sigOf(cand.genome) + '@' + base.start + '..' + base.end;
    const entry = {
      id: id, ts: Date.now(), score: cand.score,
      params: cand.params, genome: cand.genome, summary: summarize(cand.params),
      stats: pickStats(cand.stats),
    };
    const idx = saved.findIndex((x) => x.id === id);
    if (idx >= 0) {
      if (cand.score <= saved[idx].score) return false;
      saved[idx] = entry;
    } else {
      saved.push(entry);
    }
    saved.sort((a, b) => b.score - a.score);
    if (saved.length > MAX_SAVED) saved.length = MAX_SAVED;
    persist();
    return true;
  }

  async function runMining() {
    if (mining) return;
    const app = window.NiftyApp;
    if (!app || !app.getParams) { setMineStatus('App is still loading. Try again in a second.'); return; }
    const base = app.getParams();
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

    // Seed local search with the genomes already saved (unless nothing is saved).
    for (const e of saved) {
      if (e.genome && parents.length < 5) parents.push({ genome: e.genome, score: e.score, qualifies: true });
    }

    function note(cand) {
      if (cand.qualifies) {
        if (!best || cand.score > best.score) best = cand;
        addToSaved(cand, base);
      }
    }

    async function evaluate(genome) {
      genome = canon(genome);
      const sig = sigOf(genome);
      if (seen.has(sig)) return null;
      seen.add(sig);
      evals++;
      let res;
      try {
        res = await window.NiftyEngine.run(genomeToParams(genome, base));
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
      note(cand);
      return cand;
    }

    function progress() {
      const secs = ((Date.now() - t0) / 1000).toFixed(0);
      const bestTxt = best
        ? 'best ' + fmtNum(best.stats.return_pct, 1) + '% · ' + best.stats.trades + ' trades · PF ' + fmtPlain(best.stats.profit_factor, 2)
        : 'no profitable set yet';
      setMineStatus('Mining… ' + evals + '/' + BUDGET + ' runs · ' + bestTxt + ' · ' + saved.length + ' saved · ' + secs + 's');
    }

    const top = [];
    const pushTop = (c) => {
      if (!c) return;
      top.push(c);
      top.sort((a, b) => rankOf(b) - rankOf(a));
      if (top.length > 8) top.length = 8;
    };

    // Phase 1: random search across the space.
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

    progress();
    if (best) persist();
    renderSaved(!!best && best.score === saved[0].score && saved[0].ts >= t0);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const stopTxt = stopRequested ? ' (stopped)' : '';
    if (best) {
      setMineStatus('Done' + stopTxt + ' in ' + secs + 's · ' + evals + ' runs · best ' +
        fmtNum(best.stats.return_pct, 1) + '% return · ' + best.stats.trades + ' trades · win ' +
        fmtPlain(best.stats.win_rate, 1) + '% · PF ' + fmtPlain(best.stats.profit_factor, 2) +
        ' · ' + saved.length + ' saved. Press Mine again to refine the best sets.');
    } else {
      setMineStatus('Done' + stopTxt + ' in ' + secs + 's · ' + evals + ' runs · no set passed the filter (' +
        minTrades + '+ trades, profit factor ≥ ' + RF_MIN + ')' + (errors ? ' · ' + errors + ' runs failed' : '') +
        '. Lower min trades or widen the date range.');
    }
    mining = false;
    mineBtn.disabled = false; stopBtn.disabled = true;
  }

  // ------------------------------------------------------------ init
  function init() {
    if (!$('mineBtn')) return;
    $('mineBtn').addEventListener('click', runMining);
    $('mineStopBtn').addEventListener('click', () => { stopRequested = true; setMineStatus('Stopping after the current run…'); });
    $('mineClearBtn').addEventListener('click', () => {
      if (!saved.length) return;
      if (typeof window.confirm === 'function' && !window.confirm('Remove all ' + saved.length + ' saved mined strategies?')) return;
      saved = []; persist(); renderSaved(false);
    });
    renderSaved(false);
  }

  // Exposed for tests and for the console.
  window.NiftyMiner = {
    run: runMining,
    getSaved: () => saved.slice(),
    clear: () => { saved = []; persist(); renderSaved(false); },
    _internals: { genomeToParams: genomeToParams, summarize: summarize, scoreOf: scoreOf, qualifies: qualifies, randomGenome: randomGenome, mutate: mutate, sigOf: sigOf },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
