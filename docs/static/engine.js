/* NIFTY 50 browser backtest engine (GitHub Pages static version).
 * Mirrors backtester.py: same resampled bars are prebuilt in data/nifty_*.bin.
 * Record layout (little-endian, 24 bytes): int32 epoch, int32 close_epoch,
 * int32 open_p, high_p, low_p, close_p (prices * 100).
 */
(function (global) {
  'use strict';

  const TIMEFRAMES = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D'];
  const MAX_CHART_BARS = 12000;
  const MAX_EQUITY_POINTS = 2500;
  const REC = 24;

  const DEFAULTS = {
    timeframe: '15m', start: '2025-07-01', end: '2026-12-18',
    strategy: 'supertrend', direction: 'both', exit_mode: 'fast',
    st1_mult: 4.1, st1_period: 10, st2_mult: 5.6, st2_period: 10,
    ema1: 20, ema2: 50, ema3: 100, rsi_period: 14,
    rsi_day_long: 50.0, rsi_day_short: 50.0, rsi_15_long: 50.0, rsi_15_short: 50.0,
    use_st1: true, use_st2: true, use_ema: true, use_rsi_day: true, use_rsi_15: true,
    capital: 100000.0, qty: 1.0, slippage: 0.0,
    use_sl: false, sl_points: 50.0,
    use_target: false, target_points: 100.0,
    atr_trail_period: 14, atr_trail_mult: 2.0,
  };

  const tfCache = new Map();
  const fetchPromiseCache = new Map();
  const stCache = new Map();
  const emaCache = new Map();
  const rsiAvailCache = new Map();
  const rsiMapCache = new Map();

  function round2(x) {
    return Math.round((x + Number.EPSILON) * 100) / 100;
  }
  function roundN(x, d) {
    const f = Math.pow(10, d);
    return Math.round((x + Number.EPSILON) * f) / f;
  }
  function pad2(x) { return x < 10 ? '0' + x : '' + x; }

  // Days since 1970-01-01 -> YYYYMMDD (UTC, matching the wall-clock epochs in the binary files).
  function dateIntFromEpoch(epoch) {
    const z = Math.floor(epoch / 86400) + 719468;
    const era = Math.floor(z / 146097);
    const doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const y = yoe + era * 400;
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const m = mp + (mp < 10 ? 3 : -9);
    const year = y + (m <= 2 ? 1 : 0);
    return year * 10000 + m * 100 + d;
  }

  function niftyLotSize(epoch) {
    const di = dateIntFromEpoch(epoch);
    if (di < 20050401) return 200;
    if (di < 20070223) return 100;
    if (di < 20141031) return 50;
    if (di < 20150828) return 25;
    if (di < 20210430) return 75;
    if (di < 20240426) return 50;
    if (di < 20241120) return 25;
    if (di < 20260101) return 75;
    return 65;
  }

  function parseBars(buffer) {
    if (buffer.byteLength % REC !== 0) throw new Error('Data file is corrupt (bad size).');
    const dv = new DataView(buffer);
    const n = buffer.byteLength / REC;
    const epoch = new Int32Array(n);
    const closeEpoch = new Int32Array(n);
    const dates = new Int32Array(n);
    const open = new Float64Array(n);
    const high = new Float64Array(n);
    const low = new Float64Array(n);
    const close = new Float64Array(n);
    let off = 0;
    for (let i = 0; i < n; i++, off += REC) {
      const e = dv.getInt32(off, true);
      epoch[i] = e;
      closeEpoch[i] = dv.getInt32(off + 4, true);
      open[i] = dv.getInt32(off + 8, true) / 100;
      high[i] = dv.getInt32(off + 12, true) / 100;
      low[i] = dv.getInt32(off + 16, true) / 100;
      close[i] = dv.getInt32(off + 20, true) / 100;
      dates[i] = dateIntFromEpoch(e);
    }
    return { n, epoch, closeEpoch, dates, open, high, low, close };
  }

  function baseUrl() {
    if (global.NIFTY_BASE_URL) return global.NIFTY_BASE_URL;
    if (typeof document !== 'undefined') return document.baseURI;
    return '';
  }

  async function loadTimeframe(tf) {
    if (tfCache.has(tf)) return tfCache.get(tf);
    if (!fetchPromiseCache.has(tf)) {
      const pr = (async () => {
        let buf;
        if (typeof global.NIFTY_DATA_LOADER === 'function') {
          buf = await global.NIFTY_DATA_LOADER(tf);
        } else {
          const url = new URL('data/nifty_' + tf + '.bin', baseUrl()).href;
          const res = await fetch(url);
          if (!res.ok) throw new Error('Could not load ' + tf + ' data (HTTP ' + res.status + ').');
          buf = await res.arrayBuffer();
        }
        const bars = parseBars(buf);
        tfCache.set(tf, bars);
        return bars;
      })();
      fetchPromiseCache.set(tf, pr);
    }
    return fetchPromiseCache.get(tf);
  }

  // ------------------------------------------------------------ indicators
  function emaValues(values, span) {
    const n = values.length;
    const out = new Float64Array(n).fill(NaN);
    if (span <= 1) {
      for (let i = 0; i < n; i++) out[i] = values[i];
      return out;
    }
    const alpha = 2 / (span + 1);
    let y = values[0];
    for (let i = 1; i < n; i++) {
      y = (1 - alpha) * y + alpha * values[i];
      if (i >= span - 1) out[i] = y;
    }
    return out;
  }

  function wilderRSI(close, period) {
    const n = close.length;
    const out = new Float64Array(n).fill(NaN);
    const alpha = 1 / period;
    let avgGain = 0, avgLoss = 0, started = false;
    for (let i = 1; i < n; i++) {
      const d = close[i] - close[i - 1];
      const g = d > 0 ? d : 0;
      const l = d < 0 ? -d : 0;
      if (!started) {
        avgGain = g; avgLoss = l; started = true;
      } else {
        avgGain = (1 - alpha) * avgGain + alpha * g;
        avgLoss = (1 - alpha) * avgLoss + alpha * l;
      }
      if (i >= period) {
        let rsi;
        if (avgGain === 0 && avgLoss === 0) rsi = 50;
        else if (avgLoss === 0) rsi = 100;
        else rsi = 100 - 100 / (1 + avgGain / avgLoss);
        out[i] = rsi;
      }
    }
    return out;
  }

  function atrWilder(high, low, close, period) {
    const n = close.length;
    const out = new Float64Array(n).fill(NaN);
    const alpha = 1 / period;
    let avg = 0;
    for (let i = 0; i < n; i++) {
      let tr;
      if (i === 0) tr = high[0] - low[0];
      else {
        tr = Math.max(
          high[i] - low[i],
          Math.abs(high[i] - close[i - 1]),
          Math.abs(low[i] - close[i - 1])
        );
      }
      if (i === 0) avg = tr;
      else avg = (1 - alpha) * avg + alpha * tr;
      if (i >= period - 1) out[i] = avg;
    }
    return out;
  }

  function supertrendCore(high, low, close, period, mult) {
    const n = close.length;
    const atr = atrWilder(high, low, close, period);
    const trend = new Int8Array(n);
    const line = new Float64Array(n).fill(NaN);
    let started = false;
    let fu = 0, fl = 0;
    for (let i = 0; i < n; i++) {
      const a = atr[i];
      if (!Number.isFinite(a)) continue;
      const hl2 = (high[i] + low[i]) / 2;
      const upper = hl2 + mult * a;
      const lower = hl2 - mult * a;
      if (!started) {
        fu = upper; fl = lower; trend[i] = 1; line[i] = fl; started = true;
        continue;
      }
      const pc = close[i - 1];
      if (upper < fu || pc > fu) fu = upper;
      if (lower > fl || pc < fl) fl = lower;
      let t;
      if (trend[i - 1] === 1) t = close[i] >= fl ? 1 : -1;
      else t = close[i] <= fu ? -1 : 1;
      trend[i] = t;
      line[i] = t === 1 ? fl : fu;
    }
    return { trend, line };
  }

  function getSupertrend(tf, bars, period, mult) {
    const key = tf + '|' + period + '|' + mult.toFixed(6);
    let v = stCache.get(key);
    if (!v) {
      v = supertrendCore(bars.high, bars.low, bars.close, period, mult);
      stCache.set(key, v);
    }
    return v;
  }

  function getEma(tf, bars, period) {
    const key = tf + '|' + period;
    let v = emaCache.get(key);
    if (!v) {
      v = emaValues(bars.close, period);
      emaCache.set(key, v);
    }
    return v;
  }

  function getRsiAvailability(tf, bars, period) {
    const key = tf + '|' + period;
    let v = rsiAvailCache.get(key);
    if (!v) {
      const rsi = wilderRSI(bars.close, period);
      const avail = [];
      const vals = [];
      for (let i = 0; i < bars.n; i++) {
        if (Number.isFinite(rsi[i])) {
          avail.push(bars.closeEpoch[i]);
          vals.push(rsi[i]);
        }
      }
      v = { avail: Float64Array.from(avail), vals: Float64Array.from(vals) };
      rsiAvailCache.set(key, v);
    }
    return v;
  }

  function mapRsi(base, tf, tfBars, period) {
    const key = base.n + '|' + tf + '|' + period;
    let cached = rsiMapCache.get(key);
    if (cached) return cached;
    const av = getRsiAvailability(tf, tfBars, period);
    const out = new Float64Array(base.n).fill(NaN);
    let j = -1;
    for (let i = 0; i < base.n; i++) {
      const sig = base.closeEpoch[i];
      while (j + 1 < av.avail.length && av.avail[j + 1] <= sig) j++;
      if (j >= 0) out[i] = av.vals[j];
    }
    rsiMapCache.set(key, out);
    return out;
  }

  // ------------------------------------------------------------ validation
  function validateParams(raw) {
    const p = Object.assign({}, DEFAULTS, raw || {});
    const asBool = (v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));
    const asNum = (v, name, lo, hi) => {
      const x = Number(v);
      if (!Number.isFinite(x)) throw new Error(name + ' must be a number');
      if (lo !== undefined && x < lo) throw new Error(name + ' must be at least ' + lo);
      if (hi !== undefined && x > hi) throw new Error(name + ' must be at most ' + hi);
      return x;
    };
    const asInt = (v, name, lo, hi) => {
      const x = asNum(v, name, lo, hi);
      if (Math.abs(x - Math.round(x)) > 1e-9) throw new Error(name + ' must be a whole number');
      return Math.round(x);
    };
    p.timeframe = String(p.timeframe);
    if (!TIMEFRAMES.includes(p.timeframe)) throw new Error('Unsupported timeframe');
    p.start = String(p.start);
    p.end = String(p.end);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.start) || !/^\d{4}-\d{2}-\d{2}$/.test(p.end)) {
      throw new Error('Invalid start or end date');
    }
    if (Number.isNaN(Date.parse(p.start + 'T00:00:00Z')) || Number.isNaN(Date.parse(p.end + 'T00:00:00Z'))) {
      throw new Error('Invalid start or end date');
    }
    if (p.start > p.end) throw new Error('Start date must be on or before end date');
    if (!['supertrend', 'triple_ema', 'heikin_ashi_adx_rsi'].includes(p.strategy)) throw new Error('Strategy must be supertrend, triple_ema or heikin_ashi_adx_rsi');
    if (!['both', 'long', 'short'].includes(p.direction)) throw new Error('Direction must be both, long or short');
    if (!['fast', 'slow', 'supertrend_trail', 'atr_trail'].includes(p.exit_mode)) throw new Error('Exit rule must be fast, slow, supertrend_trail or atr_trail');
    p.st1_mult = asNum(p.st1_mult, 'Supertrend 1 multiplier', 0.05, 50);
    p.st2_mult = asNum(p.st2_mult, 'Supertrend 2 multiplier', 0.05, 50);
    p.st1_period = asInt(p.st1_period, 'Supertrend 1 period', 1, 200);
    p.st2_period = asInt(p.st2_period, 'Supertrend 2 period', 1, 200);
    p.ema1 = asInt(p.ema1, 'EMA 1 period', 1, 500);
    p.ema2 = asInt(p.ema2, 'EMA 2 period', 1, 500);
    p.ema3 = asInt(p.ema3, 'EMA 3 period', 1, 500);
    p.rsi_period = asInt(p.rsi_period, 'RSI period', 2, 100);
    for (const k of ['rsi_day_long', 'rsi_day_short', 'rsi_15_long', 'rsi_15_short']) {
      p[k] = asNum(p[k], k.replace(/_/g, ' '), 0, 100);
    }
    for (const k of ['use_st1', 'use_st2', 'use_ema', 'use_rsi_day', 'use_rsi_15']) p[k] = asBool(p[k]);
    p.capital = asNum(p.capital, 'Capital', 1, 1e12);
    p.qty = asNum(p.qty, 'Lots', 0.0001, 1e9);
    p.slippage = asNum(p.slippage, 'Slippage', 0, 10000);
    p.use_sl = asBool(p.use_sl);
    p.use_target = asBool(p.use_target);
    p.sl_points = asNum(p.sl_points, 'Stop loss (points)', 0.0001, 100000);
    p.target_points = asNum(p.target_points, 'Target (points)', 0.0001, 100000);
    p.atr_trail_period = asInt(p.atr_trail_period, 'ATR trail period', 1, 200);
    p.atr_trail_mult = asNum(p.atr_trail_mult, 'ATR trail multiplier', 0.05, 50);
    return p;
  }

  function lowerBound(arr, val, lo, hi) {
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < val) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function upperBound(arr, val, lo, hi) {
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= val) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function dateIntOf(s) { return Number(s.replace(/-/g, '')); }

  function fmtWall(epoch, daily) {
    const d = new Date(epoch * 1000);
    const date = d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    if (daily) return date;
    return date + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
  }

  // ------------------------------------------------------------ run
  async function run(raw) {
    const p = validateParams(raw);
    if (p.strategy === 'heikin_ashi_adx_rsi') throw new Error('Heikin Ashi + ADX + RSI is not supported in the browser engine; run the Python backtester instead.');
    const tf = p.timeframe;
    const startC = dateIntOf(p.start);
    const endC = dateIntOf(p.end);

    const base = await loadTimeframe(tf);
    const daily = await loadTimeframe('1D');
    const fifteen = tf === '15m' ? base : await loadTimeframe('15m');

    const st1 = getSupertrend(tf, base, p.st1_period, p.st1_mult);
    const st2 = getSupertrend(tf, base, p.st2_period, p.st2_mult);
    const ema1 = getEma(tf, base, p.ema1);
    const ema2 = getEma(tf, base, p.ema2);
    const ema3 = getEma(tf, base, p.ema3);
    const rsiDayFull = mapRsi(base, '1D', daily, p.rsi_period);
    const rsi15Full = mapRsi(base, '15m', fifteen, p.rsi_period);
    const atrTrailFull = p.exit_mode === 'atr_trail'
      ? atrWilder(base.high, base.low, base.close, p.atr_trail_period) : null;

    const lo = lowerBound(base.dates, startC, 0, base.n);
    const hi = upperBound(base.dates, endC, 0, base.n);
    if (lo >= hi) throw new Error('No bars in the selected date range.');

    const n = hi - lo;
    const epoch = base.epoch.subarray(lo, hi);
    const o = base.open.subarray(lo, hi);
    const h = base.high.subarray(lo, hi);
    const l = base.low.subarray(lo, hi);
    const c = base.close.subarray(lo, hi);
    const tFast = st1.trend.subarray(lo, hi);
    const tSlow = st2.trend.subarray(lo, hi);
    const lFast = st1.line.subarray(lo, hi);
    const lSlow = st2.line.subarray(lo, hi);
    const e1 = ema1.subarray(lo, hi);
    const e2 = ema2.subarray(lo, hi);
    const e3 = ema3.subarray(lo, hi);
    const rd = rsiDayFull.subarray(lo, hi);
    const r15 = rsi15Full.subarray(lo, hi);
    const atrTrail = atrTrailFull ? atrTrailFull.subarray(lo, hi) : null;

    const longOk = new Uint8Array(n);
    const shortOk = new Uint8Array(n);
    const emaBull = new Uint8Array(n);
    const emaBear = new Uint8Array(n);
    const allowLong = p.direction === 'both' || p.direction === 'long';
    const allowShort = p.direction === 'both' || p.direction === 'short';
    for (let i = 0; i < n; i++) {
      let lb = allowLong, sb = allowShort;
      if (lb || sb) {
        if (p.use_st1) {
          if (tFast[i] !== 1) lb = false;
          if (tFast[i] !== -1) sb = false;
        }
        if (p.use_st2) {
          if (tSlow[i] !== 1) lb = false;
          if (tSlow[i] !== -1) sb = false;
        }
        const _valid = Number.isFinite(e1[i]) && Number.isFinite(e2[i]) && Number.isFinite(e3[i]);
        const _bull = _valid && e1[i] > e2[i] && e2[i] > e3[i] && c[i] > e1[i];
        const _bear = _valid && e1[i] < e2[i] && e2[i] < e3[i] && c[i] < e1[i];
        emaBull[i] = _bull ? 1 : 0;
        emaBear[i] = _bear ? 1 : 0;
        if (p.use_ema) {
          if (!_bull) lb = false;
          if (!_bear) sb = false;
        }
        if (p.use_rsi_day) {
          if (!(Number.isFinite(rd[i]) && rd[i] > p.rsi_day_long)) lb = false;
          if (!(Number.isFinite(rd[i]) && rd[i] < p.rsi_day_short)) sb = false;
        }
        if (p.use_rsi_15) {
          if (!(Number.isFinite(r15[i]) && r15[i] > p.rsi_15_long)) lb = false;
          if (!(Number.isFinite(r15[i]) && r15[i] < p.rsi_15_short)) sb = false;
        }
      }
      longOk[i] = lb ? 1 : 0;
      shortOk[i] = sb ? 1 : 0;
    }

    const exitSlow = p.exit_mode === 'slow';
    const capital = p.capital;
    const qty = p.qty;
    const slip = p.slippage;
    const equity = new Float64Array(n);
    const trades = [];

    let pos = 0;
    let entryPrice = 0;
    let entryIdx = -1;
    let entryEpoch = 0;
    let entryLotSize = 0;
    let slPrice = 0;
    let targetPrice = 0;
    let trailPrice = 0;
    let pendingEntry = 0;
    let pendingExit = false;
    let realized = 0;
    let inMarketBars = 0;

    function addTrade(exitIdx, exitEpoch, exitPrice, reason) {
      const lotSize = entryLotSize || niftyLotSize(entryEpoch);
      const pnlPts = (exitPrice - entryPrice) * pos;
      const pnlAmt = pnlPts * qty * lotSize;
      realized += pnlAmt;
      trades.push({
        side: pos === 1 ? 'long' : 'short',
        entry_time: fmtWall(entryEpoch, tf === '1D'),
        entry_price: round2(entryPrice),
        exit_time: fmtWall(exitEpoch, tf === '1D'),
        exit_price: round2(exitPrice),
        pnl_points: round2(pnlPts),
        pnl_amount: round2(pnlAmt),
        lot_size: lotSize,
        bars_held: exitIdx - entryIdx,
        exit_reason: reason,
        entry_idx: entryIdx,
        exit_idx: exitIdx,
      });
    }

    for (let i = 0; i < n; i++) {
      if (pendingExit && pos !== 0) {
        const exitPx = pos === 1 ? o[i] - slip : o[i] + slip;
        const peReason = p.strategy === 'triple_ema' ? 'ema_break' : 'supertrend_flip';
        addTrade(i, epoch[i], exitPx, peReason);
        pos = 0;
        entryLotSize = 0;
        slPrice = 0;
        targetPrice = 0;
        trailPrice = 0;
        pendingExit = false;
      }
      if (pendingEntry !== 0 && pos === 0) {
        pos = pendingEntry;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i;
        entryEpoch = epoch[i];
        entryLotSize = niftyLotSize(epoch[i]);
        if (p.use_sl) slPrice = pos === 1 ? entryPrice - p.sl_points : entryPrice + p.sl_points;
        else slPrice = 0;
        if (p.use_target) targetPrice = pos === 1 ? entryPrice + p.target_points : entryPrice - p.target_points;
        else targetPrice = 0;
        if (p.exit_mode === 'atr_trail' && atrTrail) {
          const a = atrTrail[i];
          if (Number.isFinite(a)) trailPrice = pos === 1 ? entryPrice - p.atr_trail_mult * a : entryPrice + p.atr_trail_mult * a;
        } else {
          trailPrice = 0;
        }
        pendingEntry = 0;
      }

      // Immediate exits: stop loss, target, Supertrend trail, ATR trail.
      if (pos !== 0) {
        const long = pos === 1;
        let exitPx = null;
        let reason = null;
        if (p.use_sl && slPrice) {
          if (long && l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          else if (!long && h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
        }
        if (exitPx === null && p.use_target && targetPrice) {
          if (long && h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          else if (!long && l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
        }
        if (exitPx === null && p.exit_mode === 'supertrend_trail') {
          const line = lFast[i];
          if (Number.isFinite(line)) {
            if (long && l[i] <= line) { exitPx = line; reason = 'supertrend_trail'; }
            else if (!long && h[i] >= line) { exitPx = line; reason = 'supertrend_trail'; }
          }
        }
        if (exitPx === null && p.exit_mode === 'atr_trail' && atrTrail) {
          const a = atrTrail[i];
          if (Number.isFinite(a)) {
            if (long) {
              trailPrice = Math.max(trailPrice, h[i] - p.atr_trail_mult * a);
              if (l[i] <= trailPrice) { exitPx = trailPrice; reason = 'atr_trail'; }
            } else {
              trailPrice = Math.min(trailPrice, l[i] + p.atr_trail_mult * a);
              if (h[i] >= trailPrice) { exitPx = trailPrice; reason = 'atr_trail'; }
            }
          }
        }
        if (exitPx !== null) {
          addTrade(i, epoch[i], exitPx, reason);
          pos = 0;
          entryLotSize = 0;
          slPrice = 0;
          targetPrice = 0;
          trailPrice = 0;
        }
      }

      if (pos !== 0) inMarketBars++;
      const unreal = pos !== 0 ? pos * (c[i] - entryPrice) * qty * entryLotSize : 0;
      equity[i] = capital + realized + unreal;

      if (i === n - 1) break;

      if (pos !== 0) {
        if (p.exit_mode === 'fast' || p.exit_mode === 'slow') {
          const flip = p.exit_mode === 'slow' ? (tSlow[i] === -pos) : (tFast[i] === -pos);
          if (flip) pendingExit = true;
        } else if (p.strategy === 'triple_ema') {
          const broken = (pos === 1 && !emaBull[i]) || (pos === -1 && !emaBear[i]);
          if (broken) pendingExit = true;
        }
      } else {
        if (longOk[i]) pendingEntry = 1;
        else if (shortOk[i]) pendingEntry = -1;
      }
    }

    if (pos !== 0) {
      const exitPx = pos === 1 ? c[n - 1] - slip : c[n - 1] + slip;
      addTrade(n - 1, epoch[n - 1], exitPx, 'end_of_data');
      pos = 0;
      entryLotSize = 0;
      equity[n - 1] = capital + realized;
    }

    // ------------------------------------------------------------ stats
    const finalEquity = equity[n - 1];
    const totalPnl = finalEquity - capital;
    const totalReturnPct = capital ? (totalPnl / capital) * 100 : 0;
    const days = (epoch[n - 1] - epoch[0]) / 86400;
    const years = days / 365.25;
    const cagrPct = years > 0 && finalEquity > 0 && capital > 0
      ? (Math.pow(finalEquity / capital, 1 / years) - 1) * 100 : 0;
    let peak = -Infinity;
    let maxDd = 0;
    for (let i = 0; i < n; i++) {
      if (equity[i] > peak) peak = equity[i];
      const dd = peak > 0 ? (equity[i] - peak) / peak : 0;
      if (dd < maxDd) maxDd = dd;
    }
    const exposurePct = n ? (inMarketBars / n) * 100 : 0;
    const buyHoldPct = n && c[0] ? (c[n - 1] / c[0] - 1) * 100 : 0;

    let grossProfit = 0, grossLoss = 0, winsCount = 0, lossesCount = 0;
    let sumAmt = 0, sumWin = 0, sumLoss = 0, sumPts = 0;
    let curLoss = 0, maxConsecLoss = 0;
    for (const t of trades) {
      sumAmt += t.pnl_amount;
      sumPts += t.pnl_points;
      if (t.pnl_amount > 0) {
        winsCount++; grossProfit += t.pnl_amount; sumWin += t.pnl_amount; curLoss = 0;
      } else if (t.pnl_amount < 0) {
        lossesCount++; grossLoss += t.pnl_amount; sumLoss += t.pnl_amount;
        curLoss++; if (curLoss > maxConsecLoss) maxConsecLoss = curLoss;
      } else {
        curLoss = 0;
      }
    }
    const nTrades = trades.length;
    const winRate = nTrades ? (winsCount / nTrades) * 100 : 0;
    const profitFactor = grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : null;
    const avgTrade = nTrades ? sumAmt / nTrades : 0;
    const avgWin = winsCount ? sumWin / winsCount : 0;
    const avgLoss = lossesCount ? sumLoss / lossesCount : 0;

    const stats = {
      net_pnl: round2(totalPnl),
      total_points: round2(nTrades ? sumPts : 0),
      return_pct: round2(totalReturnPct),
      cagr_pct: round2(cagrPct),
      max_drawdown_pct: round2(maxDd * 100),
      trades: nTrades,
      win_rate: round2(winRate),
      wins: winsCount,
      losses: lossesCount,
      profit_factor: profitFactor === null ? null : roundN(profitFactor, 3),
      avg_trade: round2(avgTrade),
      avg_win: round2(avgWin),
      avg_loss: round2(avgLoss),
      max_consec_losses: maxConsecLoss,
      exposure_pct: round2(exposurePct),
      buy_hold_pct: round2(buyHoldPct),
      final_equity: round2(finalEquity),
      capital: capital,
      bars_tested: n,
      years: round2(years),
    };

    // ------------------------------------------------------------ chart payload
    const chartStart = Math.max(0, n - MAX_CHART_BARS);
    const chartBars = n - chartStart;
    const bars = new Array(chartBars);
    const ema1Pts = [], ema2Pts = [], ema3Pts = [];
    const stFastUp = new Array(chartBars), stFastDown = new Array(chartBars);
    const stSlowUp = new Array(chartBars), stSlowDown = new Array(chartBars);
    const rsiDayPts = [], rsi15Pts = [];
    for (let k = 0; k < chartBars; k++) {
      const i = chartStart + k;
      const t = epoch[i];
      bars[k] = [t, round2(o[i]), round2(h[i]), round2(l[i]), round2(c[i])];
      if (Number.isFinite(e1[i])) ema1Pts.push([t, round2(e1[i])]);
      if (Number.isFinite(e2[i])) ema2Pts.push([t, round2(e2[i])]);
      if (Number.isFinite(e3[i])) ema3Pts.push([t, round2(e3[i])]);
      stFastUp[k] = [t, tFast[i] === 1 ? round2(lFast[i]) : null];
      stFastDown[k] = [t, tFast[i] === -1 ? round2(lFast[i]) : null];
      stSlowUp[k] = [t, tSlow[i] === 1 ? round2(lSlow[i]) : null];
      stSlowDown[k] = [t, tSlow[i] === -1 ? round2(lSlow[i]) : null];
      if (Number.isFinite(rd[i])) rsiDayPts.push([t, round2(rd[i])]);
      if (Number.isFinite(r15[i])) rsi15Pts.push([t, round2(r15[i])]);
    }
    const markers = [];
    for (const t of trades) {
      const ei = t.entry_idx, xi = t.exit_idx;
      if (ei >= chartStart) {
        markers.push({
          time: epoch[ei], position: t.side === 'long' ? 'belowBar' : 'aboveBar',
          color: t.side === 'long' ? '#26a69a' : '#ef5350',
          shape: t.side === 'long' ? 'arrowUp' : 'arrowDown',
          text: t.side === 'long' ? 'L' : 'S',
        });
      }
      if (xi >= chartStart) {
        markers.push({
          time: epoch[xi], position: t.side === 'long' ? 'aboveBar' : 'belowBar',
          color: '#8b949e', shape: 'circle', text: 'X',
        });
      }
    }
    markers.sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));

    const chart = {
      bars, ema1: ema1Pts, ema2: ema2Pts, ema3: ema3Pts,
      st_fast_up: stFastUp, st_fast_down: stFastDown,
      st_slow_up: stSlowUp, st_slow_down: stSlowDown,
      rsi_day: rsiDayPts, rsi_15: rsi15Pts,
      chart_start_time: epoch[chartStart],
      chart_bars: chartBars,
      total_bars: n,
      truncated: chartStart > 0,
      markers,
    };

    // equity downsampled (same approach as Python's np.linspace + unique)
    const equityCurve = [];
    if (n > MAX_EQUITY_POINTS) {
      let last = -1;
      for (let k = 0; k < MAX_EQUITY_POINTS; k++) {
        const idx = Math.round(k * (n - 1) / (MAX_EQUITY_POINTS - 1));
        if (idx !== last) {
          equityCurve.push([epoch[idx], round2(equity[idx])]);
          last = idx;
        }
      }
    } else {
      for (let i = 0; i < n; i++) equityCurve.push([epoch[i], round2(equity[i])]);
    }

    const publicTrades = trades.map((t) => ({
      side: t.side, entry_time: t.entry_time, entry_price: t.entry_price,
      exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      lot_size: t.lot_size,
      bars_held: t.bars_held, exit_reason: t.exit_reason,
    }));

    const meta = {
      timeframe: tf, from: p.start, to: p.end,
      bars_tested: n, chart_bars: chartBars, chart_truncated: chartStart > 0,
      first_bar: fmtWall(epoch[0], tf === '1D'),
      last_bar: fmtWall(epoch[n - 1], tf === '1D'),
      params: Object.assign({}, p),
    };

    return { meta, stats, chart, equity: equityCurve, trades: publicTrades };
  }

  const api = { run, validateParams, loadTimeframe, DEFAULTS, TIMEFRAMES };
  global.NiftyEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
