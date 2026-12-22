# A warm R process. Packages are loaded (not attached) once, then every run happens in a
# fork, so each run starts clean but fast. One JSON job path per line on stdin.
suppressPackageStartupMessages({
  for (p in c("jsonlite", "rlang", "dplyr", "tidyr", "ggplot2", "stringr", "lubridate", "forcats", "purrr", "readr",
              "tibble", "broom", "janitor", "rsample", "yardstick", "ragg", "scales"))
    requireNamespace(p, quietly = TRUE)
})
options(cli.num_colors = 1L, crayon.enabled = FALSE, width = 90, warn = 1, tidyverse.quiet = TRUE, readr.show_col_types = FALSE)

clean <- function(x) gsub("\033\\[[0-9;]*m", "", x)

as_table <- function(v) {
  if (inherits(v, c("lm", "glm", "htest"))) v <- broom::tidy(v)
  if (inherits(v, "table")) v <- as.data.frame(v, stringsAsFactors = FALSE)
  if (is.matrix(v)) v <- as.data.frame(v)
  if (is.list(v) && !is.data.frame(v)) {
    ok <- all(vapply(v, function(e) is.atomic(e) && length(e) == 1, NA))
    if (!ok) stop("Your last line gave a list. End with a table, a vector or a single value.", call. = FALSE)
    v <- unlist(v)
  }
  if (is.atomic(v) && !is.null(v)) {
    v <- if (is.null(names(v))) data.frame(value = as.vector(v)) else data.frame(name = names(v), value = unname(v))
  }
  if (!is.data.frame(v)) stop(sprintf("Your last line gave a %s. End with a table, a vector or a single value.", class(v)[1]), call. = FALSE)
  v <- as.data.frame(dplyr::ungroup(v))
  for (i in seq_along(v)) {
    c1 <- v[[i]]
    if (is.list(c1)) stop(sprintf("Column `%s` holds lists. Each cell should be one value.", names(v)[i]), call. = FALSE)
    if (inherits(c1, "difftime")) c1 <- as.numeric(c1)
    if (is.factor(c1) || inherits(c1, c("Date", "POSIXt"))) c1 <- as.character(c1)
    if (is.numeric(c1)) c1 <- as.vector(unclass(c1))
    v[[i]] <- c1
  }
  cols <- names(v); n <- nrow(v)
  v <- utils::head(v, 60000)
  list(type = "table", columns = I(cols), total = n, cells = lapply(unname(as.list(v)), I))
}

aes_vars <- function(m) lapply(m, function(q) rlang::as_label(q))

plot_spec <- function(p, png) {
  if (!is.null(png)) ggplot2::ggsave(png, p, device = ragg::agg_png, width = 7.4, height = 4.6, dpi = 170, bg = "white")
  b <- ggplot2::ggplot_build(p)
  maps <- c(aes_vars(p$mapping), unlist(lapply(p$layers, function(l) aes_vars(l$mapping)), recursive = FALSE))
  geoms <- vapply(p$layers, function(l) class(l$geom)[1], "")
  bars <- NULL
  if (length(geoms) && geoms[1] %in% c("GeomCol", "GeomBar")) {
    d <- b$data[[1]]
    bars <- if (isTRUE(d$flipped_aes[1])) d$xmax - d$xmin else d$ymax - d$ymin
  }
  sc <- vapply(p$scales$scales, function(s) {
    tr <- tryCatch(s$get_transformation()$name, error = function(e) "")
    lab <- tryCatch(paste(s$get_labels(c(0.1, 0.2)), collapse = " "), error = function(e) "")
    paste(tr, if (grepl("%", lab)) "percent" else "")
  }, "")
  title <- tryCatch(ggplot2::get_labs(p)$title, error = function(e) p$labels$title)
  list(type = "plot", geoms = I(geoms), vars = I(unique(unlist(maps))), title = if (is.null(title)) "" else as.character(title)[1],
       facets = I(tryCatch(names(p$facet$params$facets), error = function(e) character()) %||% character()),
       scales = I(sc), bars = I(sort(round(as.numeric(bars), 6))))
}
`%||%` <- function(a, b) if (is.null(a)) b else a

