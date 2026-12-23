# The Analyst Was Replaced

You fly a farm drone by writing SQL, R and Python. The rows your code returns are the tiles the drone visits.

![Your code on the left, the farm on the right. Yellow rings mark the tiles to reach.](.farm/look-goal.png)

## Play

1. **Look at the farm.** Yellow rings are the tiles you need to reach.
2. **Watch the animation** under "Watch how". It shows the new idea one step at a time.
3. **Type on the left.** In SQL, tiles light up as you type.
4. **Save** (`Cmd+S`) to fly. If it matches, the next level opens.

Missed? Dashed tiles are the ones you didn't reach, and **My code** replays what your own code did.

![A wrong answer: six dashed tiles were missed, and the player's own query is replayed below.](.farm/look-miss.png)

**No farm on screen?** Click **Play the farm** in the bar at the bottom of VS Code, or press `Cmd+Shift+P` and run **Farm: Open the farm**.

**No VS Code?** The game also runs in a browser, at `http://localhost:8790`. [Set it up](README.md#play-in-a-browser). The key it asks for is in `.farm/web/key`.

## The map

![Worlds 1 and 2 come first. World 2 opens 3 and 5. World 3 opens 4 and 8. World 5 opens 6 and 7. Worlds 4, 7 and 8 together open World 9.](.farm/look-map.png)

| Sprint lesson | Play |
|---|---|
| 1.3 | World 2 |
| 1.4 | World 5 |
| 1.5 | World 6 |
| 2.1 to 3.3 | World 7 |

Already know a world that's open? Go straight to its boss from the **Map** tab.

## Good to know

- **Stars:** three with no hints, two with hints, one if you had the answer shown.
- **Weeds:** solved levels grow weeds after a few days. Solve one again to clear it.
- **On a phone:** tap your code to type. The row above the keyboard has the symbols, and suggests table and column names. The Map, Almanac and Shed are along the bottom.
- **Sound:** the speaker at the top right of the farm turns it off. The game remembers.
- **Sandbox:** a blank file for trying anything, at the bottom of the **Shed** tab.
- **Your answers** are copied to `my-solutions/`.
- **Start the whole game again:** close VS Code, then delete `.farm/save.json` and the `levels` folder.

Want to add or change levels? See [.farm/README.md](.farm/README.md). It sits next to the answers.
