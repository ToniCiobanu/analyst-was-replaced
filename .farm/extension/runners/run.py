"""Runs one Python level. argv[1] is a JSON job file. The value of the last line is the answer."""
import ast, contextlib, io, json, math, os, sys, traceback, warnings

job = json.load(open(sys.argv[1]))
os.chdir(job["root"])
sys.path.insert(0, job["root"])


def cell(v):
    import pandas as pd
    if v is None or v is pd.NaT or v is pd.NA:
        return None
    if hasattr(v, "item"):
        v = v.item()
    if isinstance(v, float):
        return None if math.isnan(v) else (v if math.isfinite(v) else str(v))
    if isinstance(v, (bool, int, str)):
        return v
    if hasattr(v, "isoformat"):
        return v.isoformat().replace("T", " ")
    return str(v)


def table(v):
    import pandas as pd
    if isinstance(v, pd.Series):
        plain = isinstance(v.index, pd.RangeIndex) or v.index.name is None and v.index.dtype.kind in "iu"
        v = v.to_frame("value") if plain else v.rename("value").rename_axis("name").reset_index()
    if isinstance(v, pd.DataFrame):
        if isinstance(v.columns, pd.MultiIndex):
            raise ValueError("Your columns are stacked two levels deep. Name each one: agg(total=('kg', 'sum')).")
        if v.index.name is not None or isinstance(v.index, pd.MultiIndex):
            v = v.reset_index()
        cols = [str(c) for c in v.columns]
        rows = [[cell(x) for x in r] for r in v.head(60000).itertuples(index=False, name=None)]
        return dict(type="table", columns=cols, rows=rows, total=len(v))
    if isinstance(v, dict):
        return dict(type="table", columns=["name", "value"], rows=[[cell(k), cell(x)] for k, x in v.items()], total=len(v))
    if isinstance(v, (list, tuple, set)):
        return dict(type="table", columns=["value"], rows=[[cell(x)] for x in v], total=len(v))
    if callable(v):
        raise ValueError("Your last line is a function you never called. Add the brackets.")
    return dict(type="table", columns=["value"], rows=[[cell(v)]], total=1)


def run(code, farm, probe):
    os.environ["FARM_DATA"] = f"data/{farm}"
    sys.modules.pop("farm", None)
    out, ns = io.StringIO(), {"__name__": "__level__"}
    warned = []
    try:
        with contextlib.redirect_stdout(out), warnings.catch_warnings(record=True) as warned:
            warnings.simplefilter("always")
            tree = ast.parse(code, "level.py")
            if not tree.body:
                raise ValueError("There's no code in the file yet.")
            last = tree.body[-1]
            expr = None
            if isinstance(last, ast.Expr):
                expr = tree.body.pop().value
            elif isinstance(last, ast.Assign) and isinstance(last.targets[0], ast.Name):
                expr = ast.copy_location(ast.Name(last.targets[0].id, ast.Load()), last)
            exec(compile(tree, "level.py", "exec"), ns)
            value = eval(compile(ast.Expression(expr), "level.py", "eval"), ns) if expr is not None else None
            if probe:
                rows = []
                for call in probe.strip().splitlines():
                    got = eval(compile(call, "test", "eval"), ns)
                    shown = call if len(call) < 60 else call[:57] + "..."
                    rows.append([shown, json.dumps(got, sort_keys=False, default=str) if not isinstance(got, dict)
                                 else json.dumps(sorted((str(k), v) for k, v in got.items()), default=str)])
                res = dict(type="table", columns=["call", "result"], rows=rows, total=len(rows))
            elif expr is None and isinstance(last, (ast.Import, ast.ImportFrom)):
                raise ValueError("There's no answer yet. Write your code below the import.")
            elif expr is None:
                raise ValueError("Your last line doesn't give a value. End with the table, list or number you want to return.")
            elif value is None:
                raise ValueError("Your last line gave None. End with the table, list or number you want to return.")
            else:
                res = table(value)
    except SyntaxError as e:
        res = dict(type="error", message=f"SyntaxError: {e.msg}", line=e.lineno)
    except BaseException as e:
        line = None
        for f in traceback.extract_tb(e.__traceback__):
            if f.filename == "level.py":
                line = f.lineno
        res = dict(type="error", message=f"{type(e).__name__}: {e}" if not (isinstance(e, ValueError) and line is None) else str(e), line=line)
    res["console"] = out.getvalue()[:4000]
    res["warnings"] = list(dict.fromkeys(str(w.message).split("\n")[0] for w in warned))[:3]
    return res