run_code <- function(code, farm, png = NULL) {
  Sys.setenv(FARM_DATA = file.path("data", farm))
  source("farm.R")   # the farm's tables are always there, like an attached package
  env <- new.env(parent = globalenv())
  line <- NA; warns <- character()
  fail <- function(e) {
    msg <- tryCatch(rlang::cnd_message(e), error = function(x) conditionMessage(e))
    msg <- clean(paste(msg, collapse = "\n"))
    m <- regmatches(msg, regexec("<text>:([0-9]+):[0-9]+:", msg))[[1]]
    if (length(m) == 2) { line <<- as.integer(m[2]); msg <- sub("<text>:[0-9]+:[0-9]+: ", "", msg) }
    list(type = "error", message = msg, line = line)
  }
  out <- utils::capture.output(res <- tryCatch(withCallingHandlers({
    ex <- parse(text = code, keep.source = TRUE)
    if (!length(ex)) stop("There's no code in the file yet.", call. = FALSE)
    src <- attr(ex, "srcref"); last <- NULL; shown <- FALSE
    for (i in seq_along(ex)) {
      line <- as.integer(src[[i]][1])
      r <- withVisible(eval(ex[[i]], env)); last <- r$value
      if (i < length(ex) && r$visible && !ggplot2::is_ggplot(last)) print(last)
    }
    setup <- function(e) is.call(e) && as.character(e[[1]])[1] %in% c("source", "library", "set.seed")
    if (setup(ex[[length(ex)]])) stop("There's no answer yet. Write your code below the setup lines.", call. = FALSE)
    if (ggplot2::is_ggplot(last)) plot_spec(last, png)
    else if (is.function(last)) stop("Your last line made a function but didn't use it. End with the result you want to return.", call. = FALSE)
    else if (is.null(last)) stop("Your last line didn't return anything. End with the table or number you want.", call. = FALSE)
    else as_table(last)
  }, warning = function(w) { warns <<- c(warns, clean(conditionMessage(w))); invokeRestart("muffleWarning") },
     message = function(m) invokeRestart("muffleMessage")), error = fail))
  res$console <- paste(utils::head(clean(out), 60), collapse = "\n")
  res$warnings <- I(utils::head(unique(warns), 3))
  res
}


# ---- stories: the same code, one step at a time, with a few real rows from each step ----
cell_of <- function(x) if (is.factor(x) || inherits(x, c("Date", "POSIXt"))) as.character(x) else if (inherits(x, "difftime")) as.numeric(x) else if (is.list(x)) rep("...", length(x)) else as.vector(x)
as_df <- function(v) { v <- as.data.frame(dplyr::ungroup(v)); rownames(v) <- NULL; v }

grid_of <- function(df, idx, rid, words, name = "", state = NULL, g = NULL, fresh = character(), total = nrow(df), max = 6, from = NULL, hide = 0) {
  nm <- names(df); used <- nm[nm %in% c(words, fresh)]
  show <- if (length(nm) <= max) nm else nm[nm %in% utils::head(unique(c(used, nm)), max(4, min(max, length(used))))]
  cells <- lapply(df[idx, show, drop = FALSE], cell_of)
  rows <- lapply(seq_along(idx), function(j) {
    r <- list(k = rid[idx[j]], c = lapply(cells, function(col) { v <- col[[j]]; if (is.numeric(v) && !is.finite(v)) (if (is.na(v)) NA else as.character(v)) else v }) |> unname())
    if (!is.null(state)) r$s <- state[j]
    if (!is.null(g)) r$g <- g[j]
    if (!is.null(from)) r$cf <- I(from(idx[j], show))
    r
  })
  list(name = name, cols = lapply(show, function(n) list(k = paste0("0.", n), name = n, fresh = n %in% fresh)), rows = rows, more = max(0, total - length(idx) - hide))
}

