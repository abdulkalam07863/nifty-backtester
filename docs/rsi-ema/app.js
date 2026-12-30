/* RSI + EMA multi-timeframe backtest dashboard */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let config = null;
  let lastResult = null;
  let tradeSort = 'newest';
  let timingSort = { key: 'net_points', dir: 'desc' };
  let currentCharts = [];
  let currentObservers = [];

  const DEFAULT_PARAMS = {
    timeframe: '5m', direction: 'both', exit_mode: 'signal', use_prev_candle: false,
    entry_time: 'all',
    use_divergence: false, div_rsi_period: 14, div_pivot_width: 5,
    div_sl_points: 0, div_target_points: 0,
    no_overnight_carry: false,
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
    atr_trail_period: 14, atr_trail_mult: 2,
  };

  const FIELD_IDS = ['timeframe', 'direction', 'start', 'end', 'exit_mode', 'use_prev_candle',
    'entry_time',
    'use_divergence', 'div_rsi_period', 'div_pivot_width', 'div_sl_points', 'div_target_points',
    'no_overnight_carry',
    'use_cross', 'cross_rsi_prev_up', 'cross_rsi_cross_up', 'cross_rsi_prev_down', 'cross_rsi_cross_down'];
  for (let i = 1; i <= 5; i++) {
    FIELD_IDS.push('rsi_use' + i, 'rsi_tf' + i, 'rsi_period' + i, 'rsi_long' + i, 'rsi_short' + i);
    FIELD_IDS.push('ema_use' + i, 'ema_tf' + i, 'ema_period' + i, 'ema_op' + i);
  }
  FIELD_IDS.push('capital', 'qty', 'slippage', 'use_sl', 'sl_points', 'use_target', 'target_points',
    'atr_trail_period', 'atr_trail_mult');

  const NUMERIC = new Set(['rsi_period1', 'rsi_long1', 'rsi_short1', 'rsi_period2', 'rsi_long2', 'rsi_short2',
    'rsi_period3', 'rsi_long3', 'rsi_short3', 'rsi_period4', 'rsi_long4', 'rsi_short4',
    'rsi_period5', 'rsi_long5', 'rsi_short5',
    'ema_period1', 'ema_period2', 'ema_period3', 'ema_period4', 'ema_period5',
    'div_rsi_period', 'div_pivot_width', 'div_sl_points', 'div_target_points',
    'cross_rsi_prev_up', 'cross_rsi_cross_up', 'cross_rsi_prev_down', 'cross_rsi_cross_down',
    'capital', 'qty', 'slippage', 'sl_points', 'target_points', 'atr_trail_period', 'atr_trail_mult']);
  const BOOLS = new Set(['rsi_use1', 'rsi_use2', 'rsi_use3', 'rsi_use4', 'rsi_use5',
    'ema_use1', 'ema_use2', 'ema_use3', 'ema_use4', 'ema_use5', 'use_sl', 'use_target', 'use_prev_candle', 'use_divergence',
    'no_overnight_carry', 'use_cross']);

  const EMA_COLORS = ['#42a5f5', '#ab47bc', '#ffca28', '#26a69a', '#ff7043'];
  const RSI_COLORS = ['#f59e0b', '#38bdf8', '#a78bfa', '#34d399', '#fb7185'];

  function tfLabel(tf) { return tf === '1D' ? '1D' : (tf === '240m' ? '4H' : tf); }

  function fmtMoney(v, withSign = true) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    const sign = n > 0 && withSign ? '+' : (n < 0 ? '−' : '');
    return sign + '₹' + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }
  function fmtNum(v, digits = 2, suffix = '') {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    const sign = n > 0 ? '+' : (n < 0 ? '−' : '');
    return sign + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + suffix;
  }
  function fmtPlain(v, digits = 2, suffix = '') {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return Number(v).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + suffix;
  }
  function fmtHL(hi, lo) {
    if (hi === null || hi === undefined || lo === null || lo === undefined) return '—';
    return fmtPlain(hi, 2) + ' / ' + fmtPlain(lo, 2);
  }
  function cls(v, invert = false) {
    if (v === null || v === undefined) return 'neutral';
    const n = Number(v);
    if (n > 0) return invert ? 'neg' : 'pos';
    if (n < 0) return invert ? 'pos' : 'neg';
    return 'neutral';
  }

  function setStatus(text, mode) {
    const el = $('statusChip');
    el.textContent = text;
    el.className = 'chip accent' + (mode === 'busy' ? ' busy' : (mode === 'err' ? ' err' : ''));
  }
  function showError(msg) {
    const box = $('errorBox');
    box.textContent = msg;
    box.classList.remove('hidden');
  }
  function hideError() { $('errorBox').classList.add('hidden'); }

  function setLoading(loading) {
    const btn = $('runBtn');
    btn.disabled = loading;
    btn.textContent = loading ? 'Running…' : 'Run backtest';
    if (loading) setStatus('Running…', 'busy');
  }

  function minusOneMonth(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some((x) => !Number.isFinite(x))) return dateStr;
    let y = parts[0], m = parts[1] - 1, d = parts[2];
    if (m < 1) { m = 12; y -= 1; }
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d > lastDay) d = lastDay;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  function defaultRange() {
    const end = config && config.data_end ? config.data_end : '';
    let start = end ? minusOneMonth(end) : '';
    if (config && config.data_start && start < config.data_start) start = config.data_start;
    return { start: start, end: end };
  }

  function barTimeStr(epoch) {
    const d = new Date(epoch * 1000);
    return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
  }
  async function populateEntryTimes() {
    const tf = $('timeframe').value;
    const sel = $('entry_time');
    if (!sel) return;
    const prev = sel.value || 'all';
    sel.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = 'all'; allOpt.textContent = 'All times';
    sel.appendChild(allOpt);
    try {
      const bars = await window.NiftyRsiEmaEngine.loadTimeframe(tf);
      const firstDate = bars.dates[0];
      const seen = new Set();
      for (let i = 0; i < bars.n; i++) {
        if (bars.dates[i] !== firstDate) break;
        const t = barTimeStr(bars.epoch[i]);
        if (seen.has(t)) continue;
        seen.add(t);
        const opt = document.createElement('option');
        opt.value = t; opt.textContent = t;
        sel.appendChild(opt);
      }
    } catch (e) {}
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
    else sel.value = 'all';
  }
  function applyDefaults() {
    const range = defaultRange();
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el) continue;
      if (BOOLS.has(key)) el.checked = !!DEFAULT_PARAMS[key];
      else if (key === 'start') el.value = range.start;
      else if (key === 'end') el.value = range.end;
      else if (DEFAULT_PARAMS[key] !== undefined) el.value = DEFAULT_PARAMS[key];
    }
    updateDisabledInputs();
  }

  function applyParams(p) {
    if (!p) return;
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el || p[key] === undefined) continue;
      if (BOOLS.has(key)) el.checked = !!p[key];
      else el.value = p[key];
    }
    updateDisabledInputs();
  }

  function updateDisabledInputs() {
    for (let i = 1; i <= 5; i++) {
      const rOn = !!($('rsi_use' + i) && $('rsi_use' + i).checked);
      ['rsi_tf' + i, 'rsi_period' + i, 'rsi_long' + i, 'rsi_short' + i].forEach((f) => {
        if ($(f)) $(f).disabled = !rOn;
      });
      const eOn = !!($('ema_use' + i) && $('ema_use' + i).checked);
      ['ema_tf' + i, 'ema_period' + i, 'ema_op' + i].forEach((f) => {
        if ($(f)) $(f).disabled = !eOn;
      });
    }
    if ($('sl_points')) $('sl_points').disabled = !($('use_sl') && $('use_sl').checked);
    if ($('target_points')) $('target_points').disabled = !($('use_target') && $('use_target').checked);
    const divOn = !!($('use_divergence') && $('use_divergence').checked);
    if ($('div_rsi_period')) $('div_rsi_period').disabled = !divOn;
    if ($('div_pivot_width')) $('div_pivot_width').disabled = !divOn;
    if ($('div_sl_points')) $('div_sl_points').disabled = !divOn;
    if ($('div_target_points')) $('div_target_points').disabled = !divOn;
    const atrOn = !!($('exit_mode') && $('exit_mode').value === 'atr_trail');
    if ($('atr_trail_period')) $('atr_trail_period').disabled = !atrOn;
    if ($('atr_trail_mult')) $('atr_trail_mult').disabled = !atrOn;
  }

  function collectParams() {
    const p = {};
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el) continue;
      if (BOOLS.has(key)) p[key] = el.checked;
      else if (NUMERIC.has(key)) p[key] = Number(el.value);
      else p[key] = el.value;
    }
    return p;
  }

  function validateClient(p) {
    if (!p.start || !p.end) return 'Choose both start and end dates.';
    if (p.start > p.end) return 'Start date must be on or before end date.';
    const nums = [
      ['capital', 'Capital'], ['qty', 'Lots'], ['slippage', 'Slippage'],
      ['sl_points', 'Stop loss (points)'], ['target_points', 'Target (points)'],
      ['atr_trail_period', 'ATR trail period'], ['atr_trail_mult', 'ATR trail multiplier'],
      ['div_rsi_period', 'Divergence RSI period'], ['div_pivot_width', 'Divergence pivot width'],
      ['cross_rsi_prev_up', 'RSI prev below (long)'], ['cross_rsi_cross_up', 'RSI current above (long)'],
      ['cross_rsi_prev_down', 'RSI prev above (short)'], ['cross_rsi_cross_down', 'RSI current below (short)'],
    ];
    for (let i = 1; i <= 5; i++) {
      nums.push(['rsi_period' + i, 'RSI ' + i + ' period']);
      nums.push(['rsi_long' + i, 'RSI ' + i + ' long level']);
      nums.push(['rsi_short' + i, 'RSI ' + i + ' short level']);
      nums.push(['ema_period' + i, 'EMA ' + i + ' period']);
    }
    for (const [k, label] of nums) {
      if (!Number.isFinite(p[k])) return label + ' must be a number.';
    }
    if (p.capital <= 0) return 'Capital must be positive.';
    if (p.qty <= 0) return 'Lots must be positive.';
    if (p.slippage < 0) return 'Slippage cannot be negative.';
    if (p.div_rsi_period < 2 || p.div_rsi_period > 100) return 'Divergence RSI period must be between 2 and 100.';
    if (p.div_pivot_width < 1 || p.div_pivot_width > 50) return 'Divergence pivot width must be between 1 and 50.';
    if (p.div_sl_points < 0 || p.div_sl_points > 100000) return 'Divergence stop loss must be between 0 and 100000.';
    if (p.div_target_points < 0 || p.div_target_points > 100000) return 'Divergence target must be between 0 and 100000.';
    if (p.cross_rsi_prev_up < 0 || p.cross_rsi_prev_up > 100) return 'RSI prev below (long) must be between 0 and 100.';
    if (p.cross_rsi_cross_up < 0 || p.cross_rsi_cross_up > 100) return 'RSI current above (long) must be between 0 and 100.';
    if (p.cross_rsi_prev_down < 0 || p.cross_rsi_prev_down > 100) return 'RSI prev above (short) must be between 0 and 100.';
    if (p.cross_rsi_cross_down < 0 || p.cross_rsi_cross_down > 100) return 'RSI current below (short) must be between 0 and 100.';
    let any = !!p.use_prev_candle || !!p.use_divergence || !!p.use_cross;
    for (let i = 1; i <= 5; i++) {
      if (p['rsi_use' + i] || p['ema_use' + i]) any = true;
    }
    if (!any) return 'Turn on at least one RSI, EMA, previous candle or RSI divergence filter.';
    return null;
  }

  // ------------------------------------------------------------ charts
  function clearCharts() {
    currentObservers.forEach((o) => { try { o.disconnect(); } catch (e) {} });
    currentObservers = [];
    currentCharts.forEach((c) => { try { c.remove(); } catch (e) {} });
    currentCharts = [];
  }

  function baseChartOptions(width, height, intraday) {
    return {
      width,
      height,
      layout: {
        background: { color: '#0d151d' },
        textColor: '#9fb1c2',
        fontFamily: 'Inter, -apple-system, Segoe UI, Roboto, Arial, sans-serif',
        fontSize: 11,
      },
      grid: { vertLines: { color: '#17232e' }, horzLines: { color: '#17232e' } },
      rightPriceScale: { borderColor: '#223443', scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: '#223443', timeVisible: intraday, secondsVisible: false, rightOffset: 4, barSpacing: 6 },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { color: '#3a5064', labelBackgroundColor: '#223443' },
        horzLine: { color: '#3a5064', labelBackgroundColor: '#223443' },
      },
      handleScale: { axisPressedMouseMove: { time: true, price: false } },
      localization: {
        priceFormatter: (price) => Number(price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      },
    };
  }

  function attachResize(chart, el) {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) chart.applyOptions({ width: w });
      }
    });
    ro.observe(el);
    currentObservers.push(ro);
  }

  function lineSeries(chart, pairs, options) {
    const s = chart.addLineSeries(Object.assign({
      priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 3,
    }, options));
    s.setData(pairs.map(([time, value]) => ({ time, value })));
    return s;
  }

  function buildLegend(el, items) {
    if (!el) return;
    el.innerHTML = '';
    items.forEach((item) => {
      const span = document.createElement('span');
      const dot = document.createElement('i');
      dot.className = 'dot';
      dot.style.background = item.color;
      span.appendChild(dot);
      span.appendChild(document.createTextNode(item.label));
      el.appendChild(span);
    });
  }

  function renderCharts(data) {
    clearCharts();
    const tf = data.meta.timeframe;
    const intraday = tf !== '1D';
    const chartData = data.chart;

    // Price chart
    const priceEl = $('priceChart');
    const priceChart = LightweightCharts.createChart(
      priceEl, baseChartOptions(priceEl.clientWidth, priceEl.clientHeight || 560, intraday)
    );
    currentCharts.push(priceChart);
    attachResize(priceChart, priceEl);
    const candle = priceChart.addCandlestickSeries({
      upColor: '#26a69a', downColor: '#ef5350',
      borderUpColor: '#26a69a', borderDownColor: '#ef5350',
      wickUpColor: '#26a69a', wickDownColor: '#ef5350',
      priceLineVisible: false, lastValueVisible: true,
    });
    candle.setData(chartData.bars.map(([t, o, h, l, c]) => ({ time: t, open: o, high: h, low: l, close: c })));

    const emaLegend = [];
    for (const s of chartData.ema_series) {
      const color = EMA_COLORS[(s.slot - 1) % EMA_COLORS.length];
      lineSeries(priceChart, s.points, { color: color, lineWidth: 1 });
      emaLegend.push({ color: color, label: 'EMA ' + s.slot + ' · ' + tfLabel(s.tf) + ' · ' + s.period });
    }
    buildLegend($('priceLegend'), emaLegend);

    if (chartData.markers && chartData.markers.length) {
      const times = new Set(chartData.bars.map((b) => b[0]));
      const markers = chartData.markers
        .filter((m) => times.has(m.time))
        .sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));
      if (markers.length) candle.setMarkers(markers);
    }
    priceChart.timeScale().fitContent();

    // Equity chart
    const eqEl = $('equityChart');
    const eqChart = LightweightCharts.createChart(
      eqEl, baseChartOptions(eqEl.clientWidth, eqEl.clientHeight || 300, intraday)
    );
    currentCharts.push(eqChart);
    attachResize(eqChart, eqEl);
    const eqSeries = eqChart.addAreaSeries({
      lineColor: '#2dd4bf', topColor: 'rgba(45, 212, 191, 0.26)', bottomColor: 'rgba(45, 212, 191, 0.02)',
      lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
    });
    eqSeries.setData(data.equity.map(([time, value]) => ({ time, value })));
    eqSeries.createPriceLine({
      price: data.stats.capital, color: '#7d8fa1', lineWidth: 1,
      lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: 'Capital',
    });
    eqChart.timeScale().fitContent();

    // RSI chart
    const rsiEl = $('rsiChart');
    const rsiChart = LightweightCharts.createChart(
      rsiEl, baseChartOptions(rsiEl.clientWidth, rsiEl.clientHeight || 300, intraday)
    );
    currentCharts.push(rsiChart);
    attachResize(rsiChart, rsiEl);
    const rsiLegend = [];
    let firstRsi = null;
    const rsiSeriesBySlot = new Map();
    for (const s of chartData.rsi_series) {
      const color = RSI_COLORS[(s.slot - 1) % RSI_COLORS.length];
      const series = lineSeries(rsiChart, s.points, { color: color, lineWidth: 1 });
      rsiSeriesBySlot.set(s.slot, series);
      if (!firstRsi) firstRsi = series;
      rsiLegend.push({ color: color, label: 'RSI ' + s.slot + ' · ' + tfLabel(s.tf) + ' · ' + s.period + ' (>' + s.long + '/<' + s.short + ')' });
    }
    const divInfo = chartData.divergence;
    if (divInfo && divInfo.points && divInfo.points.length) {
      let divSeries = null;
      const match = chartData.rsi_series.find((s) => s.tf === tf && Number(s.period) === Number(divInfo.period));
      if (match) divSeries = rsiSeriesBySlot.get(match.slot) || null;
      if (!divSeries) {
        divSeries = lineSeries(rsiChart, divInfo.points, { color: '#f59e0b', lineWidth: 1 });
        rsiLegend.push({ color: '#f59e0b', label: 'Divergence RSI · ' + tfLabel(tf) + ' · ' + divInfo.period });
      }
      if (!firstRsi) firstRsi = divSeries;
      if (divInfo.markers && divInfo.markers.length) divSeries.setMarkers(divInfo.markers);
    }
    if (firstRsi) {
      firstRsi.createPriceLine({
        price: 50, color: '#7d8fa1', lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: '50',
      });
    }
    buildLegend($('rsiLegend'), rsiLegend);
    rsiChart.timeScale().fitContent();
  }

  // ------------------------------------------------------------ stats + table
  function statCard(label, value, sub, clsName) {
    const div = document.createElement('div');
    div.className = 'stat';
    const l = document.createElement('div'); l.className = 'label'; l.textContent = label;
    const v = document.createElement('div'); v.className = 'value ' + (clsName || 'neutral'); v.textContent = value;
    div.appendChild(l); div.appendChild(v);
    if (sub) { const s = document.createElement('div'); s.className = 'sub'; s.textContent = sub; div.appendChild(s); }
    return div;
  }

  function renderStats(data) {
    const s = data.stats;
    const grid = $('statsGrid');
    grid.innerHTML = '';
    const pf = s.profit_factor === null ? '—' : fmtPlain(s.profit_factor, 2);
    const cards = [
      ['Net P&L', fmtMoney(s.net_pnl), fmtNum(s.total_points, 1, ' pts') + ' · final ' + fmtMoney(s.final_equity, false), cls(s.net_pnl)],
      ['Return', fmtNum(s.return_pct, 2, '%'), 'on capital ' + fmtMoney(s.capital, false), cls(s.return_pct)],
      ['CAGR', fmtNum(s.cagr_pct, 2, '%'), s.years + ' years', cls(s.cagr_pct)],
      ['Max drawdown', fmtPlain(Math.abs(s.max_drawdown_pct), 2, '%'), 'peak to trough', s.max_drawdown_pct < 0 ? 'neg' : 'neutral'],
      ['Win rate', fmtPlain(s.win_rate, 1, '%'), s.wins + ' wins · ' + s.losses + ' losses', s.win_rate >= 50 ? 'pos' : 'neutral'],
      ['Profit factor', pf, 'gross profit / loss', (s.profit_factor !== null && s.profit_factor >= 1) ? 'pos' : 'neutral'],
      ['Trades', String(s.trades), s.max_consec_losses + ' max losing streak', 'neutral'],
      ['Avg trade', fmtMoney(s.avg_trade), 'win ' + fmtMoney(s.avg_win) + ' · loss ' + fmtMoney(s.avg_loss), cls(s.avg_trade)],
      ['Exposure', fmtPlain(s.exposure_pct, 1, '%'), 'time in market', 'neutral'],
      ['Buy & hold', fmtNum(s.buy_hold_pct, 2, '%'), 'close-to-close', cls(s.buy_hold_pct)],
    ];
    cards.forEach(([label, value, sub, clsName]) => grid.appendChild(statCard(label, value, sub, clsName)));
  }

  function exitReasonLabel(reason) {
    if (reason === 'end_of_data') return 'End of data';
    if (reason === 'stop_loss') return 'Stop loss';
    if (reason === 'target') return 'Target';
    if (reason === 'atr_trail') return 'ATR trail';
    if (reason === 'signal_exit') return 'Signal exit';
    if (reason === 'day_close') return 'Day close';
    return reason || 'Exit';
  }

  function entryTimeKey(t) {
    const s = String((t && t.entry_time) || '');
    const m = /(\d{2}):(\d{2})/.exec(s);
    return m ? m[1] + ':' + m[2] : 'Daily';
  }

  function timingStats(trades) {
    const map = new Map();
    for (const t of trades || []) {
      const key = entryTimeKey(t);
      let g = map.get(key);
      if (!g) {
        g = { time: key, trades: 0, wins: 0, losses: 0, net_points: 0, net_pnl: 0 };
        map.set(key, g);
      }
      g.trades++;
      const pts = Number(t.pnl_points) || 0;
      const amt = Number(t.pnl_amount) || 0;
      if (pts > 0) g.wins++; else if (pts < 0) g.losses++;
      g.net_points += pts;
      g.net_pnl += amt;
    }
    const list = Array.from(map.values()).map((g) => Object.assign({}, g, {
      win_rate: g.trades ? (100 * g.wins / g.trades) : 0,
      avg_points: g.trades ? (g.net_points / g.trades) : 0,
    }));
    list.sort((a, b) => (b.net_points - a.net_points) || (b.trades - a.trades));
    return list;
  }

  function sortedTiming(list) {
    const key = timingSort.key;
    const dir = timingSort.dir === 'asc' ? 1 : -1;
    const out = list.slice();
    out.sort((a, b) => {
      let d;
      if (key === 'time') d = String(a.time).localeCompare(String(b.time));
      else d = (Number(a[key]) || 0) - (Number(b[key]) || 0);
      return (d * dir) || (b.net_points - a.net_points) || (b.trades - a.trades);
    });
    return out;
  }

  function updateTimingSortIndicators() {
    document.querySelectorAll('#timingTable thead th.sortable').forEach((th) => {
      const base = th.getAttribute('data-label') || th.textContent.replace(/[▲▼]$/, '').trim();
      const key = th.getAttribute('data-sort');
      th.textContent = base + (key === timingSort.key ? (timingSort.dir === 'asc' ? ' ▲' : ' ▼') : '');
    });
  }

  function renderTiming(data) {
    const tbody = $('timingTable') && $('timingTable').querySelector('tbody');
    const summary = $('timingSummary');
    if (!tbody) return;
    tbody.innerHTML = '';
    const all = timingStats(data.trades || []);
    const list = sortedTiming(all);
    if ($('downloadTiming')) $('downloadTiming').disabled = all.length === 0;
    updateTimingSortIndicators();
    if (!all.length) {
      if (summary) summary.textContent = 'No trades to group by timing.';
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 8; td.className = 'empty';
      td.textContent = 'No trades were triggered, so there are no timings to show.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }
    const best = all[0];
    const worst = all.length > 1 ? all[all.length - 1] : null;
    if (summary) {
      summary.textContent = 'Best timing: ' + best.time + ' (' + fmtNum(best.net_points, 1, ' pts') +
        ', ' + fmtPlain(best.win_rate, 1) + '% win, ' + best.trades + ' trades)' +
        (worst ? ' · Worst timing: ' + worst.time + ' (' + fmtNum(worst.net_points, 1, ' pts') +
          ', ' + fmtPlain(worst.win_rate, 1) + '% win, ' + worst.trades + ' trades)' : '');
    }
    const frag = document.createDocumentFragment();
    list.forEach((g) => {
      const tr = document.createElement('tr');
      const isBest = g.time === best.time;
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
        fmtNum(g.avg_points, 2), fmtMoney(g.net_pnl),
      ];
      cells.forEach((val, ci) => {
        const td = document.createElement('td');
        td.className = 'num' + ((ci === 4 || ci === 6) ? ' ' + cls(ci === 4 ? g.net_points : g.net_pnl) : '');
        td.textContent = val;
        tr.appendChild(td);
      });
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
  }

  function downloadTimingCsv() {
    if (!lastResult || !lastResult.trades || !lastResult.trades.length) return;
    const all = timingStats(lastResult.trades);
    if (!all.length) return;
    const list = sortedTiming(all);
    const best = all[0];
    const worst = all.length > 1 ? all[all.length - 1] : null;
    const headers = ['entry_time', 'trades', 'wins', 'losses', 'win_rate_pct', 'net_points', 'avg_points', 'net_pnl', 'tag'];
    const rows = [headers.join(',')];
    list.forEach((g) => {
      const tag = (best && g.time === best.time) ? 'best' : ((worst && g.time === worst.time) ? 'worst' : '');
      rows.push([
        g.time, g.trades, g.wins, g.losses,
        g.win_rate.toFixed(2), g.net_points.toFixed(2), g.avg_points.toFixed(2), g.net_pnl.toFixed(2), tag,
      ].join(','));
    });
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const p = lastResult.meta.params;
    a.href = url;
    a.download = 'nifty_rsi_ema_timings_' + p.timeframe + '_' + p.start + '_to_' + p.end + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const TRADE_SORT_LABELS = {
    newest: 'newest first',
    pnl_desc: 'sorted by P&L high to low',
    pnl_asc: 'sorted by P&L low to high',
    win_first: 'winners first',
    loss_first: 'losers first',
  };

  function sortedTrades(trades) {
    const list = (trades || []).map((t, idx) => ({ t: t, n: idx + 1 }));
    const pnl = (x) => Number(x.t.pnl_amount) || 0;
    const newest = (a, b) => b.n - a.n;
    if (tradeSort === 'pnl_desc') {
      list.sort((a, b) => (pnl(b) - pnl(a)) || newest(a, b));
    } else if (tradeSort === 'pnl_asc') {
      list.sort((a, b) => (pnl(a) - pnl(b)) || newest(a, b));
    } else if (tradeSort === 'win_first') {
      const group = (x) => pnl(x) > 0 ? 0 : (pnl(x) < 0 ? 2 : 1);
      list.sort((a, b) => (group(a) - group(b)) || (pnl(b) - pnl(a)) || newest(a, b));
    } else if (tradeSort === 'loss_first') {
      const group = (x) => pnl(x) < 0 ? 0 : (pnl(x) > 0 ? 2 : 1);
      list.sort((a, b) => (group(a) - group(b)) || (pnl(a) - pnl(b)) || newest(a, b));
    } else {
      list.sort(newest);
    }
    return list;
  }

  function renderTrades(data) {
    const tbody = $('tradesTable').querySelector('tbody');
    tbody.innerHTML = '';
    const trades = data.trades || [];
    const sorted = sortedTrades(trades);
    const total = sorted.length;
    const MAX_ROWS = 1000;
    const shown = sorted.slice(0, MAX_ROWS);
    const sortLabel = TRADE_SORT_LABELS[tradeSort] || 'newest first';
    $('tradeCount').textContent = total
      ? total + ' closed trades' + (total > MAX_ROWS ? ' · showing ' + MAX_ROWS : '') + ' · ' + sortLabel
      : 'No trades for these settings';
    $('downloadTrades').disabled = total === 0;

    if (!total) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 15; td.className = 'empty';
      td.textContent = 'No trades were triggered. Try a wider date range or change the RSI and EMA settings.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of shown) {
      const t = item.t;
      const tr = document.createElement('tr');
      const cells = [
        String(item.n), null, t.signal_time || '—', t.entry_time, fmtPlain(t.entry_price, 2),
        fmtHL(t.prev_candle_high, t.prev_candle_low), fmtHL(t.next_candle_high, t.next_candle_low),
        t.exit_time, fmtPlain(t.exit_price, 2), fmtNum(t.pnl_points, 2), fmtMoney(t.pnl_amount),
        t.max_fav_points === undefined ? '—' : fmtNum(t.max_fav_points, 2),
        t.max_adv_points === undefined ? '—' : fmtNum(t.max_adv_points, 2),
        String(t.bars_held), exitReasonLabel(t.exit_reason),
      ];
      cells.forEach((val, idx) => {
        const td = document.createElement('td');
        if (idx === 1) {
          const badge = document.createElement('span');
          badge.className = 'badge ' + t.side;
          badge.textContent = t.side;
          td.appendChild(badge);
        } else if (idx === 9 || idx === 10) {
          td.className = 'num ' + cls(t.pnl_amount);
          td.textContent = val;
        } else if (idx === 4 || idx === 5 || idx === 6 || idx === 8 || idx === 11 || idx === 12 || idx === 13) {
          td.className = 'num';
          td.textContent = val;
        } else {
          td.textContent = val;
        }
        tr.appendChild(td);
      });
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  function downloadCsv() {
    if (!lastResult || !lastResult.trades || !lastResult.trades.length) return;
    const trades = sortedTrades(lastResult.trades);
    const headers = ['#', 'side', 'signal_time', 'entry_time', 'entry_price', 'prev_candle_high', 'prev_candle_low', 'next_candle_high', 'next_candle_low', 'exit_time', 'exit_price', 'pnl_points', 'pnl_amount', 'max_fav_points', 'max_adv_points', 'lot_size', 'bars_held', 'exit_reason'];
    const rows = [headers.join(',')];
    trades.forEach((item) => {
      const t = item.t;
      rows.push([
        item.n, t.side, '"' + (t.signal_time || '') + '"', '"' + t.entry_time + '"', t.entry_price,
        t.prev_candle_high === null || t.prev_candle_high === undefined ? '' : t.prev_candle_high,
        t.prev_candle_low === null || t.prev_candle_low === undefined ? '' : t.prev_candle_low,
        t.next_candle_high === null || t.next_candle_high === undefined ? '' : t.next_candle_high,
        t.next_candle_low === null || t.next_candle_low === undefined ? '' : t.next_candle_low,
        '"' + t.exit_time + '"', t.exit_price, t.pnl_points, t.pnl_amount,
        t.max_fav_points === undefined ? '' : t.max_fav_points,
        t.max_adv_points === undefined ? '' : t.max_adv_points,
        t.lot_size, t.bars_held, t.exit_reason,
      ].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const p = lastResult.meta.params;
    a.href = url;
    a.download = 'nifty_rsi_ema_trades_' + p.timeframe + '_' + p.start + '_to_' + p.end + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function runAiAnalysis() {
    const out = $('aiOutput');
    if (!lastResult) { if (out) out.textContent = 'Run a backtest first.'; return; }
    const key = ($('geminiKey') && $('geminiKey').value || localStorage.getItem('geminiKey') || '').trim();
    if ($('geminiKey') && $('geminiKey').value) localStorage.setItem('geminiKey', $('geminiKey').value.trim());
    if (!key) { if (out) out.textContent = 'Enter a Gemini API key.'; return; }
    let model = ($('geminiModel') && $('geminiModel').value) || 'gemini-flash-latest';
    model = model.trim().replace(/^models\//, '');
    if (out) out.textContent = 'Analyzing…';
    const stats = lastResult.stats;
    const meta = lastResult.meta;
    const trades = lastResult.trades || [];
    const top = trades.slice(0, 20).map((t, i) => `${i + 1}. ${t.side} entry ${t.entry_price} exit ${t.exit_price} points ${t.pnl_points} reason ${t.exit_reason}`).join('\n');
    const prompt = `You are a trading backtest analyst. Analyze this NIFTY RSI + EMA backtest result.\n\nStrategy: multi-timeframe RSI and EMA filters\nTimeframe: ${meta.timeframe}\nFrom: ${meta.first_bar} To: ${meta.last_bar}\nBars tested: ${meta.bars_tested}\nNet P&L: ${stats.net_pnl}\nReturn %: ${stats.return_pct}\nMax drawdown %: ${stats.max_drawdown_pct}\nTrades: ${stats.trades}\nWin rate: ${stats.win_rate}%\nProfit factor: ${stats.profit_factor}\nAvg trade: ${stats.avg_trade}\nExposure %: ${stats.exposure_pct}\n\nFirst 20 trades:\n${top}\n\nGive a short verdict, main risks, and 3 practical next steps. Keep it under 200 words.`;
    const candidates = [model, 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest'].filter((m, i, a) => a.indexOf(m) === i);
    let lastErr = null;
    for (const m of candidates) {
      try {
        if (out) out.textContent = 'Analyzing with ' + m + '…';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error((data && data.error && data.error.message) || resp.statusText);
        const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
        if (out) out.textContent = (text || 'No response.') + (m !== model ? '\n\n(Used fallback model ' + m + '.)' : '');
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        const msg = (e && e.message ? e.message : String(e)).toLowerCase();
        const overloaded = msg.includes('overload') || msg.includes('heavy load') || msg.includes('503') || msg.includes('resource exhausted');
        if (!overloaded) break;
      }
    }
    if (lastErr) {
      if (out) out.textContent = 'Error: ' + (lastErr.message || lastErr);
    }
  }

  // ------------------------------------------------------------ run
  async function runBacktest(ev) {
    if (ev) ev.preventDefault();
    hideError();
    const params = collectParams();
    const clientErr = validateClient(params);
    if (clientErr) { showError(clientErr); setStatus('Fix inputs', 'err'); return; }

    setLoading(true);
    $('metaLine').textContent = 'Loading ' + params.timeframe + ' data and running backtest…';
    try {
      const data = await window.NiftyRsiEmaEngine.run(params);
      lastResult = data;
      renderAll(data, data.meta.params || params);
      setStatus('Ready', '');
    } catch (err) {
      showError(err.message || String(err));
      setStatus('Error', 'err');
      $('metaLine').textContent = 'Backtest failed. Check the message above and try again.';
    } finally {
      setLoading(false);
    }
  }

  function renderAll(data, params) {
    const meta = data.meta;
    const tf = meta.timeframe === '1D' ? 'Daily' : meta.timeframe;
    $('pageTitle').textContent = 'NIFTY 50 · ' + tf + ' RSI + EMA backtest';

    const rsiParts = [];
    const emaSlots = [];
    for (let i = 1; i <= 5; i++) {
      if (params['rsi_use' + i]) {
        rsiParts.push(tfLabel(params['rsi_tf' + i]) + ' ' + params['rsi_period' + i] +
          ' (>' + params['rsi_long' + i] + '/<' + params['rsi_short' + i] + ')');
      }
      if (params['ema_use' + i]) {
        emaSlots.push({ tf: params['ema_tf' + i], period: params['ema_period' + i], op: params['ema_op' + i] || '>' });
      }
    }
    let emaDesc = 'off';
    if (emaSlots.length) {
      const chain = ['close'];
      emaSlots.forEach((s, idx) => {
        chain.push(s.op);
        chain.push('EMA' + (idx + 1) + '(' + tfLabel(s.tf) + ':' + s.period + ')');
      });
      emaDesc = chain.join(' ');
    }
    $('metaLine').textContent =
      'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
      ' to ' + meta.last_bar +
      ' · RSI ' + (rsiParts.length ? rsiParts.join(' + ') : 'off') +
      ' · EMA ' + emaDesc +
      ' · Exit ' + (params.exit_mode === 'atr_trail' ? 'ATR trailing' : 'signal exit') +
      (params.use_prev_candle ? ' · Prev candle H/L filter on' : '') +
      (params.use_cross ? ' · RSI/EMA crossover filter on' : '') +
      (params.use_divergence ? ' · RSI divergence on (RSI ' + params.div_rsi_period + ', pivot ' + params.div_pivot_width +
        (params.div_sl_points > 0 ? ', SL ' + params.div_sl_points : '') +
        (params.div_target_points > 0 ? ', target ' + params.div_target_points : '') + ')' : '');

    let chartNote = meta.chart_truncated
      ? 'Chart shows the latest ' + meta.chart_bars.toLocaleString('en-IN') + ' bars of ' + meta.bars_tested.toLocaleString('en-IN') + ' tested bars. Stats use the full range.'
      : 'Candles are ' + (meta.timeframe === '1D' ? 'daily' : tf) + ' bars. L/S mark entries, X marks exits.';
    if (params.use_divergence) chartNote += ' Divergence entries mark Prev pivot, Div pivot and Confirm on both charts.';
    $('chartNote').textContent = chartNote;

    renderStats(data);
    renderCharts(data, params);
    renderTiming(data);
    renderTrades(data);
  }

  let initStarted = false;
  async function init() {
    if (initStarted) return;
    initStarted = true;
    try {
      const res = await fetch('../data/meta.json', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('Meta failed (HTTP ' + res.status + ')'));
      config = data;
      const tfSel = $('timeframe');
      tfSel.innerHTML = '';
      config.timeframes.forEach((tf) => {
        const opt = document.createElement('option');
        opt.value = tf;
        opt.textContent = tf === '1D' ? '1D (Daily)' : tf;
        tfSel.appendChild(opt);
      });
      for (const id of ['start', 'end']) {
        if ($(id)) { $(id).min = config.data_start; $(id).max = config.data_end; }
      }
      $('dataChip').textContent = 'Data: ' + config.data_start + ' → ' + config.data_end;
      applyDefaults();
      await populateEntryTimes();
    } catch (err) {
      showError('Could not load app data index: ' + err.message);
      setStatus('Error', 'err');
      return;
    }

    window.NiftyRsiEmaApp = {
      applyParams: applyParams,
      getParams: collectParams,
      run: function () { return runBacktest(); },
    };
    $('controls').addEventListener('submit', runBacktest);
    $('resetBtn').addEventListener('click', () => { applyDefaults(); hideError(); runBacktest(); });
    $('downloadTrades').addEventListener('click', downloadCsv);
    if ($('downloadTiming')) $('downloadTiming').addEventListener('click', downloadTimingCsv);
    document.querySelectorAll('#timingTable thead th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (timingSort.key === key) timingSort.dir = timingSort.dir === 'asc' ? 'desc' : 'asc';
        else timingSort = { key: key, dir: (key === 'time') ? 'asc' : 'desc' };
        if (lastResult) renderTiming(lastResult);
      });
    });
    updateTimingSortIndicators();
    const sortSel = $('tradeSort');
    if (sortSel) {
      sortSel.addEventListener('change', () => {
        tradeSort = sortSel.value || 'newest';
        if (lastResult) renderTrades(lastResult);
      });
    }
    const aiBtn = $('aiAnalyzeBtn');
    if (aiBtn) aiBtn.addEventListener('click', runAiAnalysis);
    const keyEl = $('geminiKey');
    if (keyEl) keyEl.value = localStorage.getItem('geminiKey') || '';
    for (const id of BOOLS) {
      const el = $(id);
      if (el) el.addEventListener('change', updateDisabledInputs);
    }
    $('exit_mode').addEventListener('change', updateDisabledInputs);
    $('timeframe').addEventListener('change', () => { populateEntryTimes(); });

    await runBacktest();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
