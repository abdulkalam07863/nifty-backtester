/* NIFTY 50 backtest dashboard (static browser version) */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let config = null;
  let lastResult = null;
  let currentCharts = [];
  let currentObservers = [];

  const FIELD_IDS = [
    'strategy', 'timeframe', 'direction', 'start', 'end', 'exit_mode',
    'st1_mult', 'st1_period', 'st2_mult', 'st2_period',
    'ema1', 'ema2', 'ema3', 'rsi_period',
    'rsi_day_long', 'rsi_day_short', 'rsi_15_long', 'rsi_15_short',
    'use_st1', 'use_st2', 'use_ema', 'use_rsi_day', 'use_rsi_15',
    'capital', 'qty', 'slippage',
    'use_sl', 'sl_points', 'use_target', 'target_points',
    'atr_trail_period', 'atr_trail_mult',
    'mtf_rsi_tf1', 'mtf_rsi_period1', 'mtf_rsi_long1', 'mtf_rsi_short1', 'mtf_rsi_use1',
    'mtf_rsi_tf2', 'mtf_rsi_period2', 'mtf_rsi_long2', 'mtf_rsi_short2', 'mtf_rsi_use2',
    'mtf_rsi_tf3', 'mtf_rsi_period3', 'mtf_rsi_long3', 'mtf_rsi_short3', 'mtf_rsi_use3',
    'mtf_rsi_tf4', 'mtf_rsi_period4', 'mtf_rsi_long4', 'mtf_rsi_short4', 'mtf_rsi_use4',
    'mtf_rsi_tf5', 'mtf_rsi_period5', 'mtf_rsi_long5', 'mtf_rsi_short5', 'mtf_rsi_use5',
    'mtfb_tf1', 'mtfb_period1', 'mtfb_use1',
    'mtfb_tf2', 'mtfb_period2', 'mtfb_use2',
    'mtfb_tf3', 'mtfb_period3', 'mtfb_use3',
    'mtfb_tf4', 'mtfb_period4', 'mtfb_use4',
    'mtfb_tf5', 'mtfb_period5', 'mtfb_use5',
    'mtfb_tf6', 'mtfb_period6', 'mtfb_use6',
    'mtfb_daily_long', 'mtfb_daily_short', 'mtfb_prev_up', 'mtfb_cross_up',
    'mtfb_prev_down', 'mtfb_cross_down', 'mtfb_sl_buffer',
    'mtfb_daily_slope', 'mtfb_entry_cap', 'mtfb_exit_rsi',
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
    'mtfb_period1', 'mtfb_period2', 'mtfb_period3', 'mtfb_period4', 'mtfb_period5', 'mtfb_period6',
    'mtfb_daily_long', 'mtfb_daily_short', 'mtfb_prev_up', 'mtfb_cross_up',
    'mtfb_prev_down', 'mtfb_cross_down', 'mtfb_sl_buffer',
    'mtfb_entry_cap', 'mtfb_exit_rsi',
  ]);
  const BOOLS = new Set(['use_st1', 'use_st2', 'use_ema', 'use_rsi_day', 'use_rsi_15', 'use_sl', 'use_target',
    'mtf_rsi_use1', 'mtf_rsi_use2', 'mtf_rsi_use3', 'mtf_rsi_use4', 'mtf_rsi_use5',
    'mtfb_use1', 'mtfb_use2', 'mtfb_use3', 'mtfb_use4', 'mtfb_use5', 'mtfb_use6',
    'mtfb_daily_slope']);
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
  function applyDefaults() {
    if (!config) return;
    const d = config.defaults;
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el) continue;
      if (BOOLS.has(key)) {
        el.checked = !!d[key];
      } else if (key === 'start') {
        el.value = d.start < config.data_start ? config.data_start : d.start;
      } else if (key === 'end') {
        el.value = d.end > config.data_end ? config.data_end : d.end;
      } else if (d[key] !== undefined) {
        el.value = d[key];
      }
    }
    const presetId = config.presets && config.presets[config.default_preset]
      ? config.default_preset : 'baseline';
    if ($('preset')) $('preset').value = presetId;
    applyPreset(presetId);
  }

  function applyPreset(presetId) {
    if (!config) return;
    const presets = config.presets || {};
    const preset = presets[presetId] || null;
    const values = Object.assign({}, config.defaults, preset && preset.params ? preset.params : {});
    for (const key of PRESET_FIELDS) {
      const el = $(key);
      if (!el) continue;
      if (BOOLS.has(key)) el.checked = !!values[key];
      else if (values[key] !== undefined) el.value = values[key];
    }
    const hint = $('presetHint');
    if (hint) hint.textContent = preset && preset.description ? preset.description : '';
    updateDisabledInputs();
  }

  function updateDisabledInputs() {
    const map = {
      use_st1: ['st1_mult', 'st1_period'],
      use_st2: ['st2_mult', 'st2_period'],
      use_ema: ['ema1', 'ema2', 'ema3'],
    };
    for (const [cb, fields] of Object.entries(map)) {
      const el = $(cb);
      const on = !!(el && el.checked);
      fields.forEach((f) => { if ($(f)) $(f).disabled = !on; });
    }
    // RSI threshold inputs depend on their checkboxes.
    ['rsi_day_long', 'rsi_day_short'].forEach((f) => { if ($(f)) $(f).disabled = !($('use_rsi_day') && $('use_rsi_day').checked); });
    ['rsi_15_long', 'rsi_15_short'].forEach((f) => { if ($(f)) $(f).disabled = !($('use_rsi_15') && $('use_rsi_15').checked); });
    for (let i = 1; i <= 5; i++) {
      const on = !!($('mtf_rsi_use' + i) && $('mtf_rsi_use' + i).checked);
      ['mtf_rsi_tf' + i, 'mtf_rsi_period' + i, 'mtf_rsi_long' + i, 'mtf_rsi_short' + i].forEach((f) => { if ($(f)) $(f).disabled = !on; });
    }
    for (let i = 1; i <= 6; i++) {
      const on = !!($('mtfb_use' + i) && $('mtfb_use' + i).checked);
      ['mtfb_tf' + i, 'mtfb_period' + i].forEach((f) => { if ($(f)) $(f).disabled = !on; });
    }
    const useSlEl = $('use_sl');
    if ($('sl_points')) $('sl_points').disabled = !(useSlEl && useSlEl.checked);
    const useTgtEl = $('use_target');
    if ($('target_points')) $('target_points').disabled = !(useTgtEl && useTgtEl.checked);
    const exitEl = $('exit_mode');
    const atrOn = !!(exitEl && exitEl.value === 'atr_trail');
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
    if (p.capital <= 0) return 'Capital must be positive.';
    if (p.qty <= 0) return 'Lots must be positive.';
    if (p.slippage < 0) return 'Slippage cannot be negative.';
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
    if (params.strategy === 'mtf_rsi_breakout') {
      $('metaLine').textContent =
        'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
        ' to ' + meta.last_bar + ' · MTF RSI Breakout · Daily >' + params.mtfb_daily_long +
        '/<' + params.mtfb_daily_short + ' · Lower TF prev <' + params.mtfb_prev_up +
        ' & cross >' + params.mtfb_cross_up + ' (short reverse) · ' +
        (params.use_sl ? 'SL ' + params.sl_points + ' pts' : 'SL buffer ' + params.mtfb_sl_buffer + ' pts') +
        (params.use_target ? ' · Target ' + params.target_points + ' pts' : '');
    } else {
      $('metaLine').textContent =
        'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
        ' to ' + meta.last_bar + ' · Supertrend ' + params.st1_mult + '/' + params.st1_period +
        ' + ' + params.st2_mult + '/' + params.st2_period +
        ' · EMA ' + params.ema1 + '/' + params.ema2 + '/' + params.ema3 + rsiText;
    }
    $('chartNote').textContent = meta.chart_truncated
      ? 'Chart shows the latest ' + meta.chart_bars.toLocaleString('en-IN') + ' bars of ' + meta.bars_tested.toLocaleString('en-IN') + ' tested bars. Stats use the full range.'
      : 'Candles are ' + (meta.timeframe === '1D' ? 'daily' : tfLabel) + ' bars. Supertrend lines change colour with trend; L/S mark entries, X marks exits.';
    renderStats(data);
    renderCharts(data, params);
    renderTrades(data);
  }

  async function init() {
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
      for (const id of ['start', 'end']) {
        $(id).min = config.data_start;
        $(id).max = config.data_end;
      }
      const presets = config.presets && Object.keys(config.presets).length
        ? config.presets
        : { baseline: { label: 'Baseline · 15m + RSI', description: '', params: {} } };
      config.presets = presets;
      const presetSel = $('preset');
      presetSel.innerHTML = '';
      Object.entries(presets).forEach(([id, preset]) => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = preset.label || id;
        presetSel.appendChild(opt);
      });
      $('dataChip').textContent = 'Data: ' + config.data_start + ' → ' + config.data_end;
      applyDefaults();
    } catch (err) {
      showError('Could not load app data index: ' + err.message);
      setStatus('Error', 'err');
      return;
    }

    $('controls').addEventListener('submit', runBacktest);
    $('preset').addEventListener('change', () => {
      applyPreset($('preset').value);
      runBacktest();
    });
    $('resetBtn').addEventListener('click', () => { applyDefaults(); hideError(); runBacktest(); });
    $('downloadTrades').addEventListener('click', downloadCsv);
    ['use_st1', 'use_st2', 'use_ema', 'use_rsi_day', 'use_rsi_15', 'use_sl', 'use_target'].forEach((id) => {
      $(id).addEventListener('change', updateDisabledInputs);
    });
    for (let i = 1; i <= 5; i++) {
      const el = $('mtf_rsi_use' + i);
      if (el) el.addEventListener('change', updateDisabledInputs);
    }
    for (let i = 1; i <= 6; i++) {
      const el = $('mtfb_use' + i);
      if (el) el.addEventListener('change', updateDisabledInputs);
    }
    $('exit_mode').addEventListener('change', updateDisabledInputs);
    if ($('strategy')) $('strategy').addEventListener('change', updateDisabledInputs);

    await runBacktest();
  }

  window.addEventListener('nifty:authed', function () { init(); });
  // If auth already resolved before this script ran:
  if (window.NiftyAuth && window.NiftyAuth.getToken && window.NiftyAuth.getToken()) {
    window.NiftyAuth.me().then(function (u) { if (u) init(); });
  }
})();
