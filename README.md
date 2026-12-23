# The Analyst Was Replaced

Learn SQL, R and Python by flying a farm drone. The rows your code returns are the tiles the drone visits, and every lesson is an animation. 114 levels in 9 worlds, from `SELECT` to window functions, dplyr, ggplot2, regression and pandas.

![Your code on the left, the farm on the right. Yellow rings mark the tiles to reach.](.farm/look-goal.png)

Play it in a browser or inside VS Code. Both share the same save file.

## What you need

Linux or macOS, with:

- [Node.js](https://nodejs.org) 20 or newer (browser version only)
- the [DuckDB](https://duckdb.org) command line tool
- for the R levels: R with `install.packages(c("tidyverse", "broom", "rsample", "yardstick"))`
- for the Python levels: Python 3 with pandas

```bash
git clone https://github.com/ToniCiobanu/analyst-was-replaced.git
cd analyst-was-replaced
python3 -m venv .farm/venv && .farm/venv/bin/pip install pandas
```

The first worlds are all SQL, so you can add R and Python later.

## Play in a browser

```bash
node .farm/web/server.js
```

![On a phone: the farm on top, your code below it, and a row of code keys above the keyboard.](.farm/look-phone.png)

It works on phones too, with a row of code keys above the keyboard.

Open http://localhost:8790 and paste the key from `.farm/web/key`, which is made the first time you run it.

**Keep that key private.** The game runs any code typed into it, so anyone with the key can run code on your computer. It only listens on your own machine. Don't put it on the public internet.

## Play in VS Code

```bash
python3 .farm/tools/install.py
```

Run that from VS Code's terminal, then open this folder in VS Code and the game starts.

## More

- [How to play, and the map of worlds](START_HERE.md)
- [Change the game or add levels](.farm/README.md) (spoilers: it sits next to the answers)

The farm's customers, emails and orders are made up. The `bank` table is real: it's the [Bank Marketing dataset](https://archive.ics.uci.edu/dataset/222/bank+marketing) (S. Moro, P. Rita and P. Cortez, UCI Machine Learning Repository, CC BY 4.0).

A fan project inspired by the game [The Farmer Was Replaced](https://store.steampowered.com/app/2060160/The_Farmer_Was_Replaced/), and not connected to it. The browser version includes Microsoft's [Monaco Editor](https://github.com/microsoft/monaco-editor) (MIT license, in `.farm/web/vs`).
