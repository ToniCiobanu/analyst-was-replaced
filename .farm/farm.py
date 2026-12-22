"""Every farm table as a pandas DataFrame.  from farm import plots, orders"""
import os
from pathlib import Path

import pandas as pd

DATA = Path(__file__).parent / os.environ.get("FARM_DATA", "data/a")

# Tables load the first time you import them. These lines tell the editor they exist.
plots: pd.DataFrame
crops: pd.DataFrame
harvests: pd.DataFrame
drones: pd.DataFrame
customers: pd.DataFrame
orders: pd.DataFrame
policies: pd.DataFrame
claims: pd.DataFrame
sensor_log: pd.DataFrame
flight_days: pd.DataFrame
frost_log: pd.DataFrame
trials: pd.DataFrame
stand_visits: pd.DataFrame
market_raw: pd.DataFrame
rain_wide: pd.DataFrame
bank: pd.DataFrame
tiles: list[dict]

_DATES = {"planted_on", "harvested_on", "joined_on", "order_date", "start_date", "claim_date",
          "read_on", "loaded_at", "flew_on", "frost_on"}


def __getattr__(name):
    if name == "tiles":
        value = __getattr__("plots").to_dict("records")
    else:
        path = DATA / f"{name}.csv"
        if name.startswith("_") or not path.exists():
            raise AttributeError(f"the farm has no table called {name!r}")
        head = pd.read_csv(path, nrows=0, sep=";" if name == "bank" else ",").columns
        value = pd.read_csv(path, sep=";" if name == "bank" else ",",
                            dtype=str if name == "market_raw" else None,
                            parse_dates=[c for c in head if c in _DATES])
    globals()[name] = value
    return value
