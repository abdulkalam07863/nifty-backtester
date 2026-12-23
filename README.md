# NIFTY 50 Backtester

A browser-based backtester for NIFTY 50 using 1-minute spot data from 2007 to 2026.
The site is fully static: the data and backtest engine run in the browser, so it is
hosted free on GitHub Pages.

## Use it online

Open https://abdulkalam07863.github.io/nifty-backtester/.

The site now requires a login. The first user can create the one admin account;
the admin can then create user accounts and passwords. Data is stored in a
protected backend, so only logged-in users can run backtests.

The page opens on the **Refined · 5m balanced** preset. Use the preset menu to
switch between the original baseline and the refined presets.

## Strategy presets

| Preset | Timeframe | Direction | Supertrend 1 | Supertrend 2 | EMAs | RSI |
|---|---|---|---|---|---|---|
| Baseline · 15m + RSI | 15m | Long & short | 4.1 / 10 | 5.6 / 10 | 20 / 50 / 100 | Daily and 15m on |
| Refined · 5m balanced | 5m | Long & short | 3.5 / 14 | 5.6 / 20 | 10 / 30 / 100 | Off |
| Refined · 5m long only | 5m | Long only | 3.5 / 14 | 5.6 / 20 | 10 / 30 / 100 | Off |

Entry rules for both directions: Supertrend 1 and Supertrend 2 must agree, and
EMA 1 > EMA 2 > EMA 3 with close above EMA 1 for longs (the reverse for shorts).
If RSI filters are on, long needs daily RSI and 15m RSI above their thresholds;
short needs them below. Signals use the bar close; orders fill at the next bar open.
Exit is the fast Supertrend flip by default.

Timeframes: 1m, 2m, 3m, 5m, 10m, 15m, 30m, 60m, 1D.

### Research results

The full sweep is in [research/strategy_research.md](research/strategy_research.md).
It covers timeframe scan, filter ablation, direction, exit rules, a Supertrend
parameter grid, EMA grid, slippage stress and yearly results.

Full period 2007-01-02 to 2026-12-18, quantity 1, capital ₹100,000, no costs:

| Strategy | Return | Max drawdown | Profit factor | Trades |
|---|---:|---:|---:|---:|
| Baseline 15m + RSI | +11.55% | -3.53% | 1.201 | 1,184 |
| Refined 5m balanced | +52.57% | -1.41% | 1.438 | 5,094 |
| Refined 5m long only | +34.55% | -0.92% | 1.618 | 2,652 |

Main findings:

- 5m was the best timeframe; 1m-3m traded too often and lost more to costs.
- The daily RSI filter cut returns; the 15m RSI filter was nearly redundant.
- Long-only had lower drawdown and a higher profit factor than long & short.
- Fast Supertrend exit beat the slow exit.
- The refined presets stayed profitable with up to 3 points of slippage per side.

For research only. Not investment advice.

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

The workflow needs **Settings → Pages → Build and deployment → Source = GitHub Actions**
(one-time setup).

## Site files

- `docs/index.html` — dashboard page
- `docs/static/app.js` — charts, controls, presets, table
- `docs/static/engine.js` — browser backtest engine (same strategy rules as `backtester.py`)
- `docs/static/style.css` — styling
- `docs/data/` — generated at build time (binary OHLC files and `meta.json`)
- `scripts/research_strategies.py` — research sweep that writes the strategy report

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

Run the research sweep with:

```bash
.venv/bin/python scripts/research_strategies.py
```

The optional Flask version can be started with `.venv/bin/python app.py` after the
Python packages are installed.