segments <- function(pd, lines) {   # cut one expression at its top-level pipes and plus signs
  t <- pd[pd$terminal & pd$token != "COMMENT", ]; t <- t[order(t$line1, t$col1), ]
  open <- t$token %in% c("'('", "'['", "'{'", "LBB"); shut <- t$token %in% c("')'", "']'", "'}'")
  d <- cumsum(open + (t$token == "LBB")) - cumsum(shut); inner <- d - open - (t$token == "LBB") + 0
  name <- NULL; a <- which(t$token %in% c("LEFT_ASSIGN", "EQ_ASSIGN") & d == 0)
  if (length(a)) { name <- t$text[1]; keep <- seq_len(nrow(t)) > a[1]; t <- t[keep, ]; d <- d[keep] }
  cut <- which(d == 0 & (t$token == "PIPE" | (t$token == "SPECIAL" & t$text == "%>%") | t$token == "'+'"))
  b <- c(0, cut, nrow(t) + 1)
  segs <- lapply(seq_len(length(b) - 1), function(i) {
    x <- t[(b[i] + 1):(b[i + 1] - 1), ]; f <- x[1, ]; l <- x[nrow(x), ]
    txt <- if (f$line1 == l$line2) substr(lines[f$line1], f$col1, l$col2) else paste(c(substring(lines[f$line1], f$col1), if (l$line2 - f$line1 > 1) lines[(f$line1 + 1):(l$line2 - 1)], substr(lines[l$line2], 1, l$col2)), collapse = "\n")
    fn <- x$text[x$token == "SYMBOL_FUNCTION_CALL"]
    list(text = txt, at = c(f$line1, f$col1, l$line2, l$col2), verb = if (length(fn)) fn[1] else "", op = if (i == 1) "" else if (t$token[cut[i - 1]] == "'+'") "+" else "|>")
  })
  list(name = name, segs = segs)
}

FILTERS <- c("filter", "slice_head", "slice_tail", "slice_max", "slice_min", "slice", "anti_join", "semi_join", "distinct", "drop_na", "head", "tail", "top_n", "slice_sample")
SAME <- c("mutate", "arrange", "left_join", "inner_join", "right_join", "add_count")

