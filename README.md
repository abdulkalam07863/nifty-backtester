# NIFTY 50 Backtester

A browser-based backtester for NIFTY 50 using 1-minute spot data from 2007 to 2026.
The site is fully static: the data and backtest engine run in the browser, so it is
hosted free on GitHub Pages.

## Use it online

Open `https://abdulkalam07863.github.io/nifty-backtester/`.

No login, server, or local files are needed. The first run downloads one data file
for the chosen timeframe (about 3 MB for 15m; about 43 MB for 1m) and the browser
caches it.

## How GitHub Pages builds it

The repository does not store large data files. On every push to `main`, manual run,
or weekly schedule, the workflow `.github/workflows/pages.yml`:

1. Clones the public upstream 1-minute data repositories:
   - https://github.com/aeron7/nifty-banknifty-intraday-data
   - https://github.com/technovusin/nifty50-historical-data
2. Runs `scripts/build_nifty_1min.py` to merge and clean the 1-minute data.
3. Runs `scripts/build_static.py` to write compact binary files into `docs/data/`.
4. Downloads the chart library into `docs/static/vendor/`.
5. Publishes `docs/` to GitHub Pages.

The site is served from `docs/` with Pages source set to **GitHub Actions**.

## Site files

- `docs/index.html` — dashboard page
- `docs/static/app.js` — charts, controls, table
- `docs/static/engine.js` — browser backtest engine (same strategy rules as `backtester.py`)
- `docs/static/style.css` — styling
- `docs/data/` — generated at build time (binary OHLC files and `meta.json`)
- `scripts/build_nifty_1min.py` — merges the upstream 1-minute sources
- `scripts/build_static.py` — writes binary files for the browser engine
- `backtester.py` — Python engine used by the data builder

## Strategy

- Supertrend 1: 4.1 multiplier, ATR period 10.
- Supertrend 2: 5.6 multiplier, ATR period 10.
- EMA 20, 50, 100.
- Daily RSI and 15-minute RSI filters (default threshold 50).
- Long: both Supertrends bullish, EMA 20 > EMA 50 > EMA 100 with close above EMA 20,
  daily RSI > 50, 15m RSI > 50. Short is the reverse.
- Signals use the bar close; orders fill at the next bar open. Exit is the fast
  Supertrend flip by default.
- Timeframes: 1m, 2m, 3m, 5m, 10m, 15m, 30m, 60m, 1D.

For research only. Not investment advice.

## Run locally

Build the static data files first (needs the upstream clones in `data/`):

```bash
python -m venv .venv
.venv/bin/pip install -r requirements.txt
mkdir -p data
git clone --depth 1 https://github.com/aeron7/nifty-banknifty-intraday-data.git data/aeron7
git clone --depth 1 https://github.com/technovusin/nifty50-historical-data.git data/technovusin
.venv/bin/python scripts/build_nifty_1min.py
.venv/bin/python scripts/build_static.py
mkdir -p docs/static/vendor
curl -fsSL https://unpkg.com/lightweight-charts@4.2.2/dist/lightweight-charts.standalone.production.js \
  -o docs/static/vendor/lightweight-charts.standalone.production.js
python -m http.server 3000 --directory docs
```

Then open `http://localhost:3000/`.
