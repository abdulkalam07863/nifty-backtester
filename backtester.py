#!/usr/bin/env python3
"""NIFTY 50 backtest engine for the dashboard.

Data: output/nifty_1min_2007_2026.parquet (1-minute candles, IST timestamps).
Timeframes: 1m, 2m, 3m, 5m, 10m, 15m, 30m, 60m, 1D (resampled from 1-minute bars).
Strategy: two Supertrend indicators + EMA alignment + daily RSI and 15-minute RSI filters.
Execution: signals are evaluated at bar close and executed at the next bar open.
"""
from __future__ import annotations

import os
import numpy as np
import pandas as pd

try:
    from numba import njit
except Exception:  # numba is optional
    njit = None

from datetime import date


def nifty_lot_size(ts) -> int:
    """NIFTY 50 futures lot size by trade date (best-effort historical)."""
    d = pd.Timestamp(ts).date()
    if d < date(2005, 4, 1):
        return 200
    if d < date(2007, 2, 23):
        return 100
    if d < date(2014, 10, 31):
        return 50
    if d < date(2015, 8, 28):
        return 25
    if d < date(2021, 4, 30):
        return 75
    if d < date(2024, 4, 26):
        return 50
    if d < date(2024, 11, 20):
        return 25
    if d < date(2026, 1, 1):
        return 75
    return 65


ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(ROOT, 'output', 'nifty_1min_2007_2026.parquet')

TIMEFRAMES = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D']
MAX_CHART_BARS = 12000
MAX_EQUITY_POINTS = 2500

DEFAULTS = {
    'timeframe': '15m',
    'start': '2025-07-01',
    'end': '2026-12-18',
    'direction': 'both',          # both | long | short
    'exit_mode': 'fast',          # fast | slow (Supertrend flip)
    'st1_mult': 4.1,
    'st1_period': 10,
    'st2_mult': 5.6,
    'st2_period': 10,
    'ema1': 20,
    'ema2': 50,
    'ema3': 100,
    'rsi_period': 14,
    'rsi_day_long': 50.0,
    'rsi_day_short': 50.0,
    'rsi_15_long': 50.0,
    'rsi_15_short': 50.0,
    'use_st1': True,
    'use_st2': True,
    'use_ema': True,
    'use_rsi_day': True,
    'use_rsi_15': True,
    'capital': 100000.0,
    'qty': 1.0,
    'slippage': 0.0,
    'use_sl': False,
    'sl_points': 50.0,
    'use_target': False,
    'target_points': 100.0,
    'atr_trail_period': 14,
    'atr_trail_mult': 2.0,
}


def reg_start_for_date(date_str: str) -> str:
    if date_str <= '20091231':
        return '09:55'
    if date_str < '20101125':
        return '09:00'
    return '09:15'


def wilder_rsi(close: np.ndarray, period: int) -> np.ndarray:
    s = pd.Series(close, dtype='float64')
    delta = s.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    avg_loss = loss.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    rs = avg_gain / avg_loss
    rsi = 100.0 - 100.0 / (1.0 + rs)
    both_zero = (avg_gain == 0) & (avg_loss == 0)
    rsi = rsi.where(~both_zero, 50.0)
    rsi = rsi.where(~((avg_loss == 0) & (avg_gain > 0)), 100.0)
    return rsi.to_numpy(dtype='float64')


def ema_values(close: np.ndarray, period: int) -> np.ndarray:
    s = pd.Series(close, dtype='float64')
    return s.ewm(span=period, adjust=False, min_periods=period).mean().to_numpy(dtype='float64')


def _supertrend_core(upper, lower, close, atr):
    """Iterative Supertrend band/trend loop (pure Python fallback for numba)."""
    n = len(close)
    trend = np.zeros(n, dtype=np.int8)
    line = np.full(n, np.nan, dtype='float64')
    started = False
    fu = 0.0
    fl = 0.0
    for i in range(n):
        a = atr[i]
        if not np.isfinite(a):
            continue
        if not started:
            fu = upper[i]
            fl = lower[i]
            trend[i] = 1
            line[i] = fl
            started = True
            continue
        pc = close[i - 1]
        u = upper[i]
        l = lower[i]
        if u < fu or pc > fu:
            fu = u
        if l > fl or pc < fl:
            fl = l
        if trend[i - 1] == 1:
            t = 1 if close[i] >= fl else -1
        else:
            t = -1 if close[i] <= fu else 1
        trend[i] = t
        line[i] = fl if t == 1 else fu
    return trend, line


