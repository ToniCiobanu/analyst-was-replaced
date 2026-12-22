# Works out the real numbers behind World 7's pictures and saves them for the game.
# Usage, from the .farm folder: Rscript tools/facts.R
suppressPackageStartupMessages(library(tidyverse)); source("farm.R")
d <- policies |> mutate(claimed = n_claims > 0)
m <- glm(claimed ~ irrigated + prior_claims + acres + exposure, data = d, family = binomial)
prob <- round(unname(predict(m, type = "response")), 4); b <- unname(coef(m))
car <- glm(am ~ wt, data = mtcars, family = binomial)
late <- orders |> group_by(channel) |> summarise(n = n(), late = sum(status == "late"))
soil <- lm(yield_kg ~ water_l + soil, data = trials); own <- lm(yield_kg ~ water_l * fertilized, data = trials); one <- lm(yield_kg ~ water_l + fertilized, data = trials)
pick <- d |> filter(prior_claims <= 1) |> arrange(policy_id) |> filter(row_number() %% 5 == 0) |> slice_head(n = 14)
scored <- list(prob = prob, claimed = as.integer(d$claimed))
facts <- list(
  middle = list(amounts = sort(round(claims$amount))),
  sample = list(mean = round(mean(harvests$kg), 2), sd = round(sd(harvests$kg), 2)),
  groups = list(yield = list(no = round(trials$yield_kg[trials$fertilized == "no"], 1), yes = round(trials$yield_kg[trials$fertilized == "yes"], 1)),
                claim = split(round(claims$amount), claims$cause)[1:2]),
  expected = list(channel = late$channel, n = late$n, late = late$late),
  line = list(x = round(trials$water_l, 1), y = round(trials$yield_kg, 1)),
  soils = list(x = round(trials$water_l, 1), y = round(trials$yield_kg, 1), soil = as.character(trials$soil), b = round(unname(coef(soil)), 3), names = names(coef(soil))),
  slopes = list(x = round(trials$water_l, 1), y = round(trials$yield_kg, 1), yes = trials$fertilized == "yes", own = round(unname(coef(own)), 3), one = round(unname(coef(one)), 3)),
  odds = list(base = round(b[1] + b[4] * median(d$acres) + b[5] * 1, 4), step = round(b[3], 4)),
  score = list(b = round(unname(coef(car)), 3), wt = mtcars$wt, am = mtcars$am),
  cutoff = scored, pair = scored, gains = scored,
  years = list(exposure = round(pick$exposure, 2), claims = pick$n_claims)
)
jsonlite::write_json(facts, "extension/facts.json", auto_unbox = TRUE, digits = 5)
