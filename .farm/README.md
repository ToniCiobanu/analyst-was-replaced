# Changing the game

This folder holds the answers. It's hidden from the sidebar; to see it, delete the `files.exclude` block in `.vscode/settings.json`.

Run these from the game folder:

| To do this | Run |
|---|---|
| Check every level | `bash .farm/tools/check.sh` |
| Check one world or level | `bash .farm/tools/check.sh 2 5.03` |
| Install your changes | `python3 .farm/tools/install.py`, then **Developer: Reload Window** |
| Redraw the lessons | `bash .farm/tools/check.sh --draw` |
| Rebuild the farm's data | `python3 .farm/tools/build_data.py` |

- **Levels** are plain text in `extension/levels/`. Copy an existing one to add your own.
- **Lessons** (the "Watch how" animations) are drawn from each level's example and saved in `extension/lessons/`. If you change a level, the game redraws its lesson each time you open it, which takes a moment. Redraw the lessons to make them instant again.
- **Sounds** are in `extension/media/sound.js`, made in code. There are no audio files.
- **The World 7 pictures** are in `extension/media/pictures.js`. Their numbers come from `extension/facts.json`, which `tools/facts.R` writes.

## The browser version

`web/` holds a small server and page that play the game without VS Code. It shares the levels, save file and answers with the VS Code version, and it uses its own copy of Node in `bin/`.

| To do this | Run |
|---|---|
| Restart it (after changing levels or code) | `systemctl --user restart analyst-farm` |
| See what went wrong | `journalctl --user -u analyst-farm -n 50` |
| Turn it off for good | `systemctl --user disable --now analyst-farm` |
| See the key it asks for | `cat .farm/web/key` |

Phones and tablets get their own code editor, in `web/touch.js`. Computers get Monaco, in `web/vs/`.

It runs any code typed into it, so it only listens on this machine and needs the key. To change the key, delete `web/key` and restart.