if njit is not None:
    _supertrend_core = njit(cache=True)(_supertrend_core)


def supertrend(high: np.ndarray, low: np.ndarray, close: np.ndarray,
               period: int, mult: float):
    """Standard Supertrend (Wilder ATR). Returns trend (+1/-1/0) and stop line."""
    n = len(close)
    prev_close = np.empty(n, dtype='float64')
    prev_close[0] = np.nan
    prev_close[1:] = close[:-1]
    tr = np.nanmax(
        np.vstack([high - low, np.abs(high - prev_close), np.abs(low - prev_close)]),
        axis=0,
    )
    atr = pd.Series(tr, dtype='float64').ewm(
        alpha=1.0 / period, adjust=False, min_periods=period
    ).mean().to_numpy(dtype='float64')
    hl2 = (high + low) / 2.0
    upper = np.ascontiguousarray(hl2 + mult * atr, dtype='float64')
    lower = np.ascontiguousarray(hl2 - mult * atr, dtype='float64')
    close = np.ascontiguousarray(close, dtype='float64')
    trend, line = _supertrend_core(upper, lower, close, np.ascontiguousarray(atr, dtype='float64'))
    return trend, line


def atr_values(high: np.ndarray, low: np.ndarray, close: np.ndarray, period: int) -> np.ndarray:
    """Wilder ATR, matching the Supertrend ATR calculation."""
    n = len(close)
    prev_close = np.empty(n, dtype='float64')
    prev_close[0] = np.nan
    prev_close[1:] = close[:-1]
    tr = np.nanmax(
        np.vstack([high - low, np.abs(high - prev_close), np.abs(low - prev_close)]),
        axis=0,
    )
    atr = pd.Series(tr, dtype='float64').ewm(
        alpha=1.0 / period, adjust=False, min_periods=period
    ).mean().to_numpy(dtype='float64')
    return atr


