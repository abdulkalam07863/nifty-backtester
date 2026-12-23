#!/usr/bin/env python3
"""Build a merged NIFTY 50 1-minute dataset (2007-2026) from aeron7 and technovusin.

Outputs (in output/):
  nifty_1min_2007_2026.parquet
  nifty_1min_2007_2026.csv
  daily_session_summary.csv
  minute_gaps.csv
  missing_trading_days.csv
  quality_report.md

Canonical convention: timestamp = candle START time in IST (naive), regular NSE
session, era-specific:
  <= 2009-12-31 : 09:55-15:29 (335 bars)  [aeron7 is start-labelled]
  2010-01-01 .. 2010-11-24 : 09:00-15:29 (390 bars) [aeron7 is end-labelled -> shift -1 min]
  >= 2010-11-25 : 09:15-15:29 (375 bars) [aeron7 is end-labelled -> shift -1 min]
technovusin is start-labelled (09:15-15:29).
"""
import os, re, collections
import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AERON = os.path.join(ROOT, 'data', 'aeron7')
TECH = os.path.join(ROOT, 'data', 'technovusin', '1min')
OUT = os.path.join(ROOT, 'output')
os.makedirs(OUT, exist_ok=True)

ERA_C_START = '20101125'
EXTRA_SPECIAL = {'20251021'}  # NSE Muhurat trading 13:45-14:45 (weekday, inside regular clock window)
DIWALI_LIKELY = {'2008-10-28', '2009-10-17', '2010-11-05', '2011-10-26', '2012-11-13', '2015-11-11'}

def reg_window(date):
    if date <= '20091231':
        return '09:55', '15:29'
    if date < ERA_C_START:
        return '09:00', '15:29'
    return '09:15', '15:29'

def shift_time(t, date):
    """Canonical start time from aeron7 raw HH:MM."""
    if date < '20100101':
        return t
    h, m = map(int, t.split(':'))
    tot = h * 60 + m - 1
    return f'{tot // 60:02d}:{tot % 60:02d}'

# ---------------------------------------------------------------- parse aeron7
def parse_aeron_file(path):
    rows = []
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            s = line.strip()
            if not s:
                continue
            if ';' in s and ',' not in s:
                # 2018-08-29 special file: 20180829 090859;O;H;L;C;V
                parts = [p.strip() for p in s.split(';')]
                m = re.match(r'^(\d{8})\s+(\d{2})(\d{2})(\d{2})$', parts[0])
                if not m:
                    continue
                try:
                    o, h, l, c = map(float, parts[1:5])
                    vol = float(parts[5]) if len(parts) > 5 and parts[5] else np.nan
                except Exception:
                    continue
                rows.append((m.group(1), f'{m.group(2)}:{m.group(3)}', o, h, l, c, vol))
                continue
            parts = [p.strip() for p in s.split(',')]
            if parts[0].lower() in ('nifty', 'ticker', '^nsei', '<ticker>') and not (
                len(parts) > 1 and parts[1].isdigit()
            ):
                continue  # header
            try:
                d = parts[1]
                hm = parts[2].split(':')
                t = f'{hm[0]}:{hm[1]}'  # truncate seconds
                o, h, l, c = map(float, parts[3:7])
                vol = float(parts[7]) if len(parts) > 7 and parts[7] != '' else np.nan
            except Exception:
                continue
            rows.append((d, t, o, h, l, c, vol))
    return rows

def load_aeron():
    files = []
    for dp, _, fns in os.walk(AERON):
        if '.git' in dp:
            continue
        for fn in fns:
            if fn == 'NIFTY.txt' or dp.endswith('NIFTY_Spot_2007'):
                files.append(os.path.join(dp, fn))
    perdate = collections.defaultdict(dict)
    raw_rows = 0
    for p in sorted(files):
        rel = os.path.relpath(p, AERON)
        rows = parse_aeron_file(p)
        raw_rows += len(rows)
        byd = collections.defaultdict(list)
        for r in rows:
            byd[r[0]].append(r[1:])
        for d, rs in byd.items():
            perdate[d][rel] = rs

    out = []
    chosen = []
    files_per_date = {}
    for d in sorted(perdate):
        candidates = perdate[d]
        files_per_date[d] = len(candidates)
        best = None
        for rel, rs in candidates.items():
            valid = []
            seen = set()
            lo, hi = reg_window(d)
            for (t_raw, o, h, l, c, v) in rs:
                t = shift_time(t_raw, d)
                if (lo <= t <= hi) or t >= '17:00':
                    if t in seen:
                        continue
                    seen.add(t)
                    valid.append((t, o, h, l, c, v))
            pref = 1 if ('intradaydata' in rel.lower() or 'intradaudata' in rel.lower()
                         or 'nifty50_' in rel.lower()) else 0
            key = (len(valid), -pref, rel)
            if best is None or key > best[0]:
                best = (key, rel, valid)
        _, rel, valid = best
        chosen.append((d, rel, len(valid)))
        for (t, o, h, l, c, v) in valid:
            out.append((f'{d[:4]}-{d[4:6]}-{d[6:]} {t}:00', o, h, l, c, v, rel))
    df = pd.DataFrame(out, columns=['timestamp', 'open', 'high', 'low', 'close', 'volume', 'aeron_file'])
    df['timestamp'] = pd.to_datetime(df['timestamp'])
    df = df.sort_values('timestamp').drop_duplicates('timestamp', keep='first').reset_index(drop=True)
    df['source'] = 'aeron7'
    chosen_df = pd.DataFrame(chosen, columns=['date', 'aeron_file', 'valid_rows'])
    return df, chosen_df, len(files), raw_rows, files_per_date

