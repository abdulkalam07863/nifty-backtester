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
import json
import os
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import backtester as bt  # noqa: E402
from presets import DEFAULT_PRESET, PRESETS  # noqa: E402

OUT_DIR = os.path.join(ROOT, os.environ.get('STATIC_DATA_DIR', 'docs/data'))


def wall_epoch(series) -> np.ndarray:
    return series.to_numpy().astype('datetime64[s]').astype('int64').astype(np.int32)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    eng = bt.BacktestEngine()
    rec_dtype = np.dtype([
        ('epoch', '<i4'), ('close_epoch', '<i4'),
        ('open_p', '<i4'), ('high_p', '<i4'), ('low_p', '<i4'), ('close_p', '<i4'),
    ])
    meta = {
        'data_start': eng.data_start,
        'data_end': eng.data_end,
        'timeframes': bt.TIMEFRAMES,
        'defaults': bt.DEFAULTS,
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
