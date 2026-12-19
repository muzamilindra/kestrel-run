[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/muzamilindra/kestrel-run/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/muzamilindra/kestrel-run/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

Kestrel Run: a chase-view desert ringwing flight game set over Cinder Mesa. Fly a vector-drawn jet through glowing cyan ring gates in a sunset canyon, sprint down the river gorge at afterburner speed, then line up and land on runway 27. Three missions, a full mint-green instrument HUD (airspeed, altitude, compass tape, throttle/fuel/hull, timer, gate counter, score), procedural audio and deterministic `?shot=` scenes for the screenshots. Plain HTML5 canvas 2D and vanilla ES modules, no dependencies, no network requests.

## Run it

```sh
node serve.ts
```

Then open http://localhost:8080 in desktop Chrome.

Controls: `Enter` start / launch, `1` `2` `3` choose mission, `W`/`S` throttle, `A`/`D` or mouse X bank, `↑`/`↓` or mouse Y pitch, `Space` afterburner, `R` retry, `Esc` pause, `M` mute, `N` next mission after a clear.

Screenshots (see `shots.json`): `?shot=1-cover`, `?shot=2-canyon`, `?shot=3-runway`, `?shot=4-clear`, plus `?shot=title`.

Source layout: `game/src/config.js` (tuning, missions, palette), `input.js`, `terrain.js`, `course.js`, `aircraft.js`, `render.js`, `hud.js`, `audio.js`, `shots.js`, `main.js`.
