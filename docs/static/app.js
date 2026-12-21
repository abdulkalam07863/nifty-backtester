/* app.js - UI wiring for the NIFTY 50 backtester (GitHub Pages static version). */
(function () {
  'use strict';

  const DEFAULTS = (window.NiftyEngine && window.NiftyEngine.DEFAULTS) ? window.NiftyEngine.DEFAULTS : {
    timeframe: '15m', start: '2025-07-01', end: '2026-12-18',
    direction: 'both', exit_mode: 'fast',
    st1_mult: 4.1, st1_period: 10, st2_mult: 5.6, st2_period: 10,
    ema1: 20, ema2: 50, ema3: 100, rsi_period: 14,
    rsi_day_long: 50.0, rsi_day_short: 50.0, rsi_15_long: 50.0, rsi_15_short: 50.0,
    use_st1: true, use_st2: true, use_ema: true, use_rsi_day: true, use_rsi_15: true,
    capital: 100000.0, qty: 1.0, slippage: 0.0,
    use_sl: false, sl_points: 50.0,
    use_target: false, target_points: 100.0,
    atr_trail_period: 14, atr_trail_mult: 2.0,
  };

  const $ = (id) => document.getElementById(id);

  function readParams() {
    const g = (id, type) => {
      const el = $(id);
      if (!el) return undefined;
      if (type === 'bool') return el.checked;
      if (type === 'num') return Number(el.value);
      return el.value;
    };
    return {
      timeframe: g('timeframe'), start: g('start'), end: g('end'),
      direction: g('direction'), exit_mode: g('exit_mode'),
      st1_mult: g('st1_mult', 'num'), st1_period: g('st1_period', 'num'),
      st2_mult: g('st2_mult', 'num'), st2_period: g('st2_period', 'num'),
      ema1: g('ema1', 'num'), ema2: g('ema2', 'num'), ema3: g('ema3', 'num'),
      rsi_period: g('rsi_period', 'num'),
      rsi_day_long: g('rsi_day_long', 'num'), rsi_day_short: g('rsi_day_short', 'num'),
      rsi_15_long: g('rsi_15_long', 'num'), rsi_15_short: g('rsi_15_short', 'num'),
      use_st1: g('use_st1', 'bool'), use_st2: g('use_st2', 'bool'),
      use_ema: g('use_ema', 'bool'), use_rsi_day: g('use_rsi_day', 'bool'),
      use_rsi_15: g('use_rsi_15', 'bool'),
      capital: g('capital', 'num'), qty: g('qty', 'num'), slippage: g('slippage', 'num'),
      use_sl: g('use_sl', 'bool'), sl_points: g('sl_points', 'num'),
      use_target: g('use_target', 'bool'), target_points: g('target_points', 'num'),
      atr_trail_period: g('atr_trail_period', 'num'), atr_trail_mult: g('atr_trail_mult', 'num'),
    };
  }

  function updateDisabled() {
    const exitMode = ($('exit_mode') || {}).value;
    const useSl = ($('use_sl') || {}).checked;
    const useTarget = ($('use_target') || {}).checked;
    const slEl = $('sl_points');
    const tgtEl = $('target_points');
    const atrPeriodEl = $('atr_trail_period');
    const atrMultEl = $('atr_trail_mult');
    if (slEl) slEl.disabled = !useSl;
    if (tgtEl) tgtEl.disabled = !useTarget;
    if (atrPeriodEl) atrPeriodEl.disabled = exitMode !== 'atr_trail';
    if (atrMultEl) atrMultEl.disabled = exitMode !== 'atr_trail';
  }

  function renderResult(res) {
    if (!res) return;
    const stats = res.stats || {};
    const el = $('results');
    if (el) {
      el.innerHTML =
        '<div>Net P&L: ' + (stats.net_pnl != null ? stats.net_pnl : '') + '</div>' +
        '<div>Trades: ' + (stats.trades != null ? stats.trades : '') + '</div>' +
        '<div>Win rate: ' + (stats.win_rate != null ? stats.win_rate : '') + '%</div>' +
        '<div>Max DD: ' + (stats.max_drawdown_pct != null ? stats.max_drawdown_pct : '') + '%</div>';
    }
    const tradesEl = $('trades');
    if (tradesEl && Array.isArray(res.trades)) {
      tradesEl.innerHTML = res.trades.map(function (t) {
        return '<div class="trade-row">' + t.side + ' ' + t.entry_time + ' -> ' + t.exit_time +
               ' | ' + t.exit_reason + ' | pts ' + t.pnl_points + ' | amt ' + t.pnl_amount + '</div>';
      }).join('');
    }
  }

  async function run() {
    const params = readParams();
    try {
      const res = await window.NiftyEngine.run(params);
      renderResult(res);
    } catch (e) {
      const el = $('results');
      if (el) el.textContent = 'Error: ' + (e && e.message ? e.message : e);
    }
  }

  function init() {
    const btn = $('run');
    if (btn) btn.addEventListener('click', run);
    const exitMode = $('exit_mode');
    if (exitMode) exitMode.addEventListener('change', updateDisabled);
    const useSl = $('use_sl');
    if (useSl) useSl.addEventListener('change', updateDisabled);
    const useTarget = $('use_target');
    if (useTarget) useTarget.addEventListener('change', updateDisabled);
    updateDisabled();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
