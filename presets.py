"""Strategy presets shared by the dashboard, static build and research script."""

DEFAULT_PRESET = 'refined_balanced'

PRESETS = {
    'baseline': {
        'label': 'Baseline · 15m + RSI',
        'description': 'Original rules: 15m, Supertrend 4.1/10 and 5.6/10, EMA 20/50/100, daily and 15m RSI filters on.',
        'params': {},
    },
    'refined_balanced': {
        'label': 'Refined · 5m balanced',
        'description': '5m, long and short, Supertrend 3.5/14 and 5.6/20, EMA 10/30/100, RSI filters off.',
        'params': {
            'timeframe': '5m',
            'direction': 'both',
            'exit_mode': 'fast',
            'st1_mult': 3.5,
            'st1_period': 14,
            'st2_mult': 5.6,
            'st2_period': 20,
            'ema1': 10,
            'ema2': 30,
            'ema3': 100,
            'rsi_period': 14,
            'use_st1': True,
            'use_st2': True,
            'use_ema': True,
            'use_rsi_day': False,
            'use_rsi_15': False,
        },
    },
    'refined_long': {
        'label': 'Refined · 5m long only',
        'description': 'Same as balanced, but long only. Lower drawdown and higher profit factor, with fewer trades.',
        'params': {
            'timeframe': '5m',
            'direction': 'long',
            'exit_mode': 'fast',
            'st1_mult': 3.5,
            'st1_period': 14,
            'st2_mult': 5.6,
            'st2_period': 20,
            'ema1': 10,
            'ema2': 30,
            'ema3': 100,
            'rsi_period': 14,
            'use_st1': True,
            'use_st2': True,
            'use_ema': True,
            'use_rsi_day': False,
            'use_rsi_15': False,
        },
    },
}
