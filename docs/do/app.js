/* Day Open (DO) backtest dashboard */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let config = null;
  let lastResult = null;
  let tradeSort = 'newest';
  let currentCharts = [];
  let currentObservers = [];
  let lastRangeResult = null;

  const DEFAULT_PARAMS = {
    timeframe: '5m', direction: 'both',
    entry_mode: 'day_open', breakout_candles: 1,
    target_points: 100, sl_points: 50, opp_stop_candles: 0,
    capital: 100000, qty: 1, slippage: 0,
  };

  const FIELD_IDS = ['timeframe', 'direction', 'entry_mode', 'breakout_candles', 'start', 'end',
    'target_points', 'sl_points', 'opp_stop_candles', 'capital', 'qty', 'slippage'];
  const NUMERIC = new Set(['breakout_candles', 'target_points', 'sl_points', 'opp_stop_candles', 'capital', 'qty', 'slippage']);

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

  function applyDefaults() {
    const range = defaultRange();
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el) continue;
      if (key === 'start') el.value = range.start;
      else if (key === 'end') el.value = range.end;
      else if (DEFAULT_PARAMS[key] !== undefined) el.value = DEFAULT_PARAMS[key];
    }
  }

  function collectParams() {
    const p = {};
    for (const key of FIELD_IDS) {
      const el = $(key);
      if (!el) continue;
      if (NUMERIC.has(key)) p[key] = Number(el.value);
      else p[key] = el.value;
    }
    return p;
  }

  function validateClient(p) {
    if (!p.start || !p.end) return 'Choose both start and end dates.';
    if (p.start > p.end) return 'Start date must be on or before end date.';
    const nums = [
      ['breakout_candles', 'Breakout candles'],
      ['target_points', 'Target (points)'], ['sl_points', 'Stop loss (points)'],
      ['opp_stop_candles', 'Opposite-candle stop (N)'],
      ['capital', 'Capital'], ['qty', 'Lots'], ['slippage', 'Slippage'],
    ];
    for (const [k, label] of nums) {
      if (!Number.isFinite(p[k])) return label + ' must be a number.';
    }
    if (p.entry_mode === 'candle_breakout') {
      if (!Number.isInteger(p.breakout_candles) || p.breakout_candles < 1 || p.breakout_candles > 100) {
        return 'Breakout candles must be a whole number from 1 to 100.';
      }
    }
    if (p.target_points <= 0) return 'Target must be positive.';
    if (p.sl_points <= 0) return 'Stop loss must be positive.';
    if (!Number.isInteger(p.opp_stop_candles) || p.opp_stop_candles < 0 || p.opp_stop_candles > 100) {
      return 'Opposite-candle stop must be a whole number from 0 to 100.';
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

    lineSeries(priceChart, chartData.day_open_line, { color: '#f59e0b', lineWidth: 1 });
    buildLegend($('priceLegend'), [
      { color: '#26a69a', label: 'Up bar' },
      { color: '#ef5350', label: 'Down bar' },
      { color: '#f59e0b', label: 'Day Open' },
    ]);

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
    if (reason === 'day_close') return 'Day close';
    if (reason === 'opposite_candles') return 'Opposite candles';
    return reason || 'Exit';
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
      td.colSpan = 14; td.className = 'empty';
      td.textContent = 'No trades were triggered. Try a wider date range or change the Target and Stop loss.';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of shown) {
      const t = item.t;
      const tr = document.createElement('tr');
      const cells = [
        String(item.n), null, t.signal_time || '—', t.entry_time, fmtPlain(t.entry_price, 2),
        fmtPlain(t.day_open, 2), t.exit_time, fmtPlain(t.exit_price, 2), fmtNum(t.pnl_points, 2),
        fmtMoney(t.pnl_amount),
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
        } else if (idx === 8 || idx === 9) {
          td.className = 'num ' + cls(t.pnl_amount);
          td.textContent = val;
        } else if (idx === 4 || idx === 5 || idx === 7 || idx === 10 || idx === 11 || idx === 12) {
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
    const headers = ['#', 'side', 'signal_time', 'entry_time', 'entry_price', 'day_open', 'exit_time', 'exit_price', 'pnl_points', 'pnl_amount', 'max_fav_points', 'max_adv_points', 'lot_size', 'bars_held', 'exit_reason'];
    const rows = [headers.join(',')];
    trades.forEach((item) => {
      const t = item.t;
      rows.push([
        item.n, t.side, '"' + (t.signal_time || '') + '"', '"' + t.entry_time + '"', t.entry_price,
        t.day_open, '"' + t.exit_time + '"', t.exit_price, t.pnl_points, t.pnl_amount,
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
    a.download = 'nifty_do_trades_' + p.timeframe + '_' + p.start + '_to_' + p.end + '.csv';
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
      const data = await window.NiftyDoEngine.run(params);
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
    $('pageTitle').textContent = 'NIFTY 50 · ' + tf + ' Day Open (DO) backtest';
    $('metaLine').textContent =
      'Tested ' + meta.bars_tested.toLocaleString('en-IN') + ' bars from ' + meta.first_bar +
      ' to ' + meta.last_bar +
      ' · Timeframe ' + tf +
      ' · Direction ' + params.direction +
      ' · Entry ' + (params.entry_mode === 'candle_breakout'
        ? 'breakout of first ' + params.breakout_candles + ' candle' + (params.breakout_candles === 1 ? '' : 's')
        : 'Day Open close') +
      ' · Target ' + params.target_points + ' pts' +
      ' · Stop loss ' + params.sl_points + ' pts' +
      (params.opp_stop_candles > 0 ? ' · Opposite-candle stop ' + params.opp_stop_candles : '');
    $('chartNote').textContent = meta.chart_truncated
      ? 'Chart shows the latest ' + meta.chart_bars.toLocaleString('en-IN') + ' bars of ' + meta.bars_tested.toLocaleString('en-IN') + ' tested bars. Stats use the full range.'
      : 'Candles are ' + tf + ' bars. The orange line is the Day Open. L/S mark entries, X marks exits.';
    const brkRow = $('breakoutRow');
    if (brkRow) brkRow.classList.toggle('hidden', params.entry_mode !== 'candle_breakout');

    renderStats(data);
    renderCharts(data, params);
    renderTrades(data);
  }

  // ------------------------------------------------------------ price range
  function minusMonths(dateStr, months) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some((x) => !Number.isFinite(x))) return dateStr;
    let y = parts[0], m = parts[1] - months, d = parts[2];
    while (m < 1) { m += 12; y -= 1; }
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d > lastDay) d = lastDay;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function rangePeriodLabel(x) {
    if (x === 'day') return 'Daily';
    if (x === 'week') return 'Weekly';
    return 'Monthly';
  }

  async function runRange() {
    const btn = $('rangeBtn');
    const note = $('rangeNote');
    const start = $('rangeStart').value;
    const end = $('rangeEnd').value;
    const group = $('rangeGroup').value || 'day';
    if (!start || !end) { note.textContent = 'Choose both From and To dates.'; return; }
    if (start > end) { note.textContent = 'From date must be on or before To date.'; return; }
    btn.disabled = true;
    note.textContent = 'Calculating…';
    try {
      const res = await window.NiftyDoEngine.rangeReport({ start: start, end: end, group: group });
      lastRangeResult = res;
      const csvBtn = $('rangeCsvBtn');
      if (csvBtn) csvBtn.disabled = false;
      renderRange(res);
    } catch (err) {
      note.textContent = err.message || String(err);
      lastRangeResult = null;
      const csvBtn = $('rangeCsvBtn');
      if (csvBtn) csvBtn.disabled = true;
      const tbody = $('rangeTable').querySelector('tbody');
      tbody.innerHTML = '';
    } finally {
      btn.disabled = false;
    }
  }

  function downloadRangeCsv() {
    if (!lastRangeResult || !lastRangeResult.rows || !lastRangeResult.rows.length) return;
    const meta = lastRangeResult.meta;
    const headers = ['period', 'start', 'end', 'open', 'high', 'low', 'close',
      'up_from_open_points', 'up_from_open_pct', 'down_from_open_points', 'down_from_open_pct',
      'range_points', 'range_pct', 'days'];
    const rows = [headers.join(',')];
    for (const r of lastRangeResult.rows) {
      rows.push([
        '"' + r.period + '"', r.start, r.end, r.open, r.high, r.low, r.close,
        r.up_points, r.up_pct, r.down_points, r.down_pct,
        r.range_points, r.range_pct, r.days,
      ].join(','));
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nifty_range_' + meta.group + '_' + meta.from + '_to_' + meta.to + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function renderRange(res) {
    const s = res.summary;
    const label = rangePeriodLabel(res.meta.group);
    $('rangeNote').textContent =
      label + ' range from ' + res.meta.from + ' to ' + res.meta.to +
      ' · ' + s.periods + ' period' + (s.periods === 1 ? '' : 's') +
      ' · Average ' + fmtPlain(s.avg_range, 2, ' pts') + ' (' + fmtPlain(s.avg_range_pct, 2, '%') + ')' +
      ' · Median ' + fmtPlain(s.median_range, 2, ' pts') +
      ' · Max ' + fmtPlain(s.max_range, 2, ' pts') + ' (' + s.max_range_period + ')' +
      ' · Min ' + fmtPlain(s.min_range, 2, ' pts') + ' (' + s.min_range_period + ')';

    const tbody = $('rangeTable').querySelector('tbody');
    tbody.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const row of res.rows) {
      const tr = document.createElement('tr');
      const cells = [
        row.period,
        fmtPlain(row.open, 2), fmtPlain(row.high, 2), fmtPlain(row.low, 2), fmtPlain(row.close, 2),
        row.up_points === undefined ? '—' : fmtPlain(row.up_points, 2),
        row.down_points === undefined ? '—' : fmtPlain(row.down_points, 2),
        fmtPlain(row.range_points, 2), fmtPlain(row.range_pct, 2, '%'), String(row.days),
      ];
      cells.forEach((val, idx) => {
        const td = document.createElement('td');
        if (idx > 0) td.className = 'num';
        td.textContent = val;
        tr.appendChild(td);
      });
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  function renderAutoRange(ranges) {
    const groups = (ranges && ranges.groups) || {};
    const map = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
    for (const [g, cap] of map) {
      const wrap = groups[g];
      const per = $('auto' + cap + 'Period');
      const val = $('auto' + cap + 'Value');
      const sub = $('auto' + cap + 'Sub');
      if (!per || !val || !sub) continue;
      if (!wrap || !wrap.rows || !wrap.rows.length) {
        per.textContent = 'No data';
        val.textContent = '—';
        sub.textContent = '';
        continue;
      }
      const rows = wrap.rows;
      const last = rows[rows.length - 1];
      const s = wrap.summary || {};
      per.textContent = last.period + ' · ' + last.days + ' day' + (last.days === 1 ? '' : 's');
      val.textContent = fmtPlain(last.range_points, 2, ' pts') + ' (' + fmtPlain(last.range_pct, 2, '%') + ')';
      const up = last.up_points === undefined ? null : last.up_points;
      const down = last.down_points === undefined ? null : last.down_points;
      sub.textContent = 'Open ' + fmtPlain(last.open, 2) +
        (up === null ? '' : ' · Up ' + fmtPlain(up, 2) + ' pts (' + fmtPlain(last.up_pct, 2, '%') + ')') +
        (down === null ? '' : ' · Down ' + fmtPlain(down, 2) + ' pts (' + fmtPlain(last.down_pct, 2, '%') + ')') +
        ' · High ' + fmtPlain(last.high, 2) + ' · Low ' + fmtPlain(last.low, 2) +
        ' · Average ' + fmtPlain(s.avg_range, 2, ' pts') + ' (' + fmtPlain(s.avg_range_pct, 2, '%') + ')' +
        (s.avg_up === undefined ? '' : ' · Avg up ' + fmtPlain(s.avg_up, 2) + ' · Avg down ' + fmtPlain(s.avg_down, 2));
    }
    const note = $('autoRangeNote');
    if (note) {
      note.textContent = 'Auto range from Nifty daily data up to ' + (ranges.data_end || '') +
        (ranges.built_at ? ' · data built ' + ranges.built_at : '');
    }
  }

  async function loadAutoRange() {
    try {
      const res = await fetch('../data/ranges.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      renderAutoRange(await res.json());
    } catch (err) {
      const note = $('autoRangeNote');
      if (note) note.textContent = 'Auto range data is not available right now. Use the calculator below.';
    }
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
      (window.NiftyDoEngine.TIMEFRAMES || []).forEach((tf) => {
        const opt = document.createElement('option');
        opt.value = tf;
        opt.textContent = tf;
        tfSel.appendChild(opt);
      });
      for (const id of ['start', 'end']) {
        if ($(id)) { $(id).min = config.data_start; $(id).max = config.data_end; }
      }
      $('dataChip').textContent = 'Data: ' + config.data_start + ' → ' + config.data_end;
      applyDefaults();
      const rs = $('rangeStart'), re = $('rangeEnd');
      if (rs && re && config.data_end) {
        for (const id of ['rangeStart', 'rangeEnd']) {
          if ($(id)) { $(id).min = config.data_start; $(id).max = config.data_end; }
        }
        re.value = config.data_end;
        let rstart = minusMonths(config.data_end, 3);
        if (config.data_start && rstart < config.data_start) rstart = config.data_start;
        rs.value = rstart;
      }
    } catch (err) {
      showError('Could not load app data index: ' + err.message);
      setStatus('Error', 'err');
      return;
    }

    window.NiftyDoApp = {
      getParams: collectParams,
      run: function () { return runBacktest(); },
    };
    const entryModeSel = $('entry_mode');
    if (entryModeSel) {
      entryModeSel.addEventListener('change', () => {
        const brkRow = $('breakoutRow');
        if (brkRow) brkRow.classList.toggle('hidden', entryModeSel.value !== 'candle_breakout');
      });
    }
    $('controls').addEventListener('submit', runBacktest);
    $('resetBtn').addEventListener('click', () => { applyDefaults(); hideError(); runBacktest(); });
    $('downloadTrades').addEventListener('click', downloadCsv);
    const sortSel = $('tradeSort');
    if (sortSel) {
      sortSel.addEventListener('change', () => {
        tradeSort = sortSel.value || 'newest';
        if (lastResult) renderTrades(lastResult);
      });
    }

    loadAutoRange();

    if ($('rangeBtn')) {
      $('rangeBtn').addEventListener('click', runRange);
      if ($('rangeCsvBtn')) $('rangeCsvBtn').addEventListener('click', downloadRangeCsv);
      $('rangeGroup').addEventListener('change', runRange);
      $('rangeStart').addEventListener('change', runRange);
      $('rangeEnd').addEventListener('change', runRange);
      runRange();
    }

    await runBacktest();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