# ---- stories: the same code, one step at a time, with a few real rows from each step ----
FILTERS = {"head", "tail", "nlargest", "nsmallest", "drop_duplicates", "dropna", "query"}


def frame_of(v):
    import pandas as pd
    if isinstance(v, pd.Series):
        plain = isinstance(v.index, pd.RangeIndex) or (v.index.name is None and v.index.dtype.kind in "iu")
        return v.to_frame(v.name if isinstance(v.name, str) else "value") if plain else v.rename("value").rename_axis(v.index.name or "name").reset_index()
    if isinstance(v, pd.DataFrame):
        return v.reset_index() if v.index.name is not None or isinstance(v.index, pd.MultiIndex) else v
    if isinstance(v, list) and v and all(isinstance(x, dict) for x in v):
        return pd.DataFrame(v)
    if isinstance(v, (list, tuple)):
        return pd.DataFrame({"value": list(v)})
    if isinstance(v, dict):
        return pd.DataFrame({"name": list(v), "value": list(v.values())})
    return None


def grid(df, pos, keys, words, name="", state=None, g=None, fresh=(), total=None, most=6):
    nm = [str(c) for c in df.columns]
    used = [c for c in nm if c in words or c in fresh]
    show = nm if len(nm) <= most else [c for c in nm if c in list(dict.fromkeys(used + nm))[:max(4, min(most, len(used)))]]
    rows = []
    for j, p in enumerate(pos):
        r = dict(k=keys[p], c=[cell(df.iloc[p, nm.index(c)]) for c in show])
        if state is not None: r["s"] = state[j]
        if g is not None: r["g"] = g[j]
        rows.append(r)
    return dict(name=name, cols=[dict(k="0." + c, name=c, fresh=c in fresh) for c in show], rows=rows, more=max(0, (len(df) if total is None else total) - len(pos)))


def span(n):
    return [n.lineno, n.col_offset, n.end_lineno, n.end_col_offset]


def chain_of(e):
    """a.b(c).d -> the steps, innermost first, each as (node, the part that is new)."""
    steps = []
    while True:
        if isinstance(e, ast.Call) and isinstance(e.func, ast.Attribute):
            steps.append((e, "." + e.func.attr, e.func.value)); e = e.func.value
        elif isinstance(e, ast.Subscript):
            steps.append((e, "[ ]", e.value)); e = e.value
        elif isinstance(e, ast.Attribute):
            steps.append((e, "." + e.attr, e.value)); e = e.value
        else:
            return [(e, None, None)] + steps[::-1]


