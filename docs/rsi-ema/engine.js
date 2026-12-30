/* RSI + EMA multi-timeframe browser backtest engine (GitHub Pages static version).
 * Data files are shared with the main app (docs/data/nifty_*.bin).
 * Record layout (little-endian, 24 bytes): int32 epoch, int32 close_epoch,
 * int32 open_p, high_p, low_p, close_p (prices * 100).
 */
(function (global) {
  'use strict';

  const TIMEFRAMES = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D'];
  const INDICATOR_TFS = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '240m', '1D'];
  const MAX_CHART_BARS = 12000;
  const MAX_EQUITY_POINTS = 2500;
  const REC = 24;

  const DEFAULTS = {
    timeframe: '5m', start: '2025-07-01', end: '2026-12-18',
    direction: 'both', exit_mode: 'signal', use_prev_candle: false,
    entry_time: 'all',
    use_divergence: false, div_rsi_period: 14, div_pivot_width: 5,
    use_cross: false, cross_rsi_prev_up: 50, cross_rsi_cross_up: 50, cross_rsi_prev_down: 50, cross_rsi_cross_down: 50,
    rsi_use1: false, rsi_tf1: '1D', rsi_period1: 14, rsi_long1: 50, rsi_short1: 50,
    rsi_use2: false, rsi_tf2: '240m', rsi_period2: 14, rsi_long2: 50, rsi_short2: 50,
    rsi_use3: false, rsi_tf3: '30m', rsi_period3: 14, rsi_long3: 50, rsi_short3: 50,
    rsi_use4: false, rsi_tf4: '15m', rsi_period4: 14, rsi_long4: 50, rsi_short4: 50,
    rsi_use5: false, rsi_tf5: '5m', rsi_period5: 14, rsi_long5: 50, rsi_short5: 50,
    ema_use1: false, ema_tf1: '5m', ema_period1: 10, ema_op1: '>',
    ema_use2: false, ema_tf2: '15m', ema_period2: 20, ema_op2: '>',
    ema_use3: false, ema_tf3: '30m', ema_period3: 50, ema_op3: '>',
    ema_use4: false, ema_tf4: '60m', ema_period4: 100, ema_op4: '>',
    ema_use5: false, ema_tf5: '1D', ema_period5: 200, ema_op5: '>',
    capital: 100000, qty: 1, slippage: 0,
    use_sl: false, sl_points: 50,
    use_target: false, target_points: 100,
    div_sl_points: 0, div_target_points: 0,
    atr_trail_period: 14, atr_trail_mult: 2,
    no_overnight_carry: false,
  };

  const tfCache = new Map();
  const fetchPromiseCache = new Map();
  const sourceBarsCache = new Map();
  const mapCache = new WeakMap();

  function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }
  function roundN(x, d) {
    const f = Math.pow(10, d);
    return Math.round((x + Number.EPSILON) * f) / f;
  }
  function pad2(x) { return x < 10 ? '0' + x : '' + x; }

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
        const url = new URL('data/nifty_' + tf + '.bin', baseUrl()).href;
        const res = await fetch(url);
        if (!res.ok) throw new Error('Could not load ' + tf + ' data (HTTP ' + res.status + ').');
        const buf = await res.arrayBuffer();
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

  // ------------------------------------------------------------ timeframes
  function normMtfTf(s) {
    s = String(s).trim().toLowerCase();
    if (s === '1d' || s === 'daily' || s === 'd' || s === 'day') return '1D';
    if (s === '4h' || s === '4hr' || s === '240m' || s === '240') return '240m';
    if (s.endsWith('h')) {
      const x = parseInt(s.slice(0, -1), 10);
      if (Number.isFinite(x)) return (x * 60) + 'm';
    }
    if (s.endsWith('m')) {
      const x = parseInt(s.slice(0, -1), 10);
      if (Number.isFinite(x)) return x + 'm';
    }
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
        const offMin = Math.trunc((base.epoch[j] - anchor) / 60);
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
    if (ntf === '1D' || TIMEFRAMES.indexOf(ntf) >= 0) {
      bars = await loadTimeframe(ntf);
    } else {
      const mm = parseInt(ntf, 10);
      if (ntf.endsWith('m') && Number.isFinite(mm) && mm > 0) {
        const base1m = await loadTimeframe('1m');
        bars = mm === 1 ? base1m : resampleMinutes(base1m, mm);
      } else {
        throw new Error('Unsupported timeframe: ' + tf);
      }
    }
    sourceBarsCache.set(ntf, bars);
    return bars;
  }

  // Map a higher-timeframe RSI or EMA to the trade bars, using only closed source candles.
  function mapIndicator(base, src, srcBars, kind, period) {
    let byKey = mapCache.get(base);
    if (!byKey) { byKey = new Map(); mapCache.set(base, byKey); }
    const key = kind + '|' + src + '|' + period;
    let out = byKey.get(key);
    if (out) return out;
    const srcVals = kind === 'rsi' ? wilderRSI(srcBars.close, period) : emaValues(srcBars.close, period);
    const avail = [];
    const vals = [];
    for (let i = 0; i < srcBars.n; i++) {
      if (Number.isFinite(srcVals[i])) {
        avail.push(srcBars.closeEpoch[i]);
        vals.push(srcVals[i]);
      }
    }
    out = new Float64Array(base.n).fill(NaN);
    let j = -1;
    for (let i = 0; i < base.n; i++) {
      const sig = base.closeEpoch[i];
      while (j + 1 < avail.length && avail[j + 1] <= sig) j++;
      if (j >= 0) out[i] = vals[j];
    }
    byKey.set(key, out);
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
    if (!['both', 'long', 'short'].includes(p.direction)) throw new Error('Direction must be both, long or short');
    if (!['signal', 'atr_trail'].includes(p.exit_mode)) throw new Error('Exit rule must be signal or atr_trail');
    p.entry_time = String(p.entry_time || 'all').trim().toLowerCase();
    if (p.entry_time !== 'all' && !/^\d{2}:\d{2}$/.test(p.entry_time)) throw new Error('Entry time must be HH:MM or all');
    for (let i = 1; i <= 5; i++) {
      p['rsi_use' + i] = asBool(p['rsi_use' + i]);
      p['rsi_tf' + i] = normMtfTf(p['rsi_tf' + i]);
      if (!INDICATOR_TFS.includes(p['rsi_tf' + i])) throw new Error('Unsupported RSI ' + i + ' timeframe: ' + p['rsi_tf' + i]);
      p['rsi_period' + i] = asInt(p['rsi_period' + i], 'RSI ' + i + ' period', 2, 100);
      p['rsi_long' + i] = asNum(p['rsi_long' + i], 'RSI ' + i + ' long level', 0, 100);
      p['rsi_short' + i] = asNum(p['rsi_short' + i], 'RSI ' + i + ' short level', 0, 100);
      p['ema_use' + i] = asBool(p['ema_use' + i]);
      p['ema_tf' + i] = normMtfTf(p['ema_tf' + i]);
      if (!INDICATOR_TFS.includes(p['ema_tf' + i])) throw new Error('Unsupported EMA ' + i + ' timeframe: ' + p['ema_tf' + i]);
      p['ema_period' + i] = asInt(p['ema_period' + i], 'EMA ' + i + ' period', 1, 500);
      p['ema_op' + i] = String(p['ema_op' + i] || '>');
      if (p['ema_op' + i] !== '>' && p['ema_op' + i] !== '<') throw new Error('EMA ' + i + ' operator must be > or <');
    }
    p.capital = asNum(p.capital, 'Capital', 1, 1e12);
    p.qty = asNum(p.qty, 'Lots', 0.0001, 1e9);
    p.slippage = asNum(p.slippage, 'Slippage', 0, 10000);
    p.use_sl = asBool(p.use_sl);
    p.use_target = asBool(p.use_target);
    p.sl_points = asNum(p.sl_points, 'Stop loss (points)', 0.0001, 100000);
    p.target_points = asNum(p.target_points, 'Target (points)', 0.0001, 100000);
    p.div_sl_points = asNum(p.div_sl_points, 'Divergence stop loss (points)', 0, 100000);
    p.div_target_points = asNum(p.div_target_points, 'Divergence target (points)', 0, 100000);
    p.atr_trail_period = asInt(p.atr_trail_period, 'ATR trail period', 1, 200);
    p.atr_trail_mult = asNum(p.atr_trail_mult, 'ATR trail multiplier', 0.05, 50);
    p.use_prev_candle = asBool(p.use_prev_candle);
    p.use_cross = asBool(p.use_cross);
    p.cross_rsi_prev_up = asNum(p.cross_rsi_prev_up, 'RSI prev below (long)', 0, 100);
    p.cross_rsi_cross_up = asNum(p.cross_rsi_cross_up, 'RSI current above (long)', 0, 100);
    p.cross_rsi_prev_down = asNum(p.cross_rsi_prev_down, 'RSI prev above (short)', 0, 100);
    p.cross_rsi_cross_down = asNum(p.cross_rsi_cross_down, 'RSI current below (short)', 0, 100);
    p.use_divergence = asBool(p.use_divergence);
    p.no_overnight_carry = asBool(p.no_overnight_carry);
    p.div_rsi_period = asInt(p.div_rsi_period, 'Divergence RSI period', 2, 100);
    p.div_pivot_width = asInt(p.div_pivot_width, 'Divergence pivot width', 1, 50);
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

  // Find confirmed RSI divergences on the trade timeframe.
  // A pivot at bar i is confirmed only after `width` bars close on its right.
  function divergenceSignals(bars, period, width) {
    const n = bars.n;
    const longSig = new Uint8Array(n);
    const shortSig = new Uint8Array(n);
    const r = wilderRSI(bars.close, period);
    const events = [];
    let prevLow = -1, prevHigh = -1;
    for (let i = width; i + width < n; i++) {
      if (!Number.isFinite(r[i])) continue;
      let isHigh = true, isLow = true;
      for (let j = -width; j <= width; j++) {
        if (bars.high[i + j] > bars.high[i]) isHigh = false;
        if (bars.low[i + j] < bars.low[i]) isLow = false;
      }
      const confirm = i + width;
      if (isLow) {
        if (prevLow >= 0 && bars.low[i] < bars.low[prevLow] && r[i] > r[prevLow]) {
          longSig[confirm] = 1;
          events.push({ side: 1, confirm: confirm, pivot: i, prev: prevLow });
        }
        prevLow = i;
      }
      if (isHigh) {
        if (prevHigh >= 0 && bars.high[i] > bars.high[prevHigh] && r[i] < r[prevHigh]) {
          shortSig[confirm] = 1;
          events.push({ side: -1, confirm: confirm, pivot: i, prev: prevHigh });
        }
        prevHigh = i;
      }
    }
    return { long: longSig, short: shortSig, rsi: r, events: events };
  }

  // ------------------------------------------------------------ backtest run
  async function run(raw) {
    const p = validateParams(raw);
    const tf = p.timeframe;
    const startC = dateIntOf(p.start);
    const endC = dateIntOf(p.end);

    const base = await loadTimeframe(tf);

    // Collect enabled RSI and EMA slots.
    const rsiSlots = [];
    const emaSlots = [];
    for (let i = 1; i <= 5; i++) {
      if (p['rsi_use' + i]) {
        const src = p['rsi_tf' + i];
        const srcBars = await loadSourceBars(src);
        rsiSlots.push({
          slot: i, src: src, period: p['rsi_period' + i],
          long: p['rsi_long' + i], short: p['rsi_short' + i],
          vals: mapIndicator(base, src, srcBars, 'rsi', p['rsi_period' + i]),
        });
      }
      if (p['ema_use' + i]) {
        const src = p['ema_tf' + i];
        const srcBars = await loadSourceBars(src);
        emaSlots.push({
          slot: i, src: src, period: p['ema_period' + i], op: p['ema_op' + i],
          vals: mapIndicator(base, src, srcBars, 'ema', p['ema_period' + i]),
        });
      }
    }
    emaSlots.sort((a, b) => a.slot - b.slot);
    const divergence = p.use_divergence
      ? divergenceSignals(base, p.div_rsi_period, p.div_pivot_width) : null;
    const divLongEvent = new Map();
    const divShortEvent = new Map();
    if (divergence) {
      for (const e of divergence.events) {
        if (e.side === 1) divLongEvent.set(e.confirm, e);
        else divShortEvent.set(e.confirm, e);
      }
    }

    const atrTrailFull = p.exit_mode === 'atr_trail'
      ? atrWilder(base.high, base.low, base.close, p.atr_trail_period) : null;

    const lo = lowerBound(base.dates, startC, 0, base.n);
    const hi = upperBound(base.dates, endC, 0, base.n);
    if (lo >= hi) throw new Error('No bars in the selected date range.');
    const n = hi - lo;

    const epoch = base.epoch.subarray(lo, hi);
    const closeEpoch = base.closeEpoch.subarray(lo, hi);
    const o = base.open.subarray(lo, hi);
    const h = base.high.subarray(lo, hi);
    const l = base.low.subarray(lo, hi);
    const c = base.close.subarray(lo, hi);
    const atrTrail = atrTrailFull ? atrTrailFull.subarray(lo, hi) : null;

    const allowLong = p.direction === 'both' || p.direction === 'long';
    const allowShort = p.direction === 'both' || p.direction === 'short';
    const longOk = new Uint8Array(n);
    const shortOk = new Uint8Array(n);
    const usePrevCandle = !!p.use_prev_candle;
    const useDivergence = !!p.use_divergence;
    const useCross = !!p.use_cross;
    const noOvernight = !!p.no_overnight_carry;
    const hasStateFilters = rsiSlots.length > 0 || emaSlots.length > 0 || usePrevCandle || useCross;

    for (let i = 0; i < n; i++) {
      let lb = allowLong;
      let sb = allowShort;
      if (hasStateFilters) {
        for (const s of rsiSlots) {
          const v = s.vals[lo + i];
          if (!(Number.isFinite(v) && v > s.long)) lb = false;
          if (!(Number.isFinite(v) && v < s.short)) sb = false;
        }
        if (useCross && rsiSlots.length) {
          for (const s of rsiSlots) {
            const prevV = i > 0 ? s.vals[lo + i - 1] : NaN;
            const curV = s.vals[lo + i];
            if (!(Number.isFinite(prevV) && Number.isFinite(curV) &&
                  prevV < p.cross_rsi_prev_up && curV > p.cross_rsi_cross_up)) lb = false;
            if (!(Number.isFinite(prevV) && Number.isFinite(curV) &&
                  prevV > p.cross_rsi_prev_down && curV < p.cross_rsi_cross_down)) sb = false;
          }
        }
        if (emaSlots.length) {
          const first = emaSlots[0].vals[lo + i];
          const firstOp = emaSlots[0].op || '>';
          if (!Number.isFinite(first)) { lb = false; sb = false; }
          else {
            const longFirstCond = firstOp === '>' ? (c[i] > first) : (c[i] < first);
            const shortFirstCond = firstOp === '>' ? (c[i] < first) : (c[i] > first);
            if (!longFirstCond) lb = false;
            if (!shortFirstCond) sb = false;
          }
          for (let k = 1; k < emaSlots.length; k++) {
            const prev = emaSlots[k - 1].vals[lo + i];
            const cur = emaSlots[k].vals[lo + i];
            const op = emaSlots[k].op || '>';
            if (!Number.isFinite(prev) || !Number.isFinite(cur)) { lb = false; sb = false; break; }
            const longCond = op === '>' ? (prev > cur) : (prev < cur);
            const shortCond = op === '>' ? (prev < cur) : (prev > cur);
            if (!longCond) lb = false;
            if (!shortCond) sb = false;
          }
        }
        if (useCross && emaSlots.length) {
          for (const s of emaSlots) {
            const prevEma = i > 0 ? s.vals[lo + i - 1] : NaN;
            const curEma = s.vals[lo + i];
            if (!(Number.isFinite(prevEma) && Number.isFinite(curEma) && i > 0 &&
                  c[i - 1] < prevEma && c[i] > curEma)) lb = false;
            if (!(Number.isFinite(prevEma) && Number.isFinite(curEma) && i > 0 &&
                  c[i - 1] > prevEma && c[i] < curEma)) sb = false;
          }
        }
        if (usePrevCandle) {
          if (i < 1) { lb = false; sb = false; }
          else {
            if (!(c[i] > h[i - 1])) lb = false;
            if (!(c[i] < l[i - 1])) sb = false;
          }
        }
        if (useCross && !rsiSlots.length && !emaSlots.length) {
          lb = false; sb = false;
        }
      } else if (!useDivergence) {
        lb = false; sb = false;
      }
      longOk[i] = lb ? 1 : 0;
      shortOk[i] = sb ? 1 : 0;
    }

    const capital = p.capital;
    const qty = p.qty;
    const slip = p.slippage;
    let useSl = p.use_sl;
    let useTarget = p.use_target;
    let slPoints = p.sl_points;
    let targetPoints = p.target_points;
    if (p.use_divergence) {
      if (Number(p.div_sl_points) > 0) { useSl = true; slPoints = Number(p.div_sl_points); }
      if (Number(p.div_target_points) > 0) { useTarget = true; targetPoints = Number(p.div_target_points); }
    }

    const equity = new Float64Array(n);
    const trades = [];
    let pos = 0, entryPrice = 0, entryIdx = -1, entryEpoch = 0, entryLotSize = 0;
    let slPrice = 0, targetPrice = 0, trailPrice = 0;
    let pendingEntry = 0, pendingExit = false, pendingDiv = null, entryDiv = null;
    let maxFav = 0, maxAdv = 0;
    let realized = 0, inMarketBars = 0;

    function addTrade(exitIdx, exitEpoch, exitPrice, reason) {
      const lotSize = entryLotSize || niftyLotSize(entryEpoch);
      const pnlPts = (exitPrice - entryPrice) * pos;
      const pnlAmt = pnlPts * qty * lotSize;
      realized += pnlAmt;
      trades.push({
        side: pos === 1 ? 'long' : 'short',
        signal_time: entryIdx > 0 ? fmtWall(epoch[entryIdx - 1], tf === '1D') : fmtWall(entryEpoch, tf === '1D'),
        entry_time: fmtWall(entryEpoch, tf === '1D'),
        entry_price: round2(entryPrice),
        exit_time: fmtWall(exitEpoch, tf === '1D'),
        exit_price: round2(exitPrice),
        pnl_points: round2(pnlPts),
        pnl_amount: round2(pnlAmt),
        max_fav_points: round2(maxFav),
        max_adv_points: round2(maxAdv),
        prev_candle_high: entryIdx > 0 ? round2(h[entryIdx - 1]) : null,
        prev_candle_low: entryIdx > 0 ? round2(l[entryIdx - 1]) : null,
        next_candle_high: entryIdx + 1 < n ? round2(h[entryIdx + 1]) : null,
        next_candle_low: entryIdx + 1 < n ? round2(l[entryIdx + 1]) : null,
        lot_size: lotSize,
        bars_held: exitIdx - entryIdx,
        exit_reason: reason,
        entry_idx: entryIdx,
        exit_idx: exitIdx,
        entryDiv: entryDiv ? { side: entryDiv.side, prev: entryDiv.prev, pivot: entryDiv.pivot, confirm: entryDiv.confirm } : null,
      });
    }

    for (let i = 0; i < n; i++) {
      if (pendingExit && pos !== 0) {
        const exitPx = pos === 1 ? o[i] - slip : o[i] + slip;
        addTrade(i, epoch[i], exitPx, 'signal_exit');
        pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; trailPrice = 0; pendingExit = false;
        entryDiv = null;
      }
      if (pendingEntry !== 0 && pos === 0) {
        const entryAllowed = (p.entry_time === 'all' || p.entry_time === '' ||
          (pad2(new Date(epoch[i] * 1000).getUTCHours()) + ':' + pad2(new Date(epoch[i] * 1000).getUTCMinutes())) === p.entry_time);
        if (!entryAllowed) {
          pendingEntry = 0; pendingDiv = null;
        } else {
        pos = pendingEntry;
        entryDiv = pendingDiv;
        pendingDiv = null;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i; entryEpoch = epoch[i]; entryLotSize = niftyLotSize(epoch[i]);
        maxFav = 0; maxAdv = 0;
        if (useSl) slPrice = pos === 1 ? entryPrice - slPoints : entryPrice + slPoints;
        else slPrice = 0;
        if (useTarget) targetPrice = pos === 1 ? entryPrice + targetPoints : entryPrice - targetPoints;
        else targetPrice = 0;
        if (p.exit_mode === 'atr_trail' && atrTrail) {
          const a = i > 0 ? atrTrail[i - 1] : NaN;
          trailPrice = Number.isFinite(a)
            ? (pos === 1 ? entryPrice - p.atr_trail_mult * a : entryPrice + p.atr_trail_mult * a)
            : 0;
        } else {
          trailPrice = 0;
        }
        pendingEntry = 0;
        }
      }

      const _barGi = lo + i;
      const lastOfDay = (_barGi + 1 < base.n) && (base.dates[_barGi + 1] !== base.dates[_barGi]);

      // Immediate exits: stop loss, target, ATR trail.
      if (pos !== 0) {
        const long = pos === 1;
        let exitPx = null;
        let reason = null;
        if (useSl && slPrice) {
          if (long) {
            if (o[i] <= slPrice) { exitPx = o[i]; reason = 'stop_loss'; }
            else if (l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          } else {
            if (o[i] >= slPrice) { exitPx = o[i]; reason = 'stop_loss'; }
            else if (h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          }
        }
        if (exitPx === null && useTarget && targetPrice) {
          if (long) {
            if (o[i] >= targetPrice) { exitPx = o[i]; reason = 'target'; }
            else if (h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          } else {
            if (o[i] <= targetPrice) { exitPx = o[i]; reason = 'target'; }
            else if (l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          }
        }
        if (exitPx === null && p.exit_mode === 'atr_trail' && atrTrail) {
          const a = i > 0 ? atrTrail[i - 1] : NaN;
          const hiPrev = i > 0 ? h[i - 1] : h[i];
          const loPrev = i > 0 ? l[i - 1] : l[i];
          if (Number.isFinite(a)) {
            if (long) {
              trailPrice = Math.max(trailPrice, hiPrev - p.atr_trail_mult * a);
              if (o[i] <= trailPrice) { exitPx = o[i]; reason = 'atr_trail'; }
              else if (l[i] <= trailPrice) { exitPx = trailPrice; reason = 'atr_trail'; }
            } else {
              trailPrice = Math.min(trailPrice, loPrev + p.atr_trail_mult * a);
              if (o[i] >= trailPrice) { exitPx = o[i]; reason = 'atr_trail'; }
              else if (h[i] >= trailPrice) { exitPx = trailPrice; reason = 'atr_trail'; }
            }
          }
        }
        if (exitPx === null && noOvernight && lastOfDay) {
          exitPx = c[i]; reason = 'day_close';
        }
        if (exitPx !== null) {
          const favExit = long ? (exitPx - entryPrice) : (entryPrice - exitPx);
          const advExit = long ? (entryPrice - exitPx) : (exitPx - entryPrice);
          if (favExit > maxFav) maxFav = favExit;
          if (advExit > maxAdv) maxAdv = advExit;
          addTrade(i, closeEpoch[i], exitPx, reason);
          pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; trailPrice = 0;
          entryDiv = null;
        } else {
          const fav = long ? (h[i] - entryPrice) : (entryPrice - l[i]);
          const adv = long ? (entryPrice - l[i]) : (h[i] - entryPrice);
          if (fav > maxFav) maxFav = fav;
          if (adv > maxAdv) maxAdv = adv;
        }
      }

      if (pos !== 0) inMarketBars++;
      const unreal = pos !== 0 ? pos * (c[i] - entryPrice) * qty * entryLotSize : 0;
      equity[i] = capital + realized + unreal;

      if (i === n - 1) break;

      const gi = lo + i;
      const bullDiv = useDivergence && divergence.long[gi] === 1;
      const bearDiv = useDivergence && divergence.short[gi] === 1;
      if (pos !== 0) {
        if (pos === 1) {
          if (shortOk[i] === 1 && (!useDivergence || bearDiv)) {
            pendingExit = true; pendingEntry = -1;
            pendingDiv = useDivergence ? (divShortEvent.get(gi) || null) : null;
          } else if (longOk[i] !== 1 || (useDivergence && !hasStateFilters && bearDiv)) {
            pendingExit = true; pendingDiv = null;
          }
        } else {
          if (longOk[i] === 1 && (!useDivergence || bullDiv)) {
            pendingExit = true; pendingEntry = 1;
            pendingDiv = useDivergence ? (divLongEvent.get(gi) || null) : null;
          } else if (shortOk[i] !== 1 || (useDivergence && !hasStateFilters && bullDiv)) {
            pendingExit = true; pendingDiv = null;
          }
        }
      } else {
        const canLong = longOk[i] === 1 && (!useDivergence || bullDiv);
        const canShort = shortOk[i] === 1 && (!useDivergence || bearDiv);
        if (canLong) {
          pendingEntry = 1;
          pendingDiv = useDivergence ? (divLongEvent.get(gi) || null) : null;
        } else if (canShort) {
          pendingEntry = -1;
          pendingDiv = useDivergence ? (divShortEvent.get(gi) || null) : null;
        } else {
          pendingDiv = null;
        }
      }
    }

    if (pos !== 0) {
      const exitPx = pos === 1 ? c[n - 1] - slip : c[n - 1] + slip;
      addTrade(n - 1, epoch[n - 1], exitPx, 'end_of_data');
      pos = 0; entryLotSize = 0;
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
    let peak = -Infinity, maxDd = 0;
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
      sumAmt += t.pnl_amount; sumPts += t.pnl_points;
      if (t.pnl_amount > 0) { winsCount++; grossProfit += t.pnl_amount; sumWin += t.pnl_amount; curLoss = 0; }
      else if (t.pnl_amount < 0) { lossesCount++; grossLoss += t.pnl_amount; sumLoss += t.pnl_amount; curLoss++; if (curLoss > maxConsecLoss) maxConsecLoss = curLoss; }
      else curLoss = 0;
    }
    const nTrades = trades.length;
    const winRate = nTrades ? (winsCount / nTrades) * 100 : 0;
    const profitFactor = grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : null;
    const avgTrade = nTrades ? sumAmt / nTrades : 0;
    const avgWin = winsCount ? sumWin / winsCount : 0;
    const avgLoss = lossesCount ? sumLoss / lossesCount : 0;
    const stats = {
      net_pnl: round2(totalPnl), total_points: round2(nTrades ? sumPts : 0),
      return_pct: round2(totalReturnPct), cagr_pct: round2(cagrPct),
      max_drawdown_pct: round2(maxDd * 100), trades: nTrades,
      win_rate: round2(winRate), wins: winsCount, losses: lossesCount,
      profit_factor: profitFactor === null ? null : roundN(profitFactor, 3),
      avg_trade: round2(avgTrade), avg_win: round2(avgWin), avg_loss: round2(avgLoss),
      max_consec_losses: maxConsecLoss, exposure_pct: round2(exposurePct),
      buy_hold_pct: round2(buyHoldPct), final_equity: round2(finalEquity),
      capital: capital, bars_tested: n, years: round2(years),
    };

    // ------------------------------------------------------------ chart payload
    const chartStart = Math.max(0, n - MAX_CHART_BARS);
    const chartBars = n - chartStart;
    const bars = new Array(chartBars);
    for (let k = 0; k < chartBars; k++) {
      const i = chartStart + k;
      bars[k] = [epoch[i], round2(o[i]), round2(h[i]), round2(l[i]), round2(c[i])];
    }
    const emaSeries = [];
    for (const s of emaSlots) {
      const pts = [];
      for (let k = 0; k < chartBars; k++) {
        const i = chartStart + k;
        const v = s.vals[lo + i];
        if (Number.isFinite(v)) pts.push([epoch[i], round2(v)]);
      }
      emaSeries.push({ slot: s.slot, tf: s.src, period: s.period, points: pts });
    }
    const rsiSeries = [];
    for (const s of rsiSlots) {
      const pts = [];
      for (let k = 0; k < chartBars; k++) {
        const i = chartStart + k;
        const v = s.vals[lo + i];
        if (Number.isFinite(v)) pts.push([epoch[i], round2(v)]);
      }
      rsiSeries.push({ slot: s.slot, tf: s.src, period: s.period, long: s.long, short: s.short, points: pts });
    }
    const divRsiPoints = [];
    const divMarkers = [];
    if (useDivergence && divergence) {
      for (let k = 0; k < chartBars; k++) {
        const gi = lo + chartStart + k;
        const v = divergence.rsi[gi];
        if (Number.isFinite(v)) divRsiPoints.push([epoch[chartStart + k], round2(v)]);
      }
      const seen = new Set();
      for (const t of trades) {
        const d = t.entryDiv;
        if (!d) continue;
        const key = d.side + '|' + d.prev + '|' + d.pivot + '|' + d.confirm;
        if (seen.has(key)) continue;
        seen.add(key);
        const sideColor = d.side === 1 ? '#26a69a' : '#ef5350';
        const items = [
          { idx: d.prev, text: 'Prev pivot', shape: 'circle', color: '#8b949e' },
          { idx: d.pivot, text: 'Div pivot', shape: 'circle', color: sideColor },
          { idx: d.confirm, text: 'Confirm', shape: 'square', color: '#f59e0b' },
        ];
        for (const it of items) {
          if (it.idx < lo + chartStart || it.idx >= lo + n) continue;
          divMarkers.push({
            time: epoch[it.idx - lo],
            position: d.side === 1 ? 'belowBar' : 'aboveBar',
            color: it.color,
            shape: it.shape,
            text: it.text,
          });
        }
      }
      divMarkers.sort((a, b) => a.time - b.time);
    }
    const divergenceChart = useDivergence
      ? { period: p.div_rsi_period, pivot_width: p.div_pivot_width, points: divRsiPoints, markers: divMarkers }
      : null;

    const markers = [];
    for (const t of trades) {
      const ei = t.entry_idx, xi = t.exit_idx;
      if (ei >= chartStart) markers.push({ time: epoch[ei], position: t.side === 'long' ? 'belowBar' : 'aboveBar', color: t.side === 'long' ? '#26a69a' : '#ef5350', shape: t.side === 'long' ? 'arrowUp' : 'arrowDown', text: t.side === 'long' ? 'L' : 'S' });
      if (xi >= chartStart) markers.push({ time: epoch[xi], position: t.side === 'long' ? 'aboveBar' : 'belowBar', color: '#8b949e', shape: 'circle', text: 'X' });
    }
    for (const m of divMarkers) markers.push(m);
    markers.sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));

    const chart = {
      bars, ema_series: emaSeries, rsi_series: rsiSeries, markers, divergence: divergenceChart,
      chart_start_time: epoch[chartStart], chart_bars: chartBars,
      total_bars: n, truncated: chartStart > 0,
    };

    const equityCurve = [];
    if (n > MAX_EQUITY_POINTS) {
      let last = -1;
      for (let k = 0; k < MAX_EQUITY_POINTS; k++) {
        const idx = Math.round(k * (n - 1) / (MAX_EQUITY_POINTS - 1));
        if (idx !== last) { equityCurve.push([epoch[idx], round2(equity[idx])]); last = idx; }
      }
    } else {
      for (let i = 0; i < n; i++) equityCurve.push([epoch[i], round2(equity[i])]);
    }

    const publicTrades = trades.map((t) => ({
      side: t.side, signal_time: t.signal_time, entry_time: t.entry_time, entry_price: t.entry_price,
      exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      max_fav_points: t.max_fav_points, max_adv_points: t.max_adv_points,
      prev_candle_high: t.prev_candle_high, prev_candle_low: t.prev_candle_low,
      next_candle_high: t.next_candle_high, next_candle_low: t.next_candle_low,
      lot_size: t.lot_size, bars_held: t.bars_held, exit_reason: t.exit_reason,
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

  const api = { run, validateParams, loadTimeframe, DEFAULTS, TIMEFRAMES, INDICATOR_TFS };
  global.NiftyRsiEmaEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
