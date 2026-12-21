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
