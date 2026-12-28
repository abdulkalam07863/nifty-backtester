#!/usr/bin/env python3
"""Build compact binary files for the static (GitHub Pages) version of the dashboard.

For each timeframe a file docs/data/nifty_<tf>.bin is written with fixed 24-byte
little-endian records:
    int32 epoch        candle start time, IST wall clock as UTC epoch seconds
    int32 close_epoch  time when the bar is complete (IST wall clock as UTC epoch seconds)
    int32 open_p         open  * 100 (paise)
    int32 high_p         high  * 100
    int32 low_p          low   * 100
    int32 close_p        close * 100

The browser engine reads these files directly. OHLC prices are stored as integer
paise so 2-decimal prices are exact.
"""
import calendar
import json
import os
import sys
from datetime import date, datetime, timedelta, timezone

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import backtester as bt  # noqa: E402
from presets import DEFAULT_PRESET, PRESETS  # noqa: E402

OUT_DIR = os.path.join(ROOT, os.environ.get('STATIC_DATA_DIR', 'docs/data'))


def wall_epoch(series) -> np.ndarray:
    return series.to_numpy().astype('datetime64[s]').astype('int64').astype(np.int32)


def data_path() -> str:
    """Use the newest merged 1-minute parquet written by scripts/build_nifty_1min.py."""
    env = os.environ.get('NIFTY_1MIN_PATH')
    if env and os.path.exists(env):
        return env
    full = os.path.join(ROOT, 'output', 'nifty_1min_2007_2026.parquet')
    if os.path.exists(full):
        return full
    return os.path.join(ROOT, 'output', 'nifty_1min_2026_11_12.parquet')


def default_start(end_str: str, start_str: str) -> str:
    """One month before end_str, clamped to the first available data day."""
    e = datetime.strptime(str(end_str), '%Y-%m-%d').date()
    y, m = e.year, e.month - 1
    if m < 1:
        m = 12
        y -= 1
    last = calendar.monthrange(y, m)[1]
    s = date(y, m, min(e.day, last))
    ds = datetime.strptime(str(start_str), '%Y-%m-%d').date()
    if s < ds:
        s = ds
    return s.isoformat()



def _r2(x):
    return round(float(x) + 1e-12, 2)