def tell_chain(e, ns, words, src):
    import pandas as pd
    frames, st, ch = [], [], chain_of(e)
    if len(ch) > 1 and isinstance(ch[0][0], ast.Name) and ch[0][0].id == "pd":  # pd.Series([...]) is one thing, not a step
        ch = [(ch[1][0], None, None)] + ch[2:]
    if len(ch) > 1 and ch[1][1] == ".loc" and len(ch) > 2:  # df.loc[mask, cols] is one step
        n = ch[2][0]; ch = [ch[0], (n, ".loc", ch[0][0])] + ch[3:]
    prev = None
    for i, (node, tag, inner) in enumerate(ch):
        if tag is None:
            v = eval(compile(ast.Expression(node), "level.py", "eval"), ns)
        else:
            fields = {f: getattr(node, f) for f in node._fields}
            new = type(node)(**fields); ast.copy_location(new, node)
            put = ast.copy_location(ast.Name("_prev", ast.Load()), inner)
            if isinstance(node, ast.Call):
                new.func = ast.copy_location(ast.Attribute(put, node.func.attr, ast.Load()), node.func)
            elif tag == ".loc":
                new.value = ast.copy_location(ast.Attribute(put, "loc", ast.Load()), node)
            else:
                new.value = put
            ns["_prev"] = prev
            v = eval(compile(ast.Expression(new), "level.py", "eval"), ns)
        end = [node.end_lineno, node.end_col_offset]
        at = span(node) if inner is None else [inner.end_lineno, inner.end_col_offset] + end
        st.append(dict(v=v, tag=tag, at=at, node=node, text=ast.get_source_segment(src, node)))
        prev = v
    from pandas.api.typing import DataFrameGroupBy, SeriesGroupBy
    grouped = (DataFrameGroupBy, SeriesGroupBy)
    shown = [s for s in st if isinstance(s["v"], grouped) or frame_of(s["v"]) is not None or not callable(s["v"])]
    st, out = [], None
    for s in shown:  # accessors such as .str and .dt are not steps of their own
        if type(s["v"]).__name__ in ("StringMethods", "DatetimeProperties", "CombinedDatetimelikeProperties"):
            hold = s["at"][:2]; st and st[-1].setdefault("hold", hold); continue
        if st and st[-1].pop("hold", None): s["tag"] = ".str" + (s["tag"] or "")
        st.append(s)
    for i, s in enumerate(st):  # give every row a key that follows it from step to step
        v, p = s["v"], st[i - 1] if i else None
        if isinstance(v, grouped):
            base = p["v"]; s.update(kind="group", df=p["df"] if p["kind"] != "group" else p["df"], keys=p["keys"], n=len(p["df"]))
            s["gid"] = p["gid"] if p["kind"] == "group" else [int(x) for x in v.ngroup()]; s["by"] = [str(k) for k in (v.keys if isinstance(v.keys, list) else [v.keys])] if p["kind"] != "group" else p["by"]; continue
        df = frame_of(v)
        if df is None:
            s.update(kind="value", df=pd.DataFrame({"value": [v]}), keys=["one"], n=1); continue
        s.update(kind="table", df=df, n=len(df), keys=[f"s{i}_{j}" for j in range(len(df))])
        if p is None or p["kind"] == "value": continue
        P = p["df"]
        if p["kind"] == "group":
            if s["tag"] in (".head", ".tail"):
                where = {ix: j for j, ix in enumerate(P.index)}; s["keys"] = [p["keys"][where[ix]] for ix in df.index]
            elif len(df) == len(set(p["gid"])): s["map"] = p["gid"]
        elif isinstance(v, (pd.DataFrame, pd.Series)) and df.index.is_unique and P.index.is_unique and s["tag"] not in (".merge", ".reset_index", ".pivot_table", ".sum", ".mean") and set(df.index) <= set(P.index) and not (isinstance(v, pd.Series) and v.index.dtype.kind == "O"):
            where = {ix: j for j, ix in enumerate(P.index)}; s["keys"] = [p["keys"][where[ix]] for ix in df.index]
        elif len(df) == len(P) and s["tag"] in (".merge", ".reset_index", ".round"): s["keys"] = p["keys"]
    want = [None] * len(st)
    for i in range(len(st) - 1, -1, -1):
        s = st[i]
        if i == len(st) - 1: want[i] = list(range(min(7, s["n"]))) if s["kind"] != "group" else []; continue
        nx, w = st[i + 1], want[i + 1]
        if s["kind"] == "group" and "map" in nx:
            pick = w[:3]; want[i] = [j for g in pick for j in [k for k, x in enumerate(s["gid"]) if x == g][:3 if len(pick) > 2 else 4]]
        elif nx["kind"] == "group": want[i] = sorted(w)
        elif nx["kind"] == "value": want[i] = list(range(min(7, s["n"])))
        else:
            where = {k: j for j, k in enumerate(s["keys"])}; keep = [where[nx["keys"][j]] for j in w if nx["keys"][j] in where]
            gone = [j for j, k in enumerate(s["keys"]) if k not in set(nx["keys"])][:3] if keep else []
            want[i] = sorted(set(keep + gone)) or list(range(min(6, s["n"])))
    for i, s in enumerate(st):
        p, w, tag = st[i - 1] if i else None, want[i], s["tag"]; name = (tag or "").lstrip("."); base = dict(text=s["text"], at=s["at"], n=s["n"])
        if s["kind"] == "group":
            if p["kind"] == "group": continue
            ids = sorted({s["gid"][j] for j in w}); order = sorted(w, key=lambda j: s["gid"][j]); g = grid(s["df"], order, s["keys"], words | set(s["by"]), g=[ids.index(s["gid"][j]) for j in order], total=len(order))
            first = {x: s["gid"].index(x) for x in ids}; g["tails"] = [dict(name=", ".join(str(cell(s["df"][b].iloc[first[x]])) for b in s["by"] if b in s["df"]), n=s["gid"].count(x)) for x in ids]
            frames.append({**base, "tag": name, "verb": "piles", "was": s["n"], "n": len(set(s["gid"])), "unit": "pile", "keys": s["by"], "hot": ["0." + b for b in s["by"]], "grids": [g]}); continue
        if p is None:
            frames.append({**base, "tag": s["text"] if len(s["text"]) < 22 else "start", "verb": "start", "cols": len(s["df"].columns), "grids": [grid(s["df"], w, s["keys"], words, name=s["text"] if len(s["text"]) < 30 else "")]}); continue
        if s["kind"] == "value":
            into = {p["keys"][j]: "one" for j in want[i - 1]}; frames.append({**base, "tag": name, "verb": "vsquash", "fn": name, "into": into, "grids": [grid(s["df"], [0], s["keys"], words, fresh=["value"])]}); continue
        pc = [str(c) for c in p["df"].columns]; sc = [str(c) for c in s["df"].columns]; same = s["n"] == p["n"]
        fresh = [c for c in sc if c not in pc or (same and p["kind"] == "table" and not s["df"][c].reset_index(drop=True).equals(p["df"][c].reset_index(drop=True)) and s["keys"] == p["keys"])]
        inn = set(p["keys"]); alive = set(s["keys"])
        if s["n"] < p["n"] and s["keys"][:1] and s["keys"][0] in inn and "map" not in s:
            pw = want[i - 1]; frames.append({**base, "tag": name if tag != "[ ]" else "mask", "verb": "keep", "fn": name, "was": p["n"], "test": True, "grids": [grid(p["df"], pw, p["keys"], words, state=["keep" if p["keys"][j] in alive else "drop" for j in pw], total=p["n"])]})
            if i == len(st) - 1 or sc != pc: frames.append({**base, "tag": "result", "verb": "result", "grids": [grid(s["df"], w, s["keys"], words)]})
            continue
        if "map" in s:
            pw = want[i - 1]; ids = sorted({s["map"][j] for j in pw}); into = {p["keys"][j]: s["keys"][s["map"][j]] for j in pw}
            frames.append({**base, "tag": name, "verb": "squash", "fn": name, "was": p["n"], "into": into, "fresh": [c for c in sc if c not in p["by"]], "grids": [grid(s["df"], w, s["keys"], words, fresh=[c for c in sc if c not in p["by"]], g=[ids.index(j) if j in ids else None for j in w])]}); continue
        if tag == ".merge":
            try:
                call = s["node"]; right = eval(compile(ast.Expression(call.args[0]), "level.py", "eval"), ns); on = next(ast.literal_eval(k.value) for k in call.keywords if k.arg == "on"); on = on if isinstance(on, list) else [on]
                pw = want[i - 1]; lk = [tuple(p["df"][b].iloc[j] for b in on) for j in pw]; rk = list(right[on].itertuples(index=False, name=None)); rw = [j for j, k in enumerate(rk) if k in set(lk)][:9]; rw += [j for j in range(len(rk)) if j not in rw and rk[j] not in set(lk)][:1]
                rkeys = [f"r{i}_{j}" for j in range(len(right))]; links = [[p["keys"][a], rkeys[b]] for x, a in enumerate(pw) for b in rw if lk[x] == rk[b]]
                rg = grid(right, rw, rkeys, words | set(on), name=ast.get_source_segment(src, call.args[0]), most=3, state=["" if rk[b] in set(lk) else "dim" for b in rw]); rg["more"] = None
                frames.append({**base, "tag": "merge", "verb": "link", "fn": "merge", "by": on, "n": p["n"], "links": links, "grids": [grid(p["df"], pw, p["keys"], words | set(on), name="left", most=3), rg]})
            except Exception:
                pass
            frames.append({**base, "tag": "matched", "verb": "joined", "fn": "merge", "was": p["n"], "grids": [grid(s["df"], w, s["keys"], words | set(fresh), fresh=fresh, name="joined")]}); continue
        verb = {"sort_values": "arrange", "assign": "mutate"}.get(name, "select" if tag in ("[ ]", ".loc") else name)
        frames.append({**base, "tag": name if tag != "[ ]" else "columns", "verb": verb, "fn": name, "was": p["n"], "fresh": fresh, "grids": [grid(s["df"], w, s["keys"], words | set(fresh), fresh=[] if verb in ("select", "arrange") else fresh)]})
    return frames


