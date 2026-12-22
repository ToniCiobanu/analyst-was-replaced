#!/usr/bin/env python3
"""Build the two farms the game runs on.

  data/a/  the farm you see
  data/b/  the "shadow farm": same tables, different numbers. Your code has to
           pass on both, so an answer with a number typed in by hand fails.

Standard library only. Needs the duckdb CLI and Rscript on PATH.
Usage: python3 tools/build_data.py [path/to/bank-full.csv]
"""
import csv, math, os, random, shutil, subprocess, sys
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BANK = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent.parent / "stats-sprint/data/raw/bank-full.csv"
W, H = 12, 10

CROPS = [  # crop, family, days_to_harvest, seed_cost, price_per_kg
    ("wheat", "grain", 90, 0.40, 1.15), ("corn", "grain", 75, 0.65, 1.80),
    ("carrot", "root", 60, 0.35, 2.25), ("potato", "root", 95, 0.80, 1.60),
    ("tomato", "fruit", 70, 1.10, 3.95), ("pumpkin", "fruit", 110, 1.75, 2.90),
    ("sunflower", "flower", 85, 0.95, 5.40), ("cactus", "flower", 160, 3.20, 8.75),
]
CROP_NAMES = [c[0] for c in CROPS]
PRICE = {c[0]: c[4] for c in CROPS}
CITIES = ["Toronto", "Hamilton", "Guelph", "Waterloo", "London", "Barrie"]
FIRST = ("Ada Bram Cleo Dara Eli Faye Gus Hana Ivo June Kofi Lena Milo Nell Omar Pia Quinn Rosa Sami Tess "
         "Uma Vik Wren Xan Yara Zeke Anya Boaz Cora Dov Esme Finn Gita Hugo Iris Jude Kaya Leif Mina Noor "
         "Otis Prue Remy Sana Theo Una Vera Wes Yusuf Zola").split()
LAST = ("Alder Birch Cole Dunn Ek Frost Gale Hart Imani Joshi Kerr Lund Marsh Ng Okafor Pike Quill Reyes "
        "Stone Tran Usher Voss Webb Xu Young Zhao").split()