def compute_ranges(rows):
    """Group daily bars into day, week (Monday-Sunday) and month price ranges.

    rows: list of (date_iso, open, high, low, close) sorted by date.
    Returns dict with per-group summary and row list, same shape as the
    browser rangeReport so docs/data/ranges.json can be shown without a click.
    """
    out = {}
    for group in ('day', 'week', 'month'):
        periods = []
        cur = None
        cur_key = None
        for d, o, h, l, c in rows:
            if group == 'day':
                key = d
                p_start = p_end = d
                label = d
            elif group == 'month':
                key = d[:7]
                p_start = p_end = key
                label = key
            else:
                dt = datetime.strptime(d, '%Y-%m-%d').date()
                ws = dt - timedelta(days=dt.weekday())
                we = ws + timedelta(days=6)
                key = ws.isoformat()
                p_start = ws.isoformat()
                p_end = we.isoformat()
                label = p_start + ' to ' + p_end
            if key != cur_key:
                cur_key = key
                cur = {
                    'period': label, 'start': p_start, 'end': p_end,
                    'open': float(o), 'high': float(h), 'low': float(l), 'close': float(c),
                    'days': 0,
                }
                periods.append(cur)
            if h > cur['high']:
                cur['high'] = float(h)
            if l < cur['low']:
                cur['low'] = float(l)
            cur['close'] = float(c)
            cur['days'] += 1
        rng_rows = []
        for p in periods:
            pts = p['high'] - p['low']
            up = p['high'] - p['open']
            down = p['open'] - p['low']
            rng_rows.append({
                'period': p['period'], 'start': p['start'], 'end': p['end'],
                'open': _r2(p['open']), 'high': _r2(p['high']), 'low': _r2(p['low']),
                'close': _r2(p['close']),
                'range_points': _r2(pts),
                'range_pct': _r2((pts / p['low']) * 100 if p['low'] else 0),
                'up_points': _r2(up),
                'down_points': _r2(down),
                'up_pct': _r2((up / p['open']) * 100 if p['open'] else 0),
                'down_pct': _r2((down / p['open']) * 100 if p['open'] else 0),
                'days': p['days'],
            })
        ranges = sorted(x['range_points'] for x in rng_rows)
        n = len(ranges)
        mid = n >> 1
        median = ranges[mid] if n % 2 else (ranges[mid - 1] + ranges[mid]) / 2
        max_row = max(rng_rows, key=lambda x: x['range_points'])
        min_row = min(rng_rows, key=lambda x: x['range_points'])
        out[group] = {
            'summary': {
                'periods': n,
                'avg_range': _r2(sum(ranges) / n),
                'median_range': _r2(median),
                'avg_range_pct': _r2(sum(x['range_pct'] for x in rng_rows) / n),
                'max_range': max_row['range_points'], 'max_range_period': max_row['period'],
                'min_range': min_row['range_points'], 'min_range_period': min_row['period'],
                'avg_up': _r2(sum(x['up_points'] for x in rng_rows) / n),
                'avg_down': _r2(sum(x['down_points'] for x in rng_rows) / n),
                'max_up': max(x['up_points'] for x in rng_rows),
                'max_down': max(x['down_points'] for x in rng_rows),
            },
            'rows': rng_rows,
        }
    return out


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    path = data_path()
    print(f'using dataset: {path}')
    eng = bt.BacktestEngine(path)
    rec_dtype = np.dtype([
        ('epoch', '<i4'), ('close_epoch', '<i4'),
        ('open_p', '<i4'), ('high_p', '<i4'), ('low_p', '<i4'), ('close_p', '<i4'),
    ])
    defaults = dict(bt.DEFAULTS)
    defaults['start'] = default_start(eng.data_end, eng.data_start)
    defaults['end'] = eng.data_end
    meta = {
        'data_start': eng.data_start,
        'data_end': eng.data_end,
        'built_at': datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC'),
        'timeframes': bt.TIMEFRAMES,
        'defaults': defaults,
        'default_preset': DEFAULT_PRESET,
        'presets': PRESETS,
        'chart_max_bars': bt.MAX_CHART_BARS,
        'files': {},
        'counts': {},
        'first': {},
        'last': {},
    }
    max_err = 0.0
    daily_rows = []
    for tf in bt.TIMEFRAMES:
        bars = eng.get_bars(tf).sort_values('timestamp').reset_index(drop=True)
        n = len(bars)
        arr = np.empty(n, dtype=rec_dtype)
        arr['epoch'] = wall_epoch(bars['timestamp'])
        arr['close_epoch'] = wall_epoch(bars['close_time'])
        for col, out_col in (('open', 'open_p'), ('high', 'high_p'), ('low', 'low_p'), ('close', 'close_p')):
            vals = bars[col].to_numpy(dtype='float64')
            p = np.rint(vals * 100.0).astype(np.int64)
            err = float(np.max(np.abs(p / 100.0 - vals))) if n else 0.0
            max_err = max(max_err, err)
            if p.min() < -2_147_483_648 or p.max() > 2_147_483_647:
                raise SystemExit(f'price out of int32 range in {tf}/{col}')
            arr[out_col] = p.astype('<i4')
        fn = f'nifty_{tf}.bin'
        path = os.path.join(OUT_DIR, fn)
        arr.tofile(path)
        meta['files'][tf] = fn
        meta['counts'][tf] = int(n)
        meta['first'][tf] = bars['timestamp'].iloc[0].strftime('%Y-%m-%d %H:%M')
        meta['last'][tf] = bars['timestamp'].iloc[-1].strftime('%Y-%m-%d %H:%M')
        if tf == '1D':
            daily_rows = list(zip(
                bars['timestamp'].dt.strftime('%Y-%m-%d'),
                bars['open'].astype(float), bars['high'].astype(float),
                bars['low'].astype(float), bars['close'].astype(float),
            ))
        print(f'{tf:>3}: {n:>9,} bars -> {fn} ({os.path.getsize(path)/1e6:.2f} MB)')
    with open(os.path.join(OUT_DIR, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, separators=(',', ':'))
    ranges = {
        'built_at': meta['built_at'],
        'data_start': eng.data_start,
        'data_end': eng.data_end,
        'groups': compute_ranges(daily_rows),
    }
    with open(os.path.join(OUT_DIR, 'ranges.json'), 'w', encoding='utf-8') as f:
        json.dump(ranges, f, separators=(',', ':'))
    print(f"ranges.json: {len(ranges['groups']['day']['rows'])} days, "
          f"{len(ranges['groups']['week']['rows'])} weeks, "
          f"{len(ranges['groups']['month']['rows'])} months")
    total = sum(os.path.getsize(os.path.join(OUT_DIR, fn)) for fn in meta['files'].values())
    print(f'total binary size: {total/1e6:.2f} MB; max price rounding error: {max_err:.8f}')


if __name__ == '__main__':
    main()
