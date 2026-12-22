# Loads every farm table into R. The game does this for you before your code runs.
# In an R terminal, run it yourself from this folder: source("farm.R")
local({
  dir <- Sys.getenv("FARM_DATA", "data/a")
  lazy <- function(name, path) {
    force(name); force(path)  # R is lazy: without this, every table would be the last file in the loop
    delayedAssign(name, readRDS(path), assign.env = globalenv())
  }
  for (f in list.files(dir, "[.]rds$", full.names = TRUE)) lazy(sub("[.]rds$", "", basename(f)), f)
})