def build(seed, letter):
    r = random.Random(seed)
    t = {}
    today = date(2026, 12, 1)

    t["crops"] = [dict(zip(("crop", "family", "days_to_harvest", "seed_cost", "price_per_kg"), c)) for c in CROPS]

    # drones: lead_id points back at drone_id, so it can be joined to itself
    names = ["Atlas", "Bolt", "Comet", "Dynamo", "Echo", "Flint", "Gizmo", "Halo", "Ion", "Jolt", "Kite", "Lumen"]
    leads = [None, 1, 1, 2, 2, 3, 3, 3, 4, 5, 6, 6]
    t["drones"] = []
    for i, n in enumerate(names):
        flights = r.randint(40, 260)
        kg = round(flights * r.uniform(8, 22), 1)
        if i in (10, 11):
            flights, kg = 0, 0.0
        t["drones"].append(dict(drone_id=i + 1, name=n, model=r.choice(["scout", "hauler", "sprayer"]),
                                lead_id=leads[i], battery_pct=r.randint(35, 100), flights=flights, kg_carried=kg))

    # plots: one row per tile
    t["plots"] = []
    pid = 0
    for y in range(H):
        for x in range(W):
            pid += 1
            crop = CROP_NAMES[(x // 3 + (y // 5) * 4) % 8] if r.random() < .72 else r.choice(CROP_NAMES)
            growth = 100 if r.random() < .34 else r.randint(5, 99)
            water = None if r.random() < .08 else r.randint(4, 98)
            batch = ("RX" if r.random() < .13 else r.choice(["HX", "GN", "BT"])) + f"-{r.randint(100, 999)}"
            t["plots"].append(dict(plot_id=pid, x=x, y=y, crop=crop, growth=growth, water=water,
                                   soil=r.choice(["clay", "loam", "loam", "sand"]), seed_batch=batch,
                                   planted_on=today - timedelta(days=r.randint(10, 150))))

    # put tiles exactly on the boundaries the levels ask about, so < and <= give different answers
    edges = [("water", 40, ("wheat", "potato")), ("water", 60, ("tomato", "potato", "wheat")), ("water", 30, None),
             ("water", 70, None), ("growth", 30, None), ("growth", 99, None)]
    free = [p for p in t["plots"] if p["growth"] < 99 and p["water"] is not None]
    for col, v, only in edges:
        p = next(q for q in r.sample(free, len(free)) if only is None or q["crop"] in only)
        p[col] = v
        free.remove(p)

    # harvests: one row per harvest, Feb to Nov
    t["harvests"] = []
    base = {"wheat": 38, "corn": 44, "carrot": 26, "potato": 52, "tomato": 21, "pumpkin": 60, "sunflower": 14, "cactus": 9}
    pa = {c: r.uniform(.25, .65) for c in CROP_NAMES}
    for i in range(1400):
        c = r.choices(CROP_NAMES, weights=[9, 8, 8, 7, 7, 5, 3, 1])[0]
        d = date(2026, 2, 1) + timedelta(days=int(r.triangular(0, 302, 205)))
        q = "A" if r.random() < pa[c] else ("B" if r.random() < .65 else "C")
        kg = round(base[c] * r.lognormvariate(0, .35) * {"A": 1.15, "B": 1, "C": .7}[q], 1)
        t["harvests"].append(dict(harvest_id=i + 1, plot_id=r.randint(1, W * H), crop=c, harvested_on=d, kg=kg,
                                  grade=q, drone_id=r.randint(1, 10)))

    # customers and orders. Some customers never order. Emails are messy on purpose.
    t["customers"] = []
    used = set()
    for i in range(90):
        while True:
            f, l = r.choice(FIRST), r.choice(LAST)
            if (f, l) not in used:
                used.add((f, l)); break
        dom = r.choice(["gmail.com", "gmail.com", "outlook.com", "farmmail.ca", "yahoo.ca"])
        em = f"{f}.{l}@{dom}"
        em = r.choice([em.lower(), em.upper(), "  " + em.lower(), em + " ", em])
        t["customers"].append(dict(customer_id=i + 1, name=f"{f} {l}", city=r.choice(CITIES), email=em,
                                   joined_on=date(2026, 1, 1) + timedelta(days=r.randint(0, 200)),
                                   referred_by=r.randint(1, i) if i > 3 and r.random() < .3 else None))
    buyers = r.sample(range(1, 91), 76)
    heavy = {b: r.expovariate(1) + .15 for b in buyers}
    t["orders"] = []
    for i in range(720):
        b = r.choices(buyers, weights=[heavy[x] for x in buyers])[0]
        j = t["customers"][b - 1]["joined_on"]
        d = j + timedelta(days=int((date(2026, 11, 30) - j).days * r.random() ** .8))
        c = r.choice(CROP_NAMES)
        size = r.choices(["small", "medium", "large"], weights=[5, 3, 2])[0]
        kg = {"small": 5, "medium": 15, "large": 40}[size] * r.uniform(.8, 1.3)
        t["orders"].append(dict(order_id=0, customer_id=b, crop=c, order_date=d, size=size, kg=round(kg, 1),
                                channel=r.choice(["app", "app", "phone", "stand"]),
                                status=r.choices(["delivered", "late", "cancelled"], weights=[80, 13, 7])[0]))
    t["orders"].sort(key=lambda o: (o["order_date"], o["customer_id"], o["crop"], o["kg"]))
    for i, o in enumerate(t["orders"]):
        o["order_id"] = i + 1

    # crop insurance: policies and claims. A policy can have several claims (the fan-out trap).
    t["policies"], t["claims"] = [], []
    cid = 0
    regions = {"north": 0.25, "south": -.15, "east": 0.0, "west": .1}
    for i in range(600):
        reg = r.choice(list(regions))
        irrigated = r.random() < .45
        prior = r.choices([0, 1, 2, 3], weights=[60, 25, 10, 5])[0]
        acres = round(r.lognormvariate(3.4, .5), 1)
        exposure = r.choice([1.0, 1.0, 1.0, .5, .25, .75])
        rate = math.exp(-1.15 + regions[reg] - .75 * irrigated + .42 * prior + .006 * acres)
        n = 0
        u, p, k = r.random(), math.exp(-rate * exposure), 0
        cum = p
        while u > cum and k < 6:
            k += 1; p *= rate * exposure / k; cum += p
        n = k
        start = date(2026, 1, 1) + timedelta(days=r.randint(0, 120))
        prem = round((220 + 9 * acres) * (1.25 if prior else 1) * r.uniform(.9, 1.1) * exposure, 2)
        t["policies"].append(dict(policy_id=i + 1, region=reg, acres=acres, irrigated=irrigated, prior_claims=prior,
                                  start_date=start, exposure=exposure, premium=prem, n_claims=n))
        for _ in range(n):
            cid += 1
            t["claims"].append(dict(claim_id=cid, policy_id=i + 1,
                                    claim_date=start + timedelta(days=r.randint(3, int(360 * exposure))),
                                    cause=r.choice(["hail", "drought", "pests", "flood"]),
                                    amount=round(r.lognormvariate(6.1, .95), 2)))

    # sensor_log: the loader re-sent some rows, so (plot_id, read_on) is not unique
    t["sensor_log"] = []
    k = 0
    for p in range(1, 31):
        for d in range(8):
            for rep in range(1 if r.random() < .75 else r.choice([2, 3])):
                k += 1
                t["sensor_log"].append(dict(log_id=0, plot_id=p, read_on=date(2026, 11, 20) + timedelta(days=d),
                                            moisture=r.randint(5, 95),
                                            loaded_at=datetime(2026, 11, 20, 6) + timedelta(days=d, minutes=rep * 37 + r.randint(0, 30))))
    r.shuffle(t["sensor_log"])
    for i, s in enumerate(t["sensor_log"]):
        s["log_id"] = i + 1

    # flight_days: which days each drone flew (streaks)
    t["flight_days"] = []
    for dr in range(1, 11):
        on = True
        for d in range(60):
            on = r.random() < (.86 if on else .4)
            if on:
                t["flight_days"].append(dict(drone_id=dr, flew_on=date(2026, 10, 1) + timedelta(days=d)))

    # frost_log: some months have none (the calendar problem)
    months = [1, 2, 3, 4, 10, 11, 12] if letter == "a" else [1, 2, 4, 5, 9, 11, 12]
    t["frost_log"] = [dict(frost_id=i + 1, frost_on=date(2025, r.choice(months), r.randint(1, 28))) for i in range(41)]
    for i, m in enumerate(months):
        t["frost_log"][i]["frost_on"] = date(2025, m, 5 + i)

    # trials: a designed field experiment. Truth is known, so lm() can be checked against it.
    t["trials"] = []
    slope = 1.6 if letter == "a" else 1.9
    for i in range(400):
        water, sun = round(r.uniform(5, 40), 1), round(r.uniform(4, 11), 1)
        soil, fert = r.choice(["clay", "loam", "sand"]), r.choice(["yes", "no"])
        yk = 12 + slope * water + 2.4 * sun + {"clay": 0, "loam": 9, "sand": -7}[soil]
        yk += (6 + .9 * water) * (fert == "yes") + r.gauss(0, 7)
        t["trials"].append(dict(trial_id=i + 1, water_l=water, sun_hours=sun, soil=soil, fertilized=fert, yield_kg=round(max(yk, 1), 1)))

    # stand_visits: an A/B test of the farm stand's sign
    t["stand_visits"] = []
    pa_, pb_ = (.182, .226) if letter == "a" else (.20, .236)
    for i in range(3000):
        s = "new" if r.random() < .5 else "old"
        b = r.random() < (pb_ if s == "new" else pa_)
        t["stand_visits"].append(dict(visit_id=i + 1, sign=s, bought=b, spend=round(r.lognormvariate(2.6, .5), 2) if b else 0.0))

    # market_raw: how data really arrives
    t["market_raw"] = []
    for c in CROPS:
        for mo in ("Sep", "Oct", "Nov"):
            t["market_raw"].append({"Crop Name": r.choice([c[0].title(), c[0].upper(), " " + c[0]]), "Month": mo,
                                    "Price ($/kg)": f"${c[4] * r.uniform(.85, 1.2):.2f}",
                                    "Kg Sold": f"{r.randint(900, 5200):,}"})

    # rain_wide: one column per month
    t["rain_wide"] = [dict(zone=z, jun=r.randint(40, 120), jul=r.randint(30, 110), aug=r.randint(20, 100), sep=r.randint(35, 130))
                      for z in ("hill", "creek", "ridge", "barn")]
    return t


def write(letter, t):
    out = ROOT / "data" / letter
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    for name, rows in t.items():
        with open(out / f"{name}.csv", "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0]))
            w.writeheader()
            for row in rows:
                w.writerow({k: ("" if v is None else str(v).lower() if isinstance(v, bool) else v) for k, v in row.items()})
    if BANK.exists():
        lines = BANK.read_text().splitlines()
        if letter == "b":
            rr = random.Random(5)
            lines = [lines[0]] + [l for l in lines[1:] if rr.random() < .7]
        (out / "bank.csv").write_text("\n".join(lines) + "\n")
    else:
        print(f"! {BANK} not found: the bank-data boss levels will not work until you pass its path.")
    env = {k: v for k, v in os.environ.items() if k not in ("AI_AGENT", "CLAUDECODE")}
    raw_text = ", all_varchar=true"
    sql = "".join(f"CREATE TABLE {p.stem} AS SELECT * FROM read_csv('{p.name}', header=true, sample_size=-1"
                  f"{raw_text if p.stem == 'market_raw' else ''});\n" for p in sorted(out.glob("*.csv")))
    # premium and amount are money: keep them exact enough for totals to match everywhere
    subprocess.run(["duckdb", "farm.duckdb"], input=sql, text=True, check=True, cwd=out, env=env, stdout=subprocess.DEVNULL)
    # R reads one .rds per table, already typed
    subprocess.run(["Rscript", "-e", r'''
suppressMessages(library(tidyverse))
f <- list.files(".", "[.]csv$")
tb <- lapply(f, function(p) if (p == "bank.csv") read_delim(p, ";", show_col_types = FALSE) else
  if (p == "market_raw.csv") read_csv(p, col_types = cols(.default = "c"), trim_ws = FALSE) else
  read_csv(p, show_col_types = FALSE, trim_ws = FALSE))
for (i in seq_along(f)) {
  d <- as_tibble(as.data.frame(tb[[i]])); attr(d, "spec") <- NULL
  saveRDS(d, sub("[.]csv$", ".rds", f[i]))
}'''], check=True, cwd=out)


for letter, seed in (("a", 20261221), ("b", 777)):
    write(letter, build(seed, letter))
    print(f"farm {letter} built")
