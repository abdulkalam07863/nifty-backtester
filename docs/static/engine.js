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
        const 