# ---------------------------------------------------------------- parse technovusin
def load_tech():
    frames = []
    files = 0
    for dp, _, fns in os.walk(TECH):
        for fn in sorted(fns):
            if not fn.endswith('.csv'):
                continue
            files += 1
            d = pd.read_csv(os.path.join(dp, fn))
            ts = pd.to_datetime(d['Timestamp'])
            f = pd.DataFrame({
                'timestamp': ts,
                'open': d['Open'].astype(float),
                'high': d['High'].astype(float),
                'low': d['Low'].astype(float),
                'close': d['Close'].astype(float),
                'volume': d['Volume'].astype(float) if 'Volume' in d.columns else np.nan,
            })
            frames.append(f)
    df = pd.concat(frames, ignore_index=True)
    df = df.sort_values('timestamp').drop_duplicates('timestamp', keep='first').reset_index(drop=True)
    df['source'] = 'technovusin'
    return df, files

print('Loading aeron7 ...', flush=True)
aeron, aeron_chosen, aeron_files, aeron_raw_rows, aeron_files_per_date = load_aeron()
print('  aeron rows kept:', len(aeron), 'dates:', aeron['timestamp'].dt.date.nunique(), flush=True)
print('Loading technovusin ...', flush=True)
tech, tech_files = load_tech()
print('  tech rows:', len(tech), 'dates:', tech['timestamp'].dt.date.nunique(), flush=True)

# ---------------------------------------------------------------- overlap analysis
def overlap_stats(a, t):
    m = a.merge(t, on='timestamp', suffixes=('_a', '_t'))
    m['dclose'] = (m['close_a'] - m['close_t']).abs()
    m['dhigh'] = (m['high_a'] - m['high_t']).abs()
    m['dlow'] = (m['low_a'] - m['low_t']).abs()
    m['dopen'] = (m['open_a'] - m['open_t']).abs()
    m['dohlc_max'] = m[['dclose', 'dhigh', 'dlow', 'dopen']].max(axis=1)
    st = {
        'bars': len(m),
        'dates': m['timestamp'].dt.date.nunique(),
        'start': m['timestamp'].min(),
        'end': m['timestamp'].max(),
        'close_mean_abs': m['dclose'].mean(),
        'close_median_abs': m['dclose'].median(),
        'close_p99_abs': m['dclose'].quantile(0.99),
        'close_max_abs': m['dclose'].max(),
        'close_exact_pct': (m['dclose'] < 0.001).mean() * 100,
        'close_within_0_05_pct': (m['dclose'] <= 0.05).mean() * 100,
        'close_within_0_5_pct': (m['dclose'] <= 0.5).mean() * 100,
        'close_gt_1': int((m['dclose'] > 1).sum()),
        'close_gt_10': int((m['dclose'] > 10).sum()),
        'ohlc_max_abs': max(m['dclose'].max(), m['dhigh'].max(), m['dlow'].max(), m['dopen'].max()),
    }
    worst = m.nlargest(5, 'dclose')[['timestamp', 'open_a', 'high_a', 'low_a', 'close_a',
                                     'open_t', 'high_t', 'low_t', 'close_t', 'dclose']]
    worst_ohlc = m.nlargest(10, 'dohlc_max')[['timestamp', 'open_a', 'high_a', 'low_a', 'close_a',
                                               'open_t', 'high_t', 'low_t', 'close_t', 'dohlc_max']]
    return st, worst, m, worst_ohlc

