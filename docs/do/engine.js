/* Day Open (DO) strategy browser backtest engine (GitHub Pages static version).
 * Data files are shared with the main app (docs/data/nifty_*.bin).
 * Record layout (little-endian, 24 bytes): int32 epoch, int32 close_epoch,
 * int32 open_p, high_p, low_p, close_p (prices * 100).
 *
 * DO rule: Day Open = open price of the first bar of each day.
 * Long when a bar closes above Day Open, short when a bar closes below it.
 * Entry fills at the next bar open. Exit at Target points, Stop loss points,
 * or the last bar close of the same day. One trade per day.
 *
 * Optional breakout entry: range = high and low of the first N candles of the
 * day. Long when a later bar closes above the range high (breakout). Short
 * when a later bar closes below the range low (breakdown). N = 1 gives the
 * first candle breakout, N = 2 gives the first two candles breakout.
 */
(function (global) {
  'use strict';

  const TIMEFRAMES = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m'];
  const MAX_CHART_BARS = 12000;
  const MAX_EQUITY_POINTS = 2500;
  const REC = 24;

  const DEFAULTS = {
    timeframe: '5m', direction: 'both', start: '2025-07-01', end: '2026-12-18',
    entry_mode: 'day_open', breakout_candles: 1,
    target_points: 100, sl_points: 50, opp_stop_candles: 0, capital: 100000, qty: 1, slippage: 0,
  };

  const tfCache = new Map();
  const fetchPromiseCache = new Map();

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

  // ------------------------------------------------------------ validation
  function validateParams(raw) {
    const p = Object.assign({}, DEFAULTS, raw || {});
    const asNum = (v, name, lo, hi) => {
      const x = Number(v);
      if (!Number.isFinite(x)) throw new Error(name + ' must be a number');
      if (lo !== undefined && x < lo) throw new Error(name + ' must be at least ' + lo);
      if (hi !== undefined && x > hi) throw new Error(name + ' must be at most ' + hi);
      return x;
    };
    p.timeframe = String(p.timeframe);
    if (!TIMEFRAMES.includes(p.timeframe)) throw new Error('Unsupported timeframe');
    p.direction = String(p.direction);
    if (!['both', 'long', 'short'].includes(p.direction)) throw new Error('Direction must be both, long or short');
    p.entry_mode = String(p.entry_mode || 'day_open');
    if (!['day_open', 'candle_breakout'].includes(p.entry_mode)) throw new Error('Entry mode must be day_open or candle_breakout');
    p.breakout_candles = asNum(p.breakout_candles, 'Breakout candles', 1, 100);
    if (!Number.isInteger(p.breakout_candles)) throw new Error('Breakout candles must be a whole number');
    p.start = String(p.start);
    p.end = String(p.end);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.start) || !/^\d{4}-\d{2}-\d{2}$/.test(p.end)) {
      throw new Error('Invalid start or end date');
    }
    if (Number.isNaN(Date.parse(p.start + 'T00:00:00Z')) || Number.isNaN(Date.parse(p.end + 'T00:00:00Z'))) {
      throw new Error('Invalid start or end date');
    }
    if (p.start > p.end) throw new Error('Start date must be on or before end date');
    p.target_points = asNum(p.target_points, 'Target (points)', 0.0001, 100000);
    p.sl_points = asNum(p.sl_points, 'Stop loss (points)', 0.0001, 100000);
    p.opp_stop_candles = asNum(p.opp_stop_candles, 'Opposite-candle stop (N)', 0, 100);
    if (!Number.isInteger(p.opp_stop_candles)) throw new Error('Opposite-candle stop must be a whole number');
    p.capital = asNum(p.capital, 'Capital', 1, 1e12);
    p.qty = asNum(p.qty, 'Lots', 0.0001, 1e9);
    p.slippage = asNum(p.slippage, 'Slippage', 0, 10000);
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

  // ------------------------------------------------------------ backtest run
  async function run(raw) {
    const p = validateParams(raw);
    const tf = p.timeframe;
    const startC = dateIntOf(p.start);
    const endC = dateIntOf(p.end);

    const base = await loadTimeframe(tf);
    const lo = lowerBound(base.dates, startC, 0, base.n);
    const hi = upperBound(base.dates, endC, 0, base.n);
    if (lo >= hi) throw new Error('No bars in the selected date range.');
    const n = hi - lo;

    const epoch = base.epoch.subarray(lo, hi);
    const closeEpoch = base.closeEpoch.subarray(lo, hi);
    const dates = base.dates.subarray(lo, hi);
    const o = base.open.subarray(lo, hi);
    const h = base.high.subarray(lo, hi);
    const l = base.low.subarray(lo, hi);
    const c = base.close.subarray(lo, hi);

    const allowLong = p.direction === 'both' || p.direction === 'long';
    const allowShort = p.direction === 'both' || p.direction === 'short';
    const capital = p.capital;
    const qty = p.qty;
    const slip = p.slippage;
    const slPts = p.sl_points;
    const tpPts = p.target_points;
    const oppN = p.opp_stop_candles;
    const breakoutMode = p.entry_mode === 'candle_breakout';
    const brkN = p.breakout_candles;

    const equity = new Float64Array(n);
    const dayOpenAt = new Float64Array(n);
    const trades = [];
    let pos = 0, entryPrice = 0, entryIdx = -1, entryEpoch = 0, entryLotSize = 0, entryDayOpen = 0;
    let slPrice = 0, targetPrice = 0;
    let pendingEntry = 0;
    let maxFav = 0, maxAdv = 0;
    let oppCount = 0;
    let realized = 0, inMarketBars = 0;
    let curDate = 0, dayOpen = 0, tradedToday = false;
    let dayStartIdx = 0, dayBars = 0, rangeHigh = -Infinity, rangeLow = Infinity;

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
        day_open: round2(entryDayOpen),
        exit_time: fmtWall(exitEpoch, false),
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
      if (dates[i] !== curDate) {
        curDate = dates[i];
        dayOpen = o[i];
        tradedToday = false;
        pendingEntry = 0;
        dayStartIdx = i;
        dayBars = 0;
        rangeHigh = -Infinity;
        rangeLow = Infinity;
      }
      dayOpenAt[i] = dayOpen;
      if (dayBars < brkN) {
        if (h[i] > rangeHigh) rangeHigh = h[i];
        if (l[i] < rangeLow) rangeLow = l[i];
      }
      dayBars++;
      const rangeReady = (i - dayStartIdx + 1) > brkN;
      const lastOfDay = (i === n - 1) || (dates[i + 1] !== curDate);

      if (pendingEntry !== 0 && pos === 0) {
        pos = pendingEntry;
        pendingEntry = 0;
        entryPrice = pos === 1 ? o[i] + slip : o[i] - slip;
        entryIdx = i; entryEpoch = epoch[i]; entryLotSize = niftyLotSize(epoch[i]);
        entryDayOpen = dayOpen;
        maxFav = 0; maxAdv = 0; oppCount = 0;
        slPrice = pos === 1 ? entryPrice - slPts : entryPrice + slPts;
        targetPrice = pos === 1 ? entryPrice + tpPts : entryPrice - tpPts;
      }

      if (pos !== 0) {
        const long = pos === 1;
        // Actual move after entry, from bar high/low, up to and including the exit bar.
        const fav = long ? (h[i] - entryPrice) : (entryPrice - l[i]);
        const adv = long ? (entryPrice - l[i]) : (h[i] - entryPrice);
        if (fav > maxFav) maxFav = fav;
        if (adv > maxAdv) maxAdv = adv;
        let exitPx = null, reason = null;
        if (long) {
          if (o[i] <= slPrice) { exitPx = o[i]; reason = 'stop_loss'; }
          else if (l[i] <= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
        } else {
          if (o[i] >= slPrice) { exitPx = o[i]; reason = 'stop_loss'; }
          else if (h[i] >= slPrice) { exitPx = slPrice; reason = 'stop_loss'; }
        }
        if (exitPx === null) {
          if (long) {
            if (o[i] >= targetPrice) { exitPx = o[i]; reason = 'target'; }
            else if (h[i] >= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          } else {
            if (o[i] <= targetPrice) { exitPx = o[i]; reason = 'target'; }
            else if (l[i] <= targetPrice) { exitPx = targetPrice; reason = 'target'; }
          }
        }
        if (exitPx === null && oppN > 0) {
          const opposite = long ? (c[i] < o[i]) : (c[i] > o[i]);
          oppCount = opposite ? oppCount + 1 : 0;
          if (oppCount >= oppN) { exitPx = c[i]; reason = 'opposite_candles'; }
        }
        if (exitPx !== null) {
          addTrade(i, closeEpoch[i], exitPx, reason);
          pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; oppCount = 0;
        } else if (lastOfDay) {
          addTrade(i, closeEpoch[i], c[i], 'day_close');
          pos = 0; entryLotSize = 0; slPrice = 0; targetPrice = 0; oppCount = 0;
        }
      }

      if (pos !== 0) inMarketBars++;
      const unreal = pos !== 0 ? pos * (c[i] - entryPrice) * qty * entryLotSize : 0;
      equity[i] = capital + realized + unreal;

      if (i === n - 1) break;

      if (pos === 0 && !tradedToday && !lastOfDay) {
        if (breakoutMode) {
          if (rangeReady) {
            if (c[i] > rangeHigh && allowLong) {
              pendingEntry = 1; tradedToday = true;
            } else if (c[i] < rangeLow && allowShort) {
              pendingEntry = -1; tradedToday = true;
            }
          }
        } else if (c[i] > dayOpen && allowLong) {
          pendingEntry = 1; tradedToday = true;
        } else if (c[i] < dayOpen && allowShort) {
          pendingEntry = -1; tradedToday = true;
        }
      }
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
    const dayOpenLine = new Array(chartBars);
    for (let k = 0; k < chartBars; k++) {
      const i = chartStart + k;
      bars[k] = [epoch[i], round2(o[i]), round2(h[i]), round2(l[i]), round2(c[i])];
      dayOpenLine[k] = [epoch[i], round2(dayOpenAt[i])];
    }
    const markers = [];
    for (const t of trades) {
      const ei = t.entry_idx, xi = t.exit_idx;
      if (ei >= chartStart) markers.push({ time: epoch[ei], position: t.side === 'long' ? 'belowBar' : 'aboveBar', color: t.side === 'long' ? '#26a69a' : '#ef5350', shape: t.side === 'long' ? 'arrowUp' : 'arrowDown', text: t.side === 'long' ? 'L' : 'S' });
      if (xi >= chartStart) markers.push({ time: epoch[xi], position: t.side === 'long' ? 'aboveBar' : 'belowBar', color: '#8b949e', shape: 'circle', text: 'X' });
    }
    markers.sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));
    const chart = {
      bars, day_open_line: dayOpenLine, markers,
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
      day_open: t.day_open, exit_time: t.exit_time, exit_price: t.exit_price,
      pnl_points: t.pnl_points, pnl_amount: t.pnl_amount,
      max_fav_points: t.max_fav_points, max_adv_points: t.max_adv_points,
      lot_size: t.lot_size, bars_held: t.bars_held, exit_reason: t.exit_reason,
    }));

    const meta = {
      timeframe: tf, from: p.start, to: p.end,
      bars_tested: n, chart_bars: chartBars, chart_truncated: chartStart > 0,
      first_bar: fmtWall(epoch[0], false),
      last_bar: fmtWall(epoch[n - 1], false),
      params: Object.assign({}, p),
    };

    return { meta, stats, chart, equity: equityCurve, trades: publicTrades };
  }

  // ------------------------------------------------------------ price range
  function validateRangeParams(raw) {
    const r = Object.assign({ start: DEFAULTS.start, end: DEFAULTS.end, group: 'day' }, raw || {});
    r.start = String(r.start);
    r.end = String(r.end);
    r.group = String(r.group || 'day');
    if (!['day', 'week', 'month'].includes(r.group)) throw new Error('Group by must be day, week or month');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.start) || !/^\d{4}-\d{2}-\d{2}$/.test(r.end)) {
      throw new Error('Invalid start or end date');
    }
    if (Number.isNaN(Date.parse(r.start + 'T00:00:00Z')) || Number.isNaN(Date.parse(r.end + 'T00:00:00Z'))) {
      throw new Error('Invalid start or end date');
    }
    if (r.start > r.end) throw new Error('Start date must be on or before end date');
    return r;
  }

  async function rangeReport(raw) {
    const r = validateRangeParams(raw);
    const startC = dateIntOf(r.start);
    const endC = dateIntOf(r.end);
    const base = await loadTimeframe('1D');
    const lo = lowerBound(base.dates, startC, 0, base.n);
    const hi = upperBound(base.dates, endC, 0, base.n);
    if (lo >= hi) throw new Error('No trading days in the selected date range.');

    const periods = [];
    let cur = null, curKey = null;
    for (let i = lo; i < hi; i++) {
      let key, period, pStart, pEnd;
      if (r.group === 'day') {
        key = base.dates[i];
        pStart = fmtWall(base.epoch[i], true);
        pEnd = pStart;
        period = pStart;
      } else if (r.group === 'month') {
        key = Math.floor(base.dates[i] / 100);
        const y = Math.floor(key / 100), m = key % 100;
        period = y + '-' + pad2(m);
        pStart = period; pEnd = period;
      } else {
        const dayNum = Math.floor(base.epoch[i] / 86400);
        const weekStartDay = dayNum - ((dayNum + 3) % 7);
        key = weekStartDay;
        pStart = fmtWall(weekStartDay * 86400, true);
        pEnd = fmtWall((weekStartDay + 6) * 86400, true);
        period = pStart + ' to ' + pEnd;
      }
      if (key !== curKey) {
        curKey = key;
        cur = {
          period: period, start: pStart, end: pEnd, bars: 0,
          open: base.open[i], high: base.high[i], low: base.low[i], close: base.close[i],
          _rangeHigh: base.high[i], _rangeLow: base.low[i],
        };
        periods.push(cur);
      }
      if (base.high[i] > cur._rangeHigh) { cur._rangeHigh = base.high[i]; cur.high = base.high[i]; }
      if (base.low[i] < cur._rangeLow) { cur._rangeLow = base.low[i]; cur.low = base.low[i]; }
      cur.close = base.close[i];
      cur.bars++;
    }

    const rows = periods.map((p) => {
      const rangePts = p._rangeHigh - p._rangeLow;
      const upPts = p.high - p.open;
      const downPts = p.open - p.low;
      return {
        period: p.period, start: p.start, end: p.end,
        open: round2(p.open), high: round2(p.high), low: round2(p.low), close: round2(p.close),
        range_points: round2(rangePts),
        range_pct: roundN(p._rangeLow ? (rangePts / p._rangeLow) * 100 : 0, 2),
        up_points: round2(upPts),
        down_points: round2(downPts),
        up_pct: roundN(p.open ? (upPts / p.open) * 100 : 0, 2),
        down_pct: roundN(p.open ? (downPts / p.open) * 100 : 0, 2),
        days: p.bars,
      };
    });

    const ranges = rows.map((x) => x.range_points);
    const sorted = ranges.slice().sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const sum = ranges.reduce((a, b) => a + b, 0);
    const pctSum = rows.reduce((a, b) => a + b.range_pct, 0);
    let maxRow = rows[0], minRow = rows[0];
    for (const row of rows) {
      if (row.range_points > maxRow.range_points) maxRow = row;
      if (row.range_points < minRow.range_points) minRow = row;
    }
    return {
      meta: { timeframe: '1D', group: r.group, from: r.start, to: r.end, periods: rows.length },
      summary: {
        periods: rows.length,
        avg_range: round2(sum / rows.length),
        median_range: round2(median),
        avg_range_pct: round2(pctSum / rows.length),
        max_range: maxRow.range_points, max_range_period: maxRow.period,
        min_range: minRow.range_points, min_range_period: minRow.period,
        avg_up: round2(rows.reduce((a, b) => a + b.up_points, 0) / rows.length),
        avg_down: round2(rows.reduce((a, b) => a + b.down_points, 0) / rows.length),
        max_up: Math.max.apply(null, rows.map((x) => x.up_points)),
        max_down: Math.max.apply(null, rows.map((x) => x.down_points)),
      },
      rows: rows,
    };
  }

  const api = { run, validateParams, loadTimeframe, rangeReport, DEFAULTS, TIMEFRAMES };
  global.NiftyDoEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