tell_chain <- function(ch, env, words, pngs, lead) {
  frames <- list(); add <- function(...) frames[[length(frames) + 1]] <<- list(...)
  st <- list(); prev <- NULL
  for (i in seq_along(ch$segs)) {
    s <- ch$segs[[i]]; e2 <- new.env(parent = env); e2$.prev <- prev
    v <- eval(parse(text = if (i == 1) s$text else paste0(".prev ", s$op, " ", s$text)), e2)
    if (ggplot2::is_ggplot(v)) {
      f <- file.path(pngs, sprintf("s%d_%d.png", sample.int(1e8, 1), i)); suppressMessages(ggplot2::ggsave(f, v, device = ragg::agg_png, width = 6, height = 3.7, dpi = 120, bg = "white"))
      st[[i]] <- list(kind = "plot", png = f, seg = s); prev <- v; next
    }
    x <- list(kind = "table", seg = s, value = v)
    if (is.data.frame(v)) x$df <- as_df(v)
    else if (is.atomic(v) && !is.null(v)) { x$kind <- if (length(v) == 1 && i > 1) "value" else "table"; x$df <- if (is.null(names(v))) stats::setNames(data.frame(cell_of(v)), if (i == 1) sub("^.*\\$", "", s$text) else "value") else data.frame(name = names(v), value = unname(cell_of(v))) }
    else if (inherits(v, c("htest", "lm", "glm"))) { x$kind <- "model"; x$df <- as.data.frame(broom::tidy(v)) }
    else stop("not a table")
    x$n <- nrow(x$df); x$rid <- sprintf("s%d_%d", i, seq_len(x$n)); p <- if (i > 1) st[[i - 1]] else NULL
    if (!is.null(p) && !is.null(p$df) && is.data.frame(p$value) && is.data.frame(v)) {
      vb <- s$verb; tagged <- p$value; tagged$.rid <- seq_len(p$n); e2$.prev <- tagged
      if (vb %in% c(FILTERS, SAME)) { w <- tryCatch(as_df(eval(parse(text = paste0(".prev |> ", s$text)), e2)), error = function(e) NULL); if (!is.null(w$.rid) && nrow(w) == x$n) { x$rid <- p$rid[w$.rid]; if (anyDuplicated(x$rid)) x$rid <- make.unique(x$rid, "~") } }
      else if (x$n == p$n && !vb %in% c("summarise", "summarize", "count", "pivot_longer", "pivot_wider")) x$rid <- p$rid
      if (vb == "group_by") x$grp <- dplyr::group_indices(v)
      if (vb %in% c("summarise", "summarize", "count", "reframe")) {
        gp <- if (vb == "count") { cl <- parse(text = s$text)[[1]]; ar <- as.list(cl)[-1]; nn <- if (is.null(names(ar))) rep("", length(ar)) else names(ar); eval(as.call(c(quote(dplyr::group_by), quote(.prev), ar[!nn %in% c("name", "sort", "wt")])), list(.prev = p$value), env) }
          else { cl <- parse(text = s$text)[[1]]; by <- as.list(cl)$.by; if (!is.null(by)) dplyr::group_by(p$value, dplyr::pick(!!by)) else p$value }
        keys <- as_df(dplyr::group_keys(gp)); gi <- dplyr::group_indices(gp)
        ks <- function(d) if (!length(keys)) rep("all", nrow(d)) else do.call(paste, c(lapply(names(keys), function(k) as.character(d[[k]])), sep = "\r"))
        x$map <- match(ks(keys)[gi], ks(x$df)); if (!length(keys)) x$map <- rep(1L, p$n); x$keys <- names(keys); x$ks <- gsub("\r", ", ", ks(x$df))
      }
      if (vb == "pivot_longer") { idc <- intersect(names(p$df), names(x$df)); pv <- setdiff(names(p$df), names(x$df)); m <- length(pv); if (m && x$n == p$n * m) { x$parent <- rep(seq_len(p$n), each = m); x$pcol <- rep(pv, p$n); x$idc <- idc } }
      if (vb == "pivot_wider") { idc <- intersect(names(p$df), names(x$df)); nw <- setdiff(names(x$df), idc); nf <- Filter(function(k) all(nw %in% as.character(p$df[[k]])), setdiff(names(p$df), idc)); if (length(nf)) { vf <- setdiff(names(p$df), c(idc, nf[1]))[1]; k1 <- do.call(paste, c(p$df[idc], sep = "\r")); k2 <- do.call(paste, c(x$df[idc], sep = "\r")); x$wide <- list(idc = idc, nf = nf[1], vf = vf, up = match(k1, k2)) } }
    }
    st[[i]] <- x; prev <- v
  }
  # which rows to draw: start from the answer and walk back to where those rows came from
  T <- Filter(function(k) st[[k]]$kind != "plot", seq_along(st)); want <- vector("list", length(st))
  for (i in rev(T)) {
    x <- st[[i]]; nx <- if ((i + 1) %in% T) st[[i + 1]] else NULL
    if (is.null(nx)) { want[[i]] <- utils::head(seq_len(x$n), if (!is.null(x$grp)) 0 else 7); if (!is.null(x$parent)) want[[i]] <- utils::head(seq_len(x$n), min(9, 3 * sum(x$parent == 1))) ; if (!is.null(x$grp)) want[[i]] <- unlist(lapply(utils::head(sort(unique(x$grp)), 3), function(g) utils::head(which(x$grp == g), 3))); next }
    w2 <- want[[i + 1]]
    if (!is.null(nx$map)) { pl <- utils::head(w2, 3); per <- if (length(pl) < 3) 4 else 3; want[[i]] <- unlist(lapply(pl, function(g) utils::head(which(nx$map == g), per))) }
    else if (!is.null(nx$parent)) want[[i]] <- unique(nx$parent[w2])
    else if (!is.null(nx$wide)) { keep <- utils::head(w2, 4); want[[i + 1]] <- keep; want[[i]] <- utils::head(which(nx$wide$up %in% keep), 12) }
    else { m <- match(sub("~.*", "", nx$rid[w2]), x$rid); lost <- if (nx$seg$verb %in% c(FILTERS, "inner_join")) utils::head(setdiff(seq_len(x$n), match(sub("~.*", "", nx$rid), x$rid)), 3) else integer(); want[[i]] <- if (all(is.na(m)) && !length(lost)) utils::head(seq_len(x$n), 6) else sort(unique(c(stats::na.omit(m), lost))) }
  }
  piles <- function(p, w, gp, labels, tag, s, keys) { o <- order(gp[w]); w <- w[o]; ids <- unique(gp[w]); sz <- vapply(ids, function(g) sum(gp == g), 1); add(tag = tag, verb = "piles", text = s$text, at = s$at, n = length(unique(gp)), was = p$n, unit = "pile", keys = I(keys), hot = I(paste0("0.", keys)), grids = list(c(grid_of(p$df, w, p$rid, c(words, keys), g = match(gp[w], ids) - 1L, total = length(w)), list(tails = lapply(seq_along(ids), function(j) list(name = labels[j], n = sz[j]))))) ) }
  for (i in seq_along(st)) {
    x <- st[[i]]; s <- x$seg; p <- if (i > 1) st[[i - 1]] else NULL
    if (x$kind == "plot") { add(tag = if (nzchar(s$verb)) s$verb else "plot", verb = "plot", fn = s$verb, text = s$text, at = s$at, first = !is.null(p) && p$kind != "plot" || is.null(p), png = x$png); next }
    w <- want[[i]]; vb <- s$verb; fresh <- if (is.null(p$df)) character() else names(x$df)[!vapply(names(x$df), function(k) k %in% names(p$df) && x$n == p$n && identical(p$df[[k]], x$df[[k]]), NA)]
    if (is.null(p)) { add(tag = if (nchar(s$text) < 22) s$text else if (nzchar(vb)) vb else "start", verb = "start", text = s$text, at = s$at, n = x$n, cols = ncol(x$df), grids = list(grid_of(x$df, w, x$rid, words, name = if (nchar(s$text) < 30) s$text else ""))); next }
    if (vb %in% FILTERS && any(x$rid %in% p$rid)) {
      pw <- want[[i - 1]]; add(tag = vb, verb = vb, text = s$text, at = s$at, n = x$n, was = p$n, test = TRUE, grids = list(grid_of(p$df, pw, p$rid, words, state = ifelse(p$rid[pw] %in% x$rid, "keep", "drop"), total = p$n)))
      if (i == length(st) || st[[i + 1]]$kind == "plot" || vb == "distinct") add(tag = "result", verb = "result", text = "", n = x$n, grids = list(grid_of(x$df, w, x$rid, words))); next
    }
    if (vb %in% c("left_join", "inner_join") && any(sub("~.*", "", x$rid) %in% p$rid)) {
      R <- tryCatch({ cl <- as.list(parse(text = s$text)[[1]]); rt <- eval(cl[[2]], env); by <- if (is.character(cl$by)) cl$by else intersect(names(p$df), names(rt)); list(df = as_df(rt), by = by, name = deparse(cl[[2]])[1]) }, error = function(e) NULL)
      if (!is.null(R) && all(R$by %in% names(R$df))) {
        pw <- want[[i - 1]]; lk <- do.call(paste, c(lapply(R$by, function(k) as.character(p$df[[k]][pw])), sep = "\r")); rk <- do.call(paste, c(lapply(R$by, function(k) as.character(R$df[[k]])), sep = "\r"))
        rw <- unique(which(rk %in% lk)); rw <- c(rw, utils::head(setdiff(seq_along(rk), rw), 1)); rid <- sprintf("r%d_%d", i, seq_along(rk)); links <- list(); for (a in seq_along(pw)) for (b in rw) if (lk[a] == rk[b]) links[[length(links) + 1]] <- c(p$rid[pw[a]], rid[b])
        rg <- grid_of(R$df, rw, rid, c(words, R$by), name = R$name, max = 3, state = ifelse(rk[rw] %in% lk, "", "dim")); rg$more <- NULL
        add(tag = vb, verb = "link", fn = vb, text = s$text, at = s$at, by = I(R$by), n = p$n, links = links, grids = list(grid_of(p$df, pw, p$rid, c(words, R$by), name = "so far", max = 3, state = ifelse(lk %in% rk, "", "alone")), rg))
      }
      add(tag = "matched", verb = "joined", fn = vb, text = s$text, at = s$at, n = x$n, was = p$n, grids = list(grid_of(x$df, w, x$rid, c(words, fresh), fresh = fresh, name = "joined"))); next
    }
    if (vb == "group_by") { piles(x, w, x$grp, vapply(sort(unique(x$grp[w])), function(g) paste(vapply(dplyr::group_vars(x$value), function(k) as.character(x$df[[k]][which(x$grp == g)[1]]), ""), collapse = ", "), ""), vb, s, dplyr::group_vars(x$value)); next }
    if (!is.null(x$map)) {
      pw <- want[[i - 1]]; if (is.null(p$grp) && length(x$keys)) piles(p, pw, x$map, x$ks[sort(unique(x$map[pw]))], vb, s, x$keys)
      into <- as.list(stats::setNames(x$rid[x$map[pw]], p$rid[pw])); g <- match(w, sort(unique(x$map[pw]))) - 1L
      add(tag = if (vb == "count") "count n" else vb, verb = "squash", fn = vb, text = s$text, at = s$at, n = x$n, was = p$n, into = into, fresh = I(setdiff(names(x$df), x$keys)), alone = !length(x$keys), grids = list(grid_of(x$df, w, x$rid, words, fresh = setdiff(names(x$df), x$keys), g = if (length(x$keys)) g))); next
    }
    from <- NULL
    if (!is.null(x$parent)) from <- function(r, show) lapply(show, function(k) paste0(p$rid[x$parent[r]], "|0.", if (k %in% x$idc) k else x$pcol[r]))
    if (!is.null(x$wide)) from <- function(r, show) lapply(show, function(k) { u <- which(x$wide$up == r); if (k %in% x$wide$idc) paste0(p$rid[u[1]], "|0.", k) else { h <- u[as.character(p$df[[x$wide$nf]][u]) == k]; if (length(h)) paste0(p$rid[h[1]], "|0.", x$wide$vf) else NA } })
    if (vb %in% c("map_dbl", "map_chr", "map_int", "map_lgl")) from <- function(r, show) lapply(show, function(k) paste0(p$rid[want[[i - 1]][1]], "|0.", names(p$df)[r]))
    add(tag = if (nzchar(vb)) vb else "then", verb = if (!is.null(x$parent)) "longer" else if (!is.null(x$wide)) "wider" else if (x$kind == "value") "value" else if (x$kind == "model") "model" else vb, fn = vb, text = s$text, at = s$at, n = x$n, was = p$n, fresh = I(fresh), gone = I(setdiff(names(p$df), names(x$df))),
        grids = list(grid_of(x$df, w, x$rid, c(words, fresh), fresh = if (!is.null(from)) setdiff(names(x$df), names(p$df)) else if (vb %in% c("select", "arrange", "ungroup", "clean_names", "relocate")) character() else fresh, from = from)))
  }
  frames
}