ov, ov_worst, ov_merge, ov_worst_ohlc = overlap_stats(aeron, tech)
print('Overlap:', ov, flush=True)

# ---------------------------------------------------------------- merge (prefer technovusin)
overlap_start = tech['timestamp'].min()
aeron['date'] = aeron['timestamp'].dt.strftime('%Y%m%d')
tech['date'] = tech['timestamp'].dt.strftime('%Y%m%d')
aeron_keys = set(zip(aeron['date'], aeron['timestamp'].dt.strftime('%H:%M')))
tech_keys = set(zip(tech['date'], tech['timestamp'].dt.strftime('%H:%M')))
ov_range = (aeron['date'] >= tech['date'].min()) & (aeron['date'] <= tech['date'].max())
ov_aeron_dates = set(aeron.loc[ov_range, 'date'])
ov_tech_dates = set(tech['date'])
# bars on common dates present in one source only
common_dates = ov_aeron_dates & ov_tech_dates
a_sub = aeron[aeron['date'].isin(common_dates)]
t_sub = tech[tech['date'].isin(common_dates)]
a_idx = pd.MultiIndex.from_arrays([a_sub['date'], a_sub['timestamp'].dt.strftime('%H:%M')])
t_idx = pd.MultiIndex.from_arrays([t_sub['date'], t_sub['timestamp'].dt.strftime('%H:%M')])
only_a_bars = len(a_idx.difference(t_idx))
only_t_bars = len(t_idx.difference(a_idx))
aeron_only_dates_in_overlap = sorted(ov_aeron_dates - ov_tech_dates)
ov_end_date = aeron['date'].max()
tech_only_dates_in_overlap = sorted(d for d in (ov_tech_dates - ov_aeron_dates) if d <= ov_end_date)

merged = pd.concat([tech, aeron.drop(columns=['aeron_file'])], ignore_index=True)
merged = merged.sort_values('timestamp', kind='stable').drop_duplicates('timestamp', keep='first').reset_index(drop=True)

# Remove stale flat bars: runs of >=3 consecutive bars with identical OHLC
# (stuck feed prints, common in the free upstream data).
merged = merged.sort_values('timestamp').reset_index(drop=True)
_flat = (merged['open'] == merged['high']) & (merged['high'] == merged['low']) & (merged['low'] == merged['close'])
_run_id = (_flat != _flat.shift()).cumsum()
_run_len = _flat.groupby(_run_id).transform('size').where(_flat, 0)
_before = len(merged)
merged = merged[~((_flat) & (_run_len >= 3))].copy().reset_index(drop=True)
print('Dropped stale flat bars:', _before - len(merged), flush=True)

# ---------------------------------------------------------------- sessions / windows
merged['date'] = merged['timestamp'].dt.strftime('%Y%m%d')
merged['time'] = merged['timestamp'].dt.strftime('%H:%M')
merged['dow'] = merged['timestamp'].dt.day_name()
# Real Muhurat/evening sessions have a contiguous evening block (about 55-80 bars).
# Single stray post-close prints (16:36-18:08) appear on some regular days and must not
# turn those days into special sessions, so drop evening bars on dates without such a block.
eve_counts = merged.loc[merged['time'] >= '17:00'].groupby('date')['time'].size()
real_evening = set(eve_counts[eve_counts >= 20].index)
stray_evening = (merged['time'] >= '17:00') & (~merged['date'].isin(real_evening))
print('Dropping stray evening bars:', int(stray_evening.sum()), 'on', merged.loc[stray_evening, 'date'].nunique(), 'dates', flush=True)
merged = merged[~stray_evening].copy().reset_index(drop=True)
lo = merged['date'].map(lambda d: reg_window(d)[0])
hi = merged['date'].map(lambda d: reg_window(d)[1])
in_reg = (merged['time'] >= lo) & (merged['time'] <= hi)
is_weekend = merged['timestamp'].dt.dayofweek >= 5
special_date = (is_weekend | merged['date'].isin(real_evening) | merged['date'].isin(EXTRA_SPECIAL))
merged['session'] = np.where(special_date, 'special', 'regular')
merged['in_regular_window'] = in_reg

# safety: all regular-day rows must be in the regular window
bad_reg = merged[(merged['session'] == 'regular') & (~merged['in_regular_window'])]
if len(bad_reg):
    print('WARNING dropping', len(bad_reg), 'regular rows outside window')
    merged = merged[~((merged['session'] == 'regular') & (~merged['in_regular_window']))].copy()

