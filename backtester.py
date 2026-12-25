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
DATA_PATH = os.path.join(ROOT, 'output', 'nifty_1min_2026_11_12.parquet')

TIMEFRAMES = ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '60m', '1D']
LEVEL_TFS = ('1D', '240m', '60m', '30m', '15m', '10m', '5m', '3m', '2m', '1m')
PIVOT_RULES = ('p', 'r1', 'r2')
MAX_CHART_BARS = 12000
MAX_EQUITY_POINTS = 2500

DEFAULTS = {
    'timeframe': '5m',
    'start': '2026-11-02',
    'end': '2026-12-18',
    'strategy': 'supertrend',     # supertrend | triple_ema | heikin_ashi_adx_rsi
    'indicator_mode': 'mixed',    # rsi | supertrend | ema | mixed | cpr | pivot
    'direction': 'both',          # both | long | short
    'exit_mode': 'fast',          # fast | slow | supertrend_trail | atr_trail | candle_buffer
    'st1_mult': 3.5,
    'st1_period': 14,
    'st2_mult': 5.6,
    'st2_period': 20,
    'ema1': 10,
    'ema2': 30,
    'ema3': 100,
    'rsi_period': 14,
    'rsi_day_long': 50.0,
    'rsi_day_short': 50.0,
    'rsi_15_long': 50.0,
    'rsi_15_short': 50.0,
    'use_st1': True,
    'use_st2': True,
    'use_ema': True,
    'use_ema1': True,
    'use_ema2': True,
    'use_ema3': True,
    'use_rsi_day': False,
    'use_rsi_15': False,
    'mtf_rsi_tf1': '1D',
    'mtf_rsi_period1': 14,
    'mtf_rsi_long1': 50.0,
    'mtf_rsi_short1': 50.0,
    'mtf_rsi_use1': True,
    'mtf_rsi_tf2': '240m',
    'mtf_rsi_period2': 14,
    'mtf_rsi_long2': 50.0,
    'mtf_rsi_short2': 50.0,
    'mtf_rsi_use2': True,
    'mtf_rsi_tf3': '30m',
    'mtf_rsi_period3': 14,
    'mtf_rsi_long3': 50.0,
    'mtf_rsi_short3': 50.0,
    'mtf_rsi_use3': True,
    'mtf_rsi_tf4': '15m',
    'mtf_rsi_period4': 14,
    'mtf_rsi_long4': 50.0,
    'mtf_rsi_short4': 50.0,
    'mtf_rsi_use4': True,
    'mtf_rsi_tf5': '5m',
    'mtf_rsi_period5': 14,
    'mtf_rsi_long5': 50.0,
    'mtf_rsi_short5': 50.0,
    'mtf_rsi_use5': True,
    'cpr_use1': True, 'cpr_tf1': '1D', 'cpr_width1': 0.5,
    'cpr_use2': False, 'cpr_tf2': '240m', 'cpr_width2': 0.5,
    'cpr_use3': False, 'cpr_tf3': '60m', 'cpr_width3': 0.5,
    'cpr_use4': False, 'cpr_tf4': '15m', 'cpr_width4': 0.5,
    'cpr_use5': False, 'cpr_tf5': '5m', 'cpr_width5': 0.5,
    'pivot_use1': True, 'pivot_tf1': '1D', 'pivot_rule1': 'p',
    'pivot_use2': False, 'pivot_tf2': '240m', 'pivot_rule2': 'p',
    'pivot_use3': False, 'pivot_tf3': '60m', 'pivot_rule3': 'p',
    'pivot_use4': False, 'pivot_tf4': '15m', 'pivot_rule4': 'p',
    'pivot_use5': False, 'pivot_tf5': '5m', 'pivot_rule5': 'p',
    'pob_buy_level': 0.0,
    'pob_sell_level': 0.0,
    'pob_target_long': 0.0,
    'pob_target_short': 0.0,
    'pob_stop_points': 50.0,
    'mtfb_tf1': '1D',
    'mtfb_period1': 14,
    'mtfb_use1': True,
    'mtfb_tf2': '240m',
    'mtfb_period2': 14,
    'mtfb_use2': False,
    'mtfb_tf3': '60m',
    'mtfb_period3': 14,
    'mtfb_use3': False,
    'mtfb_tf4': '30m',
    'mtfb_period4': 14,
    'mtfb_use4': False,
    'mtfb_tf5': '15m',
    'mtfb_period5': 14,
    'mtfb_use5': False,
    'mtfb_tf6': '5m',
    'mtfb_period6': 14,
    'mtfb_use6': True,
    'mtfb_daily_long': 60.0,
    'mtfb_daily_short': 40.0,
    'mtfb_prev_up': 55.0,
    'mtfb_cross_up': 65.0,
    'mtfb_prev_down': 45.0,
    'mtfb_cross_down': 35.0,
    'mtfb_sl_buffer': 5.0,
    'mtfb_daily_slope': True,
    'mtfb_entry_cap': 80.0,
    'mtfb_exit_rsi': 0.0,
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


def wma_values(close: np.ndarray, period: int) -> np.ndarray:
    """Weighted moving average."""
    n = len(close)
    out = np.full(n, np.nan, dtype='float64')
    w = np.arange(1, period + 1, dtype='float64')
    denom = w.sum()
    for i in range(period - 1, n):
        out[i] = float(np.dot(close[i - period + 1:i + 1], w) / denom)
    return out


def heikin_ashi(open: np.ndarray, high: np.ndarray, low: np.ndarray, close: np.ndarray):
    """Return (ha_open, ha_high, ha_low, ha_close)."""
    n = len(close)
    ha_close = (open + high + low + close) / 4.0
    ha_open = np.empty(n, dtype='float64')
    ha_open[0] = (open[0] + close[0]) / 2.0
    for i in range(1, n):
        ha_open[i] = (ha_open[i - 1] + ha_close[i - 1]) / 2.0
    ha_high = np.maximum.reduce([high, ha_open, ha_close])
    ha_low = np.minimum.reduce([low, ha_open, ha_close])
    return ha_open, ha_high, ha_low, ha_close


def adx_values(high: np.ndarray, low: np.ndarray, close: np.ndarray, period: int):
    """Wilder ADX with +DI/-DI. Returns (adx, plus_di, minus_di)."""
    n = len(close)
    plus_dm = np.zeros(n, dtype='float64')
    minus_dm = np.zeros(n, dtype='float64')
    tr = np.zeros(n, dtype='float64')
    for i in range(1, n):
        up = high[i] - high[i - 1]
        down = low[i - 1] - low[i]
        plus_dm[i] = up if (up > down and up > 0) else 0.0
        minus_dm[i] = down if (down > up and down > 0) else 0.0
        tr[i] = max(high[i] - low[i], abs(high[i] - close[i - 1]), abs(low[i] - close[i - 1]))
    alpha = 1.0 / period
    atr_s = pd.Series(tr, dtype='float64').ewm(alpha=alpha, adjust=False, min_periods=period).mean().to_numpy(dtype='float64')
    plus_s = pd.Series(plus_dm, dtype='float64').ewm(alpha=alpha, adjust=False, min_periods=period).mean().to_numpy(dtype='float64')
    minus_s = pd.Series(minus_dm, dtype='float64').ewm(alpha=alpha, adjust=False, min_periods=period).mean().to_numpy(dtype='float64')
    plus_di = np.where(atr_s > 0, 100.0 * plus_s / atr_s, 0.0)
    minus_di = np.where(atr_s > 0, 100.0 * minus_s / atr_s, 0.0)
    denom = plus_di + minus_di
    dx = np.where(denom > 0, 100.0 * np.abs(plus_di - minus_di) / np.where(denom > 0, denom, 1.0), 0.0)
    adx = pd.Series(dx, dtype='float64').ewm(alpha=alpha, adjust=False, min_periods=period).mean().to_numpy(dtype='float64')
    return adx, plus_di, minus_di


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

    def map_rsi_prev(self, bars: pd.DataFrame, source_tf: str, period: int):
        av = self.get_rsi_available(source_tf, period)
        avail = av['avail'].to_numpy()
        vals = av['rsi'].to_numpy(dtype='float64')
        sig = bars['close_time'].to_numpy()
        idx = np.searchsorted(avail, sig, side='right') - 1
        cur = np.full(len(sig), np.nan, dtype='float64')
        prev = np.full(len(sig), np.nan, dtype='float64')
        ok = idx >= 0
        cur[ok] = vals[idx[ok]]
        ok2 = idx >= 1
        prev[ok2] = vals[idx[ok2] - 1]
        return cur, prev

    def map_levels(self, bars: pd.DataFrame, source_tf: str, kind: str) -> dict:
        """CPR or Pivot levels from completed source candles, aligned to trade bars."""
        b = self.get_bars(source_tf).sort_values('timestamp').reset_index(drop=True)
        h = b['high'].to_numpy(dtype='float64')
        l = b['low'].to_numpy(dtype='float64')
        c = b['close'].to_numpy(dtype='float64')
        pv = (h + l + c) / 3.0
        if kind == 'cpr':
            bc = (h + l) / 2.0
            tc = 2.0 * pv - bc
            raw = {
                'p': pv,
                'top': np.maximum(bc, tc),
                'bot': np.minimum(bc, tc),
                'width': np.where(pv > 0, np.abs(tc - bc) / np.where(pv > 0, pv, 1.0) * 100.0, np.nan),
            }
        else:
            raw = {
                'p': pv,
                'r1': 2.0 * pv - l, 's1': 2.0 * pv - h,
                'r2': pv + (h - l), 's2': pv - (h - l),
                'r3': h + 2.0 * (pv - l), 's3': l - 2.0 * (h - pv),
            }
        av = pd.DataFrame({'avail': b['close_time'].to_numpy()})
        for k, v in raw.items():
            av[k] = v
        av = av.sort_values('avail').reset_index(drop=True)
        left = pd.DataFrame({'sig': bars['close_time'].to_numpy()}).sort_values('sig')
        m = pd.merge_asof(left, av, left_on='sig', right_on='avail', direction='backward')
        m = m.sort_index()
        return {k: m[k].to_numpy(dtype='float64') for k in raw}

    # ------------------------------------------------------------ backtest
    def run(self, p: dict) -> dict:
        if p.get('strategy') == 'heikin_ashi_adx_rsi':
            return self._run_heikin_ashi(p)
        if p.get('strategy') == 'amberfs':
            return self._run_amberfs(p)
        if p.get('strategy') == 'mtf_rsi':
            return self._run_mtf_rsi(p)
        if p.get('strategy') in ('cpr', 'pivot'):
            return self._run_levels(p)
        if p.get('strategy') == 'pob':
            return self._run_pob(p)
        if p.get('strategy') == 'mtf_rsi_breakout':
            return self._run_mtf_rsi_breakout(p)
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
        close_ts = full['close_time'].to_numpy()[idx]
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
        use_ema_any = bool(p.get('use_ema1') or p.get('use_ema2') or p.get('use_ema3'))
        if use_ema_any:
            eb = np.ones(len(idx), dtype=bool)
            es = np.ones(len(idx), dtype=bool)
            if p.get('use_ema1'):
                eb = eb & np.isfinite(e1) & (c > e1)
                es = es & np.isfinite(e1) & (c < e1)
            if p.get('use_ema2'):
                eb = eb & np.isfinite(e2) & (c > e2)
                es = es & np.isfinite(e2) & (c < e2)
            if p.get('use_ema3'):
                eb = eb & np.isfinite(e3) & (c > e3)
                es = es & np.isfinite(e3) & (c < e3)
            if p.get('use_ema1') and p.get('use_ema2'):
                eb = eb & (e1 > e2)
                es = es & (e1 < e2)
            if p.get('use_ema2') and p.get('use_ema3'):
                eb = eb & (e2 > e3)
                es = es & (e2 < e3)
            if p.get('use_ema1') and p.get('use_ema3') and not p.get('use_ema2'):
                eb = eb & (e1 > e3)
                es = es & (e1 < e3)
            long_ok &= eb
            short_ok &= es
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
        pending_signal_low = 0.0
        pending_signal_high = 0.0
        max_fav = 0.0
        max_adv = 0.0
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
                'signal_time': (pd.Timestamp(ts[entry_idx - 1]).strftime(time_fmt) if entry_idx > 0 else pd.Timestamp(entry_ts).strftime(time_fmt)),
                'entry_time': pd.Timestamp(entry_ts).strftime(time_fmt),
                'entry_price': round(float(entry_price), 2),
                'exit_time': pd.Timestamp(exit_ts).strftime(time_fmt),
                'exit_price': round(float(exit_price), 2),
                'pnl_points': round(float(pnl_pts), 2),
                'pnl_amount': round(float(pnl_amt), 2),
                'max_fav_points': round(float(max_fav), 2),
                'max_adv_points': round(float(max_adv), 2),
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
                reason_pe = 'ema_break' if p.get('strategy') == 'triple_ema' else 'supertrend_flip'
                long = pos == 1
                fav_exit = (exit_px - entry_price) if long else (entry_price - exit_px)
                adv_exit = (entry_price - exit_px) if long else (exit_px - entry_price)
                if fav_exit > max_fav:
                    max_fav = float(fav_exit)
                if adv_exit > max_adv:
                    max_adv = float(adv_exit)
                add_trade(i, ts[i], exit_px, reason_pe)
                pos = 0
                entry_lot_size = 0
                sl_price = 0.0
                target_price = 0.0
                trail_price = 0.0
                pending_exit = False
            if pending_entry != 0 and pos == 0:
                # Do not enter if the open is already beyond the Supertrend
                # trail level: the setup has failed at the open, so a same-bar
                # exit at that level would be a phantom fill.
                trail_line_now = l_fast[i - 1] if i > 0 else np.nan
                gap_invalid = (p['exit_mode'] == 'supertrend_trail'
                               and np.isfinite(trail_line_now)
                               and ((pending_entry == 1 and o[i] <= trail_line_now)
                                    or (pending_entry == -1 and o[i] >= trail_line_now)))
                if gap_invalid:
                    pending_entry = 0
                else:
                    pos = int(pending_entry)
                    entry_price = o[i] + slip if pos == 1 else o[i] - slip
                    entry_idx = i
                    entry_ts = ts[i]
                    entry_lot_size = nifty_lot_size(ts[i])
                    if p['exit_mode'] == 'candle_buffer':
                        sl_price = (float(pending_signal_low) - float(p['sl_points'])) if pos == 1 else (float(pending_signal_high) + float(p['sl_points']))
                    elif p['use_sl']:
                        sl_price = (entry_price - float(p['sl_points'])) if pos == 1 else (entry_price + float(p['sl_points']))
                    else:
                        sl_price = 0.0
                    target_price = (entry_price + float(p['target_points'])) if (pos == 1 and p['use_target']) else ((entry_price - float(p['target_points'])) if (pos == -1 and p['use_target']) else 0.0)
                    if p['exit_mode'] == 'atr_trail' and atr_trail is not None and i > 0:
                        a = float(atr_trail[i - 1])
                        if np.isfinite(a):
                            trail_price = (entry_price - float(p['atr_trail_mult']) * a) if pos == 1 else (entry_price + float(p['atr_trail_mult']) * a)
                    max_fav = 0.0
                    max_adv = 0.0
                    pending_entry = 0

            # Immediate exits: stop loss, target, Supertrend trail, ATR trail.
            if pos != 0:
                long = pos == 1
                exit_px = None
                reason = None
                sl_active = p['use_sl'] or p['exit_mode'] == 'candle_buffer'
                if sl_active and sl_price:
                    if long:
                        if o[i] <= sl_price:
                            exit_px = float(o[i])
                            reason = 'stop_loss'
                        elif l[i] <= sl_price:
                            exit_px = sl_price
                            reason = 'stop_loss'
                    else:
                        if o[i] >= sl_price:
                            exit_px = float(o[i])
                            reason = 'stop_loss'
                        elif h[i] >= sl_price:
                            exit_px = sl_price
                            reason = 'stop_loss'
                if exit_px is None and p['use_target'] and target_price:
                    if long:
                        if o[i] >= target_price:
                            exit_px = float(o[i])
                            reason = 'target'
                        elif h[i] >= target_price:
                            exit_px = target_price
                            reason = 'target'
                    else:
                        if o[i] <= target_price:
                            exit_px = float(o[i])
                            reason = 'target'
                        elif l[i] <= target_price:
                            exit_px = target_price
                            reason = 'target'
                # Use the previous bar's Supertrend line: the current bar's
                # line is only known after the bar closes (lookahead bias).
                # A gap through the stop fills at the open, not the stale level.
                if exit_px is None and p['exit_mode'] == 'supertrend_trail':
                    line = l_fast[i - 1] if i > 0 else np.nan
                    if np.isfinite(line):
                        if long:
                            if o[i] <= line:
                                exit_px = float(o[i])
                                reason = 'supertrend_trail'
                            elif l[i] <= line:
                                exit_px = float(line)
                                reason = 'supertrend_trail'
                        else:
                            if o[i] >= line:
                                exit_px = float(o[i])
                                reason = 'supertrend_trail'
                            elif h[i] >= line:
                                exit_px = float(line)
                                reason = 'supertrend_trail'
                # Lag the ATR and the ratchet inputs by one bar (lookahead bias).
                if exit_px is None and p['exit_mode'] == 'atr_trail' and atr_trail is not None:
                    a = float(atr_trail[i - 1]) if i > 0 else np.nan
                    hi_prev = float(h[i - 1]) if i > 0 else float(h[i])
                    lo_prev = float(l[i - 1]) if i > 0 else float(l[i])
                    if np.isfinite(a):
                        if long:
                            trail_price = max(trail_price, hi_prev - float(p['atr_trail_mult']) * a)
                            if o[i] <= trail_price:
                                exit_px = float(o[i])
                                reason = 'atr_trail'
                            elif l[i] <= trail_price:
                                exit_px = float(trail_price)
                                reason = 'atr_trail'
                        else:
                            trail_price = min(trail_price, lo_prev + float(p['atr_trail_mult']) * a)
                            if o[i] >= trail_price:
                                exit_px = float(o[i])
                                reason = 'atr_trail'
                            elif h[i] >= trail_price:
                                exit_px = float(trail_price)
                                reason = 'atr_trail'
                if exit_px is not None:
                    long = pos == 1
                    fav_exit = (exit_px - entry_price) if long else (entry_price - exit_px)
                    adv_exit = (entry_price - exit_px) if long else (exit_px - entry_price)
                    if fav_exit > max_fav:
                        max_fav = float(fav_exit)
                    if adv_exit > max_adv:
                        max_adv = float(adv_exit)
                    add_trade(i, close_ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0
                    trail_price = 0.0
                else:
                    long = pos == 1
                    fav = (float(h[i]) - entry_price) if long else (entry_price - float(l[i]))
                    adv = (entry_price - float(l[i])) if long else (float(h[i]) - entry_price)
                    if fav > max_fav:
                        max_fav = float(fav)
                    if adv > max_adv:
                        max_adv = float(adv)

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
                elif p['strategy'] == 'triple_ema':
                    broken = (pos == 1 and not bool(ema_bull[i])) or (pos == -1 and not bool(ema_bear[i]))
                    if broken:
                        pending_exit = True
            else:
                if long_ok[i]:
                    pending_entry = 1
                    pending_signal_low = float(l[i])
                    pending_signal_high = float(h[i])
                elif short_ok[i]:
                    pending_entry = -1
                    pending_signal_low = float(l[i])
                    pending_signal_high = float(h[i])

        # Close any open position at the last bar's close.
        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            long = pos == 1
            fav_exit = (exit_px - entry_price) if long else (entry_price - exit_px)
            adv_exit = (entry_price - exit_px) if long else (exit_px - entry_price)
            if fav_exit > max_fav:
                max_fav = float(fav_exit)
            if adv_exit > max_adv:
                max_adv = float(adv_exit)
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
                'signal_time': t.get('signal_time'),
                'entry_time': t['entry_time'],
                'entry_price': t['entry_price'],
                'exit_time': t['exit_time'],
                'exit_price': t['exit_price'],
                'pnl_points': t['pnl_points'],
                'pnl_amount': t['pnl_amount'],
                'max_fav_points': t.get('max_fav_points'),
                'max_adv_points': t.get('max_adv_points'),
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

    def _run_heikin_ashi(self, p: dict) -> dict:
        tf = '15m'
        p = dict(p)
        p['timeframe'] = tf
        start_c = pd.Timestamp(p['start']).strftime('%Y%m%d')
        end_c = pd.Timestamp(p['end']).strftime('%Y%m%d')

        full = self.get_bars(tf).sort_values('timestamp').reset_index(drop=True)
        ts_all = full['timestamp'].to_numpy()
        close_ts_all = full['close_time'].to_numpy()
        o_all = full['open'].to_numpy(dtype='float64')
        h_all = full['high'].to_numpy(dtype='float64')
        l_all = full['low'].to_numpy(dtype='float64')
        c_all = full['close'].to_numpy(dtype='float64')
        dates_all = full['date'].to_numpy()

        ha_o, ha_h, ha_l, ha_c = heikin_ashi(o_all, h_all, l_all, c_all)
        adx, plus_di, minus_di = adx_values(h_all, l_all, c_all, 11)
        rsi = wilder_rsi(c_all, 9)
        wma = wma_values(c_all, 30)

        mask = ((dates_all >= start_c) & (dates_all <= end_c))
        idx = np.flatnonzero(mask)
        if len(idx) == 0:
            raise ValueError('No bars in the selected date range.')

        # map arrays to selected range (keep full for warmup? use idx slice)
        ts = ts_all[idx]
        close_ts = close_ts_all[idx]
        o = o_all[idx]
        h = h_all[idx]
        l = l_all[idx]
        c = c_all[idx]
        dates = dates_all[idx]
        ha_o_s = ha_o[idx]
        ha_h_s = ha_h[idx]
        ha_l_s = ha_l[idx]
        ha_c_s = ha_c[idx]
        adx_s = adx[idx]
        pdi_s = plus_di[idx]
        mdi_s = minus_di[idx]
        rsi_s = rsi[idx]
        wma_s = wma[idx]

        # HA strong candle flags
        def ha_strong_bull(i):
            body = ha_c_s[i] - ha_o_s[i]
            rng = ha_h_s[i] - ha_l_s[i]
            if body <= 0 or rng <= 0:
                return False
            if body < 0.5 * rng:
                return False
            # lower wick = min(open,close) - low
            lower_wick = min(ha_o_s[i], ha_c_s[i]) - ha_l_s[i]
            if lower_wick > 0.15 * body:
                return False
            return True
        def ha_strong_bear(i):
            body = ha_o_s[i] - ha_c_s[i]
            rng = ha_h_s[i] - ha_l_s[i]
            if body <= 0 or rng <= 0:
                return False
            if body < 0.5 * rng:
                return False
            upper_wick = ha_h_s[i] - max(ha_o_s[i], ha_c_s[i])
            if upper_wick > 0.15 * body:
                return False
            return True

        n = len(idx)
        capital = float(p['capital'])
        qty_lots = float(p['qty'])
        slip = float(p['slippage'])
        equity = np.empty(n, dtype='float64')
        pos_arr = np.zeros(n, dtype=np.int8)
        time_fmt = '%Y-%m-%d %H:%M'

        pos = 0
        entry_price = 0.0
        entry_idx = -1
        entry_ts = None
        entry_lot_size = 0
        sl_price = 0.0
        target_price = 0.0
        pending_entry = 0
        pending_exit = False
        realized = 0.0
        trades = []
        entry_bar_count = 0  # bars held
        wma_cross_exit_armed = False

        def add_trade(exit_idx, exit_ts, exit_price, reason):
            nonlocal realized
            lot_size = entry_lot_size or nifty_lot_size(entry_ts)
            pnl_pts = (exit_price - entry_price) * pos
            pnl_amt = pnl_pts * qty_lots * lot_size
            realized += pnl_amt
            trades.append({
                'side': 'long' if pos == 1 else 'short',
                'signal_time': (pd.Timestamp(ts[entry_idx - 1]).strftime(time_fmt) if entry_idx > 0 else pd.Timestamp(entry_ts).strftime(time_fmt)),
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

        # helper: time-of-day allowed for entry
        def entry_time_allowed(i):
            t = pd.Timestamp(ts[i])
            hhmm = t.hour * 100 + t.minute
            if hhmm < 945:
                return False
            if 1145 <= hhmm <= 1300:
                return False
            if hhmm > 1415:
                return False
            return True

        # consecutive condition counter
        consec = 0
        prev_consec_state = 0  # 1 long, -1 short, 0 none

        for i in range(n):
            # pending exit (WMA cross or signal) executed at open
            if pending_exit and pos != 0:
                exit_px = o[i] - slip if pos == 1 else o[i] + slip
                add_trade(i, ts[i], exit_px, 'signal_exit')
                pos = 0
                entry_lot_size = 0
                sl_price = 0.0
                target_price = 0.0
                pending_exit = False
                consec = 0

            # pending entry
            if pending_entry != 0 and pos == 0:
                pos = int(pending_entry)
                entry_price = o[i] + slip if pos == 1 else o[i] - slip
                entry_idx = i
                entry_ts = ts[i]
                entry_lot_size = nifty_lot_size(ts[i])
                if pos == 1:
                    sl_price = entry_price * (1 - 0.005)
                    target_price = entry_price * (1 + 0.015)
                else:
                    sl_price = entry_price * (1 + 0.005)
                    target_price = entry_price * (1 - 0.015)
                pending_entry = 0
                consec = 0

            # immediate exits
            if pos != 0:
                long = pos == 1
                exit_px = None
                reason = None
                if long:
                    if l[i] <= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                    elif h[i] >= target_price:
                        exit_px = target_price; reason = 'target'
                else:
                    if h[i] >= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                    elif l[i] <= target_price:
                        exit_px = target_price; reason = 'target'
                # WMA cross exit (after at least 2 bars held)
                if exit_px is None and (i - entry_idx) >= 2 and i - 1 >= 0:
                    if long and np.isfinite(wma_s[i]) and np.isfinite(wma_s[i-1]) and c[i] < wma_s[i] and c[i-1] >= wma_s[i-1]:
                        exit_px = c[i]; reason = 'wma_cross'
                    if (not long) and np.isfinite(wma_s[i]) and np.isfinite(wma_s[i-1]) and c[i] > wma_s[i] and c[i-1] <= wma_s[i-1]:
                        exit_px = c[i]; reason = 'wma_cross'
                # session close force exit: last bar of day
                if exit_px is None:
                    # check if next bar is different day or last bar
                    last_of_day = (i == n - 1) or (str(ts[i])[:10] != str(ts[i+1])[:10])
                    if last_of_day:
                        exit_px = c[i]; reason = 'session_close'
                if exit_px is not None:
                    add_trade(i, close_ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0
                    consec = 0

            pos_arr[i] = pos
            unreal = pos * (c[i] - entry_price) * qty_lots * entry_lot_size if pos != 0 else 0.0
            equity[i] = capital + realized + unreal

            if i == n - 1:
                break

            # evaluate conditions for next bar
            # determine if a long/short signal sequence is active this bar
            long_cond = False
            short_cond = False
            if entry_time_allowed(i) and np.isfinite(adx_s[i]) and np.isfinite(rsi_s[i]) and np.isfinite(wma_s[i]):
                adx_ok = 26 <= adx_s[i] <= 45
                adx_rising = (i >= 3 and adx_s[i] > adx_s[i-1] > adx_s[i-2] > adx_s[i-3])
                rsi_ok_long = rsi_s[i] > 52
                rsi_ok_short = rsi_s[i] < 48
                di_long = (pdi_s[i] - mdi_s[i]) >= 6 and (i >= 1 and (pdi_s[i]-mdi_s[i]) > (pdi_s[i-1]-mdi_s[i-1]))
                di_short = (mdi_s[i] - pdi_s[i]) >= 6 and (i >= 1 and (mdi_s[i]-pdi_s[i]) > (mdi_s[i-1]-pdi_s[i-1]))
                trend_long = c[i] > wma_s[i]
                trend_short = c[i] < wma_s[i]
                ha_bull = ha_strong_bull(i)
                ha_bear = ha_strong_bear(i)
                if ha_bull and adx_ok and adx_rising and rsi_ok_long and di_long and trend_long:
                    long_cond = True
                if ha_bear and adx_ok and adx_rising and rsi_ok_short and di_short and trend_short:
                    short_cond = True

            if pos == 0:
                # track consecutive
                if long_cond:
                    if prev_consec_state == 1:
                        consec += 1
                    else:
                        consec = 1
                        prev_consec_state = 1
                elif short_cond:
                    if prev_consec_state == -1:
                        consec += 1
                    else:
                        consec = 1
                        prev_consec_state = -1
                else:
                    consec = 0
                    prev_consec_state = 0

                # enter on 3rd consecutive bar (newly confirmed): set pending entry for next bar
                if consec == 3:
                    if prev_consec_state == 1:
                        pending_entry = 1
                    elif prev_consec_state == -1:
                        pending_entry = -1
                    consec = 0
                    prev_consec_state = 0
            else:
                consec = 0
                prev_consec_state = 0

        # close open position at end
        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            add_trade(n - 1, ts[-1], exit_px, 'end_of_data')
            pos = 0
            entry_lot_size = 0
            equity[-1] = capital + realized

        # finalize (reuse same stats/chart code by building a result manually)
        return self._finalize_ha(p, ts, o, h, l, c, n, tf, trades, equity, pos_arr, ha_c_s, wma_s, rsi_s)

    def _run_amberfs(self, p: dict) -> dict:
        # AmberFS (Blue/Red Supertrend) strategy, mirroring the Pine script.
        tf = p['timeframe']
        start_c = pd.Timestamp(p['start']).strftime('%Y%m%d')
        end_c = pd.Timestamp(p['end']).strftime('%Y%m%d')

        full = self.get_bars(tf).sort_values('timestamp').reset_index(drop=True)
        ts_all = full['timestamp'].to_numpy()
        close_ts_all = full['close_time'].to_numpy()
        o_all = full['open'].to_numpy(dtype='float64')
        h_all = full['high'].to_numpy(dtype='float64')
        l_all = full['low'].to_numpy(dtype='float64')
        c_all = full['close'].to_numpy(dtype='float64')
        dates_all = full['date'].to_numpy()

        # indicators (fixed params from Pine defaults)
        st_blue_trend, st_blue_line = supertrend(h_all, l_all, c_all, 10, 4.1)
        st_red_trend, st_red_line = supertrend(h_all, l_all, c_all, 10, 4.5)
        ema1000 = ema_values(c_all, 1000)
        ema20 = ema_values(c_all, 20)
        rsi14 = wilder_rsi(c_all, 14)

        # boolean trigger arrays on full history
        nfull = len(c_all)
        blue_bull = np.zeros(nfull, dtype=bool)
        blue_bear = np.zeros(nfull, dtype=bool)
        red_bull = np.zeros(nfull, dtype=bool)
        red_bear = np.zeros(nfull, dtype=bool)
        for i in range(nfull):
            if np.isfinite(st_blue_line[i]):
                blue_bull[i] = c_all[i] > st_blue_line[i]
                blue_bear[i] = c_all[i] < st_blue_line[i]
            if np.isfinite(st_red_line[i]):
                red_bull[i] = c_all[i] > st_red_line[i]
                red_bear[i] = c_all[i] < st_red_line[i]
        blue_flip_up = np.zeros(nfull, dtype=bool)
        red_flip_down = np.zeros(nfull, dtype=bool)
        for i in range(1, nfull):
            blue_flip_up[i] = blue_bull[i] and (not blue_bull[i-1])
            red_flip_down[i] = red_bear[i] and (not red_bear[i-1])
        buy_signal = np.zeros(nfull, dtype=bool)
        sell_signal = np.zeros(nfull, dtype=bool)
        for i in range(1, nfull):
            if (np.isfinite(st_blue_line[i-1]) and np.isfinite(st_red_line[i-1])
                    and np.isfinite(st_blue_line[i]) and np.isfinite(st_red_line[i])):
                if st_blue_line[i-1] < st_red_line[i-1] and st_blue_line[i] >= st_red_line[i]:
                    buy_signal[i] = True
                if st_blue_line[i-1] > st_red_line[i-1] and st_blue_line[i] <= st_red_line[i]:
                    sell_signal[i] = True
        buy_anchor = blue_flip_up | buy_signal
        sell_anchor = red_flip_down | sell_signal
        genuine_buy = np.zeros(nfull, dtype=bool)
        genuine_sell = np.zeros(nfull, dtype=bool)
        for i in range(1, nfull):
            if buy_anchor[i-1] and np.isfinite(st_red_line[i-1]) and h_all[i] > st_red_line[i-1]:
                genuine_buy[i] = True
            if sell_anchor[i-1] and np.isfinite(st_blue_line[i-1]) and l_all[i] < st_blue_line[i-1]:
                genuine_sell[i] = True

        entry_mode = str(p.get('entry_mode', 'Blue/Red Trend'))
        def raw_long(i):
            if entry_mode == 'Blue/Red Trend': return bool(blue_bull[i])
            if entry_mode == 'Blue/Red Flips': return bool(blue_flip_up[i])
            if entry_mode == 'Genuine Only': return bool(genuine_buy[i])
            if entry_mode == 'Crossovers': return bool(buy_signal[i])
            if entry_mode == 'Both': return bool(genuine_buy[i] or buy_signal[i])
            return bool(blue_bull[i])
        def raw_short(i):
            if entry_mode == 'Blue/Red Trend': return bool(red_bear[i])
            if entry_mode == 'Blue/Red Flips': return bool(red_flip_down[i])
            if entry_mode == 'Genuine Only': return bool(genuine_sell[i])
            if entry_mode == 'Crossovers': return bool(sell_signal[i])
            if entry_mode == 'Both': return bool(genuine_sell[i] or sell_signal[i])
            return bool(red_bear[i])

        require_both = bool(p.get('amber_require_both', False))
        use_ema1000 = bool(p.get('amber_use_ema1000', False))
        use_rsi_filt = bool(p.get('amber_use_rsi', False))
        rsi_bull_min = float(p.get('amber_rsi_bull_min', 50.0))
        rsi_bear_max = float(p.get('amber_rsi_bear_max', 50.0))
        enable_long = True
        enable_short = True
        close_on_opp = True
        sl_pct = float(p.get('amber_sl_pct', 1.5))
        tp_pct = float(p.get('amber_tp_pct', 3.0))
        use_sltp = True

        # filters
        long_ok_full = np.zeros(nfull, dtype=bool)
        short_ok_full = np.zeros(nfull, dtype=bool)
        long_exit_trig_full = np.zeros(nfull, dtype=bool)  # red_flip_down or sell_signal
        short_exit_trig_full = np.zeros(nfull, dtype=bool)  # blue_flip_up or buy_signal
        for i in range(nfull):
            rl = raw_long(i)
            rs = raw_short(i)
            align_l = (not require_both) or (blue_bull[i] and red_bull[i])
            align_s = (not require_both) or (blue_bear[i] and red_bear[i])
            ema_l = (not use_ema1000) or (np.isfinite(ema1000[i]) and c_all[i] > ema1000[i])
            ema_s = (not use_ema1000) or (np.isfinite(ema1000[i]) and c_all[i] < ema1000[i])
            rsi_l = (not use_rsi_filt) or (np.isfinite(rsi14[i]) and rsi14[i] >= rsi_bull_min)
            rsi_s = (not use_rsi_filt) or (np.isfinite(rsi14[i]) and rsi14[i] <= rsi_bear_max)
            lok = enable_long and rl and align_l and ema_l and rsi_l
            sok = enable_short and rs and align_s and ema_s and rsi_s
            long_ok_full[i] = bool(lok)
            short_ok_full[i] = bool(sok)
            long_exit_trig_full[i] = bool(red_flip_down[i] or sell_signal[i])
            short_exit_trig_full[i] = bool(blue_flip_up[i] or buy_signal[i])

        mask = ((dates_all >= start_c) & (dates_all <= end_c))
        idx = np.flatnonzero(mask)
        if len(idx) == 0:
            raise ValueError('No bars in the selected date range.')

        ts = ts_all[idx]
        close_ts = close_ts_all[idx]
        o = o_all[idx]
        h = h_all[idx]
        l = l_all[idx]
        c = c_all[idx]
        dates = dates_all[idx]
        blue_line_s = st_blue_line[idx]
        red_line_s = st_red_line[idx]
        ema1000_s = ema1000[idx]
        ema20_s = ema20[idx]
        rsi_s = rsi14[idx]
        long_ok = long_ok_full[idx]
        short_ok = short_ok_full[idx]
        long_exit_trig = long_exit_trig_full[idx]
        short_exit_trig = short_exit_trig_full[idx]

        n = len(idx)
        capital = float(p['capital'])
        qty_lots = float(p['qty'])
        slip = float(p['slippage'])
        equity = np.empty(n, dtype='float64')
        pos_arr = np.zeros(n, dtype=np.int8)
        time_fmt = '%Y-%m-%d %H:%M' if tf != '1D' else '%Y-%m-%d'
        if tf == '1D':
            time_fmt = '%Y-%m-%d'

        pos = 0
        entry_price = 0.0
        entry_idx = -1
        entry_ts = None
        entry_lot_size = 0
        sl_price = 0.0
        target_price = 0.0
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
                'signal_time': (pd.Timestamp(ts[entry_idx - 1]).strftime(time_fmt) if entry_idx > 0 else pd.Timestamp(entry_ts).strftime(time_fmt)),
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
            if pending_exit and pos != 0:
                exit_px = o[i] - slip if pos == 1 else o[i] + slip
                add_trade(i, ts[i], exit_px, 'signal_exit')
                pos = 0
                entry_lot_size = 0
                sl_price = 0.0
                target_price = 0.0
                pending_exit = False
            if pending_entry != 0 and pos == 0:
                pos = int(pending_entry)
                entry_price = o[i] + slip if pos == 1 else o[i] - slip
                entry_idx = i
                entry_ts = ts[i]
                entry_lot_size = nifty_lot_size(ts[i])
                if use_sltp:
                    if pos == 1:
                        sl_price = entry_price * (1.0 - sl_pct / 100.0)
                        target_price = entry_price * (1.0 + tp_pct / 100.0)
                    else:
                        sl_price = entry_price * (1.0 + sl_pct / 100.0)
                        target_price = entry_price * (1.0 - tp_pct / 100.0)
                pending_entry = 0

            # immediate exits: SL / TP
            if pos != 0 and use_sltp:
                long = pos == 1
                exit_px = None
                reason = None
                if long:
                    if sl_price and l[i] <= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                    elif target_price and h[i] >= target_price:
                        exit_px = target_price; reason = 'target'
                else:
                    if sl_price and h[i] >= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                    elif target_price and l[i] <= target_price:
                        exit_px = target_price; reason = 'target'
                if exit_px is not None:
                    add_trade(i, close_ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0

            pos_arr[i] = pos
            unreal = pos * (c[i] - entry_price) * qty_lots * entry_lot_size if pos != 0 else 0.0
            equity[i] = capital + realized + unreal

            if i == n - 1:
                break

            # evaluate signals for next bar
            if pos != 0:
                if close_on_opp:
                    if pos == 1:
                        if (short_ok[i] or long_exit_trig[i]):
                            pending_exit = True
                            if short_ok[i]:
                                pending_entry = -1
                    else:
                        if (long_ok[i] or short_exit_trig[i]):
                            pending_exit = True
                            if long_ok[i]:
                                pending_entry = 1
            else:
                if long_ok[i]:
                    pending_entry = 1
                elif short_ok[i]:
                    pending_entry = -1

        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            add_trade(n - 1, ts[-1], exit_px, 'end_of_data')
            pos = 0
            entry_lot_size = 0
            equity[-1] = capital + realized

        # stats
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

        amts = np.array([t['pnl_amount'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        pts = np.array([t['pnl_points'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        n_trades = len(trades)
        wins = amts[amts > 0]
        losses = amts[amts < 0]
        gross_profit = float(wins.sum()) if len(wins) else 0.0
        gross_loss = float(losses.sum()) if len(losses) else 0.0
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

        # chart
        chart_start = max(0, n - 12000)
        cidx = np.arange(chart_start, n)
        wall = ts.astype('datetime64[s]').astype('int64')
        def pt(i):
            return int(wall[i])
        bars = [[pt(int(i)), round(float(o[i]), 2), round(float(h[i]), 2), round(float(l[i]), 2), round(float(c[i]), 2)] for i in cidx]
        ema1_pts = [[pt(int(i)), round(float(ema1000_s[i]), 2)] for i in cidx if np.isfinite(ema1000_s[i])]
        ema2_pts = [[pt(int(i)), round(float(ema20_s[i]), 2)] for i in cidx if np.isfinite(ema20_s[i])]
        blue_up = [[pt(int(i)), (round(float(blue_line_s[i]), 2) if (np.isfinite(blue_line_s[i]) and c[i] > blue_line_s[i]) else None)] for i in cidx]
        blue_down = [[pt(int(i)), (round(float(blue_line_s[i]), 2) if (np.isfinite(blue_line_s[i]) and c[i] < blue_line_s[i]) else None)] for i in cidx]
        red_up = [[pt(int(i)), (round(float(red_line_s[i]), 2) if (np.isfinite(red_line_s[i]) and c[i] > red_line_s[i]) else None)] for i in cidx]
        red_down = [[pt(int(i)), (round(float(red_line_s[i]), 2) if (np.isfinite(red_line_s[i]) and c[i] < red_line_s[i]) else None)] for i in cidx]
        rsi_pts = [[pt(int(i)), round(float(rsi_s[i]), 2)] for i in cidx if np.isfinite(rsi_s[i])]
        chart = {
            'bars': bars,
            'ema1': ema1_pts, 'ema2': ema2_pts, 'ema3': [],
            'st_fast_up': blue_up, 'st_fast_down': blue_down,
            'st_slow_up': red_up, 'st_slow_down': red_down,
            'rsi_day': rsi_pts, 'rsi_15': [],
            'chart_start_time': int(wall[chart_start]),
            'chart_bars': int(len(cidx)),
            'total_bars': int(n),
            'truncated': bool(chart_start > 0),
        }
        markers = []
        for t in trades:
            ei = t['entry_idx']; xi = t['exit_idx']
            if ei >= chart_start:
                markers.append({'time': pt(ei), 'position': 'belowBar' if t['side'] == 'long' else 'aboveBar',
                                'color': '#26a69a' if t['side'] == 'long' else '#ef5350',
                                'shape': 'arrowUp' if t['side'] == 'long' else 'arrowDown',
                                'text': 'L' if t['side'] == 'long' else 'S'})
            if xi >= chart_start:
                markers.append({'time': pt(xi), 'position': 'aboveBar' if t['side'] == 'long' else 'belowBar',
                                'color': '#8b949e', 'shape': 'circle', 'text': 'X'})
        markers.sort(key=lambda m: (m['time'], 0 if m['text'] in ('L', 'S') else 1))
        chart['markers'] = markers

        if n > 2500:
            eq_idx = np.unique(np.linspace(0, n - 1, 2500).round().astype(int))
        else:
            eq_idx = np.arange(n)
        equity_curve = [[pt(int(i)), round(float(equity[i]), 2)] for i in eq_idx]

        public_trades = []
        for t in trades:
            public_trades.append({
                'side': t['side'], 'entry_time': t['entry_time'], 'entry_price': t['entry_price'],
                'exit_time': t['exit_time'], 'exit_price': t['exit_price'],
                'pnl_points': t['pnl_points'], 'pnl_amount': t['pnl_amount'],
                'lot_size': t['lot_size'], 'bars_held': t['bars_held'], 'exit_reason': t['exit_reason'],
                'entry_idx': t.get('entry_idx'), 'exit_idx': t.get('exit_idx'),
            })

        meta = {
            'timeframe': tf, 'from': p['start'], 'to': p['end'],
            'bars_tested': int(n), 'chart_bars': int(len(cidx)), 'chart_truncated': bool(chart_start > 0),
            'first_bar': pd.Timestamp(ts[0]).strftime(time_fmt),
            'last_bar': pd.Timestamp(ts[-1]).strftime(time_fmt),
            'params': {k: p[k] for k in DEFAULTS},
        }
        return {'meta': meta, 'stats': stats, 'chart': chart, 'equity': equity_curve, 'trades': public_trades}

    def _norm_mtf_tf(self, s) -> str:
        s = str(s).strip().lower()
        if s in ('1d', 'daily', 'd', 'day'):
            return '1D'
        if s.endswith('h'):
            try:
                return str(int(s[:-1]) * 60) + 'm'
            except ValueError:
                pass
        if s.endswith('m'):
            try:
                int(s[:-1])
                return s
            except ValueError:
                pass
        if s in ('4h', '4hr', '240m', '240'):
            return '240m'
        return str(s)

    def _run_levels(self, p: dict) -> dict:
        tf = p['timeframe']
        is_cpr = p['strategy'] == 'cpr'
        start_c = pd.Timestamp(p['start']).strftime('%Y%m%d')
        end_c = pd.Timestamp(p['end']).strftime('%Y%m%d')
        full = self.get_bars(tf).sort_values('timestamp').reset_index(drop=True)

        slots = []
        for i in range(1, 6):
            if is_cpr:
                slots.append({
                    'use': bool(p.get(f'cpr_use{i}', False)),
                    'src': self._norm_mtf_tf(p.get(f'cpr_tf{i}', '1D')),
                    'width': float(p.get(f'cpr_width{i}', 0.0)),
                })
            else:
                slots.append({
                    'use': bool(p.get(f'pivot_use{i}', False)),
                    'src': self._norm_mtf_tf(p.get(f'pivot_tf{i}', '1D')),
                    'rule': str(p.get(f'pivot_rule{i}', 'p')).lower(),
                })

        nfull = len(full)
        c_full = full['close'].to_numpy(dtype='float64')
        long_ok_full = np.ones(nfull, dtype=bool)
        short_ok_full = np.ones(nfull, dtype=bool)
        any_slot = False
        for slot in slots:
            if not slot['use']:
                continue
            any_slot = True
            m = self.map_levels(full, slot['src'], 'cpr' if is_cpr else 'pivot')
            if is_cpr:
                max_w = slot['width']
                w_ok = np.ones(nfull, dtype=bool) if max_w <= 0 else (
                    np.isfinite(m['width']) & (m['width'] <= max_w + 1e-9))
                long_ok_full &= w_ok & np.isfinite(m['top']) & (c_full > m['top'])
                short_ok_full &= w_ok & np.isfinite(m['bot']) & (c_full < m['bot'])
            else:
                rule = slot['rule']
                lv_l = m['r1'] if rule == 'r1' else (m['r2'] if rule == 'r2' else m['p'])
                lv_s = m['s1'] if rule == 'r1' else (m['s2'] if rule == 'r2' else m['p'])
                long_ok_full &= np.isfinite(lv_l) & (c_full > lv_l)
                short_ok_full &= np.isfinite(lv_s) & (c_full < lv_s)
        if not any_slot:
            long_ok_full[:] = False
            short_ok_full[:] = False

        dates_all = full['date'].to_numpy()
        ts_all = full['timestamp'].to_numpy()
        close_ts_all = full['close_time'].to_numpy()
        o_all = full['open'].to_numpy(dtype='float64')
        h_all = full['high'].to_numpy(dtype='float64')
        l_all = full['low'].to_numpy(dtype='float64')
        c_all = full['close'].to_numpy(dtype='float64')
        idx = np.flatnonzero((dates_all >= start_c) & (dates_all <= end_c))
        if len(idx) == 0:
            raise ValueError('No bars in the selected date range.')
        ts = ts_all[idx]
        close_ts = close_ts_all[idx]
        o, h, l, c = o_all[idx], h_all[idx], l_all[idx], c_all[idx]
        long_ok = long_ok_full[idx].copy()
        short_ok = short_ok_full[idx].copy()
        if p['direction'] not in ('both', 'long'):
            long_ok[:] = False
        if p['direction'] not in ('both', 'short'):
            short_ok[:] = False

        n = len(idx)
        capital = float(p['capital'])
        qty_lots = float(p['qty'])
        slip = float(p['slippage'])
        use_sl = bool(p.get('use_sl', False))
        use_target = bool(p.get('use_target', False))
        sl_points = float(p.get('sl_points', 50.0))
        target_points = float(p.get('target_points', 100.0))
        time_fmt = '%Y-%m-%d' if tf == '1D' else '%Y-%m-%d %H:%M'
        equity = np.empty(n, dtype='float64')
        pos_arr = np.zeros(n, dtype=np.int8)
        trades = []
        pos = 0
        entry_price = 0.0
        entry_idx = -1
        entry_ts = None
        entry_lot_size = 0
        sl_price = 0.0
        target_price = 0.0
        pending_entry = 0
        pending_exit = False
        realized = 0.0

        def add_trade(exit_idx, exit_ts, exit_price, reason):
            nonlocal realized
            lot_size = entry_lot_size or nifty_lot_size(entry_ts)
            pnl_pts = (exit_price - entry_price) * pos
            pnl_amt = pnl_pts * qty_lots * lot_size
            realized += pnl_amt
            trades.append({
                'side': 'long' if pos == 1 else 'short',
                'signal_time': (pd.Timestamp(ts[entry_idx - 1]).strftime(time_fmt) if entry_idx > 0 else pd.Timestamp(entry_ts).strftime(time_fmt)),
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
            if pending_exit and pos != 0:
                exit_px = o[i] - slip if pos == 1 else o[i] + slip
                add_trade(i, ts[i], exit_px, 'signal_exit')
                pos = 0
                entry_lot_size = 0
                sl_price = 0.0
                target_price = 0.0
                pending_exit = False
            if pending_entry != 0 and pos == 0:
                pos = int(pending_entry)
                entry_price = o[i] + slip if pos == 1 else o[i] - slip
                entry_idx = i
                entry_ts = ts[i]
                entry_lot_size = nifty_lot_size(ts[i])
                if use_sl:
                    sl_price = (entry_price - sl_points) if pos == 1 else (entry_price + sl_points)
                if use_target:
                    target_price = (entry_price + target_points) if pos == 1 else (entry_price - target_points)
                pending_entry = 0

            if pos != 0:
                long = pos == 1
                exit_px = None
                reason = None
                if use_sl and sl_price:
                    if long and l[i] <= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                    elif (not long) and h[i] >= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                if exit_px is None and use_target and target_price:
                    if long and h[i] >= target_price:
                        exit_px = target_price; reason = 'target'
                    elif (not long) and l[i] <= target_price:
                        exit_px = target_price; reason = 'target'
                if exit_px is not None:
                    add_trade(i, close_ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0

            pos_arr[i] = pos
            unreal = pos * (c[i] - entry_price) * qty_lots * entry_lot_size if pos != 0 else 0.0
            equity[i] = capital + realized + unreal
            if i == n - 1:
                break

            if pos != 0:
                if pos == 1:
                    if short_ok[i]:
                        pending_exit = True
                        pending_entry = -1
                    elif not bool(long_ok[i]):
                        pending_exit = True
                else:
                    if long_ok[i]:
                        pending_exit = True
                        pending_entry = 1
                    elif not bool(short_ok[i]):
                        pending_exit = True
            else:
                if bool(long_ok[i]):
                    pending_entry = 1
                elif bool(short_ok[i]):
                    pending_entry = -1

        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            add_trade(n - 1, ts[-1], exit_px, 'end_of_data')
            pos = 0
            entry_lot_size = 0
            equity[-1] = capital + realized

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

        amts = np.array([t['pnl_amount'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        pts = np.array([t['pnl_points'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        n_trades = len(trades)
        wins = amts[amts > 0]
        losses = amts[amts < 0]
        gross_profit = float(wins.sum()) if len(wins) else 0.0
        gross_loss = float(losses.sum()) if len(losses) else 0.0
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

        chart_start = max(0, n - MAX_CHART_BARS)
        wall = (ts.astype('datetime64[s]').astype('int64'))
        cidx = np.arange(chart_start, n)
        cutoff_time = int(wall[chart_start])

        def pt(i):
            return int(wall[i])

        chart = {
            'bars': [[pt(int(i)), round(float(o[i]), 2), round(float(h[i]), 2), round(float(l[i]), 2), round(float(c[i]), 2)]
                     for i in cidx],
            'ema1': [], 'ema2': [], 'ema3': [],
            'st_fast_up': [], 'st_fast_down': [],
            'st_slow_up': [], 'st_slow_down': [],
            'rsi_day': [], 'rsi_15': [],
            'chart_start_time': cutoff_time,
            'chart_bars': int(len(cidx)),
            'total_bars': int(n),
            'truncated': bool(chart_start > 0),
        }
        markers = []
        for t in trades:
            ei, xi = t['entry_idx'], t['exit_idx']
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

        if n > MAX_EQUITY_POINTS:
            eq_idx = np.unique(np.linspace(0, n - 1, MAX_EQUITY_POINTS).round().astype(int))
        else:
            eq_idx = np.arange(n)
        equity_curve = [[pt(int(i)), round(float(equity[i]), 2)] for i in eq_idx]
        public_trades = []
        for t in trades:
            public_trades.append({
                'side': t['side'], 'signal_time': t.get('signal_time'),
                'entry_time': t['entry_time'], 'entry_price': t['entry_price'],
                'exit_time': t['exit_time'], 'exit_price': t['exit_price'],
                'pnl_points': t['pnl_points'], 'pnl_amount': t['pnl_amount'],
                'max_fav_points': t.get('max_fav_points'), 'max_adv_points': t.get('max_adv_points'),
                'lot_size': t['lot_size'], 'bars_held': t['bars_held'], 'exit_reason': t['exit_reason'],
            })
        meta = {
            'timeframe': tf, 'from': p['start'], 'to': p['end'],
            'bars_tested': int(n), 'chart_bars': int(len(cidx)), 'chart_truncated': bool(chart_start > 0),
            'first_bar': pd.Timestamp(ts[0]).strftime(time_fmt),
            'last_bar': pd.Timestamp(ts[-1]).strftime(time_fmt),
            'params': {k: p[k] for k in DEFAULTS},
        }
        return {'meta': meta, 'stats': stats, 'chart': chart, 'equity': equity_curve, 'trades': public_trades}

    def _run_mtf_rsi(self, p: dict) -> dict:
        tf = p['timeframe']
        start_c = pd.Timestamp(p['start']).strftime('%Y%m%d')
        end_c = pd.Timestamp(p['end']).strftime('%Y%m%d')

        full = self.get_bars(tf).sort_values('timestamp').reset_index(drop=True)

        # Build slots
        slots = []
        for i in range(1, 6):
            use = bool(p.get(f'mtf_rsi_use{i}', True))
            src = self._norm_mtf_tf(p.get(f'mtf_rsi_tf{i}', '1D'))
            period = int(p.get(f'mtf_rsi_period{i}', 14))
            long_thr = float(p.get(f'mtf_rsi_long{i}', 50.0))
            short_thr = float(p.get(f'mtf_rsi_short{i}', 50.0))
            slots.append({'idx': i, 'use': use, 'src': src, 'period': period,
                          'long': long_thr, 'short': short_thr})

        # Map RSI for each enabled slot to the trade bars
        slot_rsi_arrays = []  # aligned with full
        for slot in slots:
            if slot['use']:
                rsi_arr = self.map_rsi(full, slot['src'], slot['period'])
                slot_rsi_arrays.append((slot, rsi_arr))
            else:
                slot_rsi_arrays.append((slot, None))

        # long_ok / short_ok on full history
        nfull = len(full)
        long_ok_full = np.ones(nfull, dtype=bool)
        short_ok_full = np.ones(nfull, dtype=bool)
        for slot, rsi_arr in slot_rsi_arrays:
            if not slot['use']:
                continue
            r = rsi_arr
            long_ok_full &= np.isfinite(r) & (r > slot['long'])
            short_ok_full &= np.isfinite(r) & (r < slot['short'])

        # map to selected range
        dates_all = full['date'].to_numpy()
        ts_all = full['timestamp'].to_numpy()
        close_ts_all = full['close_time'].to_numpy()
        o_all = full['open'].to_numpy(dtype='float64')
        h_all = full['high'].to_numpy(dtype='float64')
        l_all = full['low'].to_numpy(dtype='float64')
        c_all = full['close'].to_numpy(dtype='float64')

        mask = ((dates_all >= start_c) & (dates_all <= end_c))
        idx = np.flatnonzero(mask)
        if len(idx) == 0:
            raise ValueError('No bars in the selected date range.')

        ts = ts_all[idx]
        close_ts = close_ts_all[idx]
        o = o_all[idx]
        h = h_all[idx]
        l = l_all[idx]
        c = c_all[idx]
        dates = dates_all[idx]
        long_ok = long_ok_full[idx]
        short_ok = short_ok_full[idx]

        # direction filter
        direction = p['direction']
        allow_long = direction in ('both', 'long')
        allow_short = direction in ('both', 'short')
        if not allow_long:
            long_ok = np.zeros(len(idx), dtype=bool)
        if not allow_short:
            short_ok = np.zeros(len(idx), dtype=bool)

        # RSI arrays for chart (first and last enabled slots)
        enabled_slots = [(s, a) for (s, a) in slot_rsi_arrays if s['use']]
        rsi_chart_a = enabled_slots[0][1][idx] if enabled_slots else np.full(len(idx), np.nan)
        rsi_chart_b = enabled_slots[-1][1][idx] if len(enabled_slots) > 1 else (enabled_slots[0][1][idx] if enabled_slots else np.full(len(idx), np.nan))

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
                'signal_time': (pd.Timestamp(ts[entry_idx - 1]).strftime(time_fmt) if entry_idx > 0 else pd.Timestamp(entry_ts).strftime(time_fmt)),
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

        use_sl = bool(p.get('use_sl', False))
        use_target = bool(p.get('use_target', False))
        sl_points = float(p.get('sl_points', 50.0))
        target_points = float(p.get('target_points', 100.0))

        for i in range(n):
            if pending_exit and pos != 0:
                exit_px = o[i] - slip if pos == 1 else o[i] + slip
                add_trade(i, ts[i], exit_px, 'signal_exit')
                pos = 0
                entry_lot_size = 0
                sl_price = 0.0
                target_price = 0.0
                pending_exit = False
            if pending_entry != 0 and pos == 0:
                pos = int(pending_entry)
                entry_price = o[i] + slip if pos == 1 else o[i] - slip
                entry_idx = i
                entry_ts = ts[i]
                entry_lot_size = nifty_lot_size(ts[i])
                if use_sl:
                    sl_price = (entry_price - sl_points) if pos == 1 else (entry_price + sl_points)
                if use_target:
                    target_price = (entry_price + target_points) if pos == 1 else (entry_price - target_points)
                pending_entry = 0

            # immediate exits
            if pos != 0:
                long = pos == 1
                exit_px = None
                reason = None
                if use_sl and sl_price:
                    if long and l[i] <= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                    elif (not long) and h[i] >= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                if exit_px is None and use_target and target_price:
                    if long and h[i] >= target_price:
                        exit_px = target_price; reason = 'target'
                    elif (not long) and l[i] <= target_price:
                        exit_px = target_price; reason = 'target'
                if exit_px is not None:
                    add_trade(i, close_ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0

            pos_arr[i] = pos
            unreal = pos * (c[i] - entry_price) * qty_lots * entry_lot_size if pos != 0 else 0.0
            equity[i] = capital + realized + unreal

            if i == n - 1:
                break

            # evaluate signals at close for next bar
            if pos != 0:
                if pos == 1:
                    if short_ok[i]:
                        pending_exit = True
                        pending_entry = -1
                    elif not bool(long_ok[i]):
                        pending_exit = True
                else:
                    if long_ok[i]:
                        pending_exit = True
                        pending_entry = 1
                    elif not bool(short_ok[i]):
                        pending_exit = True
            else:
                if bool(long_ok[i]):
                    pending_entry = 1
                elif bool(short_ok[i]):
                    pending_entry = -1

        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            add_trade(n - 1, ts[-1], exit_px, 'end_of_data')
            pos = 0
            entry_lot_size = 0
            equity[-1] = capital + realized

        # stats (reuse standard)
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

        amts = np.array([t['pnl_amount'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        pts = np.array([t['pnl_points'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        n_trades = len(trades)
        wins = amts[amts > 0]
        losses = amts[amts < 0]
        gross_profit = float(wins.sum()) if len(wins) else 0.0
        gross_loss = float(losses.sum()) if len(losses) else 0.0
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

        # chart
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
            'ema1': [], 'ema2': [], 'ema3': [],
            'st_fast_up': [], 'st_fast_down': [],
            'st_slow_up': [], 'st_slow_down': [],
            'rsi_day': [[pt(int(i)), round(float(rsi_chart_a[i]), 2)] for i in cidx if np.isfinite(rsi_chart_a[i])],
            'rsi_15': [[pt(int(i)), round(float(rsi_chart_b[i]), 2)] for i in cidx if np.isfinite(rsi_chart_b[i])],
            'chart_start_time': cutoff_time,
            'chart_bars': int(len(cidx)),
            'total_bars': int(n),
            'truncated': bool(chart_start > 0),
        }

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

        if n > MAX_EQUITY_POINTS:
            eq_idx = np.unique(np.linspace(0, n - 1, MAX_EQUITY_POINTS).round().astype(int))
        else:
            eq_idx = np.arange(n)
        equity_curve = [[pt(int(i)), round(float(equity[i]), 2)] for i in eq_idx]

        public_trades = []
        for t in trades:
            public_trades.append({
                'side': t['side'],
                'signal_time': t.get('signal_time'),
                'entry_time': t['entry_time'],
                'entry_price': t['entry_price'],
                'exit_time': t['exit_time'],
                'exit_price': t['exit_price'],
                'pnl_points': t['pnl_points'],
                'pnl_amount': t['pnl_amount'],
                'max_fav_points': t.get('max_fav_points'),
                'max_adv_points': t.get('max_adv_points'),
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

    def _run_pob(self, p: dict) -> dict:
        tf = p['timeframe']
        start_c = pd.Timestamp(p['start']).strftime('%Y%m%d')
        end_c = pd.Timestamp(p['end']).strftime('%Y%m%d')
        full = self.get_bars(tf).sort_values('timestamp').reset_index(drop=True)

        buy_level = float(p.get('pob_buy_level', 0.0) or 0.0)
        sell_level = float(p.get('pob_sell_level', 0.0) or 0.0)
        target_long = float(p.get('pob_target_long', 0.0) or 0.0)
        target_short = float(p.get('pob_target_short', 0.0) or 0.0)
        stop_points = float(p.get('pob_stop_points', p.get('sl_points', 50.0)) or 0.0)

        nfull = len(full)
        c_full = full['close'].to_numpy(dtype='float64')
        long_ok_full = np.ones(nfull, dtype=bool) if buy_level == 0 else (c_full > buy_level)
        short_ok_full = np.ones(nfull, dtype=bool) if sell_level == 0 else (c_full < sell_level)
        if buy_level == 0:
            long_ok_full[:] = False
        if sell_level == 0:
            short_ok_full[:] = False

        dates_all = full['date'].to_numpy()
        ts_all = full['timestamp'].to_numpy()
        close_ts_all = full['close_time'].to_numpy()
        o_all = full['open'].to_numpy(dtype='float64')
        h_all = full['high'].to_numpy(dtype='float64')
        l_all = full['low'].to_numpy(dtype='float64')
        c_all = full['close'].to_numpy(dtype='float64')
        idx = np.flatnonzero((dates_all >= start_c) & (dates_all <= end_c))
        if len(idx) == 0:
            raise ValueError('No bars in the selected date range.')
        ts = ts_all[idx]
        close_ts = close_ts_all[idx]
        o, h, l, c = o_all[idx], h_all[idx], l_all[idx], c_all[idx]
        long_ok = long_ok_full[idx].copy()
        short_ok = short_ok_full[idx].copy()
        if p['direction'] not in ('both', 'long'):
            long_ok[:] = False
        if p['direction'] not in ('both', 'short'):
            short_ok[:] = False

        n = len(idx)
        capital = float(p['capital'])
        qty_lots = float(p['qty'])
        slip = float(p['slippage'])
        time_fmt = '%Y-%m-%d' if tf == '1D' else '%Y-%m-%d %H:%M'
        equity = np.empty(n, dtype='float64')
        pos_arr = np.zeros(n, dtype=np.int8)
        trades = []
        pos = 0
        entry_price = 0.0
        entry_idx = -1
        entry_ts = None
        entry_lot_size = 0
        sl_price = 0.0
        target_price = 0.0
        pending_entry = 0
        pending_exit = False
        realized = 0.0

        def add_trade(exit_idx, exit_ts, exit_price, reason):
            nonlocal realized
            lot_size = entry_lot_size or nifty_lot_size(entry_ts)
            pnl_pts = (exit_price - entry_price) * pos
            pnl_amt = pnl_pts * qty_lots * lot_size
            realized += pnl_amt
            trades.append({
                'side': 'long' if pos == 1 else 'short',
                'signal_time': (pd.Timestamp(ts[entry_idx - 1]).strftime(time_fmt) if entry_idx > 0 else pd.Timestamp(entry_ts).strftime(time_fmt)),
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
            if pending_exit and pos != 0:
                exit_px = o[i] - slip if pos == 1 else o[i] + slip
                add_trade(i, ts[i], exit_px, 'signal_exit')
                pos = 0
                entry_lot_size = 0
                sl_price = 0.0
                target_price = 0.0
                pending_exit = False
            if pending_entry != 0 and pos == 0:
                pos = int(pending_entry)
                entry_price = o[i] + slip if pos == 1 else o[i] - slip
                entry_idx = i
                entry_ts = ts[i]
                entry_lot_size = nifty_lot_size(ts[i])
                if stop_points > 0:
                    sl_price = (entry_price - stop_points) if pos == 1 else (entry_price + stop_points)
                else:
                    sl_price = 0.0
                if pos == 1 and target_long > 0:
                    target_price = target_long
                elif pos == -1 and target_short > 0:
                    target_price = target_short
                else:
                    target_price = 0.0
                pending_entry = 0

            if pos != 0:
                long = pos == 1
                exit_px = None
                reason = None
                if stop_points > 0 and sl_price:
                    if long and l[i] <= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                    elif (not long) and h[i] >= sl_price:
                        exit_px = sl_price; reason = 'stop_loss'
                if exit_px is None and target_price:
                    if long and h[i] >= target_price:
                        exit_px = target_price; reason = 'target'
                    elif (not long) and l[i] <= target_price:
                        exit_px = target_price; reason = 'target'
                if exit_px is not None:
                    add_trade(i, close_ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0

            pos_arr[i] = pos
            unreal = pos * (c[i] - entry_price) * qty_lots * entry_lot_size if pos != 0 else 0.0
            equity[i] = capital + realized + unreal
            if i == n - 1:
                break

            if pos != 0:
                if pos == 1:
                    if short_ok[i]:
                        pending_exit = True
                        pending_entry = -1
                    elif not bool(long_ok[i]):
                        pending_exit = True
                else:
                    if long_ok[i]:
                        pending_exit = True
                        pending_entry = 1
                    elif not bool(short_ok[i]):
                        pending_exit = True
            else:
                if bool(long_ok[i]):
                    pending_entry = 1
                elif bool(short_ok[i]):
                    pending_entry = -1

        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            add_trade(n - 1, ts[-1], exit_px, 'end_of_data')
            pos = 0
            entry_lot_size = 0
            equity[-1] = capital + realized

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

        amts = np.array([t['pnl_amount'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        pts = np.array([t['pnl_points'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        n_trades = len(trades)
        wins = amts[amts > 0]
        losses = amts[amts < 0]
        gross_profit = float(wins.sum()) if len(wins) else 0.0
        gross_loss = float(losses.sum()) if len(losses) else 0.0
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

        chart_start = max(0, n - MAX_CHART_BARS)
        wall = (ts.astype('datetime64[s]').astype('int64'))
        cidx = np.arange(chart_start, n)
        cutoff_time = int(wall[chart_start])

        def pt(i):
            return int(wall[i])

        chart = {
            'bars': [[pt(int(i)), round(float(o[i]), 2), round(float(h[i]), 2), round(float(l[i]), 2), round(float(c[i]), 2)]
                     for i in cidx],
            'ema1': [], 'ema2': [], 'ema3': [],
            'st_fast_up': [], 'st_fast_down': [],
            'st_slow_up': [], 'st_slow_down': [],
            'rsi_day': [], 'rsi_15': [],
            'chart_start_time': cutoff_time,
            'chart_bars': int(len(cidx)),
            'total_bars': int(n),
            'truncated': bool(chart_start > 0),
        }
        markers = []
        for t in trades:
            ei, xi = t['entry_idx'], t['exit_idx']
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

        if n > MAX_EQUITY_POINTS:
            eq_idx = np.unique(np.linspace(0, n - 1, MAX_EQUITY_POINTS).round().astype(int))
        else:
            eq_idx = np.arange(n)
        equity_curve = [[pt(int(i)), round(float(equity[i]), 2)] for i in eq_idx]

        public_trades = []
        for t in trades:
            public_trades.append({
                'side': t['side'],
                'signal_time': t.get('signal_time'),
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
            'params': {k: p[k] for k in DEFAULTS} if False else {},
        }
        return {
            'meta': meta,
            'stats': stats,
            'chart': chart,
            'equity': equity_curve,
            'trades': public_trades,
        }

    def _run_mtf_rsi_breakout(self, p: dict) -> dict:
        tf = p['timeframe']
        start_c = pd.Timestamp(p['start']).strftime('%Y%m%d')
        end_c = pd.Timestamp(p['end']).strftime('%Y%m%d')
        full = self.get_bars(tf).sort_values('timestamp').reset_index(drop=True)

        slots = []
        for i in range(1, 7):
            slots.append({
                'use': bool(p.get(f'mtfb_use{i}', True)),
                'src': self._norm_mtf_tf(p.get(f'mtfb_tf{i}', '1D')),
                'period': int(p.get(f'mtfb_period{i}', 14)),
            })
        slot_rsi = []
        for slot in slots:
            if slot['use']:
                cur, prev = self.map_rsi_prev(full, slot['src'], slot['period'])
                slot_rsi.append({'slot': slot, 'cur': cur, 'prev': prev})
            else:
                slot_rsi.append({'slot': slot, 'cur': None, 'prev': None})

        daily = slot_rsi[0]
        lowers = [x for x in slot_rsi[1:] if x['slot']['use']]
        trigger_idx = next((k for k, x in enumerate(lowers) if x['slot']['src'] == tf), 0)
        nfull = len(full)
        cond_long_full = np.zeros(nfull, dtype=bool)
        cond_short_full = np.zeros(nfull, dtype=bool)
        d_long = float(p.get('mtfb_daily_long', 60.0))
        d_short = float(p.get('mtfb_daily_short', 40.0))
        prev_up = float(p.get('mtfb_prev_up', 55.0))
        cross_up = float(p.get('mtfb_cross_up', 65.0))
        prev_down = float(p.get('mtfb_prev_down', 45.0))
        cross_down = float(p.get('mtfb_cross_down', 35.0))
        daily_slope = bool(p.get('mtfb_daily_slope', True))
        entry_cap = float(p.get('mtfb_entry_cap', 80.0))
        for i in range(nfull):
            l_ok = True
            s_ok = True
            if daily['slot']['use']:
                d = daily['cur'][i]
                dpv = daily['prev'][i]
                l_ok = bool(np.isfinite(d) and d > d_long)
                s_ok = bool(np.isfinite(d) and d < d_short)
                if daily_slope:
                    if l_ok:
                        l_ok = bool(np.isfinite(dpv) and d > dpv)
                    if s_ok:
                        s_ok = bool(np.isfinite(dpv) and d < dpv)
            for k, x in enumerate(lowers):
                cv = x['cur'][i]
                pv = x['prev'][i]
                finite = bool(np.isfinite(cv) and np.isfinite(pv))
                is_trigger = (k == trigger_idx)
                if l_ok:
                    if is_trigger:
                        if not (finite and pv < prev_up and cv > cross_up):
                            l_ok = False
                        if l_ok and entry_cap < 100.0 and not (cv <= entry_cap):
                            l_ok = False
                    elif not (np.isfinite(cv) and cv > cross_up):
                        l_ok = False
                if s_ok:
                    if is_trigger:
                        if not (finite and pv > prev_down and cv < cross_down):
                            s_ok = False
                        if s_ok and entry_cap < 100.0 and not (cv >= (100.0 - entry_cap)):
                            s_ok = False
                    elif not (np.isfinite(cv) and cv < cross_down):
                        s_ok = False
                if not l_ok and not s_ok:
                    break
            cond_long_full[i] = l_ok
            cond_short_full[i] = s_ok

        dates_all = full['date'].to_numpy()
        ts_all = full['timestamp'].to_numpy()
        close_ts_all = full['close_time'].to_numpy()
        o_all = full['open'].to_numpy(dtype='float64')
        h_all = full['high'].to_numpy(dtype='float64')
        l_all = full['low'].to_numpy(dtype='float64')
        c_all = full['close'].to_numpy(dtype='float64')
        mask = (dates_all >= start_c) & (dates_all <= end_c)
        idx = np.flatnonzero(mask)
        if len(idx) == 0:
            raise ValueError('No bars in the selected date range.')
        n = len(idx)
        ts = ts_all[idx]
        close_ts = close_ts_all[idx]
        o = o_all[idx]
        h = h_all[idx]
        l = l_all[idx]
        c = c_all[idx]
        time_fmt = '%Y-%m-%d' if tf == '1D' else '%Y-%m-%d %H:%M'

        direction = p.get('direction', 'both')
        allow_long = direction in ('both', 'long')
        allow_short = direction in ('both', 'short')

        enabled_slots = [x for x in slot_rsi if x['slot']['use']]
        if enabled_slots:
            rsi_chart_a = enabled_slots[0]['cur'][idx]
            rsi_chart_b = enabled_slots[-1]['cur'][idx] if len(enabled_slots) > 1 else enabled_slots[0]['cur'][idx]
        else:
            rsi_chart_a = np.full(n, np.nan)
            rsi_chart_b = np.full(n, np.nan)

        capital = float(p['capital'])
        qty_lots = float(p['qty'])
        slip = float(p['slippage'])
        use_sl = bool(p.get('use_sl', False))
        sl_points = float(p.get('sl_points', 50.0))
        use_target = bool(p.get('use_target', False))
        target_points = float(p.get('target_points', 100.0))
        buffer = float(p.get('mtfb_sl_buffer', 5.0))
        exit_rsi = float(p.get('mtfb_exit_rsi', 0.0))

        equity = np.empty(n, dtype='float64')
        trades = []
        pos = 0
        entry_price = 0.0
        entry_idx = -1
        entry_ts = None
        entry_lot_size = 0
        sl_price = 0.0
        target_price = 0.0
        max_fav = 0.0
        max_adv = 0.0
        signal_ts = None
        pending = None
        realized = 0.0
        in_market = 0

        def add_trade(exit_idx, exit_ts, exit_price, reason):
            nonlocal realized
            lot_size = entry_lot_size or nifty_lot_size(entry_ts)
            pnl_pts = (exit_price - entry_price) * pos
            pnl_amt = pnl_pts * qty_lots * lot_size
            realized += pnl_amt
            trades.append({
                'side': 'long' if pos == 1 else 'short',
                'signal_time': pd.Timestamp(signal_ts).strftime(time_fmt),
                'signal_time': (pd.Timestamp(ts[entry_idx - 1]).strftime(time_fmt) if entry_idx > 0 else pd.Timestamp(entry_ts).strftime(time_fmt)),
                'entry_time': pd.Timestamp(entry_ts).strftime(time_fmt),
                'entry_price': round(float(entry_price), 2),
                'exit_time': pd.Timestamp(exit_ts).strftime(time_fmt),
                'exit_price': round(float(exit_price), 2),
                'pnl_points': round(float(pnl_pts), 2),
                'pnl_amount': round(float(pnl_amt), 2),
                'max_fav_points': round(float(max_fav), 2),
                'max_adv_points': round(float(max_adv), 2),
                'lot_size': int(lot_size),
                'bars_held': int(exit_idx - entry_idx),
                'exit_reason': reason,
                'entry_idx': int(entry_idx),
                'exit_idx': int(exit_idx),
            })

        for i in range(n):
            if pending is not None and pos == 0:
                side = pending['side']
                fill_px = None
                if side == 1 and h[i] > pending['level']:
                    fill_px = (o[i] if o[i] > pending['level'] else pending['level']) + slip
                elif side == -1 and l[i] < pending['level']:
                    fill_px = (o[i] if o[i] < pending['level'] else pending['level']) - slip
                if fill_px is not None:
                    pos = side
                    entry_price = float(fill_px)
                    entry_idx = i
                    entry_ts = ts[i]
                    entry_lot_size = nifty_lot_size(ts[i])
                    if use_sl:
                        sl_price = (entry_price - sl_points) if pos == 1 else (entry_price + sl_points)
                    else:
                        sl_price = float(pending['stop'])
                    target_price = (entry_price + target_points) if pos == 1 else (entry_price - target_points)
                    max_fav = 0.0
                    max_adv = 0.0
                    signal_ts = pending['signal_ts']
                pending = None

            if pos != 0:
                long = pos == 1
                exit_px = None
                reason = None
                # Gap through the stop or target fills at the bar open, not the level.
                if long and l[i] <= sl_price:
                    exit_px = float(o[i]) if o[i] < sl_price else sl_price; reason = 'stop_loss'
                elif (not long) and h[i] >= sl_price:
                    exit_px = float(o[i]) if o[i] > sl_price else sl_price; reason = 'stop_loss'
                if exit_px is None and use_target and target_price:
                    if long and h[i] >= target_price:
                        exit_px = float(o[i]) if o[i] > target_price else target_price; reason = 'target'
                    elif (not long) and l[i] <= target_price:
                        exit_px = float(o[i]) if o[i] < target_price else target_price; reason = 'target'
                if exit_px is None and exit_rsi > 0.0 and lowers:
                    gi = int(idx[i])
                    rv = lowers[trigger_idx]['cur'][gi]
                    if np.isfinite(rv):
                        if long and rv < exit_rsi:
                            exit_px = float(c[i]); reason = 'rsi_exit'
                        elif (not long) and rv > (100.0 - exit_rsi):
                            exit_px = float(c[i]); reason = 'rsi_exit'
                if exit_px is not None:
                    # Count excursion only up to the exit price, not the rest of the exit bar.
                    fav_exit = (exit_px - entry_price) if long else (entry_price - exit_px)
                    adv_exit = (entry_price - exit_px) if long else (exit_px - entry_price)
                    if fav_exit > max_fav:
                        max_fav = float(fav_exit)
                    if adv_exit > max_adv:
                        max_adv = float(adv_exit)
                    add_trade(i, close_ts[i], exit_px, reason)
                    pos = 0
                    entry_lot_size = 0
                    sl_price = 0.0
                    target_price = 0.0
                else:
                    fav = (h[i] - entry_price) if long else (entry_price - l[i])
                    adv = (entry_price - l[i]) if long else (h[i] - entry_price)
                    if fav > max_fav:
                        max_fav = float(fav)
                    if adv > max_adv:
                        max_adv = float(adv)

            if pos != 0:
                in_market += 1
            unreal = pos * (c[i] - entry_price) * qty_lots * entry_lot_size if (pos != 0 and entry_lot_size) else 0.0
            equity[i] = capital + realized + unreal

            if i == n - 1:
                break

            if pos == 0 and pending is None:
                gi = int(idx[i])
                is_long = allow_long and bool(cond_long_full[gi]) and (gi == 0 or not bool(cond_long_full[gi - 1]))
                is_short = allow_short and bool(cond_short_full[gi]) and (gi == 0 or not bool(cond_short_full[gi - 1]))
                if is_long:
                    pending = {'side': 1, 'level': float(h[i]), 'stop': float(l[i]) - buffer, 'signal_ts': ts[i], 'signal_low': float(l[i]), 'signal_high': float(h[i])}
                elif is_short:
                    pending = {'side': -1, 'level': float(l[i]), 'stop': float(h[i]) + buffer, 'signal_ts': ts[i], 'signal_low': float(l[i]), 'signal_high': float(h[i])}

        if pos != 0:
            exit_px = c[-1] - slip if pos == 1 else c[-1] + slip
            add_trade(n - 1, ts[-1], exit_px, 'end_of_data')
            pos = 0
            entry_lot_size = 0
            equity[-1] = capital + realized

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
        exposure_pct = float(in_market / n * 100.0) if n else 0.0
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

        chart_start = max(0, n - MAX_CHART_BARS)
        wall = full['timestamp'].to_numpy()[idx].astype('datetime64[s]').astype('int64')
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
            'ema1': [], 'ema2': [], 'ema3': [],
            'st_fast_up': [], 'st_fast_down': [],
            'st_slow_up': [], 'st_slow_down': [],
            'rsi_day': [[pt(int(i)), round(float(rsi_chart_a[i]), 2)] for i in cidx if np.isfinite(rsi_chart_a[i])],
            'rsi_15': [[pt(int(i)), round(float(rsi_chart_b[i]), 2)] for i in cidx if np.isfinite(rsi_chart_b[i])],
            'chart_start_time': cutoff_time,
            'chart_bars': int(len(cidx)),
            'total_bars': int(n),
            'truncated': bool(chart_start > 0),
        }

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

        if n > MAX_EQUITY_POINTS:
            eq_idx = np.unique(np.linspace(0, n - 1, MAX_EQUITY_POINTS).round().astype(int))
        else:
            eq_idx = np.arange(n)
        equity_curve = [[pt(int(i)), round(float(equity[i]), 2)] for i in eq_idx]

        public_trades = []
        for t in trades:
            public_trades.append({
                'side': t['side'],
                'signal_time': t['signal_time'],
                'entry_time': t['entry_time'],
                'entry_price': t['entry_price'],
                'exit_time': t['exit_time'],
                'exit_price': t['exit_price'],
                'pnl_points': t['pnl_points'],
                'pnl_amount': t['pnl_amount'],
                'max_fav_points': t['max_fav_points'],
                'max_adv_points': t['max_adv_points'],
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
            'params': {k: p.get(k, DEFAULTS[k]) for k in DEFAULTS},
        }
        return {
            'meta': meta,
            'stats': stats,
            'chart': chart,
            'equity': equity_curve,
            'trades': public_trades,
        }

    def _finalize_ha(self, p, ts, o, h, l, c, n, tf, trades, equity, pos_arr, ha_c, wma, rsi):
        # stats
        final_equity = float(equity[-1])
        total_pnl = final_equity - float(p['capital'])
        total_return_pct = total_pnl / float(p['capital']) * 100.0 if p['capital'] else 0.0
        days = (pd.Timestamp(ts[-1]) - pd.Timestamp(ts[0])).total_seconds() / 86400.0
        years = days / 365.25
        if years > 0 and final_equity > 0 and p['capital'] > 0:
            cagr_pct = ((final_equity / float(p['capital'])) ** (1.0 / years) - 1.0) * 100.0
        else:
            cagr_pct = 0.0
        peak = np.maximum.accumulate(equity)
        dd = (equity - peak) / peak
        max_dd_pct = float(dd.min() * 100.0) if n else 0.0
        exposure_pct = float(np.mean(pos_arr != 0) * 100.0) if n else 0.0
        buy_hold_pct = float((c[-1] / c[0] - 1.0) * 100.0) if n and c[0] else 0.0

        amts = np.array([t['pnl_amount'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        pts = np.array([t['pnl_points'] for t in trades], dtype='float64') if trades else np.array([], dtype='float64')
        n_trades = len(trades)
        wins = amts[amts > 0]
        losses = amts[amts < 0]
        gross_profit = float(wins.sum()) if len(wins) else 0.0
        gross_loss = float(losses.sum()) if len(losses) else 0.0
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
            'capital': float(p['capital']),
            'bars_tested': int(n),
            'years': round(years, 2),
        }

        time_fmt = '%Y-%m-%d %H:%M'
        wall = ts.astype('datetime64[s]').astype('int64')
        chart_start = max(0, n - 12000)
        cidx = np.arange(chart_start, n)

        def pt(i):
            return int(wall[i])

        chart = {
            'bars': [[pt(int(i)), round(float(o[i]), 2), round(float(h[i]), 2), round(float(l[i]), 2), round(float(c[i]), 2)] for i in cidx],
            'ema1': [], 'ema2': [], 'ema3': [],
            'st_fast_up': [], 'st_fast_down': [], 'st_slow_up': [], 'st_slow_down': [],
            'rsi_day': [[pt(int(i)), round(float(rsi[i]), 2)] for i in cidx if np.isfinite(rsi[i])],
            'rsi_15': [],
            'chart_start_time': int(wall[chart_start]),
            'chart_bars': int(len(cidx)),
            'total_bars': int(n),
            'truncated': bool(chart_start > 0),
        }
        # WMA as ema1 for chart
        chart['ema1'] = [[pt(int(i)), round(float(wma[i]), 2)] for i in cidx if np.isfinite(wma[i])]

        markers = []
        for t in trades:
            ei = t['entry_idx']; xi = t['exit_idx']
            if ei >= chart_start:
                markers.append({'time': pt(ei), 'position': 'belowBar' if t['side'] == 'long' else 'aboveBar',
                                'color': '#26a69a' if t['side'] == 'long' else '#ef5350',
                                'shape': 'arrowUp' if t['side'] == 'long' else 'arrowDown',
                                'text': 'L' if t['side'] == 'long' else 'S'})
            if xi >= chart_start:
                markers.append({'time': pt(xi), 'position': 'aboveBar' if t['side'] == 'long' else 'belowBar',
                                'color': '#8b949e', 'shape': 'circle', 'text': 'X'})
        markers.sort(key=lambda m: (m['time'], 0 if m['text'] in ('L', 'S') else 1))
        chart['markers'] = markers

        # equity downsample
        if n > 2500:
            eq_idx = np.unique(np.linspace(0, n - 1, 2500).round().astype(int))
        else:
            eq_idx = np.arange(n)
        equity_curve = [[pt(int(i)), round(float(equity[i]), 2)] for i in eq_idx]

        public_trades = []
        for t in trades:
            public_trades.append({
                'side': t['side'], 'entry_time': t['entry_time'], 'entry_price': t['entry_price'],
                'exit_time': t['exit_time'], 'exit_price': t['exit_price'],
                'pnl_points': t['pnl_points'], 'pnl_amount': t['pnl_amount'],
                'lot_size': t['lot_size'], 'bars_held': t['bars_held'], 'exit_reason': t['exit_reason'],
            })

        meta = {
            'timeframe': tf, 'from': p['start'], 'to': p['end'],
            'bars_tested': int(n), 'chart_bars': int(len(cidx)), 'chart_truncated': bool(chart_start > 0),
            'first_bar': pd.Timestamp(ts[0]).strftime(time_fmt),
            'last_bar': pd.Timestamp(ts[-1]).strftime(time_fmt),
            'params': {k: p[k] for k in DEFAULTS},
        }
        return {'meta': meta, 'stats': stats, 'chart': chart, 'equity': equity_curve, 'trades': public_trades}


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
    p['indicator_mode'] = str(p.get('indicator_mode', 'mixed')).lower()
    if p['indicator_mode'] not in ('rsi', 'supertrend', 'ema', 'mixed', 'cpr', 'pivot'):
        raise ValueError('Indicator mode must be rsi, supertrend, ema, mixed, cpr or pivot')
    if p['strategy'] in ('cpr', 'pivot'):
        p['indicator_mode'] = p['strategy']
    if p['indicator_mode'] in ('cpr', 'pivot'):
        p['strategy'] = p['indicator_mode']
    if p['strategy'] not in ('supertrend', 'triple_ema', 'heikin_ashi_adx_rsi', 'amberfs', 'mtf_rsi', 'mtf_rsi_breakout', 'cpr', 'pivot', 'pob'):
        raise ValueError('Strategy must be supertrend, triple_ema, heikin_ashi_adx_rsi, amberfs, mtf_rsi, mtf_rsi_breakout, cpr, pivot or pob')
    if p['direction'] not in ('both', 'long', 'short'):
        raise ValueError('Direction must be both, long or short')
    if p['exit_mode'] not in ('fast', 'slow', 'supertrend_trail', 'atr_trail', 'candle_buffer'):
        raise ValueError('Exit rule must be fast, slow, supertrend_trail, atr_trail or candle_buffer')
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
    for k in ('use_st1', 'use_st2', 'use_ema', 'use_ema1', 'use_ema2', 'use_ema3', 'use_rsi_day', 'use_rsi_15'):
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

    def _norm_mtf(s):
        s = str(s).strip().lower()
        if s in ('1d', 'daily', 'd', 'day'):
            return '1D'
        if s.endswith('h'):
            try:
                return str(int(s[:-1]) * 60) + 'm'
            except ValueError:
                pass
        if s.endswith('m'):
            try:
                int(s[:-1])
                return s
            except ValueError:
                pass
        if s in ('4h', '4hr', '240m', '240'):
            return '240m'
        raise ValueError('Unsupported MTF timeframe: ' + str(s))

    for i in range(1, 6):
        key_tf = f'mtf_rsi_tf{i}'
        if key_tf in p:
            p[key_tf] = _norm_mtf(p[key_tf])
        key_p = f'mtf_rsi_period{i}'
        if key_p in p:
            p[key_p] = as_int(p[key_p], f'MTF RSI {i} period', 2, 100)
        for thr in (f'mtf_rsi_long{i}', f'mtf_rsi_short{i}'):
            if thr in p:
                p[thr] = as_float(p[thr], thr, 0, 100)
        key_u = f'mtf_rsi_use{i}'
        if key_u in p:
            p[key_u] = as_bool(p[key_u])
        cpr_tf = f'cpr_tf{i}'
        cpr_tf_norm = _norm_mtf(p[cpr_tf])
        if cpr_tf_norm not in LEVEL_TFS:
            raise ValueError('Unsupported CPR timeframe: ' + str(p[cpr_tf]))
        p[cpr_tf] = cpr_tf_norm
        p[f'cpr_width{i}'] = as_float(p[f'cpr_width{i}'], f'CPR {i} max width %', 0, 100)
        p[f'cpr_use{i}'] = as_bool(p[f'cpr_use{i}'])
        pivot_tf = f'pivot_tf{i}'
        pivot_tf_norm = _norm_mtf(p[pivot_tf])
        if pivot_tf_norm not in LEVEL_TFS:
            raise ValueError('Unsupported Pivot timeframe: ' + str(p[pivot_tf]))
        p[pivot_tf] = pivot_tf_norm
        p[f'pivot_rule{i}'] = str(p[f'pivot_rule{i}']).lower()
        if p[f'pivot_rule{i}'] not in PIVOT_RULES:
            raise ValueError('Pivot rule must be p, r1 or r2')
        p[f'pivot_use{i}'] = as_bool(p[f'pivot_use{i}'])
    for i in range(1, 7):
        key_tf = f'mtfb_tf{i}'
        if key_tf in p:
            p[key_tf] = _norm_mtf(p[key_tf])
        key_p = f'mtfb_period{i}'
        if key_p in p:
            p[key_p] = as_int(p[key_p], f'MTF breakout {i} period', 2, 100)
        key_u = f'mtfb_use{i}'
        if key_u in p:
            p[key_u] = as_bool(p[key_u])
    for k in ('mtfb_daily_long', 'mtfb_daily_short', 'mtfb_prev_up', 'mtfb_cross_up', 'mtfb_prev_down', 'mtfb_cross_down'):
        if k in p:
            p[k] = as_float(p[k], k.replace('_', ' '), 0, 100)
    if 'mtfb_sl_buffer' in p:
        p['mtfb_sl_buffer'] = as_float(p['mtfb_sl_buffer'], 'MTF breakout SL buffer', 0, 100000)
    if 'mtfb_daily_slope' in p:
        p['mtfb_daily_slope'] = as_bool(p['mtfb_daily_slope'])
    if 'mtfb_entry_cap' in p:
        p['mtfb_entry_cap'] = as_float(p['mtfb_entry_cap'], 'MTF breakout entry cap', 0, 100)
    if 'mtfb_exit_rsi' in p:
        p['mtfb_exit_rsi'] = as_float(p['mtfb_exit_rsi'], 'MTF breakout RSI exit', 0, 100)
    return p
