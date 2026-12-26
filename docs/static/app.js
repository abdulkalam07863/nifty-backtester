/* NIFTY 50 backtest dashboard (static browser version) */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let config = null;
  let lastResult = null;
  let currentCharts = [];
  let currentObservers = [];

  const FIELD_IDS = [
    'strategy', 'indicator_mode', 'timeframe', 'direction', 'start', 'end', 'exit_mode',
    'st1_mult', 'st1_period', 'st2_mult', 'st2_period',
    'ema1', 'ema2', 'ema3', 'rsi_period',
    'rsi_day_long', 'rsi_day_short', 'rsi_15_long', 'rsi_15_short',
    'use_st1', 'use_st2', 'use_ema1', 'use_ema2', 'use_ema3', 'use_rsi_day', 'use_rsi_15',
    'capital', 'qty', 'slippage',
    'use_sl', 'sl_points', 'use_target', 'target_points',
    'atr_trail_period', 'atr_trail_mult',
    'mtf_rsi_tf1', 'mtf_rsi_period1', 'mtf_rsi_long1', 'mtf_rsi_short1', 'mtf_rsi_use1',
    'mtf_rsi_tf2', 'mtf_rsi_period2', 'mtf_rsi_long2', 'mtf_rsi_short2', 'mtf_rsi_use2',
    'mtf_rsi_tf3', 'mtf_rsi_period3', 'mtf_rsi_long3', 'mtf_rsi_short3', 'mtf_rsi_use3',
    'mtf_rsi_tf4', 'mtf_rsi_period4', 'mtf_rsi_long4', 'mtf_rsi_short4', 'mtf_rsi_use4',
    'mtf_rsi_tf5', 'mtf_rsi_period5', 'mtf_rsi_long5', 'mtf_rsi_short5', 'mtf_rsi_use5',
    'cpr_use1', 'cpr_tf1', 'cpr_width1', 'cpr_use2', 'cpr_tf2', 'cpr_width2',
    'cpr_use3', 'cpr_tf3', 'cpr_width3', 'cpr_use4', 'cpr_tf4', 'cpr_width4',
    'cpr_use5', 'cpr_tf5', 'cpr_width5',
    'pivot_use1', 'pivot_tf1', 'pivot_rule1', 'pivot_use2', 'pivot_tf2', 'pivot_rule2',
    'pivot_use3', 'pivot_tf3', 'pivot_rule3', 'pivot_use4', 'pivot_tf4', 'pivot_rule4',
    'pivot_use5', 'pivot_tf5', 'pivot_rule5',
    'pob_buy_level', 'pob_sell_level', 'pob_target_long', 'pob_target_short', 'pob_stop_points',
  ];
  const NUMERIC = new Set([
    'st1_mult', 'st1_period', 'st2_mult', 'st2_period',
    'ema1', 'ema2', 'ema3', 'rsi_period',
    'rsi_day_long', 'rsi_day_short', 'rsi_15_long', 'rsi_15_short',
    'capital', 'qty', 'slippage',
    'sl_points', 'target_points', 'atr_trail_period', 'atr_trail_mult',
    'mtf_rsi_period1', 'mtf_rsi_long1', 'mtf_rsi_short1',
    'mtf_rsi_period2', 'mtf_rsi_long2', 'mtf_rsi_short2',
    'mtf_rsi_period3', 'mtf_rsi_long3', 'mtf_rsi_short3',
    'mtf_rsi_period4', 'mtf_rsi_long4', 'mtf_rsi_short4',
    'mtf_rsi_period5', 'mtf_rsi_long5', 'mtf_rsi_short5',
    'cpr_width1', 'cpr_width2', 'cpr_width3', 'cpr_width4', 'cpr_width5',
    'pob_buy_level', 'pob_sell_level', 'pob_target_long', 'pob_target_short', 'pob_stop_points',
  ]);
  const BOOLS = new Set(['use_st1', 'use_st2', 'use_ema1', 'use_ema2', 'use_ema3', 'use_rsi_day', 'use_rsi_15', 'use_sl', 'use_target',
    'mtf_rsi_use1', 'mtf_rsi_use2', 'mtf_rsi_use3', 'mtf_rsi_use4', 'mtf_rsi_use5',
    'cpr_use1', 'cpr_use2', 'cpr_use3', 'cpr_use4', 'cpr_use5',
    'pivot_use1', 'pivot_use2', 'pivot_use3', 'pivot_use4', 'pivot_use5']);
  const PRESET_FIELDS = FIELD_IDS.filter((k) =>
    !['start', 'end', 'capital', 'qty', 'slippage'].includes(k));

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

  function cls(v, invert = false) {
    if (v === null || v === undefined) return 'neutral';
    const n = Number(v);
    if (n > 0) return invert ? 'neg' : 'pos';
    if (n < 0) return invert ? 'pos' : 'neg';
    return 'neutral';
  }

  function parseLocalDate(s) {
    // "YYYY-MM-DD" -> treat as plain date string; no timezone conversion needed.
    return s;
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

  function hideError() {
    $('errorBox').classList.add('hidden');
  }

  function setLoading(loading) {
    const btn = $('runBtn');
    btn.disabled = loading;
    btn.textContent = loading ? 'Running…' : 'Run backtest';
    if (loading) setStatus('Running…', 'busy');
  }

  // ------------------------------------------------------------ config + defaults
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

  function updateDataControls() {
    if (!config) return;
    for (const id of ['start', 'end']) {
      if ($(id)) { $(id).min = config.data_start; $(id).max = config.data_end; }
    }
    const chip = $('dataChip');
    if (chip) {
      chip.textContent = 'Data: ' + config.data_start + ' → ' + config.data_end;
      chip.title = 'Latest data loads automatically' + (config.built_at ? '. Last built: ' + config.built_at : '') + '.';
    }
  }

  function applyDefaults() {
    if (!config) return;
    const d = config.defaults;
    const range = defaultRange();
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el) continue;
      if (BOOLS.has(key)) {
        if (d[key] !== undefined) el.checked = !!d[key];
      } else if (key === 'start') {
        el.value = range.start;
      } else if (key === 'end') {
        el.value = range.end;
      } else if (d[key] !== undefined) {
        el.value = d[key];
      }
    }
    updateDisabledInputs();
  }

  function applyPreset(presetId) {
    if (!config) return;
    const presets = config.presets || {};
    const preset = presets[presetId] || null;
    const values = Object.assign({}, config.defaults, preset && preset.params ? preset.params : {});
    for (const key of PRESET_FIELDS) {
      const el = $(key);
      if (!el) continue;
      if (BOOLS.has(key)) { if (values[key] !== undefined) el.checked = !!values[key]; }
      else if (values[key] !== undefined) el.value = values[key];
    }
    const hint = $('presetHint');
    if (hint) hint.textContent = preset && preset.description ? preset.description : '';
    updateDisabledInputs();
  }

  function applyIndicatorMode(mode) {
    const m = String(mode || 'mixed').toLowerCase();
    const stOn = m === 'supertrend' || m === 'mixed';
    const emaOn = m === 'ema' || m === 'mixed';
    const rsiOn = m === 'rsi' || m === 'mixed';
    const st1 = $('use_st1'); if (st1) st1.checked = stOn;
    const st2 = $('use_st2'); if (st2) st2.checked = stOn && m === 'mixed';
    if (m === 'supertrend') { if (st2) st2.checked = true; }
    ['use_ema1', 'use_ema2', 'use_ema3'].forEach((id) => { const el = $(id); if (el) el.checked = emaOn; });
    const rd = $('use_rsi_day'); if (rd) rd.checked = rsiOn;
    const r15 = $('use_rsi_15'); if (r15) r15.checked = rsiOn && m === 'mixed';
    if (m === 'rsi') { if (r15) r15.checked = true; }
    const strat = $('strategy');
    if (m === 'cpr' || m === 'pivot') {
      if (strat) strat.value = m;
      const pfx = m === 'cpr' ? 'cpr' : 'pivot';
      let any = false;
      for (let i = 1; i <= 5; i++) if ($(pfx + '_use' + i) && $(pfx + '_use' + i).checked) any = true;
      if (!any && $(pfx + '_use1')) $(pfx + '_use1').checked = true;
    } else if (strat && (strat.value === 'cpr' || strat.value === 'pivot')) {
      strat.value = 'supertrend';
    }
  }

  function updateDisabledInputs() {
    const map = {
      use_st1: ['st1_mult', 'st1_period'],
      use_st2: ['st2_mult', 'st2_period'],
    };
    if ($('ema1')) $('ema1').disabled = !($('use_ema1') && $('use_ema1').checked);
    if ($('ema2')) $('ema2').disabled = !($('use_ema2') && $('use_ema2').checked);
    if ($('ema3')) $('ema3').disabled = !($('use_ema3') && $('use_ema3').checked);
    for (const [cb, fields] of Object.entries(map)) {
      const el = $(cb);
      const on = !!(el && el.checked);
      fields.forEach((f) => { if ($(f)) $(f).disabled = !on; });
    }
    // RSI threshold inputs depend on their checkboxes.
    ['rsi_day_long', 'rsi_day_short'].forEach((f) => { if ($(f)) $(f).disabled = !($('use_rsi_day') && $('use_rsi_day').checked); });
    ['rsi_15_long', 'rsi_15_short'].forEach((f) => { if ($(f)) $(f).disabled = !($('use_rsi_15') && $('use_rsi_15').checked); });
    const useSlEl = $('use_sl');
    const exitEl = $('exit_mode');
    const candleSl = !!(exitEl && exitEl.value === 'candle_buffer');
    if ($('sl_points')) $('sl_points').disabled = !(useSlEl && useSlEl.checked) && !candleSl;
    // MTF RSI slot inputs depend on their checkboxes.
    for (let i = 1; i <= 5; i++) {
      const on = !!($('mtf_rsi_use' + i) && $('mtf_rsi_use' + i).checked);
      ['mtf_rsi_tf' + i, 'mtf_rsi_period' + i, 'mtf_rsi_long' + i, 'mtf_rsi_short' + i].forEach((f) => { if ($(f)) $(f).disabled = !on; });
      const onCpr = !!($('cpr_use' + i) && $('cpr_use' + i).checked);
      ['cpr_tf' + i, 'cpr_width' + i].forEach((f) => { if ($(f)) $(f).disabled = !onCpr; });
      const onPivot = !!($('pivot_use' + i) && $('pivot_use' + i).checked);
      ['pivot_tf' + i, 'pivot_rule' + i].forEach((f) => { if ($(f)) $(f).disabled = !onPivot; });
    }
    const useTgtEl = $('use_target');
    if ($('target_points')) $('target_points').disabled = !(useTgtEl && useTgtEl.checked);
    const atrOn = !!(exitEl && exitEl.value === 'atr_trail');
    if ($('atr_trail_period')) $('atr_trail_period').disabled = !atrOn;
    if ($('atr_trail_mult')) $('atr_trail_mult').disabled = !atrOn;
    updatePobVisibility();
  }

  function updatePobVisibility() {
    const el = $('pobSection');
    if (!el) return;
    const strat = $('strategy');
    el.style.display = (strat && strat.value === 'pob') ? '' : 'none';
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
      ['st1_mult', 'Supertrend 1 multiplier'], ['st1_period', 'Supertrend 1 period'],
      ['st2_mult', 'Supertrend 2 multiplier'], ['st2_period', 'Supertrend 2 period'],
      ['ema1', 'EMA 1'], ['ema2', 'EMA 2'], ['ema3', 'EMA 3'], ['rsi_period', 'RSI period'],
      ['rsi_day_long', 'Daily RSI long threshold'], ['rsi_day_short', 'Daily RSI short threshold'],
      ['rsi_15_long', '15m RSI long threshold'], ['rsi_15_short', '15m RSI short threshold'],
      ['capital', 'Capital'], ['qty', 'Lots'], ['slippage', 'Slippage'],
      ['sl_points', 'Stop loss (points)'], ['target_points', 'Target (points)'],
      ['atr_trail_period', 'ATR trail period'], ['atr_trail_mult', 'ATR trail multiplier'],
    ];
    for (const [k, label] of nums) {
      if (!Number.isFinite(p[k])) return label + ' must be a number.';
    }
    if (p.strategy === 'pob' && !(p.pob_buy_level || p.pob_sell_level)) return 'Enter at least one POB buy or sell level.';
    if (p.capital <= 0) return 'Capital must be positive.';
    if (p.qty <= 0) return 'Lots must be positive.';
    if (p.slippage < 0) return 'Slippage cannot be negative.';
    for (let i = 1; i <= 5; i++) {
      if (p['cpr_width' + i] < 0) return 'CPR width cannot be negative.';
    }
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
      grid: {
        vertLines: { color: '#17232e' },
        horzLines: { color: '#17232e' },
      },
      rightPriceScale: { borderColor: '#223443', scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: {
        borderColor: '#223443',
        timeVisible: intraday,
        secondsVisible: false,
        rightOffset: 4,
        barSpacing: 6,
      },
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
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
    }, options));
    s.setData(pairs.map(([time, value]) => ({ time, value })));
    return s;
  }

  function whitespaceSeries(chart, pairs, options) {
    const s = chart.addLineSeries(Object.assign({
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    }, options));
    s.setData(pairs.map(([time, value]) => (value === null || value === undefined ? { time } : { time, value })));
    return s;
  }

  function renderCharts(data, params) {
    clearCharts();
    const tf = data.meta.timeframe;
    const intraday = tf !== '1D';
    const chartData = data.chart;
    const seriesColors = {
      stFastUp: '#26a69a',
      stFastDown: '#ef5350',
      stSlowUp: '#ffa726',
      stSlowDown: '#ff7043',
      ema1: '#42a5f5',
      ema2: '#ab47bc',
      ema3: '#ffca28',
    };

    // ---------- price chart
    const priceEl = $('priceChart');
    const priceChart = LightweightCharts.createChart(
      priceEl, baseChartOptions(priceEl.clientWidth, priceEl.clientHeight || 560, intraday)
    );
    currentCharts.push(priceChart);
    attachResize(priceChart, priceEl);

    const candle = priceChart.addCandlestickSeries({
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderUpColor: '#26a69a',
      borderDownColor: '#ef5350',
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      priceLineVisible: false,
      lastValueVisible: true,
    });
    candle.setData(chartData.bars.map(([t, o, h, l, c]) => ({ time: t, open: o, high: h, low: l, close: c })));

    // Supertrend lines (two segments per Supertrend, gaps left as whitespace)
    whitespaceSeries(priceChart, chartData.st_fast_up, { color: seriesColors.stFastUp, lineWidth: 2 });
    whitespaceSeries(priceChart, chartData.st_fast_down, { color: seriesColors.stFastDown, lineWidth: 2 });
    whitespaceSeries(priceChart, chartData.st_slow_up, { color: seriesColors.stSlowUp, lineWidth: 1 });
    whitespaceSeries(priceChart, chartData.st_slow_down, { color: seriesColors.stSlowDown, lineWidth: 1 });

    // EMAs
    lineSeries(priceChart, chartData.ema1, { color: seriesColors.ema1, lineWidth: 1 });
    lineSeries(priceChart, chartData.ema2, { color: seriesColors.ema2, lineWidth: 1 });
    lineSeries(priceChart, chartData.ema3, { color: seriesColors.ema3, lineWidth: 1 });

    if (chartData.markers && chartData.markers.length) {
      const times = new Set(chartData.bars.map((b) => b[0]));
      const markers = chartData.markers
        .filter((m) => times.has(m.time))
        .sort((a, b) => (a.time - b.time) || ((a.text === 'X' ? 1 : 0) - (b.text === 'X' ? 1 : 0)));
      if (markers.length) candle.setMarkers(markers);
    }
    priceChart.timeScale().fitContent();

    // ---------- equity chart
    const eqEl = $('equityChart');
    const eqChart = LightweightCharts.createChart(
      eqEl, baseChartOptions(eqEl.clientWidth, eqEl.clientHeight || 300, intraday)
    );
    currentCharts.push(eqChart);
    attachResize(eqChart, eqEl);
    const eqSeries = eqChart.addAreaSeries({
      lineColor: '#2dd4bf',
      topColor: 'rgba(45, 212, 191, 0.26)',
      bottomColor: 'rgba(45, 212, 191, 0.02)',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
    });
    eqSeries.setData(data.equity.map(([time, value]) => ({ time, value })));
    eqSeries.createPriceLine({
      price: data.stats.capital,
      color: '#7d8fa1',
      lineWidth: 1,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'Capital',
    });
    eqChart.timeScale().fitContent();

    // ---------- RSI chart
    const rsiEl = $('rsiChart');
    const rsiChart = LightweightCharts.createChart(
      rsiEl, baseChartOptions(rsiEl.clientWidth, rsiEl.clientHeight || 300, intraday)
    );
    currentCharts.push(rsiChart);
    attachResize(rsiChart, rsiEl);
    const rsiDay = lineSeries(rsiChart, chartData.rsi_day, { color: '#f59e0b', lineWidth: 1 });
    lineSeries(rsiChart, chartData.rsi_15, { color: '#38bdf8', lineWidth: 1 });
    rsiDay.createPriceLine({
      price: 50,
      color: '#7d8fa1',
      lineWidth: 1,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      axisLabelVisible: true,
      title: '50',
    });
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

  function renderTrades(data) {
    const tbody = $('tradesTable').querySelector('tbody');
    tbody.innerHTML = '';
    const trades = data.trades || [];
    const total = trades.length;
    const MAX_ROWS = 1000;
    const startIdx = Math.max(0, total - MAX_ROWS);
    $('tradeCount').textContent = total
      ? total + ' closed trades' + (total > MAX_ROWS ? ' · showing latest ' + MAX_ROWS : '') + ' · newest first'
      : 'No trades for these settings';
    $('downloadTrades').disabled = total === 0;

    if (!total) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 13; td.className = 'empty';
      td.textContent = 'No trades were triggered. Try a wider date range or turn off one of the filters.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    const frag = document.createDocumentFragment();
    for (let k = total - 1; k >= startIdx; k--) {
      const t = trades[k];
      const tr = document.createElement('tr');
      const cells = [
        String(k + 1),
        null,
        t.signal_time || '—',
        t.entry_time,
        fmtPlain(t.entry_price, 2),
        t.exit_time,
        fmtPlain(t.exit_price, 2),
        fmtNum(t.pnl_points, 2),
        fmtMoney(t.pnl_amount),
        t.max_fav_points === undefined ? '—' : fmtNum(t.max_fav_points, 2),
        t.max_adv_points === undefined ? '—' : fmtNum(t.max_adv_points, 2),
        String(t.bars_held),
        t.exit_reason === 'end_of_data' ? 'End of data'
          : t.exit_reason === 'stop_loss' ? 'Stop loss'
          : t.exit_reason === 'target' ? 'Target'
          : t.exit_reason === 'supertrend_trail' ? 'ST trail'
          : t.exit_reason === 'atr_trail' ? 'ATR trail'
          : t.exit_reason === 'signal_exit' ? 'Signal exit'
          : 'Supertrend flip',
      ];
      cells.forEach((val, idx) => {
        const td = document.createElement('td');
        if (idx === 1) {
          const badge = document.createElement('span');
          badge.className = 'badge ' + t.side;
          badge.textContent = t.side;
          td.appendChild(badge);
        } else if (idx === 7 || idx === 8) {
          td.className = 'num ' + cls(t.pnl_amount);
          td.textContent = val;
        } else if (idx === 4 || idx === 6 || idx === 9 || idx === 10 || idx === 11) {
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
    const trades = lastResult.trades;
    const headers = ['#', 'side', 'signal_time', 'entry_time', 'entry_price', 'exit_time', 'exit_price', 'pnl_points', 'pnl_amount', 'max_fav_points', 'max_adv_points', 'lot_size', 'bars_held', 'exit_reason'];
    const rows = [headers.join(',')];
    trades.forEach((t, i) => {
      rows.push([
        i + 1, t.side, '"' + (t.signal_time || '') + '"', '"' + t.entry_time + '"', t.entry_price,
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
    a.download = 'nifty_trades_' + p.timeframe + '_' + p.start + '_to_' + p.end + '.csv';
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
    const prompt = `You are a trading backtest analyst. Analyze this NIFTY backtest result.\n\nStrategy: ${meta.params && meta.params.strategy}\nTimeframe: ${meta.timeframe}\nFrom: ${meta.first_bar} To: ${meta.last_bar}\nBars tested: ${meta.bars_tested}\nNet P&L: ${stats.net_pnl}\nReturn %: ${stats.return_pct}\nMax drawdown %: ${stats.max_drawdown_pct}\nTrades: ${stats.trades}\nWin rate: ${stats.win_rate}%\nProfit factor: ${stats.profit_factor}\nAvg trade: ${stats.avg_trade}\nExposure %: ${stats.exposure_pct}\n\nFirst 20 trades:\n${top}\n\nGive a short verdict, main risks, and 3 practical next steps. Keep it under 200 words.`;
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
      const data = await window.NiftyEngine.run(params);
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
    const tfLabel = meta.timeframe === '1D' ? 'Daily' : meta.timeframe;
    $('pageTitle').textContent = 'NIFTY 50 · ' + tfLabel + ' backtest';
    const rsiParts = [];
    if (params.use_rsi_day) rsiParts.push('1D >' + params.rsi_day_long + '/<' + params.rsi_day_short);
    if (params.use_rsi_15) rsiParts.push('15m >' + params.rsi_15_long + '/<' + params.rsi_15_short);
    const rsiText = rsiParts.length
      ? ' · RSI ' + params.rsi_period + ' (' + rsiParts.join(', ') + ')'
      : ' · RSI filters off';
    const isCpr = params.strategy === 'cpr' || params.indicator_mode === 'cpr';
    const isPivot = params.strategy === 'pivot' || params.indicator_mode === 'pivot';
    const isPob = params.strategy === 'pob';
    if (isCpr) {
      const f = [];
      for (let i = 1; i <= 5; i++) {
        if (!params['cpr_use' + i]) continue;
        const w = Number(params['cpr_width' + i]);
        f.push(params['cpr_tf' + i] + (w > 0 ? ' width≤' + params['cpr_width' + i] + '%' : ' any width'));
      }
      $('metaLine').textContent =
        'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
        ' to ' + meta.last_bar + ' · CPR ' + (f.length ? f.join(' + ') : 'off');
    } else if (isPob) {
      const f = [];
      if (params.pob_buy_level) f.push('buy>' + params.pob_buy_level);
      if (params.pob_sell_level) f.push('sell<' + params.pob_sell_level);
      if (params.pob_target_long) f.push('target ' + params.pob_target_long);
      if (params.pob_target_short) f.push('short target ' + params.pob_target_short);
      $('metaLine').textContent =
        'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
        ' to ' + meta.last_bar + ' · POB ' + (f.length ? f.join(' · ') : 'levels');
    } else if (isPivot) {
      const f = [];
      for (let i = 1; i <= 5; i++) {
        if (!params['pivot_use' + i]) continue;
        const rule = params['pivot_rule' + i] === 'r1' ? 'R1/S1' : (params['pivot_rule' + i] === 'r2' ? 'R2/S2' : 'P');
        f.push(params['pivot_tf' + i] + ' ' + rule);
      }
      $('metaLine').textContent =
        'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
        ' to ' + meta.last_bar + ' · Pivot ' + (f.length ? f.join(' + ') : 'off');
    } else if (params.strategy === 'mtf_rsi') {
      $('metaLine').textContent =
        'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
        ' to ' + meta.last_bar + ' · Multi-Timeframe RSI';
    } else {
      $('metaLine').textContent =
        'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
        ' to ' + meta.last_bar + ' · Supertrend ' + params.st1_mult + '/' + params.st1_period +
        ' + ' + params.st2_mult + '/' + params.st2_period +
        ' · EMA ' + params.ema1 + '/' + params.ema2 + '/' + params.ema3 + rsiText;
    }
    $('chartNote').textContent = meta.chart_truncated
      ? 'Chart shows the latest ' + meta.chart_bars.toLocaleString('en-IN') + ' bars of ' + meta.bars_tested.toLocaleString('en-IN') + ' tested bars. Stats use the full range.'
      : 'Candles are ' + (meta.timeframe === '1D' ? 'daily' : tfLabel) + ' bars. ' +
        ((isCpr || isPivot) ? 'L/S mark entries, X marks exits.' : 'Supertrend lines change colour with trend; L/S mark entries, X marks exits.');
    renderStats(data);
    renderCharts(data, params);
    renderTrades(data);
  }

  // ------------------------------------------------------------ auto data update
  function dataVersion(meta) {
    if (!meta) return '';
    return JSON.stringify([meta.data_start, meta.data_end, meta.built_at || '', meta.counts || null, meta.storage || null]);
  }

  let dataCheckBusy = false;
  let dataWatchStarted = false;

  function setFormParams(params) {
    if (!params) return;
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el || params[key] === undefined) continue;
      if (BOOLS.has(key)) el.checked = !!params[key];
      else el.value = params[key];
    }
    updateDisabledInputs();
  }

  // After a data reload, put the form back as the user left it.
  function restoreAfterDataReload() {
    let savedParams = null;
    let followLatest = false;
    try {
      const raw = sessionStorage.getItem('niftyDataReload');
      sessionStorage.removeItem('niftyDataReload');
      const saved = raw ? JSON.parse(raw) : null;
      if (saved && saved.params) {
        savedParams = Object.assign({}, saved.params);
        followLatest = !!saved.followLatest;
      }
    } catch (e) { savedParams = null; }
    if (!savedParams) return false;
    if (followLatest) {
      const range = defaultRange();
      savedParams.start = range.start;
      savedParams.end = range.end;
    } else {
      if (savedParams.end > config.data_end) savedParams.end = config.data_end;
      if (savedParams.start < config.data_start) savedParams.start = config.data_start;
    }
    setFormParams(savedParams);
    const chip = $('dataChip');
    if (chip) chip.textContent = 'Data: ' + config.data_start + ' → ' + config.data_end + ' (updated)';
    return true;
  }

  // Ask the server for new data. If the data changed, reload with fresh files and keep the form.
  async function checkDataUpdate() {
    if (!config || dataCheckBusy) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    if ($('runBtn') && $('runBtn').disabled) return false;
    const mineBtn = $('mineBtn');
    if (mineBtn && mineBtn.disabled) return false;
    if (!window.NiftyAuth || !window.NiftyAuth.fetchMeta) return false;
    dataCheckBusy = true;
    try {
      const fresh = await window.NiftyAuth.fetchMeta(true);
      if (!fresh || !fresh.data_end || dataVersion(fresh) === dataVersion(config)) return false;
      const params = collectParams();
      const followLatest = !params.end || params.end >= config.data_end;
      try { sessionStorage.setItem('niftyDataReload', JSON.stringify({ params: params, followLatest: followLatest })); } catch (e) {}
      const chip = $('dataChip');
      if (chip) chip.textContent = 'Data: ' + config.data_start + ' → ' + fresh.data_end + ' (new data, reloading…)';
      setStatus('Updating data…', 'busy');
      window.location.reload();
      return true;
    } catch (e) {
      return false;
    } finally {
      dataCheckBusy = false;
    }
  }

  function startDataWatch() {
    if (dataWatchStarted) return;
    dataWatchStarted = true;
    setInterval(checkDataUpdate, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDataUpdate(); });
    window.addEventListener('focus', checkDataUpdate);
  }

  let initStarted = false;
  async function init() {
    if (initStarted) return;
    initStarted = true;
    let bestLoaded = false;
    try {
      config = await window.NiftyAuth.fetchMeta();
      const tfSel = $('timeframe');
      tfSel.innerHTML = '';
      config.timeframes.forEach((tf) => {
        const opt = document.createElement('option');
        opt.value = tf;
        opt.textContent = tf === '1D' ? '1D (Daily)' : tf;
        tfSel.appendChild(opt);
      });
      updateDataControls();
      applyDefaults();
      const reloaded = restoreAfterDataReload();
      if (!reloaded && window.NiftyMiner && typeof window.NiftyMiner.getSaved === 'function') {
        try {
          if (typeof window.NiftyMiner.loadSaved === 'function') await window.NiftyMiner.loadSaved();
          // Re-check old saved sets with the current engine before choosing the default.
          if (typeof window.NiftyMiner.refreshSaved === 'function') {
            const refresh = window.NiftyMiner.refreshSaved(function (done, total) {
              setStatus('Checking saved ' + done + '/' + total, 'busy');
              const meta = $('metaLine');
              if (meta) meta.textContent = 'Re-checking saved strategies with the current engine… ' + done + '/' + total;
            });
            if (refresh && typeof refresh.then === 'function') await refresh;
          }
          if (typeof window.NiftyMiner.sortMinedByWinRate === 'function') window.NiftyMiner.sortMinedByWinRate();
          const saved = window.NiftyMiner.getSaved();
          const best = (typeof window.NiftyMiner.bestByWinRate === 'function')
            ? window.NiftyMiner.bestByWinRate()
            : (Array.isArray(saved) && saved.length ? saved[0] : null);
          if (best && best.params) {
            setFormParams(best.params);
            // Keep the mined strategy's own date range (clamped to available data)
            // so the default result matches that strategy instead of a reset month.
            const p = best.params || {};
            if ($('start') && p.start) {
              $('start').value = (p.start < config.data_start) ? config.data_start : p.start;
            }
            if ($('end') && p.end) {
              $('end').value = (p.end > config.data_end) ? config.data_end : p.end;
            }
            bestLoaded = true;
          }
        } catch (e) { /* ignore */ }
      }
    } catch (err) {
      showError('Could not load app data index: ' + err.message);
      setStatus('Error', 'err');
      return;
    }

    $('controls').addEventListener('submit', runBacktest);
    $('resetBtn').addEventListener('click', () => { applyDefaults(); hideError(); runBacktest(); });
    $('downloadTrades').addEventListener('click', downloadCsv);
    const aiBtn = $('aiAnalyzeBtn');
    if (aiBtn) aiBtn.addEventListener('click', runAiAnalysis);
    const keyEl = $('geminiKey');
    if (keyEl) keyEl.value = localStorage.getItem('geminiKey') || '';
    ['use_st1', 'use_st2', 'use_ema1', 'use_ema2', 'use_ema3', 'use_rsi_day', 'use_rsi_15', 'use_sl', 'use_target'].forEach((id) => {
      $(id).addEventListener('change', updateDisabledInputs);
    });
    $('exit_mode').addEventListener('change', updateDisabledInputs);
    const imEl = $('indicator_mode');
    if (imEl) imEl.addEventListener('change', () => { applyIndicatorMode(imEl.value); updateDisabledInputs(); });
    const stratEl = $('strategy');
    if (stratEl) stratEl.addEventListener('change', () => {
      const v = stratEl.value;
      if (v === 'cpr' || v === 'pivot') {
        if (imEl) imEl.value = v;
        applyIndicatorMode(v);
      } else if (imEl && (imEl.value === 'cpr' || imEl.value === 'pivot')) {
        imEl.value = 'mixed';
        applyIndicatorMode('mixed');
      }
      updateDisabledInputs();
    });
    for (let i = 1; i <= 5; i++) {
      const el = $('mtf_rsi_use' + i);
      if (el) el.addEventListener('change', updateDisabledInputs);
      const cprEl = $('cpr_use' + i);
      if (cprEl) cprEl.addEventListener('change', updateDisabledInputs);
      const pivotEl = $('pivot_use' + i);
      if (pivotEl) pivotEl.addEventListener('change', updateDisabledInputs);
    }

    startDataWatch();
    await runBacktest();
    if (bestLoaded) {
      const meta = $('metaLine');
      if (meta && meta.textContent.indexOf('Best saved strategy') < 0) meta.textContent += ' · Best saved strategy';
    }
    // Check saved strategies for losing trades after the page is ready.
    if (window.NiftyMiner && typeof window.NiftyMiner.autoRefine === 'function') {
      window.NiftyMiner.autoRefine();
    }
  }

  // Expose a small API so the strategy miner can read and load parameter sets.
  function sortMinedByWinRate() {
    if (window.NiftyMiner && typeof window.NiftyMiner.sortMinedByWinRate === 'function') {
      return window.NiftyMiner.sortMinedByWinRate();
    }
    return null;
  }
  function sortMinedByPnl() {
    if (window.NiftyMiner && typeof window.NiftyMiner.sortMinedByPnl === 'function') {
      return window.NiftyMiner.sortMinedByPnl();
    }
    return null;
  }
  function sortMinedByReturn() {
    if (window.NiftyMiner && typeof window.NiftyMiner.sortMinedByReturn === 'function') {
      return window.NiftyMiner.sortMinedByReturn();
    }
    return null;
  }
  function sortMinedByPF() {
    if (window.NiftyMiner && typeof window.NiftyMiner.sortMinedByPF === 'function') {
      return window.NiftyMiner.sortMinedByPF();
    }
    return null;
  }

  window.NiftyApp = {
    getParams: collectParams,
    applyParams: setFormParams,
    run: function () { return runBacktest(); },
    checkDataUpdate: checkDataUpdate,
    sortByWinRate: sortMinedByWinRate,
    sortMinedByWinRate: sortMinedByWinRate,
    sortMinedStrategiesByWinRate: sortMinedByWinRate,
    sortMinedByHighestWinRate: sortMinedByWinRate,
    sortSavedByWinRate: sortMinedByWinRate,
    sortByHighestWinRate: sortMinedByWinRate,
    sortByPnl: sortMinedByPnl,
    sortMinedByPnl: sortMinedByPnl,
    sortMinedStrategiesByPnl: sortMinedByPnl,
    sortMinedByHighestPnl: sortMinedByPnl,
    sortSavedByPnl: sortMinedByPnl,
    sortByHighestPnl: sortMinedByPnl,
    sortByPF: sortMinedByPF,
    sortMinedByPF: sortMinedByPF,
    sortMinedStrategiesByPF: sortMinedByPF,
    sortMinedByHighestPF: sortMinedByPF,
    sortSavedByPF: sortMinedByPF,
    sortByHighestPF: sortMinedByPF,
    sortByReturn: sortMinedByReturn,
    sortMinedByReturn: sortMinedByReturn,
    sortMinedStrategiesByReturn: sortMinedByReturn,
    sortMinedByHighestReturn: sortMinedByReturn,
    sortSavedByReturn: sortMinedByReturn,
    sortByHighestReturn: sortMinedByReturn,
    sortMinedStrategies: function (sortBy) {
      if (window.NiftyMiner && typeof window.NiftyMiner.sortMinedStrategies === 'function') {
        return window.NiftyMiner.sortMinedStrategies(sortBy);
      }
      return null;
    },
    filterMinedByWinRate: function (threshold) {
      if (window.NiftyMiner && typeof window.NiftyMiner.filterMinedByWinRate === 'function') {
        return window.NiftyMiner.filterMinedByWinRate(threshold);
      }
      return null;
    },
    clearWinRateFilter: function () {
      if (window.NiftyMiner && typeof window.NiftyMiner.clearWinRateFilter === 'function') {
        return window.NiftyMiner.clearWinRateFilter();
      }
      return null;
    },
  };

  window.addEventListener('nifty:authed', function () { init(); });
  // If auth already resolved before this script ran:
  if (window.NiftyAuth && window.NiftyAuth.getToken && window.NiftyAuth.getToken()) {
    window.NiftyAuth.me().then(function (u) { if (u) init(); });
  }
})();
