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
    use_st1: true, use_st2: true, use_ema: true, use_ema1: true, use_ema2: true, use_ema3: true, use_rsi_day: true, use_rsi_15: true,
    mtf_rsi_tf1: '1D', mtf_rsi_period1: 14, mtf_rsi_long1: 50.0, mtf_rsi_short1: 50.0, mtf_rsi_use1: true,
    mtf_rsi_tf2: '240m', mtf_rsi_period2: 14, mtf_rsi_long2: 50.0, mtf_rsi_short2: 50.0, mtf_rsi_use2: true,
    mtf_rsi_tf3: '30m', mtf_rsi_period3: 14, mtf_rsi_long3: 50.0, mtf_rsi_short3: 50.0, mtf_rsi_use3: true,
    mtf_rsi_tf4: '15m', mtf_rsi_period4: 14, mtf_rsi_long4: 50.0, mtf_rsi_short4: 50.0, mtf_rsi_use4: true,
    mtf_rsi_tf5: '5m', mtf_rsi_period5: 14, mtf_rsi_long5: 50.0, mtf_rsi_short5: 50.0, mtf_rsi_use5: true,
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
  const sourceBarsCache = new Map();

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
      })().catch((e) => {
        fetchPromiseCache.delete(tf);
        throw e;
      });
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

  function normMtfTf(s) {
    s = String(s).trim().toLowerCase();
    if (s === '1d' || s === 'daily' || s === 'd' || s === 'day') return '1D';
    if (s.endsWith('h')) {
      try { return (parseInt(s.slice(0, -1), 10) * 60) + 'm'; } catch (e) { /* fall through */ }
    }
    if (s.endsWith('m')) {
      try { parseInt(s.slice(0, -1), 10); return s; } catch (e) { /* fall through */ }
    }
    if (s === '4h' || s === '4hr' || s === '240m' || s === '240') return '240m';
    return String(s);
  }

  function regStartSec(dateInt) {
    if (dateInt <= 20091231) return 9 * 3600 + 55 * 60;
    if (dateInt < 20101125) return 9 * 3600;
    return 9 * 3600 + 15 * 60;
  }
  function midnightEpoch(dateInt) {
    const y = Math.floor(dateInt / 10000);
    const mo = Math.floor((dateInt % 10000) / 100);
    const da = dateInt % 100;
    return Math.floor(Date.UTC(y, mo - 1, da, 0, 0, 0) / 1000);
  }
  function resampleMinutes(base, m) {
    const outEpoch = [], outCloseEpoch = [], outOpen = [], outHigh = [], outLow = [], outClose = [], outDates = [];
    const N = base.n;
    let i = 0;
    while (i < N) {
      const dateInt = base.dates[i];
      const dateStart = i;
      while (i < N && base.dates[i] === dateInt) i++;
      const dateEnd = i;
      const firstTs = base.epoch[dateStart];
      const regAnchor = midnightEpoch(dateInt) + regStartSec(dateInt);
      const isSpecial = (firstTs !== regAnchor);
      const anchor = isSpecial ? firstTs : regAnchor;
      const buckets = new Map();
      for (let j = dateStart; j < dateEnd; j++) {
        const offSec = base.epoch[j] - anchor;
        const offMin = Math.trunc(offSec / 60);
        const bucket = Math.trunc(offMin / m);
        if (!buckets.has(bucket)) {
          buckets.set(bucket, { open: base.open[j], high: base.high[j], low: base.low[j], close: base.close[j], closeEpoch: base.closeEpoch[j] });
        } else {
          const b = buckets.get(bucket);
          if (base.high[j] > b.high) b.high = base.high[j];
          if (base.low[j] < b.low) b.low = base.low[j];
          b.close = base.close[j];
          b.closeEpoch = base.closeEpoch[j];
        }
      }
      const keys = [...buckets.keys()].sort((a, b) => a - b);
      for (const bk of keys) {
        const b = buckets.get(bk);
        outEpoch.push(anchor + bk * m * 60);
        outCloseEpoch.push(b.closeEpoch);
        outOpen.push(b.open);
        outHigh.push(b.high);
        outLow.push(b.low);
        outClose.push(b.close);
        outDates.push(dateInt);
      }
    }
    return {
      n: outEpoch.length,
      epoch: Int32Array.from(outEpoch),
      closeEpoch: Int32Array.from(outCloseEpoch),
      dates: Int32Array.from(outDates),
      open: Float64Array.from(outOpen),
      high: Float64Array.from(outHigh),
      low: Float64Array.from(outLow),
      close: Float64Array.from(outClose),
    };
  }
  async function loadSourceBars(tf) {
    const ntf = normMtfTf(tf);
    if (sourceBarsCache.has(ntf)) return sourceBarsCache.get(ntf);
    let bars;
    if (ntf === '1D') {
      bars = await loadTimeframe('1D');
    } else if (TIMEFRAMES.indexOf(ntf) >= 0) {
      bars = await loadTimeframe(ntf);
    } else {
      const mm = parseInt(ntf, 10);
      const base1m = await loadTimeframe('1m');
      if (ntf.endsWith('m') && Number.isFinite(mm) && mm > 0) {
        if (mm === 1) bars = base1m;
        else bars = resampleMinutes(base1m, mm);
      } else {
        throw new Error('Unsupported MTF timeframe: ' + tf);
      }
    }
    sourceBarsCache.set(ntf, bars);
    return bars;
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
    if (!['supertrend', 'mtf_rsi'].includes(p.strategy)) throw new Error('Strategy must be supertrend or mtf_rsi');
    if (!['both', 'long', 'short'].includes(p.direction)) throw new Error('Direction must be both, long or short');
    if (!['fast', 'slow', 'supertrend_trail', 'atr_trail', 'candle_buffer'].includes(p.exit_mode)) throw new Error('Exit rule must be fast, slow, supertrend_trail, atr_trail or candle_buffer');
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
    for (const k of ['use_st1', 'use_st2', 'use_ema', 'use_ema1', 'use_ema2', 'use_ema3', 'use_rsi_day', 'use_rsi_15']) p[k] = asBool(p[k]);
    p.capital = asNum(p.capital, 'Capital', 1, 1e12);
    p.qty = asNum(p.qty, 'Lots', 0.0001, 1e9);
    p.slippage = asNum(p.slippage, 'Slippage', 0, 10000);
    p.use_sl = asBool(p.use_sl);
    p.use_target = asBool(p.use_target);
    p.sl_points = asNum(p.sl_points, 'Stop loss (points)', 0.0001, 100000);
    p.target_points = asNum(p.target_points, 'Target (points)', 0.0001, 100000);
    p.atr_trail_period = asInt(p.atr_trail_period, 'ATR trail period', 1, 200);
    p.atr_trail_mult = asNum(p.atr_trail_mult, 'ATR trail multiplier', 0.05, 50);
    for (let i = 1; i <= 5; i++) {
      p['mtf_rsi_tf' + i] = String(p['mtf_rsi_tf' + i]);
      p['mtf_rsi_period' + i] = asInt(p['mtf_rsi_period' + i], 'MTF RSI ' + i + ' period', 2, 100);
      p['mtf_rsi_long' + i] = asNum(p['mtf_rsi_long' + i], 'MTF RSI ' + i + ' long threshold', 0, 100);
      p['mtf_rsi_short' + i] = asNum(p['mtf_rsi_short' + i], 'MTF RSI ' + i + ' short threshold', 0, 100);
      p['mtf_rsi_use' + i] = asBool(p['mtf_rsi_use' + i]);
    }
    return p;
  }

  // ... (rest of engine omitted for brevity; full file is in repo)
  global.NiftyEngine = { run, validateParams, DEFAULTS, TIMEFRAMES };
})(typeof window !== 'undefined' ? window : globalThis);