def tell_list(e, ns, words, src):
    """[expr for x in things if cond]"""
    gen = e.generators[0]; things = list(eval(compile(ast.Expression(gen.iter), "level.py", "eval"), ns)); df = frame_of(things); keys = [f"t{j}" for j in range(len(things))]
    ev = lambda node, x: eval(compile(ast.Expression(ast.fix_missing_locations(ast.Lambda(ast.arguments([], [ast.arg(gen.target.id)], None, [], [], None, []), node))), "level.py", "eval"), ns)(x)
    ok = [all(ev(c, x) for c in gen.ifs) for x in things]; yes = [j for j, k in enumerate(ok) if k]; no = [j for j, k in enumerate(ok) if not k]; pos = sorted(yes[:5] + no[:3]) if gen.ifs else yes[:6]
    it = ast.get_source_segment(src, gen.iter); f = [dict(tag="for", verb="loop", text=ast.get_source_segment(src, gen.target), of=it, at=span(gen.target)[:2] + span(gen.iter)[2:], n=len(things), grids=[grid(df, pos, keys, words, name=it)])]
    if gen.ifs:
        f.append(dict(tag="if", verb="keep", fn="if", text=ast.get_source_segment(src, gen.ifs[0]), at=span(gen.ifs[0]), n=len(yes), was=len(things), test=True, grids=[grid(df, pos, keys, words, state=["keep" if ok[j] else "drop" for j in pos], total=len(things))]))
    vals = frame_of([ev(e.elt, things[j]) for j in yes])
    f.append(dict(tag="[ ... ]", verb="collect", text=ast.get_source_segment(src, e.elt), at=span(e.elt), n=len(yes), grids=[dict(name="your list", cols=[dict(k="0.v", name="value", fresh=True)], rows=[dict(k=keys[yes[j]], c=[cell(vals.iloc[j, 0])]) for j in range(min(6, len(yes)))], more=max(0, len(yes) - 6))]))
    return f