class BacktestEngine:
    def __init__(self, data_path: str = DATA_PATH):
        df = pd.read_parquet(data_path)
        df = df[['timestamp', 'open', 'high', 'low', 'close', 'volume', 'session']].copy()
        df['timestamp'] = pd.to_datetime(df['timestamp'])
        df = df.sort_values('timestamp').reset_index(drop=True)
        df['date'] = df['timestamp'].dt.strftime('%Y%m%d')
        self.base1m = df
        self._bars_cache = {}
        self._st_cache = {}
        self._ema_cache = {}
        self._rsi_cache = {}
        self.data_start = df['timestamp'].min().strftime('%Y-%m-%d')
        self.data_end = df['timestamp'].max().strftime('%Y-%m-%d')
        self.data_start_time = df['timestamp'].min()
        self.data_end_time = df['timestamp'].max()

    # ------------------------------------------------------------ resampling
    def get_bars(self, tf: str) -> pd.DataFrame:
        if tf in self._bars_cache:
            return self._bars_cache[tf]
        df = self.base1m
        if tf == '1m':
            out = df.copy()
            out['close_time'] = out['timestamp'] + pd.Timedelta(minutes=1)
        elif tf == '1D':
            g = df.groupby('date', sort=True)
            out = g.agg(
                timestamp=('timestamp', 'first'),
                last_ts=('timestamp', 'max'),
                open=('open', 'first'),
                high=('high', 'max'),
                low=('low', 'min'),
                close=('close', 'last'),
                session=('session', 'first'),
            )
            out['volume'] = g['volume'].sum(min_count=1)
            out = out.reset_index()
            out['timestamp'] = pd.to_datetime(out['date'])
            out['close_time'] = out['last_ts'] + pd.Timedelta(minutes=1)
            out = out.sort_values('timestamp').reset_index(drop=True)
        else:
            m = int(tf[:-1])
            d = df.copy()
            first_ts = d.groupby('date')['timestamp'].transform('min')
            special_dates = set(df.loc[df['session'] == 'special', 'date'].unique())
            is_special = d['date'].isin(special_dates)
            reg_start_str = np.where(
                d['date'].to_numpy() <= '20091231', '09:55',
                np.where(d['date'].to_numpy() < '20101125', '09:00', '09:15'),
            )
            anchor = pd.to_datetime(d['date'].to_numpy() + ' ' + reg_start_str)
            anchor = pd.Series(anchor, index=d.index).where(~is_special, first_ts)
            offset = ((d['timestamp'] - anchor).dt.total_seconds() // 60).astype('int64')
            d['_bucket'] = offset // m
            d['_anchor'] = anchor
            g = d.groupby(['date', '_bucket'], sort=True)
            out = g.agg(
                timestamp=('timestamp', 'first'),
                last_ts=('timestamp', 'max'),
                open=('open', 'first'),
                high=('high', 'max'),
                low=('low', 'min'),
                close=('close', 'last'),
                session=('session', 'first'),
                anchor=('_anchor', 'first'),
            )
            out['volume'] = g['volume'].sum(min_count=1)
            bucket = out.index.get_level_values('_bucket').to_numpy()
            out['timestamp'] = out['anchor'].to_numpy() + pd.to_timedelta(bucket * m, unit='m')
            out['close_time'] = out['last_ts'] + pd.Timedelta(minutes=1)
            out = out.reset_index().sort_values('timestamp').reset_index(drop=True)
        out['date'] = out['timestamp'].dt.strftime('%Y%m%d')
        self._bars_cache[tf] = out
        return out

    # ------------------------------------------------------------ indicators
    def get_supertrend(self, tf: str, period: int, mult: float):
        key = (tf, int(period), round(float(mult), 6))
        if key not in self._st_cache:
            b = self.get_bars(tf)
            trend, line = supertrend(
                b['high'].to_numpy(dtype='float64'),
                b['low'].to_numpy(dtype='float64'),
                b['close'].to_numpy(dtype='float64'),
                period, mult,
            )
            self._st_cache[key] = (trend, line)
        return self._st_cache[key]

    def get_ema(self, tf: str, period: int):
        key = (tf, int(period))
        if key not in self._ema_cache:
            b = self.get_bars(tf)
            self._ema_cache[key] = ema_values(b['close'].to_numpy(dtype='float64'), period)
        return self._ema_cache[key]

    def get_rsi_available(self, source_tf: str, period: int) -> pd.DataFrame:
        key = (source_tf, int(period))
        if key not in self._rsi_cache:
            b = self.get_bars(source_tf)
            rsi = wilder_rsi(b['close'].to_numpy(dtype='float64'), period)
            av = pd.DataFrame({
                'avail': b['close_time'].to_numpy(),
                'rsi': rsi,
            }).dropna().sort_values('avail').reset_index(drop=True)
            self._rsi_cache[key] = av
        return self._rsi_cache[key]

    def map_rsi(self, bars: pd.DataFrame, source_tf: str, period: int) -> np.ndarray:
        av = self.get_rsi_available(source_tf, period)
        left = pd.DataFrame({'sig': bars['close_time'].to_numpy()}).sort_values('sig')
        m = pd.merge_asof(left, av, left_on='sig', right_on='avail', direction='backward')
        m = m.sort_index()
        return m['rsi'].to_numpy(dtype='float64')

    # ------------------------------------------------------------ backtest
    def run(self, p: dict) -> dict:
        tf = p['timeframe']
        start_c = pd.Timestamp(p['start']).strftime('%Y%m%d')
        end_c = pd.Timestamp(p['end']).strftime('%Y%m%d')

        full = self.get_bars(tf).sort_values('timestamp').reset_index(drop=True)
        # All indicators are causal; computing them on full history is safe and gives warm-up.
        trend_fast, line_fast = self.get_supertrend(tf, p['st1_period'], p['st1_mult'])
        trend_slow, line_slow = self.get_supertrend(tf, p['st2_period'], p['st2_mult'])
        ema1 = self.get_ema(tf, p['ema1'])
        ema2 = self.get_ema(tf, p['ema2'])
        ema3 = self.get_ema(tf, p['ema3'])
        rsi_day = self.map_rsi(full, '1D', p['rsi_period'])
        rsi_15 = self.map_rsi(full, '15m', p['rsi_period'])
        atr_trail = None
        if p['exit_mode'] == 'atr_trail':
            atr_full = atr_values(
                full['high'].to_numpy(dtype='float64'),
                full['low'].to_numpy(dtype='float64'),
                full['close'].to_numpy(dtype='float64'),
                p['atr_trail_period'],
            )
            atr_trail = atr_full

        mask = ((full['date'].to_numpy() >= start_c) & (full['date'].to_numpy() <= end_c))
        idx = np.flatnonzero(mask)
        if len(idx) == 0:
            raise ValueError('No bars in the selected date range.')

        ts = full['timestamp'].to_numpy()[idx]
        dates = full['date'].to_numpy()[idx]
        o = full['open'].to_numpy(dtype='float64')[idx]
        h = full['high'].to_numpy(dtype='float64')[idx]
        l = full['low'].to_numpy(dtype='float64')[idx]
        c = full['close'].to_numpy(dtype='float64')[idx]
        t_fast = trend_fast[idx]
        t_slow = trend_slow[idx]
        l_fast = line_fast[idx]
        l_slow = line_slow[idx]
        e1 = ema1[idx]
        e2 = ema2[idx]
        e3 = ema3[idx]
        rd = rsi_day[idx]
        r15 = rsi_15[idx]
        if atr_trail is not None:
            atr_trail = atr_trail[idx]

        close_prev_ok = np.isfinite(e1) & np.isfinite(e2) & np.isfinite(e3)
        ema_bull = close_prev_ok & (e1 > e2) & (e2 > e3) & (c > e1)
        ema_bear = close_prev_ok & (e1 < e2) & (e2 < e3) & (c < e1)

        long_ok = np.ones(len(idx), dtype=bool)
        short_ok = np.ones(len(idx), dtype=bool)
        if p['use_st1']:
            long_ok &= (t_fast == 1)
            short_ok &= (t_fast == -1)
        if p['use_st2']:
            long_ok &= (t_slow == 1)
            short_ok &= (t_slow == -1)
        if p['use_ema']:
            long_ok &= ema_bull
            short_ok &= ema_bear
        if p['use_rsi_day']:
            long_ok &= np.isfinite(rd) & (rd > p['rsi_day_long'])
            short_ok &= np.isfinite(rd) & (rd < p['rsi_day_short'])
        if p['use_rsi_15']:
            long_ok &= np.isfinite(r15) & (r15 > p['rsi_15_long'])
            short_ok &= np.isfinite(r15) & (r15 < p['rsi_15_short'])

        direction = p['direction']
        allow_long = direction in ('both', 'long')
        allow_short = direction in ('both', 'short')
        if not allow_long:
            long_ok[:] = False
        if not allow_short:
            short_ok[:] = False
        exit_slow = p['exit_mode'] == 'slow'

        n = len(idx)
        capital = float(p['capital'])
        qty_lots = float(p['qty'])
        slip = float(p['slippage'])
        equity = np.empty(n, dtype='float64')
        pos_arr = np.zeros(n, dtype=np.int8)

        time_fmt = '%Y-%m-%d' if tf == '1D' else '%Y-%m-%d %H:%M'
        pos = 0
        entry_price = 0.0
        entry_idx = -1
        entry_ts = None
        entry_lot_size = 0
        sl_price = 0.0
        target_price = 0.0
        trail_price = 0.0
        pending_entry = 0
        pending_exit = False
        realized = 0.0
        trades = []

        def add_trade(exit_idx, exit_ts, exit_price, reason):
            nonlocal realized
            lot_size = entry_lot_size or nifty_lot_size(entry_ts)
            pnl_pts = (exit_price - entry_price) * pos
            pnl_amt = pnl_pts * qty_lots * lot_size
            realized += pnl_amt
            trades.append({
                'side': 'long' if pos == 1 else 'short',
                'entry_time': pd.Timestamp(entry_ts).strftime(time_fmt),
                'entry_price': round(float(entry_price), 2),
                'exit_time': pd.Timestamp(exit_ts).strftime(time_fmt),
                'exit_price': round(float(exit_price), 2),
                'pnl_points': round(float(pnl_pts), 2),
                'pnl_amount': round(float(pnl_amt), 2),
                'lot_size': int(lot_size),
                'bars_held': int(exit_idx - entry_idx),
                'exit_reason': reason,
                'entry_idx': int(entry_idx),
                'exit_idx': int(exit_idx),
            })

        for i in range(n):
            # Execute pending orders at this bar's open.
            if pending_exit and pos != 0:
                exit_px = o[i] - slip if pos == 1 else o[i] + slip
                add_trade(i, ts[i], exit_px, 'supertrend_flip')
                pos = 0
                entry_lot_size = 0
                sl_price = 0.0
                target_price = 0.0
                trail_price = 0.0
                pending_exit = False
            if pending_entry != 0 and pos == 0:
                pos = int(pending_entry)
                entry_price = o[i] + slip if pos == 1 else o[i] - slip
                entry_idx = i
                entry_ts = ts[i]
                entry_lot_size = nifty_lot_size(ts[i])
                sl_price = (entry_price - float(p['sl_points'])) if (pos == 1 and p['use_sl']) else ((entry_price + float(p['sl_points'])) if (pos == -1 and p['use_sl']) else 0.0)
                target_price = (entry_price + float(p['target_points'])) if (pos == 1 and p['use_target']) else ((entry_price - float(p['target_points'])) if (pos == -1 and p['use_target']) else 0.0)
                if p['exit_mode'] == 'atr_trail' and atr_trail is not None:
                    a = float(atr_trail[i])
                    if np.isfinite(a):
                        trail_price = (entry_price - float(p['atr_trail_mult']) * a) if pos == 1 else (entry_price + float(p['atr_trail_mult']) * a)
                pending_entry = 0

            # Immediate exits: stop loss, target, Supertrend trail, ATR trail.
            if pos != 0:
                long = pos == 1
                exit_px = None
                reason = None
                if p['use_sl'] and sl_price:
                    if long and l[i] <= sl_price:
                        exit_px = sl_price
                        reason = 'stop_loss'
                    elif (not long) and h[i] >= sl_price:
                        exit_px = sl_price
                        reason = 'stop_loss'
                if exit_px is None and p['use_target'] and target_price:
                    if long and h[i] >= target_price:
                        exit_px = target_price
                        reason = 'target'
                    elif (not long) and l[i] <= target_price:
                        exit_px = target_price
                        reason = 'target'
                if exit_px is None and p['exit_mode'] == 'supertrend_trail':
                    line = l_fast[i]
                    if np.isfinite(line):
                        if long and l[i] <= line:
                            exit_px = float(line)
                            reason = 'supertrend_trail'
                        elif (not long) and h[i] >= line:
                            exit_px = float(line)
                            reason = 'supertrend_trail'
                if exit_px is None and p['exit_mode'] == 'atr_trail' and atr_trail is not None:
                    a = float(atr_trail[i])
                    if np.isfinite(a):
                        if long:
                            trail_price = max(trail_price, float(h[i]) - float(p['atr_trail_mult']) * a)
                            if l[i] <= trail_price:
                                exit_px = float(trail_price)
                                reason = 'atr_trail'
                        else:
                            trail_price = min(trail_price, float(l[i]) + float(p['atr_trail_mult']) * a)
                            if h[i] >= trail_price:
                                exit_px = float(trail_price)
                                reason = 'atr_trail'
                if exit_px is not None:
                    add_trade(i, ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0
                    trail_price = 0.0

            pos_arr[i] = pos
            unreal = pos * (c[i] - entry_price) * qty_lots * entry_lot_size if pos != 0 else 0.0
            equity[i] = capital + realized + unreal

            if i == n - 1:
                break

            # Evaluate signals at this bar's close for the next bar's open.
            if pos != 0:
                if p['exit_mode'] in ('fast', 'slow'):
                    if p['exit_mode'] == 'slow':
                        flip = (t_slow[i] == -pos)
                    else:
                        flip = (t_fast[i] == -pos)
                    if flip:
                        pending_exit = True
            else:
                if long_ok[i]:
                    pending_entry = 1
                elif short_ok[i]:
                    pending_entry = -1

        # Close any open position at the last bar's close.
        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            add_trade(n - 1, ts[-1], exit_px, 'end_of_data')
            pos = 0
            entry_lot_size = 0
            equity[-1] = capital + realized

        # ------------------------------------------------------------ stats
        final_equity = float(equity[-1])
        total_pnl = final_equity - capital
        total_return_pct = total_pnl / capital * 100.0 if capital else 0.0
        days = (pd.Timestamp(ts[-1]) - pd.Timestamp(ts[0])).total_seconds() / 86400.0
        years = days / 365.25
        if years > 0 and final_equity > 0 and capital > 0:
            cagr_pct = ((final_equity / capital) ** (1.0 / years) - 1.0) * 100.0
        else:
            cagr_pct = 0.0
        peak = np.maximum.accumulate(equity)
        dd = (equity - peak) / peak
        max_dd_pct = float(dd.min() * 100.0) if n else 0.0
        exposure_pct = float(np.mean(pos_arr != 0) * 100.0) if n else 0.0
        buy_hold_pct = float((c[-1] / c[0] - 1.0) * 100.0) if n and c[0] else 0.0

        amts = np.array([t['pnl_amount'] for t in trades], dtype='float64')
        pts = np.array([t['pnl_points'] for t in trades], dtype='float64')
        n_trades = len(trades)
        wins = amts[amts > 0]
        losses = amts[amts < 0]
        gross_profit = float(wins.sum())
        gross_loss = float(losses.sum())
        win_rate = (len(wins) / n_trades * 100.0) if n_trades else 0.0
        profit_factor = (gross_profit / abs(gross_loss)) if gross_loss < 0 else None
        avg_trade = float(amts.mean()) if n_trades else 0.0
        avg_win = float(wins.mean()) if len(wins) else 0.0
        avg_loss = float(losses.mean()) if len(losses) else 0.0
        max_consec_loss = 0
        cur = 0
        for a in amts:
            if a < 0:
                cur += 1
                max_consec_loss = max(max_consec_loss, cur)
            else:
                cur = 0
        total_points = float(pts.sum()) if n_trades else 0.0

        stats = {
            'net_pnl': round(total_pnl, 2),
            'total_points': round(total_points, 2),
            'return_pct': round(total_return_pct, 2),
            'cagr_pct': round(cagr_pct, 2),
            'max_drawdown_pct': round(max_dd_pct, 2),
            'trades': n_trades,
            'win_rate': round(win_rate, 2),
            'wins': int(len(wins)),
            'losses': int(len(losses)),
            'profit_factor': (round(profit_factor, 3) if profit_factor is not None else None),
            'avg_trade': round(avg_trade, 2),
            'avg_win': round(avg_win, 2),
            'avg_loss': round(avg_loss, 2),
            'max_consec_losses': int(max_consec_loss),
            'exposure_pct': round(exposure_pct, 2),
            'buy_hold_pct': round(buy_hold_pct, 2),
            'final_equity': round(final_equity, 2),
            'capital': capital,
            'bars_tested': int(n),
            'years': round(years, 2),
        }

        # ------------------------------------------------------------ chart payload
        chart_start = max(0, n - MAX_CHART_BARS)
        wall = (full['timestamp'].to_numpy()[idx].astype('datetime64[s]').astype('int64'))
        cidx = np.arange(chart_start, n)
        cutoff_time = int(wall[chart_start])

        def pt(i):
            return int(wall[i])

        c_open = np.round(o[cidx], 2)
        c_high = np.round(h[cidx], 2)
        c_low = np.round(l[cidx], 2)
        c_close = np.round(c[cidx], 2)
        chart = {
            'bars': [[pt(int(i)), float(c_open[k]), float(c_high[k]), float(c_low[k]), float(c_close[k])]
                     for k, i in enumerate(cidx)],
            'ema1': [[pt(int(i)), round(float(e1[i]), 2)] for i in cidx if np.isfinite(e1[i])],
            'ema2': [[pt(int(i)), round(float(e2[i]), 2)] for i in cidx if np.isfinite(e2[i])],
            'ema3': [[pt(int(i)), round(float(e3[i]), 2)] for i in cidx if np.isfinite(e3[i])],
            'st_fast_up': [[pt(int(i)), (round(float(l_fast[i]), 2) if t_fast[i] == 1 else None)] for i in cidx],
            'st_fast_down': [[pt(int(i)), (round(float(l_fast[i]), 2) if t_fast[i] == -1 else None)] for i in cidx],
            'st_slow_up': [[pt(int(i)), (round(float(l_slow[i]), 2) if t_slow[i] == 1 else None)] for i in cidx],
            'st_slow_down': [[pt(int(i)), (round(float(l_slow[i]), 2) if t_slow[i] == -1 else None)] for i in cidx],
            'rsi_day': [[pt(int(i)), round(float(rd[i]), 2)] for i in cidx if np.isfinite(rd[i])],
            'rsi_15': [[pt(int(i)), round(float(r15[i]), 2)] for i in cidx if np.isfinite(r15[i])],
            'chart_start_time': cutoff_time,
            'chart_bars': int(len(cidx)),
            'total_bars': int(n),
            'truncated': bool(chart_start > 0),
        }

        # trade markers visible on the chart
        markers = []
        for t in trades:
            ei = t['entry_idx']
            xi = t['exit_idx']
            if ei >= chart_start:
                markers.append({
                    'time': pt(ei), 'position': 'belowBar' if t['side'] == 'long' else 'aboveBar',
                    'color': '#26a69a' if t['side'] == 'long' else '#ef5350',
                    'shape': 'arrowUp' if t['side'] == 'long' else 'arrowDown',
                    'text': 'L' if t['side'] == 'long' else 'S',
                })
            if xi >= chart_start:
                markers.append({
                    'time': pt(xi),
                    'position': 'aboveBar' if t['side'] == 'long' else 'belowBar',
                    'color': '#8b949e', 'shape': 'circle', 'text': 'X',
                })
        markers.sort(key=lambda m: (m['time'], 0 if m['text'] in ('L', 'S') else 1))
        chart['markers'] = markers

        # equity downsampled
        if n > MAX_EQUITY_POINTS:
            eq_idx = np.unique(np.linspace(0, n - 1, MAX_EQUITY_POINTS).round().astype(int))
        else:
            eq_idx = np.arange(n)
        equity_curve = [[pt(int(i)), round(float(equity[i]), 2)] for i in eq_idx]

        # clean internal trade index fields
        public_trades = []
        for t in trades:
            public_trades.append({
                'side': t['side'],
                'entry_time': t['entry_time'],
                'entry_price': t['entry_price'],
                'exit_time': t['exit_time'],
                'exit_price': t['exit_price'],
                'pnl_points': t['pnl_points'],
                'pnl_amount': t['pnl_amount'],
                'lot_size': t['lot_size'],
                'bars_held': t['bars_held'],
                'exit_reason': t['exit_reason'],
            })

        meta = {
            'timeframe': tf,
            'from': p['start'],
            'to': p['end'],
            'bars_tested': int(n),
            'chart_bars': int(len(cidx)),
            'chart_truncated': bool(chart_start > 0),
            'first_bar': pd.Timestamp(ts[0]).strftime(time_fmt),
            'last_bar': pd.Timestamp(ts[-1]).strftime(time_fmt),
            'params': {k: p[k] for k in DEFAULTS},
        }
        return {
            'meta': meta,
            'stats': stats,
            'chart': chart,
            'equity': equity_curve,
            'trades': public_trades,
        }


def validate_params(raw: dict, engine: BacktestEngine) -> dict:
    p = dict(DEFAULTS)
    for k in DEFAULTS:
        if k in raw and raw[k] is not None:
            p[k] = raw[k]

    def as_bool(v):
        if isinstance(v, bool):
            return v
        if isinstance(v, (int, float)):
            return bool(v)
        return str(v).lower() in ('1', 'true', 'yes', 'on')

    def as_float(v, name, lo=None, hi=None):
        try:
            x = float(v)
        except Exception:
            raise ValueError(f'{name} must be a number')
        if not np.isfinite(x):
            raise ValueError(f'{name} must be finite')
        if lo is not None and x < lo:
            raise ValueError(f'{name} must be at least {lo}')
        if hi is not None and x > hi:
            raise ValueError(f'{name} must be at most {hi}')
        return x

    def as_int(v, name, lo, hi):
        x = as_float(v, name, lo, hi)
        if abs(x - round(x)) > 1e-9:
            raise ValueError(f'{name} must be a whole number')
        return int(round(x))

    p['timeframe'] = str(p['timeframe'])
    if p['timeframe'] not in TIMEFRAMES:
        raise ValueError('Unsupported timeframe')
    try:
        s = pd.Timestamp(str(p['start'])).normalize()
        e = pd.Timestamp(str(p['end'])).normalize()
    except Exception:
        raise ValueError('Invalid start or end date')
    if s > e:
        raise ValueError('Start date must be on or before end date')
    p['start'] = s.strftime('%Y-%m-%d')
    p['end'] = e.strftime('%Y-%m-%d')
    if p['direction'] not in ('both', 'long', 'short'):
        raise ValueError('Direction must be both, long or short')
    if p['exit_mode'] not in ('fast', 'slow', 'supertrend_trail', 'atr_trail'):
        raise ValueError('Exit rule must be fast, slow, supertrend_trail or atr_trail')
    p['st1_mult'] = as_float(p['st1_mult'], 'Supertrend 1 multiplier', 0.05, 50)
    p['st2_mult'] = as_float(p['st2_mult'], 'Supertrend 2 multiplier', 0.05, 50)
    p['st1_period'] = as_int(p['st1_period'], 'Supertrend 1 period', 1, 200)
    p['st2_period'] = as_int(p['st2_period'], 'Supertrend 2 period', 1, 200)
    p['ema1'] = as_int(p['ema1'], 'EMA 1 period', 1, 500)
    p['ema2'] = as_int(p['ema2'], 'EMA 2 period', 1, 500)
    p['ema3'] = as_int(p['ema3'], 'EMA 3 period', 1, 500)
    p['rsi_period'] = as_int(p['rsi_period'], 'RSI period', 2, 100)
    for k in ('rsi_day_long', 'rsi_day_short', 'rsi_15_long', 'rsi_15_short'):
        p[k] = as_float(p[k], k.replace('_', ' '), 0, 100)
    for k in ('use_st1', 'use_st2', 'use_ema', 'use_rsi_day', 'use_rsi_15'):
        p[k] = as_bool(p[k])
    p['capital'] = as_float(p['capital'], 'Capital', 1, 1e12)
    p['qty'] = as_float(p['qty'], 'Lots', 0.0001, 1e9)
    p['slippage'] = as_float(p['slippage'], 'Slippage', 0, 10000)
    for k in ('use_sl', 'use_target'):
        p[k] = as_bool(p[k])
    p['sl_points'] = as_float(p['sl_points'], 'Stop loss (points)', 0.0001, 100000)
    p['target_points'] = as_float(p['target_points'], 'Target (points)', 0.0001, 100000)
    p['atr_trail_period'] = as_int(p['atr_trail_period'], 'ATR trail period', 1, 200)
    p['atr_trail_mult'] = as_float(p['atr_trail_mult'], 'ATR trail multiplier', 0.05, 50)
    return p
