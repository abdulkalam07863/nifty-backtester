/* NIFTY 50 browser backtest engine (GitHub Pages static version).
 * Mirrors backtester.py: same resampled bars are prebuilt in data/nifty_*.bin.
 * Record layout (little-endian, 24 bytes): int32 epoch, int32 close_epoch,
 * int32 open_p, high_p, low_p, close_p (prices * 100).
 */
(function (global) {
  'use strict';

  const TIMEFRAMES = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D'];
  const LEVEL_TFS = ['1D', '240m', '60m', '30m', '15m', '10m', '5m', '3m', '2m', '1m'];
  const PIVOT_RULES = ['p', 'r1', 'r2'];
  const MAX_CHART_BARS = 12000;
  const MAX_EQUITY_POINTS = 2500;
  const REC = 24;

  const DEFAULTS = {
    timeframe: '5m', start: '2025-07-01', end: '2026-12-18',
    strategy: 'supertrend', indicator_mode: 'mixed', direction: 'both', exit_mode: 'fast',
    st1_mult: 3.5, st1_period: 14, st2_mult: 5.6, st2_period: 20,
    ema1: 10, ema2: 30, ema3: 100, rsi_period: 14,
    rsi_day_long: 50.0, rsi_day_short: 50.0, rsi_15_long: 50.0, rsi_15_short: 50.0,
    use_st1: true, use_st2: true, use_ema: true, use_ema1: true, use_ema2: true, use_ema3: true, use_rsi_day: false, use_rsi_15: false,
    mtf_rsi_tf1: '1D', mtf_rsi_period1: 14, mtf_rsi_long1: 50.0, mtf_rsi_short1: 50.0, mtf_rsi_use1: true,
    mtf_rsi_tf2: '240m', mtf_rsi_period2: 14, mtf_rsi_long2: 50.0, mtf_rsi_short2: 50.0, mtf_rsi_use2: true,
    mtf_rsi_tf3: '30m', mtf_rsi_period3: 14, mtf_rsi_long3: 50.0, mtf_rsi_short3: 50.0, mtf_rsi_use3: true,
    mtf_rsi_tf4: '15m', mtf_rsi_period4: 14, mtf_rsi_long4: 50.0, mtf_rsi_short4: 50.0, mtf_rsi_use4: true,
    mtf_rsi_tf5: '5m', mtf_rsi_period5: 14, mtf_rsi_long5: 50.0, mtf_rsi_short5: 50.0, mtf_rsi_use5: true,
    cpr_use1: true, cpr_tf1: '1D', cpr_width1: 0.5, cpr_use2: false, cpr_tf2: '240m', cpr_width2: 0.5,
    cpr_use3: false, cpr_tf3: '60m', cpr_width3: 0.5, cpr_use4: false, cpr_tf4: '15m', cpr_width4: 0.5,
    cpr_use5: false, cpr_tf5: '5m', cpr_width5: 0.5,
    pivot_use1: true, pivot_tf1: '1D', pivot_rule1: 'p', pivot_use2: false, pivot_tf2: '240m', pivot_rule2: 'p',
    pivot_use3: false, pivot_tf3: '60m', pivot_rule3: 'p', pivot_use4: false, pivot_tf4: '15m', pivot_rule4: 'p',
    pivot_use5: false, pivot_tf5: '5m', pivot_rule5: 'p',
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
  const cprRawCache = new Map();
  const pivotRawCache = new Map();
  const cprMapCache = new WeakMap();
  const pivotMapCache = new WeakMap();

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

  function wmaValues(values, period) {
    const n = values.length;
    const out = new Float64Array(n).fill(NaN);
    const w = new Float64Array(period);
    let denom = 0;
    for (let k = 0; k < period; k++) { w[k] = k + 1; denom += w[k]; }
    for (let i = period - 1; i < n; i++) {
      let s = 0;
      for (let k = 0; k < period; k++) s += values[i - period + 1 + k] * w[k];
      out[i] = s / denom;
    }
    return out;
  }

  function heikinAshi(open, high, low, close) {
    const n = close.length;
    const haClose = new Float64Array(n);
    const haOpen = new Float64Array(n);
    const haHigh = new Float64Array(n);
    const haLow = new Float64Array(n);
    for (let i = 0; i < n; i++) haClose[i] = (open[i] + high[i] + low[i] + close[i]) / 4;
    haOpen[0] = (open[0] + close[0]) / 2;
    for (let i = 1; i < n; i++) haOpen[i] = (haOpen[i-1] + haClose[i-1]) / 2;
    for (let i = 0; i < n; i++) {
      haHigh[i] = Math.max(high[i], haOpen[i], haClose[i]);
      haLow[i] = Math.min(low[i], haOpen[i], haClose[i]);
    }
    return { haOpen, haHigh, haLow, haClose };
  }

  function adxValues(high, low, close, period) {
    const n = close.length;
    const plusDm = new Float64Array(n);
    const minusDm = new Float64Array(n);
    const tr = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const up = high[i] - high[i-1];
      const down = low[i-1] - low[i];
      plusDm[i] = (up > down && up > 0) ? up : 0;
      minusDm[i] = (down > up && down > 0) ? down : 0;
      tr[i] = Math.max(high[i]-low[i], Math.abs(high[i]-close[i-1]), Math.abs(low[i]-close[i-1]));
    }
    const alpha = 1 / period;
    const atrS = new Float64Array(n);
    const plusS = new Float64Array(n);
    const minusS = new Float64Array(n);
    let aA=0,pA=0,mA=0, started=false;
    // ewm with min_periods: use cumulative then start output at period-1
    // simpler: apply ewm over all and mark finite after period
    for (let i = 0; i < n; i++) {
      if (i === 0) { aA = tr[i]; pA = plusDm[i]; mA = minusDm[i]; }
      else { aA = (1-alpha)*aA + alpha*tr[i]; pA = (1-alpha)*pA + alpha*plusDm[i]; mA = (1-alpha)*mA + alpha*minusDm[i]; }
      if (i >= period - 1) { atrS[i]=aA; plusS[i]=pA; minusS[i]=mA; }
    }
    const plusDi = new Float64Array(n).fill(NaN);
    const minusDi = new Float64Array(n).fill(NaN);
    const dx = new Float64Array(n).fill(NaN);
    for (let i = period - 1; i < n; i++) {
      if (atrS[i] > 0) {
        plusDi[i] = 100 * plusS[i] / atrS[i];
        minusDi[i] = 100 * minusS[i] / atrS[i];
      }
      const denom = plusDi[i] + minusDi[i];
      if (denom > 0) dx[i] = 100 * Math.abs(plusDi[i] - minusDi[i]) / denom;
      else dx[i] = 0;
    }
    // adx output with min_periods
    let adx2 = new Float64Array(n).fill(NaN);
    let a2 = 0, cnt = 0, started2 = false;
    for (let i = 0; i < n; i++) {
      const v = (i >= period - 1) ? dx[i] : NaN;
      if (Number.isFinite(v)) {
        cnt++;
        if (!started2) { a2 = v; started2 = true; }
        else a2 = (1-alpha)*a2 + alpha*v;
        if (cnt >= period) adx2[i] = a2;
      }
    }
    return { adx: adx2, plusDi, minusDi };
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

  // ------------------------------------------------------------ CPR and Pivot levels
  // CPR from a completed candle: P=(H+L+C)/3, BC=(H+L)/2, TC=2P-BC.
  // Width % = (Top - Bottom) / P * 100, where Top/Bottom are the CPR zone edges.
  function buildCprRaw(bars) {
    const n = bars.n;
    const p = new Float64Array(n), top = new Float64Array(n), bot = new Float64Array(n), width = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const h = bars.high[i], l = bars.low[i], c = bars.close[i];
      const pv = (h + l + c) / 3;
      const bc = (h + l) / 2;
      const tc = 2 * pv - bc;
      p[i] = pv; top[i] = Math.max(bc, tc); bot[i] = Math.min(bc, tc);
      width[i] = pv > 0 ? (Math.abs(tc - bc) / pv) * 100 : NaN;
    }
    return { p, top, bot, width };
  }

  // Classic floor pivots from a completed candle.
  function buildPivotRaw(bars) {
    const n = bars.n;
    const p = new Float64Array(n), r1 = new Float64Array(n), s1 = new Float64Array(n);
    const r2 = new Float64Array(n), s2 = new Float64Array(n), r3 = new Float64Array(n), s3 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const h = bars.high[i], l = bars.low[i], c = bars.close[i];
      const pv = (h + l + c) / 3;
      p[i] = pv;
      r1[i] = 2 * pv - l; s1[i] = 2 * pv - h;
      r2[i] = pv + (h - l); s2[i] = pv - (h - l);
      r3[i] = h + 2 * (pv - l); s3[i] = l - 2 * (h - pv);
    }
    return { p, r1, s1, r2, s2, r3, s3 };
  }

  function alignRawToBase(base, srcBars, raw) {
    const out = {};
    for (const k of Object.keys(raw)) out[k] = new Float64Array(base.n).fill(NaN);
    let j = -1;
    for (let i = 0; i < base.n; i++) {
      const sig = base.closeEpoch[i];
      while (j + 1 < srcBars.n && srcBars.closeEpoch[j + 1] <= sig) j++;
      if (j >= 0) {
        for (const k of Object.keys(raw)) out[k][i] = raw[k][j];
      }
    }
    return out;
  }

  function getCprMap(base, src, srcBars) {
    let bySrc = cprMapCache.get(base);
    if (!bySrc) { bySrc = new Map(); cprMapCache.set(base, bySrc); }
    let m = bySrc.get(src);
    if (!m) {
      let raw = cprRawCache.get(src);
      if (!raw) { raw = buildCprRaw(srcBars); cprRawCache.set(src, raw); }
      m = alignRawToBase(base, srcBars, raw);
      bySrc.set(src, m);
    }
    return m;
  }

  function getPivotMap(base, src, srcBars) {
    let bySrc = pivotMapCache.get(base);
    if (!bySrc) { bySrc = new Map(); pivotMapCache.set(base, bySrc); }
    let m = bySrc.get(src);
    if (!m) {
      let raw = pivotRawCache.get(src);
      if (!raw) { raw = buildPivotRaw(srcBars); pivotRawCache.set(src, raw); }
      m = alignRawToBase(base, srcBars, raw);
      bySrc.set(src, m);
    }
    return m;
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
    p.indicator_mode = String(p.indicator_mode || 'mixed').toLowerCase();
    if (!['rsi', 'supertrend', 'ema', 'mixed', 'cpr', 'pivot'].includes(p.indicator_mode)) {
      throw new Error('Indicator mode must be rsi, supertrend, ema, mixed, cpr or pivot');
    }
    if (p.strategy === 'cpr' || p.strategy === 'pivot') p.indicator_mode = p.strategy;
    if (p.indicator_mode === 'cpr' || p.indicator_mode === 'pivot') p.strategy = p.indicator_mode;
    if (!['supertrend', 'mtf_rsi', 'cpr', 'pivot', 'pob'].includes(p.strategy)) {
      throw new Error('Strategy must be supertrend, mtf_rsi, cpr or pivot');
    }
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
      p['cpr_tf' + i] = normMtfTf(p['cpr_tf' + i]);
      if (!LEVEL_TFS.includes(p['cpr_tf' + i])) throw new Error('Unsupported CPR timeframe: ' + p['cpr_tf' + i]);
      p['cpr_width' + i] = asNum(p['cpr_width' + i], 'CPR ' + i + ' max width %', 0, 100);
      p['cpr_use' + i] = asBool(p['cpr_use' + i]);
      p['pivot_tf' + i] = normMtfTf(p['pivot_tf' + i]);
      if (!LEVEL_TFS.includes(p['pivot_tf' + i])) throw new Error('Unsupported Pivot timeframe: ' + p['pivot_tf' + i]);
      p['pivot_rule' + i] = String(p['pivot_rule' + i]).toLowerCase();
      if (!PIVOT_RULES.includes(p['pivot_rule' + i])) throw new Error('Pivot rule must be p, r1 or r2');
      p['pivot_use' + i] = asBool(p['pivot_use' + i]);
    }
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

  // ------------------------------------------------------------ amberfs run
  async function runAmberfs(p) {
    const tf = p.timeframe;
    const startC = dateIntOf(p.start);
    const endC = dateIntOf(p.end);

    const base = await loadTimeframe(tf);

    // fixed indicators
    const blue = supertrendCore(base.high, base.low, base.close, 10, 4.1);
    const red = supertrendCore(base.high, base.low, base.close, 10, 4.6);
    const ema1000 = emaValues(base.close, 1000);
    const ema20 = emaValues(base.close, 20);
    const rsi14 = wilderRSI(base.close, 14);

    const nFull = base.n;
    const blueBullF = new Uint8Array(nFull);
    const blueBearF = new Uint8Array(nFull);
    const redBullF = new Uint8Array(nFull);
    const redBearF = new Uint8Array(nFull);
    for (let i = 0; i < nFull; i++) {
      const bl = blue.line[i], rl = red.line[i], cl = base.close[i];
      if (Number.isFinite(bl)) { blueBullF[i] = cl > bl ? 1 : 0; blueBearF[i] = cl < bl ? 1 : 0; }
      if (Number.isFinite(rl)) { redBullF[i] = cl > rl ? 1 : 0; redBearF[i] = cl < rl ? 1 : 0; }
    }
    const blueFlipUpF = new Uint8Array(nFull);
    const redFlipDownF = new Uint8Array(nFull);
    for (let i = 1; i < nFull; i++) {
      blueFlipUpF[i] = (blueBullF[i] === 1 && blueBullF[i-1] === 0) ? 1 : 0;
      redFlipDownF[i] = (redBearF[i] === 1 && redBearF[i-1] === 0) ? 1 : 0;
    }
    const buySignalF = new Uint8Array(nFull);
    const sellSignalF = new Uint8Array(nFull);
    for (let i = 1; i < nFull; i++) {
      const b0 = blue.line[i-1], r0 = red.line[i-1], b1 = blue.line[i], r1 = red.line[i];
      if (Number.isFinite(b0) && Number.isFinite(r0) && Number.isFinite(b1) && Number.isFinite(r1)) {
        if (b0 < r0 && b1 >= r1) buySignalF[i] = 1;
        if (b0 > r0 && b1 <= r1) sellSignalF[i] = 1;
      }
    }
    const genuineBuyF = new Uint8Array(nFull);
    const genuineSellF = new Uint8Array(nFull);
    // buyAnchor/sellAnchor previous
    for (let i = 1; i < nFull; i++) {
      const buyAnchorPrev = (blueFlipUpF[i-1] === 1 || buySignalF[i-1] === 1);
      const sellAnchorPrev = (redFlipDownF[i-1] === 1 || sellSignalF[i-1] === 1);
      if (buyAnchorPrev && Number.isFinite(red.line[i-1]) && base.high[i] > red.line[i-1]) genuineBuyF[i] = 1;
      if (sellAnchorPrev && Number.isFinite(blue.line[i-1]) && base.low[i] < blue.line[i-1]) genuineSellF[i] = 1;
    }

    const entryMode = 'Blue/Red Trend';
    const requireBoth = false;
    const useEma1000 = false;
    const useRsi = false;
    const rsiBullMin = 50.0;
    const rsiBearMax = 50.0;
    const slPct = 1.5;
    const tpPct = 3.0;
    const closeOnOpp = true;

    const longOkFull = new Uint8Array(nFull);
    const shortOkFull = new Uint8Array(nFull);
    const longExitTrigFull = new Uint8Array(nFull);
    const shortExitTrigFull = new Uint8Array(nFull);
    for (let i = 0; i < nFull; i++) {
      let rl = 0, rs = 0;
      if (entryMode === 'Blue/Red Trend') { rl = blueBullF[i]; rs = redBearF[i]; }
      else if (entryMode === 'Blue/Red Flips') { rl = blueFlipUpF[i]; rs = redFlipDownF[i]; }
      else if (entryMode === 'Genuine Only') { rl = genuineBuyF[i]; rs = genuineSellF[i]; }
      else if (entryMode === 'Crossovers') { rl = buySignalF[i]; rs = sellSignalF[i]; }
      else if (entryMode === 'Both') { rl = (genuineBuyF[i] || buySignalF[i]) ? 1 : 0; rs = (genuineSellF[i] || sellSignalF[i]) ? 1 : 0; }
      const alignL = (!requireBoth) || (blueBullF[i] === 1 && redBullF[i] === 1);
      const alignS = (!requireBoth) || (blueBearF[i] === 1 && redBearF[i] === 1);
      const emaL = (!useEma1000) || (Number.isFinite(ema1000[i]) && base.close[i] > ema1000[i]);
      const emaS = (!useEma1000) || (Number.isFinite(ema1000[i]) && base.close[i] < ema1000[i]);
      const rsiL = (!useRsi) || (Number.isFinite(rsi14[i]) && rsi14[i] >= rsiBullMin);
      const rsiS = (!useRsi) || (Number.isFinite(rsi14[i]) && rsi14[i] <= rsiBearMax);
      longOkFull[i] = (rl && alignL && emaL && rsiL) ? 1 : 0;
      shortOkFull[i] = (rs && alignS && emaS && rsiS) ? 1 : 0;
      longExitTrigFull[i] = (redFlipDownF[i] === 1 || sellSignalF[i] === 1) ? 1 : 0;
      shortExitTrigFull[i] = (blueFlipUpF[i] === 1 || buySignalF[i] === 1) ? 1 : 0;
    }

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
    const blueLine = blue.line.subarray(lo, hi);
    const redLine = red.line.subarray(lo, hi);
    const e1000 = ema1000.subarray(lo, hi);
    const e20 = ema20.subarray(lo, hi);
    const rsiArr = rsi14.subarray(lo, hi);
    const longOk = longOkFull.subarray(lo, hi);
    const shortOk = shortOkFull.subarray(lo, hi);
    const longExitTrig = longExitTrigFull.subarray(lo, hi);
    const shortExitTrig = shortExitTrigFull.subarray(lo, hi);

    const capital = p.capital;
    const qty = p.qty;
    const slip = p.slippage;
    const equity = new Float64Array(n);
    const trades = [];
    let pos = 0, entryPrice = 0, entryIdx = -1, entryEpoch = 0, entryLotSize = 0;
    let slPrice = 0, targetPrice = 0;
    let pendingEntry = 0, pendingExit = false;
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
        addTrade(i, epoch[i], exitPx, 'signal_exit');
        pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; pendingExit = false;
      }
      if (pendingEntry !== 0 && pos === 0) {
        pos = pendingEntry;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i; entryEpoch = epoch[i]; entryLotSize = niftyLotSize(epoch[i]);
        if (pos === 1) { slPrice = entryPrice * (1 - slPct / 100); targetPrice = entryPrice * (1 + tpPct / 100); }
        else { slPrice = entryPrice * (1 + slPct / 100); targetPrice = entryPrice * (1 - tpPct / 100); }
        pendingEntry = 0;
      }

      // immediate exits: SL / TP
      if (pos !== 0) {
        const long = pos === 1;
        let exitPx = null, reason = null;
        if (long) {
          if (slPrice && l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          else if (targetPrice && h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
        } else {
          if (slPrice && h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          else if (targetPrice && l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
        }
        if (exitPx !== null) {
          addTrade(i, closeEpoch[i], exitPx, reason);
          pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0;
        }
      }

      if (pos !== 0) inMarketBars++;
      const unreal = pos !== 0 ? pos * (c[i] - entryPrice) * qty * entryLotSize : 0;
      equity[i] = capital + realized + unreal;

      if (i === n - 1) break;

      if (pos !== 0) {
        if (closeOnOpp) {
          if (pos === 1) {
            if (shortOk[i] === 1 || longExitTrig[i] === 1) {
              pendingExit = true;
              if (shortOk[i] === 1) pendingEntry = -1;
            }
          } else {
            if (longOk[i] === 1 || shortExitTrig[i] === 1) {
              pendingExit = true;
              if (longOk[i] === 1) pendingEntry = 1;
            }
          }
        }
      } else {
        if (longOk[i] === 1) pendingEntry = 1;
        else if (shortOk[i] === 1) pendingEntry = -1;
      }
    }

    if (pos !== 0) {
      const exitPx = pos === 1 ? c[n - 1] - slip : c[n - 1] + slip;
      addTrade(n - 1, epoch[n - 1], exitPx, 'end_of_data');
      pos = 0; entryLotSize = 0;
      equity[n - 1] = capital + realized;
    }

    // stats
    const finalEquity = equity[n - 1];
    const totalPnl = finalEquity - capital;
    const totalReturnPct = capital ? (totalPnl / capital) * 100 : 0;
    const days = (epoch[n - 1] - epoch[0]) / 86400;
    const years = days / 365.25;
    const cagrPct = years > 0 && finalEquity > 0 && capital > 0 ? (Math.pow(finalEquity / capital, 1 / years) - 1) * 100 : 0;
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

    const chartStart = Math.max(0, n - MAX_CHART_BARS);
    const chartBars = n - chartStart;
    const bars = new Array(chartBars);
    const ema1Pts = [], ema2Pts = [];
    const stFastUp = new Array(chartBars), stFastDown = new Array(chartBars);
    const stSlowUp = new Array(chartBars), stSlowDown = new Array(chartBars);
    const rsiPts = [];
    for (let k = 0; k < chartBars; k++) {
      const i = chartStart + k;
      const t = epoch[i];
      bars[k] = [t, round2(o[i]), round2(h[i]), round2(l[i]), round2(c[i])];
      if (Number.isFinite(e1000[i])) ema1Pts.push([t, round2(e1000[i])]);
      if (Number.isFinite(e20[i])) ema2Pts.push([t, round2(e20[i])]);
      stFastUp[k] = [t, (Number.isFinite(blueLine[i]) && c[i] > blueLine[i]) ? round2(blueLine[i]) : null];
      stFastDown[k] = [t, (Number.isFinite(blueLine[i]) && c[i] < blueLine[i]) ? round2(blueLine[i]) : null];
      stSlowUp[k] = [t, (Number.isFinite(redLine[i]) && c[i] > redLine[i]) ? round2(redLine[i]) : null];
      stSlowDown[k] = [t, (Number.isFinite(redLine[i]) && c[i] < redLine[i]) ? round2(redLine[i]) : null];
      if (Number.isFinite(rsiArr[i])) rsiPts.push([t, round2(rsiArr[i])]);
    }
    const markers = [];
    for (const t of trades) {
      const ei = t.entry_idx, xi = t.exit_idx;
      if (ei >= chartStart) markers.push({ time: epoch[ei], position: t.side === 'long' ? 'belowBar' : 'aboveBar', color: t.side === 'long' ? '#26a69a' : '#ef5350', shape: t.side === 'long' ? 'arrowUp' : 'arrowDown', text: t.side === 'long' ? 'L' : 'S' });
      if (xi >= chartStart) markers.push({ time: epoch[xi], position: t.side === 'long' ? 'aboveBar' : 'belowBar', color: '#8b949e', shape: 'circle', text: 'X' });
    }
    markers.sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));
    const chart = {
      bars, ema1: ema1Pts, ema2: ema2Pts, ema3: [],
      st_fast_up: stFastUp, st_fast_down: stFastDown,
      st_slow_up: stSlowUp, st_slow_down: stSlowDown,
      rsi_day: rsiPts, rsi_15: [],
      chart_start_time: epoch[chartStart], chart_bars: chartBars,
      total_bars: n, truncated: chartStart > 0, markers,
    };

    const equityCurve = [];
    if (n > MAX_EQUITY_POINTS) {
      let last = -1;
      for (let k = 0; k < MAX_EQUITY_POINTS; k++) {
        const idx2 = Math.round(k * (n - 1) / (MAX_EQUITY_POINTS - 1));
        if (idx2 !== last) { equityCurve.push([epoch[idx2], round2(equity[idx2])]); last = idx2; }
      }
    } else {
      for (let i = 0; i < n; i++) equityCurve.push([epoch[i], round2(equity[i])]);
    }
        const publicTrades = trades.map((t) => ({
      side: t.side, signal_time: t.signal_time, entry_time: t.entry_time, entry_price: t.entry_price,
      exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      max_fav_points: t.max_fav_points, max_adv_points: t.max_adv_points,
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

  // ------------------------------------------------------------ heikin ashi run
  async function runHeikinAshi(p) {
    p = Object.assign({}, p);
    p.timeframe = '15m';
    const tf = '15m';
    const startC = dateIntOf(p.start);
    const endC = dateIntOf(p.end);

    const base = await loadTimeframe(tf);
    const { haOpen, haHigh, haLow, haClose } = heikinAshi(base.open, base.high, base.low, base.close);
    const { adx, plusDi, minusDi } = adxValues(base.high, base.low, base.close, 11);
    const rsi = wilderRSI(base.close, 9);
    const wma = wmaValues(base.close, 30);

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
    const haO = haOpen.subarray(lo, hi);
    const haH = haHigh.subarray(lo, hi);
    const haL = haLow.subarray(lo, hi);
    const haC = haClose.subarray(lo, hi);
    const adxS = adx.subarray(lo, hi);
    const pdiS = plusDi.subarray(lo, hi);
    const mdiS = minusDi.subarray(lo, hi);
    const rsiS = rsi.subarray(lo, hi);
    const wmaS = wma.subarray(lo, hi);

    const haStrongBull = (i) => {
      const body = haC[i] - haO[i];
      const rng = haH[i] - haL[i];
      if (body <= 0 || rng <= 0) return false;
      if (body < 0.5 * rng) return false;
      const lowerWick = Math.min(haO[i], haC[i]) - haL[i];
      if (lowerWick > 0.15 * body) return false;
      return true;
    };
    const haStrongBear = (i) => {
      const body = haO[i] - haC[i];
      const rng = haH[i] - haL[i];
      if (body <= 0 || rng <= 0) return false;
      if (body < 0.5 * rng) return false;
      const upperWick = haH[i] - Math.max(haO[i], haC[i]);
      if (upperWick > 0.15 * body) return false;
      return true;
    };

    const entryTimeAllowed = (i) => {
      const d = new Date(epoch[i] * 1000);
      const hhmm = d.getUTCHours() * 100 + d.getUTCMinutes();
      if (hhmm < 945) return false;
      if (1145 <= hhmm && hhmm <= 1300) return false;
      if (hhmm > 1415) return false;
      return true;
    };

    const capital = p.capital;
    const qty = p.qty;
    const slip = p.slippage;
    const equity = new Float64Array(n);
    const posArr = new Float64Array(n);
    const trades = [];
    let pos = 0, entryPrice = 0, entryIdx = -1, entryEpoch = 0, entryLotSize = 0;
    let slPrice = 0, targetPrice = 0;
    let pendingEntry = 0, pendingExit = false;
    let realized = 0, inMarketBars = 0;
    let consec = 0, prevConsec = 0;

    function addTrade(exitIdx, exitEpoch, exitPrice, reason) {
      const lotSize = entryLotSize || niftyLotSize(entryEpoch);
      const pnlPts = (exitPrice - entryPrice) * pos;
      const pnlAmt = pnlPts * qty * lotSize;
      realized += pnlAmt;
      trades.push({
        side: pos === 1 ? 'long' : 'short',
        signal_time: entryIdx > 0 ? fmtWall(epoch[entryIdx - 1], false) : fmtWall(entryEpoch, false),
        entry_time: fmtWall(entryEpoch, false),
        entry_price: round2(entryPrice),
        exit_time: fmtWall(exitEpoch, false),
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
        addTrade(i, epoch[i], exitPx, 'signal_exit');
        pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; pendingExit = false; consec = 0;
      }
      if (pendingEntry !== 0 && pos === 0) {
        pos = pendingEntry;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i; entryEpoch = epoch[i]; entryLotSize = niftyLotSize(epoch[i]);
        if (pos === 1) { slPrice = entryPrice * (1 - 0.005); targetPrice = entryPrice * (1 + 0.015); }
        else { slPrice = entryPrice * (1 + 0.005); targetPrice = entryPrice * (1 - 0.015); }
        pendingEntry = 0; consec = 0;
      }

      if (pos !== 0) {
        const long = pos === 1;
        let exitPx = null, reason = null;
        if (long) {
          if (l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          else if (h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
        } else {
          if (h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          else if (l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
        }
        if (exitPx === null && (i - entryIdx) >= 2 && i - 1 >= 0) {
          if (long && Number.isFinite(wmaS[i]) && Number.isFinite(wmaS[i-1]) && c[i] < wmaS[i] && c[i-1] >= wmaS[i-1]) { exitPx = c[i]; reason = 'wma_cross'; }
          if (!long && Number.isFinite(wmaS[i]) && Number.isFinite(wmaS[i-1]) && c[i] > wmaS[i] && c[i-1] <= wmaS[i-1]) { exitPx = c[i]; reason = 'wma_cross'; }
        }
        if (exitPx === null) {
          const lastOfDay = (i === n - 1) || (String(epoch[i]).slice(0,10) !== String(epoch[i+1]).slice(0,10));
          // compare dates by epoch day
          const dayI = Math.floor(epoch[i] / 86400);
          const dayNext = (i+1 < n) ? Math.floor(epoch[i+1] / 86400) : dayI;
          const lastOfDay2 = (i === n - 1) || (dayI !== dayNext);
          if (lastOfDay2) { exitPx = c[i]; reason = 'session_close'; }
        }
        if (exitPx !== null) {
          addTrade(i, closeEpoch[i], exitPx, reason);
          pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; consec = 0;
        }
      }

      if (pos !== 0) inMarketBars++;
      const unreal = pos !== 0 ? pos * (c[i] - entryPrice) * qty * entryLotSize : 0;
      equity[i] = capital + realized + unreal;
      posArr[i] = pos;

      if (i === n - 1) break;

      // evaluate conditions
      let longCond = false, shortCond = false;
      if (entryTimeAllowed(i) && Number.isFinite(adxS[i]) && Number.isFinite(rsiS[i]) && Number.isFinite(wmaS[i])) {
        const adxOk = 26 <= adxS[i] && adxS[i] <= 45;
        const adxRising = (i >= 3 && adxS[i] > adxS[i-1] && adxS[i-1] > adxS[i-2] && adxS[i-2] > adxS[i-3]);
        const rsiLong = rsiS[i] > 52;
        const rsiShort = rsiS[i] < 48;
        const diLong = (pdiS[i] - mdiS[i]) >= 6 && (i >= 1 && (pdiS[i]-mdiS[i]) > (pdiS[i-1]-mdiS[i-1]));
        const diShort = (mdiS[i] - pdiS[i]) >= 6 && (i >= 1 && (mdiS[i]-pdiS[i]) > (mdiS[i-1]-pdiS[i-1]));
        const trendLong = c[i] > wmaS[i];
        const trendShort = c[i] < wmaS[i];
        const haBull = haStrongBull(i);
        const haBear = haStrongBear(i);
        if (haBull && adxOk && adxRising && rsiLong && diLong && trendLong) longCond = true;
        if (haBear && adxOk && adxRising && rsiShort && diShort && trendShort) shortCond = true;
      }

      if (pos === 0) {
        if (longCond) {
          if (prevConsec === 1) consec += 1; else { consec = 1; prevConsec = 1; }
        } else if (shortCond) {
          if (prevConsec === -1) consec += 1; else { consec = 1; prevConsec = -1; }
        } else {
          consec = 0; prevConsec = 0;
        }
        if (consec === 3) {
          if (prevConsec === 1) pendingEntry = 1;
          else if (prevConsec === -1) pendingEntry = -1;
          consec = 0; prevConsec = 0;
        }
      } else {
        consec = 0; prevConsec = 0;
      }
    }

    if (pos !== 0) {
      const exitPx = pos === 1 ? c[n-1] - slip : c[n-1] + slip;
      addTrade(n-1, epoch[n-1], exitPx, 'end_of_data');
      pos = 0; entryLotSize = 0;
      equity[n-1] = capital + realized;
    }

    // finalize using ha finalize style (inline stats/chart)
    return finalizeHaResult(p, tf, n, epoch, o, h, l, c, trades, equity, posArr, wmaS, rsiS, haC);
  }

  function finalizeHaResult(p, tf, n, epoch, o, h, l, c, trades, equity, posArr, wmaS, rsiS, haC) {
    const capital = p.capital;
    const finalEquity = equity[n-1];
    const totalPnl = finalEquity - capital;
    const totalReturnPct = capital ? (totalPnl / capital) * 100 : 0;
    const days = (epoch[n-1] - epoch[0]) / 86400;
    const years = days / 365.25;
    const cagrPct = years > 0 && finalEquity > 0 && capital > 0 ? (Math.pow(finalEquity / capital, 1 / years) - 1) * 100 : 0;
    let peak = -Infinity, maxDd = 0, inMarketBars = 0;
    for (let i = 0; i < n; i++) { if (posArr[i] !== 0) inMarketBars++; if (equity[i] > peak) peak = equity[i]; const dd = peak > 0 ? (equity[i]-peak)/peak : 0; if (dd < maxDd) maxDd = dd; }
    const exposurePct = n ? (inMarketBars / n) * 100 : 0;
    const buyHoldPct = n && c[0] ? (c[n-1]/c[0]-1)*100 : 0;
    let grossProfit=0,grossLoss=0,winsCount=0,lossesCount=0;
    let sumAmt=0,sumWin=0,sumLoss=0,sumPts=0;
    let curLoss=0,maxConsecLoss=0;
    for (const t of trades) {
      sumAmt += t.pnl_amount; sumPts += t.pnl_points;
      if (t.pnl_amount > 0) { winsCount++; grossProfit += t.pnl_amount; sumWin += t.pnl_amount; curLoss=0; }
      else if (t.pnl_amount < 0) { lossesCount++; grossLoss += t.pnl_amount; sumLoss += t.pnl_amount; curLoss++; if (curLoss>maxConsecLoss) maxConsecLoss=curLoss; }
      else curLoss=0;
    }
    const nTrades = trades.length;
    const winRate = nTrades ? (winsCount/nTrades)*100 : 0;
    const profitFactor = grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : null;
    const avgTrade = nTrades ? sumAmt/nTrades : 0;
    const avgWin = winsCount ? sumWin/winsCount : 0;
    const avgLoss = lossesCount ? sumLoss/lossesCount : 0;
    const stats = {
      net_pnl: round2(totalPnl), total_points: round2(nTrades ? sumPts : 0),
      return_pct: round2(totalReturnPct), cagr_pct: round2(cagrPct),
      max_drawdown_pct: round2(maxDd*100), trades: nTrades,
      win_rate: round2(winRate), wins: winsCount, losses: lossesCount,
      profit_factor: profitFactor === null ? null : roundN(profitFactor, 3),
      avg_trade: round2(avgTrade), avg_win: round2(avgWin), avg_loss: round2(avgLoss),
      max_consec_losses: maxConsecLoss, exposure_pct: round2(exposurePct),
      buy_hold_pct: round2(buyHoldPct), final_equity: round2(finalEquity),
      capital: capital, bars_tested: n, years: round2(years),
    };
    const chartStart = Math.max(0, n - MAX_CHART_BARS);
    const chartBars = n - chartStart;
    const bars = new Array(chartBars);
    const ema1Pts = [];
    const rsiPts = [];
    const wmaPts = [];
    for (let k = 0; k < chartBars; k++) {
      const i = chartStart + k;
      const t = epoch[i];
      bars[k] = [t, round2(o[i]), round2(h[i]), round2(l[i]), round2(c[i])];
      if (Number.isFinite(wmaS[i])) wmaPts.push([t, round2(wmaS[i])]);
      if (Number.isFinite(rsiS[i])) rsiPts.push([t, round2(rsiS[i])]);
    }
    const markers = [];
    for (const t of trades) {
      const ei = t.entry_idx, xi = t.exit_idx;
      if (ei >= chartStart) markers.push({ time: epoch[ei], position: t.side === 'long' ? 'belowBar' : 'aboveBar', color: t.side === 'long' ? '#26a69a' : '#ef5350', shape: t.side === 'long' ? 'arrowUp' : 'arrowDown', text: t.side === 'long' ? 'L' : 'S' });
      if (xi >= chartStart) markers.push({ time: epoch[xi], position: t.side === 'long' ? 'aboveBar' : 'belowBar', color: '#8b949e', shape: 'circle', text: 'X' });
    }
    markers.sort((a,b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));
    const chart = {
      bars, ema1: wmaPts, ema2: [], ema3: [],
      st_fast_up: [], st_fast_down: [], st_slow_up: [], st_slow_down: [],
      rsi_day: rsiPts, rsi_15: [],
      chart_start_time: epoch[chartStart], chart_bars: chartBars,
      total_bars: n, truncated: chartStart > 0, markers,
    };
    const equityCurve = [];
    if (n > MAX_EQUITY_POINTS) {
      let last = -1;
      for (let k = 0; k < MAX_EQUITY_POINTS; k++) {
        const idx2 = Math.round(k * (n - 1) / (MAX_EQUITY_POINTS - 1));
        if (idx2 !== last) { equityCurve.push([epoch[idx2], round2(equity[idx2])]); last = idx2; }
      }
    } else {
      for (let i = 0; i < n; i++) equityCurve.push([epoch[i], round2(equity[i])]);
    }
        const publicTrades = trades.map((t) => ({
      side: t.side, signal_time: t.signal_time, entry_time: t.entry_time, entry_price: t.entry_price,
      exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      max_fav_points: t.max_fav_points, max_adv_points: t.max_adv_points,
      lot_size: t.lot_size,
      bars_held: t.bars_held, exit_reason: t.exit_reason,
    }));
    const meta = {
      timeframe: tf, from: p.start, to: p.end,
      bars_tested: n, chart_bars: chartBars, chart_truncated: chartStart > 0,
      first_bar: fmtWall(epoch[0], false),
      last_bar: fmtWall(epoch[n-1], false),
      params: Object.assign({}, p),
    };
    return { meta, stats, chart, equity: equityCurve, trades: publicTrades };
  }

  // ------------------------------------------------------------ run
  async function run(raw) {
    const p = validateParams(raw);
    if (p.strategy === 'heikin_ashi_adx_rsi') return runHeikinAshi(p);
    if (p.strategy === 'amberfs') return runAmberfs(p);
    if (p.strategy === 'cpr' || p.strategy === 'pivot' || p.strategy === 'pob') return runLevels(p);
    if (p.strategy === 'mtf_rsi') return runMtfRsi(p);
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
    const closeEpoch = base.closeEpoch.subarray(lo, hi);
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
        const _useEmaAny = !!(p.use_ema1 || p.use_ema2 || p.use_ema3);
        if (_useEmaAny) {
          let _eb = true, _es = true;
          if (p.use_ema1) {
            if (!Number.isFinite(e1[i])) { _eb = false; _es = false; }
            else { if (!(c[i] > e1[i])) _eb = false; if (!(c[i] < e1[i])) _es = false; }
          }
          if (p.use_ema2) {
            if (!Number.isFinite(e2[i])) { _eb = false; _es = false; }
            else { if (!(c[i] > e2[i])) _eb = false; if (!(c[i] < e2[i])) _es = false; }
          }
          if (p.use_ema3) {
            if (!Number.isFinite(e3[i])) { _eb = false; _es = false; }
            else { if (!(c[i] > e3[i])) _eb = false; if (!(c[i] < e3[i])) _es = false; }
          }
          if (p.use_ema1 && p.use_ema2) {
            if (!(e1[i] > e2[i])) _eb = false; if (!(e1[i] < e2[i])) _es = false;
          }
          if (p.use_ema2 && p.use_ema3) {
            if (!(e2[i] > e3[i])) _eb = false; if (!(e2[i] < e3[i])) _es = false;
          }
          if (p.use_ema1 && p.use_ema3 && !p.use_ema2) {
            if (!(e1[i] > e3[i])) _eb = false; if (!(e1[i] < e3[i])) _es = false;
          }
          if (!_eb) lb = false;
          if (!_es) sb = false;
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
    let pendingSignalLow = 0;
    let pendingSignalHigh = 0;
    let maxFav = 0;
    let maxAdv = 0;
    let realized = 0;
    let inMarketBars = 0;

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
        // Do not enter if the open is already beyond the Supertrend trail
        // level: the setup has failed at the open, so a same-bar exit at
        // that level would be a phantom fill.
        const trailLineNow = i > 0 ? lFast[i - 1] : NaN;
        const gapInvalid = p.exit_mode === 'supertrend_trail' && Number.isFinite(trailLineNow) &&
          ((pendingEntry === 1 && o[i] <= trailLineNow) || (pendingEntry === -1 && o[i] >= trailLineNow));
        if (gapInvalid) {
          pendingEntry = 0;
        } else {
        pos = pendingEntry;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i;
        entryEpoch = epoch[i];
        entryLotSize = niftyLotSize(epoch[i]);
        if (p.exit_mode === 'candle_buffer') slPrice = pos === 1 ? pendingSignalLow - p.sl_points : pendingSignalHigh + p.sl_points;
        else if (p.use_sl) slPrice = pos === 1 ? entryPrice - p.sl_points : entryPrice + p.sl_points;
        else slPrice = 0;
        maxFav = 0; maxAdv = 0;
        if (p.use_target) targetPrice = pos === 1 ? entryPrice + p.target_points : entryPrice - p.target_points;
        else targetPrice = 0;
        if (p.exit_mode === 'atr_trail' && atrTrail) {
          const a = i > 0 ? atrTrail[i - 1] : NaN;
          if (Number.isFinite(a)) trailPrice = pos === 1 ? entryPrice - p.atr_trail_mult * a : entryPrice + p.atr_trail_mult * a;
          else trailPrice = 0;
        } else {
          trailPrice = 0;
        }
        pendingEntry = 0;
        }
      }

      // Immediate exits: stop loss, target, Supertrend trail, ATR trail.
      if (pos !== 0) {
        const long = pos === 1;
        let exitPx = null;
        let reason = null;
        const slActive = p.use_sl || p.exit_mode === 'candle_buffer';
        if (slActive && slPrice) {
          if (long) {
            if (o[i] <= slPrice) { exitPx = o[i]; reason = 'stop_loss'; }
            else if (l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          } else {
            if (o[i] >= slPrice) { exitPx = o[i]; reason = 'stop_loss'; }
            else if (h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          }
        }
        if (exitPx === null && p.use_target && targetPrice) {
          if (long) {
            if (o[i] >= targetPrice) { exitPx = o[i]; reason = 'target'; }
            else if (h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          } else {
            if (o[i] <= targetPrice) { exitPx = o[i]; reason = 'target'; }
            else if (l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          }
        }
        // Use the previous bar's Supertrend line as the trailing stop level.
        // The current bar's line is only known after the bar closes, so using
        // it inside the same bar is lookahead bias. A gap through the stop
        // fills at the bar open, not at the stale stop level.
        if (exitPx === null && p.exit_mode === 'supertrend_trail') {
          const line = i > 0 ? lFast[i - 1] : NaN;
          if (Number.isFinite(line)) {
            if (long) {
              if (o[i] <= line) { exitPx = o[i]; reason = 'supertrend_trail'; }
              else if (l[i] <= line) { exitPx = line; reason = 'supertrend_trail'; }
            } else {
              if (o[i] >= line) { exitPx = o[i]; reason = 'supertrend_trail'; }
              else if (h[i] >= line) { exitPx = line; reason = 'supertrend_trail'; }
            }
          }
        }
        // Lag the ATR and the ratchet inputs by one bar: the current bar's
        // ATR/high are only known after the bar closes (lookahead bias).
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
        if (exitPx !== null) {
          const favExit = long ? (exitPx - entryPrice) : (entryPrice - exitPx);
          const advExit = long ? (entryPrice - exitPx) : (exitPx - entryPrice);
          if (favExit > maxFav) maxFav = favExit;
          if (advExit > maxAdv) maxAdv = advExit;
          addTrade(i, closeEpoch[i], exitPx, reason);
          pos = 0;
          entryLotSize = 0;
          slPrice = 0;
          targetPrice = 0;
          trailPrice = 0;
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

      if (pos !== 0) {
        if (p.exit_mode === 'fast' || p.exit_mode === 'slow') {
          const flip = p.exit_mode === 'slow' ? (tSlow[i] === -pos) : (tFast[i] === -pos);
          if (flip) pendingExit = true;
        } else if (p.strategy === 'triple_ema') {
          const broken = (pos === 1 && !emaBull[i]) || (pos === -1 && !emaBear[i]);
          if (broken) pendingExit = true;
        }
      } else {
        if (longOk[i]) { pendingEntry = 1; pendingSignalLow = l[i]; pendingSignalHigh = h[i]; }
        else if (shortOk[i]) { pendingEntry = -1; pendingSignalLow = l[i]; pendingSignalHigh = h[i]; }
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
      side: t.side, signal_time: t.signal_time, entry_time: t.entry_time, entry_price: t.entry_price,
      exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      max_fav_points: t.max_fav_points, max_adv_points: t.max_adv_points,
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

  async function runLevels(p) {
    const tf = p.timeframe;
    const isCpr = p.strategy === 'cpr';
    const isPob = p.strategy === 'pob';
    const startC = dateIntOf(p.start);
    const endC = dateIntOf(p.end);

    const base = await loadTimeframe(tf);

    const longOkFull = new Uint8Array(base.n).fill(0);
    const shortOkFull = new Uint8Array(base.n).fill(0);
    if (isPob) {
      const buyLevel = Number(p.pob_buy_level) || 0;
      const sellLevel = Number(p.pob_sell_level) || 0;
      for (let i = 0; i < base.n; i++) {
        if (buyLevel !== 0 && base.close[i] > buyLevel) longOkFull[i] = 1;
        if (sellLevel !== 0 && base.close[i] < sellLevel) shortOkFull[i] = 1;
      }
    } else {
      const slots = [];
      for (let i = 1; i <= 5; i++) {
        if (isCpr) {
          slots.push({
            idx: i, use: !!p['cpr_use' + i], src: normMtfTf(p['cpr_tf' + i]),
            width: Number(p['cpr_width' + i]),
          });
        } else {
          slots.push({
            idx: i, use: !!p['pivot_use' + i], src: normMtfTf(p['pivot_tf' + i]),
            rule: String(p['pivot_rule' + i] || 'p').toLowerCase(),
          });
        }
      }
      longOkFull.fill(1);
      shortOkFull.fill(1);
      let anySlot = false;
      for (const slot of slots) {
        if (!slot.use) continue;
        anySlot = true;
        const srcBars = await loadSourceBars(slot.src);
        if (isCpr) {
          const m = getCprMap(base, slot.src, srcBars);
          const maxW = Number.isFinite(slot.width) ? slot.width : 0;
          for (let i = 0; i < base.n; i++) {
            const wOk = maxW <= 0 || (Number.isFinite(m.width[i]) && m.width[i] <= maxW + 1e-9);
            if (!(wOk && Number.isFinite(m.top[i]) && base.close[i] > m.top[i])) longOkFull[i] = 0;
            if (!(wOk && Number.isFinite(m.bot[i]) && base.close[i] < m.bot[i])) shortOkFull[i] = 0;
          }
        } else {
          const m = getPivotMap(base, slot.src, srcBars);
          const lvL = slot.rule === 'r1' ? m.r1 : (slot.rule === 'r2' ? m.r2 : m.p);
          const lvS = slot.rule === 'r1' ? m.s1 : (slot.rule === 'r2' ? m.s2 : m.p);
          for (let i = 0; i < base.n; i++) {
            if (!(Number.isFinite(lvL[i]) && base.close[i] > lvL[i])) longOkFull[i] = 0;
            if (!(Number.isFinite(lvS[i]) && base.close[i] < lvS[i])) shortOkFull[i] = 0;
          }
        }
      }
      if (!anySlot) { longOkFull.fill(0); shortOkFull.fill(0); }
    }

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

    const allowLong = p.direction === 'both' || p.direction === 'long';
    const allowShort = p.direction === 'both' || p.direction === 'short';
    const longOkF = new Uint8Array(n);
    const shortOkF = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      longOkF[i] = (allowLong && longOkFull[lo + i] === 1) ? 1 : 0;
      shortOkF[i] = (allowShort && shortOkFull[lo + i] === 1) ? 1 : 0;
    }

    const capital = p.capital;
    const qty = p.qty;
    const slip = p.slippage;
    const isPobLocal = p.strategy === 'pob';
    const useSl = isPobLocal ? (Number(p.pob_stop_points) > 0) : !!p.use_sl;
    const useTarget = isPobLocal ? (Number(p.pob_target_long) > 0 || Number(p.pob_target_short) > 0) : !!p.use_target;
    const slPoints = isPobLocal ? (Number(p.pob_stop_points) || 0) : p.sl_points;
    const targetPoints = isPobLocal ? 0 : p.target_points;
    const pobTargetLong = isPobLocal ? (Number(p.pob_target_long) || 0) : 0;
    const pobTargetShort = isPobLocal ? (Number(p.pob_target_short) || 0) : 0;

    const equity = new Float64Array(n);
    const trades = [];
    let pos = 0, entryPrice = 0, entryIdx = -1, entryEpoch = 0, entryLotSize = 0;
    let slPrice = 0, targetPrice = 0;
    let pendingEntry = 0, pendingExit = false;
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
        addTrade(i, epoch[i], exitPx, 'signal_exit');
        pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; pendingExit = false;
      }
      if (pendingEntry !== 0 && pos === 0) {
        pos = pendingEntry;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i; entryEpoch = epoch[i]; entryLotSize = niftyLotSize(epoch[i]);
        if (useSl) slPrice = pos === 1 ? entryPrice - slPoints : entryPrice + slPoints;
        if (useTarget) targetPrice = pos === 1 ? entryPrice + targetPoints : entryPrice - targetPoints;
        if (isPobLocal) {
          if (pos === 1 && pobTargetLong > 0) targetPrice = pobTargetLong;
          if (pos === -1 && pobTargetShort > 0) targetPrice = pobTargetShort;
        }
        pendingEntry = 0;
      }

      if (pos !== 0) {
        const long = pos === 1;
        let exitPx = null, reason = null;
        if (useSl && slPrice) {
          if (long && l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          else if (!long && h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
        }
        if (exitPx === null && useTarget && targetPrice) {
          if (long && h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          else if (!long && l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
        }
        if (exitPx !== null) {
          addTrade(i, closeEpoch[i], exitPx, reason);
          pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0;
        }
      }

      if (pos !== 0) inMarketBars++;
      const unreal = pos !== 0 ? pos * (c[i] - entryPrice) * qty * entryLotSize : 0;
      equity[i] = capital + realized + unreal;

      if (i === n - 1) break;

      if (pos !== 0) {
        if (pos === 1) {
          if (shortOkF[i] === 1) { pendingExit = true; pendingEntry = -1; }
          else if (longOkF[i] !== 1) { pendingExit = true; }
        } else {
          if (longOkF[i] === 1) { pendingExit = true; pendingEntry = 1; }
          else if (shortOkF[i] !== 1) { pendingExit = true; }
        }
      } else {
        if (longOkF[i] === 1) pendingEntry = 1;
        else if (shortOkF[i] === 1) pendingEntry = -1;
      }
    }

    if (pos !== 0) {
      const exitPx = pos === 1 ? c[n - 1] - slip : c[n - 1] + slip;
      addTrade(n - 1, epoch[n - 1], exitPx, 'end_of_data');
      pos = 0; entryLotSize = 0;
      equity[n - 1] = capital + realized;
    }

    const finalEquity = equity[n - 1];
    const totalPnl = finalEquity - capital;
    const totalReturnPct = capital ? (totalPnl / capital) * 100 : 0;
    const days = (epoch[n - 1] - epoch[0]) / 86400;
    const years = days / 365.25;
    const cagrPct = years > 0 && finalEquity > 0 && capital > 0 ? (Math.pow(finalEquity / capital, 1 / years) - 1) * 100 : 0;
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

    const chartStart = Math.max(0, n - MAX_CHART_BARS);
    const chartBars = n - chartStart;
    const bars = new Array(chartBars);
    for (let k = 0; k < chartBars; k++) {
      const i = chartStart + k;
      bars[k] = [epoch[i], round2(o[i]), round2(h[i]), round2(l[i]), round2(c[i])];
    }
    const markers = [];
    for (const t of trades) {
      const ei = t.entry_idx, xi = t.exit_idx;
      if (ei >= chartStart) markers.push({ time: epoch[ei], position: t.side === 'long' ? 'belowBar' : 'aboveBar', color: t.side === 'long' ? '#26a69a' : '#ef5350', shape: t.side === 'long' ? 'arrowUp' : 'arrowDown', text: t.side === 'long' ? 'L' : 'S' });
      if (xi >= chartStart) markers.push({ time: epoch[xi], position: t.side === 'long' ? 'aboveBar' : 'belowBar', color: '#8b949e', shape: 'circle', text: 'X' });
    }
    markers.sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));
    const chart = {
      bars, ema1: [], ema2: [], ema3: [],
      st_fast_up: [], st_fast_down: [], st_slow_up: [], st_slow_down: [],
      rsi_day: [], rsi_15: [],
      chart_start_time: epoch[chartStart], chart_bars: chartBars,
      total_bars: n, truncated: chartStart > 0, markers,
    };

    const equityCurve = [];
    if (n > MAX_EQUITY_POINTS) {
      let last = -1;
      for (let k = 0; k < MAX_EQUITY_POINTS; k++) {
        const idx2 = Math.round(k * (n - 1) / (MAX_EQUITY_POINTS - 1));
        if (idx2 !== last) { equityCurve.push([epoch[idx2], round2(equity[idx2])]); last = idx2; }
      }
    } else {
      for (let i = 0; i < n; i++) equityCurve.push([epoch[i], round2(equity[i])]);
    }
    const publicTrades = trades.map((t) => ({
      side: t.side, signal_time: t.signal_time, entry_time: t.entry_time, entry_price: t.entry_price,
      exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      max_fav_points: t.max_fav_points, max_adv_points: t.max_adv_points,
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

  async function runMtfRsi(p) {
    const tf = p.timeframe;
    const startC = dateIntOf(p.start);
    const endC = dateIntOf(p.end);

    const base = await loadTimeframe(tf);

    // Build slots
    const slots = [];
    for (let i = 1; i <= 5; i++) {
      slots.push({
        idx: i,
        use: !!p['mtf_rsi_use' + i],
        src: normMtfTf(p['mtf_rsi_tf' + i]),
        period: p['mtf_rsi_period' + i],
        long: p['mtf_rsi_long' + i],
        short: p['mtf_rsi_short' + i],
      });
    }

    // Load source bars and compute RSI aligned to base (trade bars)
    const slotRsi = []; // {slot, rsi: Float64Array aligned to base.n or null}
    for (const slot of slots) {
      if (slot.use) {
        const srcBars = await loadSourceBars(slot.src);
        const rsiArr = mapRsi(base, slot.src, srcBars, slot.period);
        slotRsi.push({ slot, rsi: rsiArr });
      } else {
        slotRsi.push({ slot, rsi: null });
      }
    }

    // long_ok / short_ok on full trade history
    const longOkFull = new Uint8Array(base.n).fill(1);
    const shortOkFull = new Uint8Array(base.n).fill(1);
    for (const { slot, rsi } of slotRsi) {
      if (!slot.use) continue;
      for (let i = 0; i < base.n; i++) {
        const v = rsi[i];
        if (!(Number.isFinite(v) && v > slot.long)) longOkFull[i] = 0;
        if (!(Number.isFinite(v) && v < slot.short)) shortOkFull[i] = 0;
      }
    }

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
    const longOk = longOkFull.subarray(lo, hi);
    const shortOk = shortOkFull.subarray(lo, hi);

    // direction filter
    const allowLong = p.direction === 'both' || p.direction === 'long';
    const allowShort = p.direction === 'both' || p.direction === 'short';
    const longOkF = new Uint8Array(n);
    const shortOkF = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      longOkF[i] = (allowLong && longOk[i] === 1) ? 1 : 0;
      shortOkF[i] = (allowShort && shortOk[i] === 1) ? 1 : 0;
    }

    // RSI arrays for chart (first and last enabled slots)
    const enabledSlots = slotRsi.filter((x) => x.slot.use);
    let rsiChartA = null, rsiChartB = null;
    if (enabledSlots.length > 0) {
      rsiChartA = enabledSlots[0].rsi.subarray(lo, hi);
      rsiChartB = (enabledSlots.length > 1 ? enabledSlots[enabledSlots.length - 1].rsi : enabledSlots[0].rsi).subarray(lo, hi);
    }

    const capital = p.capital;
    const qty = p.qty;
    const slip = p.slippage;
    const useSl = !!p.use_sl;
    const useTarget = !!p.use_target;
    const slPoints = p.sl_points;
    const targetPoints = p.target_points;

    const equity = new Float64Array(n);
    const posArr = new Float64Array(n);
    const trades = [];
    let pos = 0, entryPrice = 0, entryIdx = -1, entryEpoch = 0, entryLotSize = 0;
    let slPrice = 0, targetPrice = 0;
    let pendingEntry = 0, pendingExit = false;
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
        addTrade(i, epoch[i], exitPx, 'signal_exit');
        pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; pendingExit = false;
      }
      if (pendingEntry !== 0 && pos === 0) {
        pos = pendingEntry;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i; entryEpoch = epoch[i]; entryLotSize = niftyLotSize(epoch[i]);
        if (useSl) slPrice = pos === 1 ? entryPrice - slPoints : entryPrice + slPoints;
        if (useTarget) targetPrice = pos === 1 ? entryPrice + targetPoints : entryPrice - targetPoints;
        pendingEntry = 0;
      }

      if (pos !== 0) {
        const long = pos === 1;
        let exitPx = null, reason = null;
        if (useSl && slPrice) {
          if (long && l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
          else if (!long && h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
        }
        if (exitPx === null && useTarget && targetPrice) {
          if (long && h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          else if (!long && l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
        }
        if (exitPx !== null) {
          addTrade(i, closeEpoch[i], exitPx, reason);
          pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0;
        }
      }

      if (pos !== 0) inMarketBars++;
      const unreal = pos !== 0 ? pos * (c[i] - entryPrice) * qty * entryLotSize : 0;
      equity[i] = capital + realized + unreal;
      posArr[i] = pos;

      if (i === n - 1) break;

      // evaluate signals at close for next bar
      if (pos !== 0) {
        if (pos === 1) {
          if (shortOkF[i] === 1) { pendingExit = true; pendingEntry = -1; }
          else if (longOkF[i] !== 1) { pendingExit = true; }
        } else {
          if (longOkF[i] === 1) { pendingExit = true; pendingEntry = 1; }
          else if (shortOkF[i] !== 1) { pendingExit = true; }
        }
      } else {
        if (longOkF[i] === 1) pendingEntry = 1;
        else if (shortOkF[i] === 1) pendingEntry = -1;
      }
    }

    if (pos !== 0) {
      const exitPx = pos === 1 ? c[n - 1] - slip : c[n - 1] + slip;
      addTrade(n - 1, epoch[n - 1], exitPx, 'end_of_data');
      pos = 0; entryLotSize = 0;
      equity[n - 1] = capital + realized;
    }

    // stats
    const finalEquity = equity[n - 1];
    const totalPnl = finalEquity - capital;
    const totalReturnPct = capital ? (totalPnl / capital) * 100 : 0;
    const days = (epoch[n - 1] - epoch[0]) / 86400;
    const years = days / 365.25;
    const cagrPct = years > 0 && finalEquity > 0 && capital > 0 ? (Math.pow(finalEquity / capital, 1 / years) - 1) * 100 : 0;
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

    // chart
    const chartStart = Math.max(0, n - MAX_CHART_BARS);
    const chartBars = n - chartStart;
    const bars = new Array(chartBars);
    const rsiAPts = [], rsiBPts = [];
    for (let k = 0; k < chartBars; k++) {
      const i = chartStart + k;
      const t = epoch[i];
      bars[k] = [t, round2(o[i]), round2(h[i]), round2(l[i]), round2(c[i])];
      if (rsiChartA && Number.isFinite(rsiChartA[i])) rsiAPts.push([t, round2(rsiChartA[i])]);
      if (rsiChartB && Number.isFinite(rsiChartB[i])) rsiBPts.push([t, round2(rsiChartB[i])]);
    }
    const markers = [];
    for (const t of trades) {
      const ei = t.entry_idx, xi = t.exit_idx;
      if (ei >= chartStart) markers.push({ time: epoch[ei], position: t.side === 'long' ? 'belowBar' : 'aboveBar', color: t.side === 'long' ? '#26a69a' : '#ef5350', shape: t.side === 'long' ? 'arrowUp' : 'arrowDown', text: t.side === 'long' ? 'L' : 'S' });
      if (xi >= chartStart) markers.push({ time: epoch[xi], position: t.side === 'long' ? 'aboveBar' : 'belowBar', color: '#8b949e', shape: 'circle', text: 'X' });
    }
    markers.sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));
    const chart = {
      bars, ema1: [], ema2: [], ema3: [],
      st_fast_up: [], st_fast_down: [], st_slow_up: [], st_slow_down: [],
      rsi_day: rsiAPts, rsi_15: rsiBPts,
      chart_start_time: epoch[chartStart], chart_bars: chartBars,
      total_bars: n, truncated: chartStart > 0, markers,
    };

    const equityCurve = [];
    if (n > MAX_EQUITY_POINTS) {
      let last = -1;
      for (let k = 0; k < MAX_EQUITY_POINTS; k++) {
        const idx2 = Math.round(k * (n - 1) / (MAX_EQUITY_POINTS - 1));
        if (idx2 !== last) { equityCurve.push([epoch[idx2], round2(equity[idx2])]); last = idx2; }
      }
    } else {
      for (let i = 0; i < n; i++) equityCurve.push([epoch[i], round2(equity[i])]);
    }
        const publicTrades = trades.map((t) => ({
      side: t.side, signal_time: t.signal_time, entry_time: t.entry_time, entry_price: t.entry_price,
      exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      max_fav_points: t.max_fav_points, max_adv_points: t.max_adv_points,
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
