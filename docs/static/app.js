const FIELD_IDS = [
  'timeframe', 'direction', 'start', 'end', 'strategy', 'exit_mode',
  'st1_mult', 'st1_period', 'st2_mult', 'st2_period', 'ema1', 'ema2', 'ema3',
  'rsi_period', 'rsi_day_long', 'rsi_day_short', 'rsi_15_long', 'rsi_15_short',
  'use_st1', 'use_st2', 'use_ema', 'use_rsi_day', 'use_rsi_15',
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
  'capital', 'qty', 'slippage', 'use_sl', 'sl_points', 'use_target', 'target_points',
  'atr_trail_period', 'atr_trail_mult',
];

const NUMERIC = new Set([
  'st1_mult', 'st1_period', 'st2_mult', 'st2_period', 'ema1', 'ema2', 'ema3',
  'rsi_period', 'rsi_day_long', 'rsi_day_short', 'rsi_15_long', 'rsi_15_short',
  'mtf_rsi_period1', 'mtf_rsi_long1', 'mtf_rsi_short1',
  'mtf_rsi_period2', 'mtf_rsi_long2', 'mtf_rsi_short2',
  'mtf_rsi_period3', 'mtf_rsi_long3', 'mtf_rsi_short3',
  'mtf_rsi_period4', 'mtf_rsi_long4', 'mtf_rsi_short4',
  'mtf_rsi_period5', 'mtf_rsi_long5', 'mtf_rsi_short5',
  'mtfb_period1', 'mtfb_period2', 'mtfb_period3', 'mtfb_period4', 'mtfb_period5', 'mtfb_period6',
  'mtfb_daily_long', 'mtfb_daily_short', 'mtfb_prev_up', 'mtfb_cross_up',
  'mtfb_prev_down', 'mtfb_cross_down', 'mtfb_sl_buffer',
  'mtfb_entry_cap', 'mtfb_exit_rsi',
  'capital', 'qty', 'slippage', 'sl_points', 'target_points',
  'atr_trail_period', 'atr_trail_mult',
]);

const BOOLS = new Set([
  'use_st1', 'use_st2', 'use_ema', 'use_rsi_day', 'use_rsi_15',
  'mtf_rsi_use1', 'mtf_rsi_use2', 'mtf_rsi_use3', 'mtf_rsi_use4', 'mtf_rsi_use5',
  'mtfb_use1', 'mtfb_use2', 'mtfb_use3', 'mtfb_use4', 'mtfb_use5', 'mtfb_use6',
  'mtfb_daily_slope',
  'use_sl', 'use_target',
]);

function $(id) { return document.getElementById(id); }

function collectParams() {
  const out = {};
  for (const id of FIELD_IDS) {
    const el = $(id);
    if (!el) continue;
    if (BOOLS.has(id)) out[id] = !!el.checked;
    else if (NUMERIC.has(id)) out[id] = Number(el.value);
    else out[id] = el.value;
  }
  return out;
}

function applyParams(p) {
  for (const id of FIELD_IDS) {
    const el = $(id);
    if (!el || !(id in p)) continue;
    if (BOOLS.has(id)) el.checked = !!p[id];
    else el.value = p[id];
  }
}

function updateFieldVisibility() {
  const strat = $('strategy').value;
  const showMtfRsi = strat === 'mtf_rsi';
  const showMtfBreakout = strat === 'mtf_rsi_breakout';
  $('mtfRsiSection').style.display = showMtfRsi ? '' : 'none';
  $('mtfBreakoutSection').style.display = showMtfBreakout ? '' : 'none';
}

async function runBacktest(params) {
  const engine = window.BacktestEngine;
  const result = engine.run(params);
  return result;
}

function renderStats(stats) {
  const grid = $('statsGrid');
  if (!grid) return;
  const items = [
    ['Net P&L (₹)', stats.net_pnl],
    ['Total points', stats.total_points],
    ['Return %', stats.return_pct],
    ['CAGR %', stats.cagr_pct],
    ['Max drawdown %', stats.max_drawdown_pct],
    ['Trades', stats.trades],
    ['Win rate %', stats.win_rate],
    ['Wins', stats.wins],
    ['Losses', stats.losses],
    ['Profit factor', stats.profit_factor],
    ['Avg trade (₹)', stats.avg_trade],
    ['Avg win (₹)', stats.avg_win],
    ['Avg loss (₹)', stats.avg_loss],
    ['Max consec. losses', stats.max_consec_losses],
    ['Exposure %', stats.exposure_pct],
    ['Buy & hold %', stats.buy_hold_pct],
    ['Final equity (₹)', stats.final_equity],
    ['Bars tested', stats.bars_tested],
  ];
  grid.innerHTML = items.map(([k, v]) => `<div class="stat"><div class="label">${k}</div><div class="value">${v}</div></div>`).join('');
}

function renderTrades(trades) {
  const tbody = document.querySelector('#tradesTable tbody');
  if (!tbody) return;
  tbody.innerHTML = trades.map((t, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${t.side}</td>
      <td>${t.signal_time || ''}</td>
      <td>${t.entry_time}</td>
      <td class="num">${t.entry_price}</td>
      <td>${t.exit_time}</td>
      <td class="num">${t.exit_price}</td>
      <td class="num">${t.pnl_points}</td>
      <td class="num">${t.pnl_amount}</td>
      <td class="num">${t.max_favorable || ''}</td>
      <td class="num">${t.max_adverse || ''}</td>
      <td class="num">${t.bars_held}</td>
      <td>${t.exit_reason}</td>
    </tr>
  `).join('');
  const count = $('tradeCount');
  if (count) count.textContent = trades.length + ' trades';
}

function init() {
  updateFieldVisibility();
  $('strategy').addEventListener('change', updateFieldVisibility);
  const form = $('controls');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const params = collectParams();
    $('statusChip').textContent = 'Running…';
    try {
      const res = await runBacktest(params);
      renderStats(res.stats);
      renderTrades(res.trades);
      $('statusChip').textContent = 'Done';
    } catch (err) {
      console.error(err);
      $('errorBox').textContent = err && err.message ? err.message : String(err);
      $('errorBox').classList.remove('hidden');
      $('statusChip').textContent = 'Error';
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