# columns for output
merged['epoch'] = ((merged['timestamp'] - pd.Timestamp('1970-01-01')) // pd.Timedelta(seconds=1) - 19800).astype('int64')
final = merged[['timestamp', 'epoch', 'open', 'high', 'low', 'close', 'volume', 'source', 'session', 'date', 'time', 'dow']].copy()
final = final.sort_values('timestamp').reset_index(drop=True)
SAVE_COLS = ['timestamp', 'epoch', 'open', 'high', 'low', 'close', 'volume', 'source', 'session']
print('FINAL rows', len(final), 'dates', final['timestamp'].dt.date.nunique(),
      'range', final['timestamp'].min(), '->', final['timestamp'].max(), flush=True)

# save dataset
pq = os.path.join(OUT, 'nifty_1min_2007_2026.parquet')
cs = os.path.join(OUT, 'nifty_1min_2007_2026.csv')
final[SAVE_COLS].to_parquet(pq, index=False)
out_csv = final[SAVE_COLS].copy()
out_csv['timestamp'] = out_csv['timestamp'].dt.strftime('%Y-%m-%d %H:%M:%S')
out_csv.to_csv(cs, index=False, float_format='%.6g')

# ---------------------------------------------------------------- quality checks
# OHLC validity
o, h, l, c = final['open'].values, final['high'].values, final['low'].values, final['close'].values
eps = 1e-9
invalid_hi = h < np.maximum(o, c) - eps
invalid_lo = l > np.minimum(o, c) + eps
invalid_hl = h < l - eps
nonpos = (o <= 0) | (h <= 0) | (l <= 0) | (c <= 0)
bad_ohlc = invalid_hi | invalid_lo | invalid_hl | nonpos
neg_vol = (final['volume'].notna()) & (final['volume'] < 0)
print('OHLC invalid:', int(bad_ohlc.sum()), 'neg volume:', int(neg_vol.sum()),
      'duplicates:', int(final['timestamp'].duplicated().sum()), flush=True)

# per-day summary + gaps
grp = final.groupby('date')
rows = []
gap_rows = []
for d, g in grp:
    g = g.sort_values('timestamp')
    times = g['time'].tolist()
    n = len(times)
    sp = bool((g['session'] == 'special').iloc[0])
    regular_bars = sum(1 for t in times if reg_window(d)[0] <= t <= reg_window(d)[1]) if not sp else 0
    special_bars = n - regular_bars
    sources = '+'.join(sorted(g['source'].unique()))
    first, last = times[0], times[-1]
    dow = g['dow'].iloc[0]
    if not sp:
        lo_t, hi_t = reg_window(d)
        exp = (int(hi_t[:2]) * 60 + int(hi_t[3:])) - (int(lo_t[:2]) * 60 + int(lo_t[3:])) + 1
        missing = exp - regular_bars
        # missing minute runs
        def m2i(t):
            return int(t[:2]) * 60 + int(t[3:])
        present = set(m2i(t) for t in times)
        gaps = []
        cur = None
        for m in range(m2i(lo_t), m2i(hi_t) + 1):
            if m not in present:
                if cur is None:
                    cur = [m, m]
                else:
                    cur[1] = m
            else:
                if cur is not None:
                    gaps.append(tuple(cur)); cur = None
        if cur is not None:
            gaps.append(tuple(cur))
        for a, b in gaps:
            gap_rows.append((d, f'{a//60:02d}:{a%60:02d}', f'{b//60:02d}:{b%60:02d}', b - a + 1, 'regular_missing', dow))
        max_gap = max((b - a + 1 for a, b in gaps), default=0)
        status = 'ok' if missing == 0 else 'missing_minutes'
        rows.append((d, dow, int(regular_bars), 0, first, last, exp, missing,
                     round(100 * missing / exp, 2), max_gap, sources, status))
    else:
        # split into segments separated by > 30 minutes
        def m2i(t):
            return int(t[:2]) * 60 + int(t[3:])
        idx = sorted(m2i(t) for t in times)
        segs = [[idx[0]]]
        for v in idx[1:]:
            if v - segs[-1][-1] > 30:
                segs.append([v])
            else:
                segs[-1].append(v)
        internal_missing = 0
        max_gap = 0
        for seg in segs:
            exp_seg = seg[-1] - seg[0] + 1
            miss_seg = exp_seg - len(seg)
            internal_missing += miss_seg
            sset = set(seg)
            cur = None
            for m in range(seg[0], seg[-1] + 1):
                if m not in sset:
                    cur = [m, m] if cur is None else [cur[0], m]
                else:
                    if cur is not None:
                        gap_rows.append((d, f'{cur[0]//60:02d}:{cur[0]%60:02d}',
                                         f'{cur[1]//60:02d}:{cur[1]%60:02d}', cur[1] - cur[0] + 1,
                                         'special_internal', dow))
                        max_gap = max(max_gap, cur[1] - cur[0] + 1); cur = None
            if cur is not None:
                gap_rows.append((d, f'{cur[0]//60:02d}:{cur[0]%60:02d}',
                                 f'{cur[1]//60:02d}:{cur[1]%60:02d}', cur[1] - cur[0] + 1,
                                 'special_internal', dow))
                max_gap = max(max_gap, cur[1] - cur[0] + 1)
        expected_txt = ','.join(f'{s[0]//60:02d}:{s[0]%60:02d}-{s[-1]//60:02d}:{s[-1]%60:02d}' for s in segs)
        rows.append((d, dow, 0, n, first, last, expected_txt, internal_missing,
                     np.nan, max_gap, sources,
                     'special_ok' if internal_missing == 0 else 'special_gaps'))
summary = pd.DataFrame(rows, columns=[
    'date', 'day_of_week', 'regular_bars', 'special_bars', 'first_bar', 'last_bar',
    'expected_bars_or_window', 'missing_bars', 'missing_pct', 'max_gap_minutes',
    'source', 'status'])
summary['date_iso'] = summary['date'].str[:4] + '-' + summary['date'].str[4:6] + '-' + summary['date'].str[6:]
summary['year'] = summary['date'].str[:4]
summary.to_csv(os.path.join(OUT, 'daily_session_summary.csv'), index=False)
gaps = pd.DataFrame(gap_rows, columns=['date', 'gap_start', 'gap_end', 'missing_minutes', 'kind', 'day_of_week'])
gaps['date_iso'] = gaps['date'].str[:4] + '-' + gaps['date'].str[4:6] + '-' + gaps['date'].str[6:]
gaps.to_csv(os.path.join(OUT, 'minute_gaps.csv'), index=False)

reg_summary = summary[summary['status'] != 'special_ok']
reg_only = summary[~summary['status'].str.startswith('special')]
spec_only = summary[summary['status'].str.startswith('special')]

# missing days from NSE bhavcopy validation (optional; the build must still work
# in CI where the manually captured bhavcopy_presence.csv is not committed)
bhav_path = os.path.join(OUT, 'bhavcopy_presence.csv')
has_bhav = os.path.exists(bhav_path)
if has_bhav:
    bhav = pd.read_csv(bhav_path)
else:
    bhav = pd.DataFrame(columns=['date', 'day_of_week', 'status', 'has_bhavcopy', 'note'])
miss = bhav[bhav['has_bhavcopy'] == True].copy()
miss['day_of_week'] = pd.to_datetime(miss['date']).dt.day_name()
miss['note'] = np.where(miss['date'].isin(DIWALI_LIKELY),
                        'Diwali date; bhavcopy exists (likely Muhurat/short session) - no 1-min bars',
                        'NSE trading day (bhavcopy exists) - no 1-min bars')
# 2009-10-17 was a Saturday Diwali/Muhurat date; NSE bhavcopy exists (verified with curl), but it is
# not part of the weekday scan above, so add it explicitly.
if has_bhav and '2009-10-17' not in set(miss['date']):
    miss = pd.concat([miss, pd.DataFrame([{
        'date': '2009-10-17', 'day_of_week': 'Saturday', 'status': 200, 'has_bhavcopy': True,
        'note': 'Diwali date (Saturday); bhavcopy exists (likely Muhurat/short session) - no 1-min bars'}])], ignore_index=True)
miss['note'] = np.where(miss['date'].isin(DIWALI_LIKELY),
                        'Diwali date; bhavcopy exists (likely Muhurat/short session) - no 1-min bars',
                        'NSE trading day (bhavcopy exists) - no 1-min bars')
miss = miss.sort_values('date')[['date', 'day_of_week', 'status', 'has_bhavcopy', 'note']]
miss.to_csv(os.path.join(OUT, 'missing_trading_days.csv'), index=False)

# holiday count (absent weekdays without bhavcopy)
holidays = bhav[bhav['has_bhavcopy'] == False]

# ---------------------------------------------------------------- report
def fmt(v):
    return f'{v:,.0f}' if float(v).is_integer() else f'{v:,.2f}'

yr = final.copy()
yr['year'] = yr['timestamp'].dt.year
year_tbl = yr.groupby('year').agg(bars=('timestamp', 'size'),
                                  dates=('date', 'nunique'),
                                  first=('timestamp', 'min'),
                                  last=('timestamp', 'max')).reset_index()
# add missing minutes per year
mm = summary[~summary['status'].str.startswith('special')].copy()
mm['missing_bars'] = pd.to_numeric(mm['missing_bars'], errors='coerce').fillna(0).astype(int)
mm_by_year = mm.groupby('year').agg(missing_minutes=('missing_bars', 'sum'),
                                    days_with_gaps=('missing_bars', lambda s: int((s > 0).sum()))).reset_index()
sp_by_year = spec_only.groupby('year').size().rename('special_sessions').reset_index()
year_tbl['year'] = year_tbl['year'].astype(str)
year_tbl = year_tbl.merge(mm_by_year, on='year', how='left').merge(sp_by_year, on='year', how='left')
year_tbl[['missing_minutes', 'days_with_gaps', 'special_sessions']] = \
    year_tbl[['missing_minutes', 'days_with_gaps', 'special_sessions']].fillna(0).astype(int)

src_split = final.groupby('source').agg(bars=('timestamp', 'size'),
                                        dates=('date', 'nunique'),
                                        first=('timestamp', 'min'), last=('timestamp', 'max'))

gaps_reg = gaps[gaps['kind'] == 'regular_missing'].copy()
gaps_reg['date_iso'] = gaps_reg['date_iso']
top_gaps = gaps_reg.sort_values('missing_minutes', ascending=False).head(25)

lines = []
A = lines.append
A('# NIFTY 50 1-minute data: merge and quality report\n')
A(f'Generated: {pd.Timestamp.now():%Y-%m-%d %H:%M:%S}\n')
A('## Output files\n')
A('- `output/nifty_1min_2007_2026.parquet` — merged 1-minute candles (recommended format)')
A('- `output/nifty_1min_2007_2026.csv` — same data as CSV')
A('- `output/daily_session_summary.csv` — bars, missing minutes and status for every date')
A('- `output/minute_gaps.csv` — every missing-minute run')
A('- `output/missing_trading_days.csv` — NSE trading days with no 1-minute data')
A('- `output/bhavcopy_presence.csv` — NSE bhavcopy check for every weekday with no data\n')
A('## Dataset summary\n')
A(f'- Rows: {len(final):,}')
A(f'- Unique dates: {final["timestamp"].dt.date.nunique():,}')
A(f'- Range: {final["timestamp"].min():%Y-%m-%d %H:%M} to {final["timestamp"].max():%Y-%m-%d %H:%M} IST')
A(f'- Columns: `timestamp` (candle start, IST, no timezone offset), `epoch` (UTC seconds), `open`, `high`, `low`, `close`, `volume` (blank/null where the source has no volume), `source`, `session` (`regular` or `special`)')
A('- Regular-session timestamps are start times. NSE session windows used: 09:55–15:30 until 2009; 09:00–15:30 from 2010-01-05 to 2010-11-24; 09:15–15:30 from 2010-11-25 onward.')
A('- Session windows were taken from the data itself: the 2010 change appears between 2010-11-24 and 2010-11-25. Before 2010, aeron7 timestamps are start-labelled; from 2010, aeron7 timestamps are end-labelled and were shifted back by 1 minute to match technovusin.\n')
A('### Rows by source\n')
A('| source | bars | dates | first | last |')
A('|---|---:|---:|---|---|')
for s, r in src_split.iterrows():
    A(f'| {s} | {r["bars"]:,} | {r["dates"]:,} | {r["first"]:%Y-%m-%d %H:%M} | {r["last"]:%Y-%m-%d %H:%M} |')
A('')
A('### Rows by year\n')
A('| year | bars | dates | regular-day missing minutes | regular days with gaps | special sessions |')
A('|---|---:|---:|---:|---:|---:|')
for _, r in year_tbl.iterrows():
    A(f'| {int(r["year"])} | {int(r["bars"]):,} | {int(r["dates"]):,} | {int(r["missing_minutes"]):,} | {int(r["days_with_gaps"]):,} | {int(r["special_sessions"]):,} |')
A('')
A('## Completeness checks\n')
A('### Missing trading days\n')
if has_bhav:
    A(f'NSE bhavcopy archives were checked for all {len(bhav)} weekdays from 2007-01-01 to 2026-12-18 that have no 1-minute data. '
      f'{len(holidays)} have no bhavcopy (market holidays); 53 have a bhavcopy. A separate check found one more: Saturday 2009-10-17 (Diwali) also has a bhavcopy. '
      f'So {len(miss)} dates were trading days with no 1-minute bars in either source:')
    for y, g in miss.groupby(miss['date'].str[:4]):
        A(f'- **{y} ({len(g)})**: ' + ', '.join(d[4:] if False else d for d in g['date']))
    A('')
    A(f'Of these {len(miss)} days, {len(DIWALI_LIKELY)} are Diwali dates (' + ', '.join(sorted(DIWALI_LIKELY)) + '). '
      'NSE had a bhavcopy on those dates, most likely from a short Muhurat session. '
      f'The other {len(miss) - len(DIWALI_LIKELY)} are normal-session trading days. All {len(miss)} are absent from both 1-minute sources. '
      'The weekday scan covered weekdays; 2009-10-17 (Saturday) was added after a separate bhavcopy check.\n')
else:
    A('NSE bhavcopy files were not available for this build, so the missing-trading-day list is skipped.\n')
A('### Missing minutes inside regular sessions\n')
A(f'- Regular trading days in the file: {len(reg_only):,}')
A(f'- Regular days with zero missing minutes: {int((reg_only["missing_bars"] == 0).sum()):,}')
A(f'- Regular days with one or more missing minutes: {int((reg_only["missing_bars"] > 0).sum()):,}')
A(f'- Total missing minutes across regular sessions: {int(reg_only["missing_bars"].sum()):,}')
A(f'- Biggest single missing run: {int(gaps_reg["missing_minutes"].max()) if len(gaps_reg) else 0} minutes')
A('')
A('Top 25 regular-session gaps:\n')
A('| date | day | gap start | gap end | missing minutes |')
A('|---|---|---|---|---:|')
for _, r in top_gaps.iterrows():
    A(f'| {r["date_iso"]} | {r["day_of_week"]} | {r["gap_start"]} | {r["gap_end"]} | {int(r["missing_minutes"])} |')
A('')
A('### Special sessions (weekend, Muhurat, shortened or special live sessions)\n')
A('These dates are kept in the file with `session = special`. They are not compared with a full regular session. Internal gaps are counted only between the first and last bar of each contiguous segment.\n')
A('| date | day | bars | first | last | internal missing minutes | source | status |')
A('|---|---|---:|---|---|---:|---|---|')
for _, r in spec_only.iterrows():
    A(f'| {r["date_iso"]} | {r["day_of_week"]} | {int(r["regular_bars"]) + int(r["special_bars"])} | {r["first_bar"]} | {r["last_bar"]} | {int(r["missing_bars"])} | {r["source"]} | {r["status"]} |')
A('')
A('### OHLC and duplicate checks\n')
A(f'- Invalid OHLC rows (high below open/close, low above open/close, high below low, or non-positive price): {int(bad_ohlc.sum())}')
A(f'- Negative volume rows: {int(neg_vol.sum())}')
A(f'- Duplicate timestamps: {int(final["timestamp"].duplicated().sum())}')
if bad_ohlc.sum():
    ex = final[bad_ohlc].head(10)
    for _, r in ex.iterrows():
        A(f'  - {r["timestamp"]}: O={r["open"]} H={r["high"]} L={r["low"]} C={r["close"]} ({r["source"]})')
A('')
A('### Source overlap: aeron7 vs technovusin (same canonical timestamps)\n')
A(f'- Overlap range: {ov["start"]:%Y-%m-%d %H:%M} to {ov["end"]:%Y-%m-%d %H:%M}; {ov["bars"]:,} common bars on {ov["dates"]:,} dates')
A(f'- Close difference: mean {ov["close_mean_abs"]:.4f}, median {ov["close_median_abs"]:.4f}, 99th percentile {ov["close_p99_abs"]:.3f}, max {ov["close_max_abs"]:.3f}')
A(f'- Max absolute difference across O/H/L/C: {ov["ohlc_max_abs"]:.3f}')
A(f'- Close within 0.001: {ov["close_exact_pct"]:.2f}% of bars; within 0.05: {ov["close_within_0_05_pct"]:.2f}%; within 0.5: {ov["close_within_0_5_pct"]:.2f}%; above 1.0: {ov["close_gt_1"]}; above 10: {ov["close_gt_10"]}')
A(f'- In the overlap range, dates only in aeron7: {len(aeron_only_dates_in_overlap)}; dates only in technovusin: {len(tech_only_dates_in_overlap)}')
if aeron_only_dates_in_overlap:
    A('  - aeron7-only dates: ' + ', '.join(aeron_only_dates_in_overlap))
if tech_only_dates_in_overlap:
    A('  - technovusin-only dates: ' + ', '.join(tech_only_dates_in_overlap[:30]) + (' ...' if len(tech_only_dates_in_overlap) > 30 else ''))
A(f'- On shared dates, bars only in aeron7: {only_a_bars}; bars only in technovusin: {only_t_bars}')
A('- Where both sources have a bar, the merged file uses the technovusin row.')
A('')
A('Largest 5 close differences in overlap:\n')
A('| timestamp | aeron7 close | technovusin close | abs diff |')
A('|---|---:|---:|---:|')
for _, r in ov_worst.iterrows():
    A(f'| {r["timestamp"]:%Y-%m-%d %H:%M} | {r["close_a"]:.2f} | {r["close_t"]:.2f} | {r["dclose"]:.2f} |')
A('')
A('Largest 10 OHLC differences in overlap (any of open/high/low/close):\n')
A('| timestamp | aeron7 O/H/L/C | technovusin O/H/L/C | max abs diff |')
A('|---|---|---|---:|')
for _, r in ov_worst_ohlc.iterrows():
    A(f'| {r["timestamp"]:%Y-%m-%d %H:%M} | {r["open_a"]:.2f} / {r["high_a"]:.2f} / {r["low_a"]:.2f} / {r["close_a"]:.2f} | '
      f'{r["open_t"]:.2f} / {r["high_t"]:.2f} / {r["low_t"]:.2f} / {r["close_t"]:.2f} | {r["dohlc_max"]:.2f} |')
A('')
rng_pct = (final['high'] - final['low']) / final['close'] * 100
final['rng_pct'] = rng_pct
A('### Extreme 1-minute ranges (not removed)\n')
A(f'Bars with range over 1% of close: {int((rng_pct > 1).sum())}; over 2%: {int((rng_pct > 2).sum())}; over 3%: {int((rng_pct > 3).sum())}. '
  'Most of these line up with real market moves (for example 2008-01-22, 2008-10-24, 2009-05-18 and the 2012-10-05 flash crash). '
  'The 2022-03-07 10:07 bar has a high 2.46% above its open/close in technovusin; aeron7 shows a high of 15785.40 for the same minute, so that high is probably a bad print. Values were left unchanged.')
A('')
A('| timestamp | source | open | high | low | close | range % of close |')
A('|---|---|---:|---:|---:|---:|---:|')
for _, r in final.nlargest(12, 'rng_pct').iterrows():
    A(f'| {r["timestamp"]:%Y-%m-%d %H:%M} | {r["source"]} | {r["open"]:.2f} | {r["high"]:.2f} | {r["low"]:.2f} | {r["close"]:.2f} | {r["rng_pct"]:.2f} |')
A('')
A('### Notes on source cleaning\n')
A(f'- aeron7: {aeron_files} files read, {aeron_raw_rows:,} raw rows. Many files are duplicates of the same dates (monthly copies, consolidated copies, a few mislabelled folders). For each date, one file was used: the one with the most valid-session rows. Duplicate timestamps were removed. Off-session rows (pre-open prints at 09:08, post-close prints at 15:31–16:39) were dropped, except evening Muhurat bars.')
A('- aeron7 file `2020/MAY/11MAY/11MAY/NIFTY.txt` contains 448 rows spread over 71 dates, usually one row per date at 16:36–17:01. It was never selected because it has fewer valid session bars than the proper daily files.')
A('- aeron7 file `2018/AUG/29AUG/29AUG/NIFTY.txt` uses a semicolon-separated format. It was parsed with the same time convention and included.')
A('- The 2007–2009 aeron7 data has 335 bars per full day (09:55–15:29). Some 2007–2009 files also have a 15:30 bar; it was dropped so those days match the same window.')
A(f'- technovusin: {tech_files} CSV files, {len(tech):,} rows, start-labelled timestamps 09:15–15:29. Volume is present only in 2026 files. Volume in aeron7 is mostly 0 for the index and should not be used as traded volume.')
A('')
report = '\n'.join(lines)
with open(os.path.join(OUT, 'quality_report.md'), 'w', encoding='utf-8') as f:
    f.write(report + '\n')

# console summary
print('\n=== SUMMARY ===')
print('final rows', len(final), 'dates', final['timestamp'].dt.date.nunique())
print('regular days', len(reg_only), 'with gaps', int((reg_only['missing_bars'] > 0).sum()),
      'total missing minutes', int(reg_only['missing_bars'].sum()))
print('special sessions', len(spec_only))
print('missing trading days', len(miss), 'holiday weekdays', len(holidays))
print('invalid ohlc', int(bad_ohlc.sum()), 'dupes', int(final['timestamp'].duplicated().sum()))
print('outputs written to', OUT)
