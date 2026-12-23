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
from datetime import date, datetime, timezone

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
        print(f'{tf:>3}: {n:>9,} bars -> {fn} ({os.path.getsize(path)/1e6:.2f} MB)')
    with open(os.path.join(OUT_DIR, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, separators=(',', ':'))
    total = sum(os.path.getsize(os.path.join(OUT_DIR, fn)) for fn in meta['files'].values())
    print(f'total binary size: {total/1e6:.2f} MB; max price rounding error: {max_err:.8f}')


if __name__ == '__main__':
    main()