story <- function(code, farm, pngs) {
  Sys.setenv(FARM_DATA = file.path("data", farm)); source("farm.R"); suppressPackageStartupMessages(library(tidyverse)); env <- new.env(parent = globalenv())
  suppressWarnings(suppressMessages({
    lines <- strsplit(code, "\n", fixed = TRUE)[[1]]; ex <- parse(text = code, keep.source = TRUE); pd <- utils::getParseData(ex, includeText = TRUE); src <- attr(ex, "srcref")
    words <- unique(pd$text[pd$token %in% c("SYMBOL", "SYMBOL_SUB", "STR_CONST")]); words <- gsub("^[\"']|[\"']$", "", words); n <- length(ex); frames <- list()
    skip <- function(e) is.call(e) && as.character(e[[1]])[1] %in% c("library", "source", "set.seed", "suppressPackageStartupMessages")
    top <- function(i) { r <- src[[i]]; pd[(pd$line1 > r[1] | (pd$line1 == r[1] & pd$col1 >= r[5])) & (pd$line2 < r[3] | (pd$line2 == r[3] & pd$col2 <= r[6])), ] }
    is_fun <- function(e) is.call(e) && identical(e[[1]], as.name("<-")) && is.call(e[[3]]) && identical(e[[3]][[1]], as.name("function"))
    last <- n; if (n > 1 && is.name(ex[[n]]) && is.call(ex[[n - 1]]) && identical(ex[[n - 1]][[1]], as.name("<-")) && identical(ex[[n - 1]][[2]], ex[[n]])) last <- n - 1
    for (i in seq_len(last - 1)) {
      v <- withVisible(eval(ex[[i]], env))$value; e <- ex[[i]]; if (skip(e)) next
      at <- as.integer(src[[i]])[c(1, 5, 3, 6)]; nm <- if (is.call(e) && identical(e[[1]], as.name("<-"))) as.character(e[[2]])[1] else NA
      if (is_fun(e)) { frames[[length(frames) + 1]] <- list(tag = nm, verb = "made", text = nm, at = at, kind = "function", grids = list()); next }
      if (is.na(nm)) next
      df <- if (is.data.frame(v)) as_df(v) else if (inherits(v, c("lm", "glm", "htest"))) as.data.frame(broom::tidy(v)) else if (is.atomic(v)) { if (is.table(v)) as.data.frame(v) else if (is.null(names(v))) data.frame(value = cell_of(v)) else data.frame(name = names(v), value = unname(cell_of(v))) } else NULL
      new <- if (is.data.frame(v)) setdiff(names(df), unlist(lapply(ls(globalenv()), function(k) character()))) else character()
      kind <- if (is.data.frame(v)) "table" else if (inherits(v, "glm")) "logistic model" else if (inherits(v, "lm")) "model" else if (inherits(v, "htest")) "test" else if (is.null(df)) class(v)[1] else "vector"
      frames[[length(frames) + 1]] <- list(tag = nm, verb = "made", text = nm, at = at, kind = kind, n = if (is.null(df)) NULL else nrow(df), grids = if (is.null(df)) list() else list(grid_of(df, utils::head(seq_len(nrow(df)), 5), sprintf("%s_%d", nm, seq_len(nrow(df))), words, name = nm)))
    }
    e <- ex[[last]]; ch <- segments(top(last), lines); one <- length(ch$segs) == 1; cl <- if (one) parse(text = ch$segs[[1]]$text)[[1]] else NULL
    a1 <- if (one && is.call(cl) && length(cl) > 1 && is.name(cl[[1]])) tryCatch(eval(cl[[2]], env), error = function(e) NULL) else NULL
    if (!is.null(a1) && is.atomic(a1) && length(a1) > 1 && is.numeric(tryCatch(v1 <- eval(cl, env), error = function(e) NULL)) && length(v1) == 1) {   # mean(x): the column, then the number
      txt <- deparse(cl[[2]])[1]; col <- sub("^.*\\$", "", txt); df <- stats::setNames(data.frame(cell_of(a1)), col); ok <- !is.na(a1); idx <- sort(c(utils::head(which(ok), 6), utils::head(which(!ok), 2))); rid <- sprintf("v%d", seq_along(a1)); at <- ch$segs[[1]]$at
      frames <- c(frames, list(list(tag = txt, verb = "vector", text = txt, at = at, n = length(a1), grids = list(grid_of(df, idx, rid, col)))))
      if (any(!ok)) frames <- c(frames, list(list(tag = if (isTRUE(cl$na.rm)) "na.rm" else "NA", verb = if (isTRUE(cl$na.rm)) "narm" else "nastop", text = txt, at = at, n = sum(ok), was = length(ok), test = TRUE, grids = list(grid_of(df, idx, rid, col, state = ifelse(ok[idx], "keep", "drop"), total = length(ok))))))
      into <- as.list(stats::setNames(rep("one", length(idx)), rid[idx])); fn <- as.character(cl[[1]])
      frames <- c(frames, list(list(tag = fn, verb = "vsquash", fn = fn, text = txt, at = at, n = 1, into = into, grids = list(list(name = "", cols = list(list(k = "0.v", name = fn, fresh = TRUE)), rows = list(list(k = "one", c = list(if (is.na(v1)) NA else v1))), more = 0)))))
    } else frames <- c(frames, tell_chain(ch, env, words, pngs))
  }))
  frames
}