def tell_trace(code, tree, ns, demo):
    """Run one small call and note every line, so the loop can be drawn turn by turn."""
    shots, loops = [], {}
    for n in ast.walk(tree):
        if isinstance(n, ast.For):
            it = n.iter.args[0] if isinstance(n.iter, ast.Call) and getattr(n.iter.func, "id", "") == "enumerate" and n.iter.args else n.iter
            if isinstance(it, ast.Name): loops[n.lineno] = it.id

    def look(v):
        if isinstance(v, dict): return dict(t="dict", items=[[cell(k), look(x)["v"] if not isinstance(x, (list, dict, set)) else str(x)] for k, x in list(v.items())[:10]])
        if isinstance(v, (list, tuple, set)): return dict(t="set" if isinstance(v, set) else "list", items=[cell(x) if not isinstance(x, (list, dict)) else str(x) for x in list(v)[:12]])
        return dict(t="value", v=cell(v) if not callable(v) else "function")
    turn = {}

    def spy(fr, ev, arg):
        if fr.f_code.co_filename != "level.py" or fr.f_code.co_name.startswith("<"): return None
        if len(shots) > 60: return None
        if ev == "line" and fr.f_lineno in loops: turn[fr.f_lineno] = turn.get(fr.f_lineno, -1) + 1
        if ev in ("line", "return"):
            shots.append(dict(line=fr.f_lineno, ev=ev, ptr={loops[k]: v for k, v in turn.items()}, vars=[[k, look(v)] for k, v in fr.f_locals.items() if not callable(v)], ret=look(arg) if ev == "return" else None))
        return spy
    call = compile(demo, "demo", "eval"); sys.settrace(spy)
    try: eval(call, ns)
    finally: sys.settrace(None)
    return [dict(tag="return" if x["ev"] == "return" else f"line {x['line']}", verb="trace", demo=demo, line=x["line"], trace=x, at=None, grids=[]) for x in shots]