do_job <- function(path) {
  job <- jsonlite::fromJSON(path)
  setwd(job$root)
  grDevices::pdf(NULL)
  if (identical(job$mode, "story")) {
    res <- tryCatch(list(frames = story(job$code, "a", job$pngs)), error = function(e) list(error = clean(paste(conditionMessage(e), collapse = " "))))
    writeLines(jsonlite::toJSON(res, digits = NA, na = "null", null = "null", auto_unbox = TRUE), job$out); return(TRUE)
  }
  out <- list(player = run_code(job$code, "a", job$png))
  put <- function() writeLines(jsonlite::toJSON(out, digits = NA, na = "null", null = "null", auto_unbox = TRUE), job$out)
  if (out$player$type != "error" && !is.null(job$ref)) {
    out$ref <- run_code(job$ref, "a")
    out$playerB <- run_code(job$code, "b")
    out$refB <- run_code(job$ref, "b")
  }
  put()
  TRUE
}

LIMIT <- as.numeric(commandArgs(TRUE)[1])   # seconds one run may take
con <- file("stdin", "r")
cat("READY\n"); flush(stdout())
repeat {
  line <- readLines(con, n = 1)
  if (!length(line)) break
  if (!nzchar(line)) next
  kid <- parallel::mcparallel(do_job(line), silent = TRUE)
  r <- parallel::mccollect(kid, wait = FALSE, timeout = LIMIT)
  if (is.null(r)) tools::pskill(kid$pid, tools::SIGKILL)   # still going after the limit: stop it, or it runs forever
  suppressWarnings(parallel::mccollect(kid))
  cat(if (is.null(r)) "SLOW" else if (inherits(r[[1]], "try-error")) paste("CRASH", gsub("\n", " ", r[[1]])) else "DONE", "\n", sep = ""); flush(stdout())
}