def story(code, demo):
    os.environ["FARM_DATA"] = "data/a"; sys.modules.pop("farm", None)
    ns, frames, out = {"__name__": "__level__"}, [], io.StringIO()
    with contextlib.redirect_stdout(out), warnings.catch_warnings():
        warnings.simplefilter("ignore"); tree = ast.parse(code, "level.py"); words = {n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)} | {k.arg for n in ast.walk(tree) if isinstance(n, ast.Call) for k in n.keywords if k.arg}
        body = tree.body; last = body[-1]
        if demo and any(isinstance(n, ast.FunctionDef) for n in body):
            exec(compile(tree, "level.py", "exec"), ns); return tell_trace(code, tree, ns, demo)
        if isinstance(last, ast.Expr) and isinstance(last.value, ast.Name) and len(body) > 1 and isinstance(body[-2], ast.Assign): body = body[:-1]; last = body[-1]
        for n in body[:-1]:
            exec(compile(ast.Module([n], []), "level.py", "exec"), ns)
            if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name):
                nm = n.targets[0].id; df = frame_of(ns[nm])
                if df is not None: frames.append(dict(tag=nm, verb="made", kind="table", text=nm, at=span(n), n=len(df), grids=[grid(df, list(range(min(5, len(df)))), [f"{nm}_{j}" for j in range(len(df))], words, name=nm)]))
        e = last.value if isinstance(last, (ast.Expr, ast.Assign)) else None
        if e is None: raise ValueError("nothing to show")
        return frames + (tell_list(e, ns, words, code) if isinstance(e, ast.ListComp) else tell_chain(e, ns, words, code))


if job.get("mode") == "story":
    try:
        done = {"frames": story(job["code"], job.get("demo"))}
    except BaseException as e:
        done = {"error": f"{type(e).__name__}: {e} {traceback.format_exc()[-600:]}"}
    json.dump(done, open(job["out"], "w")); sys.exit()

result = {"player": run(job["code"], "a", job.get("probe"))}
if result["player"]["type"] != "error" and job.get("ref"):
    result["ref"] = run(job["ref"], "a", job.get("probe"))
    result["playerB"] = run(job["code"], "b", job.get("probe"))
    result["refB"] = run(job["ref"], "b", job.get("probe"))
json.dump(result, open(job["out"], "w"))
