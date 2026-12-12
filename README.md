# FAR LOFT (working title) — prototype 0.1

A realistic first-person sniper game. You lie in the hay loft of a barn and shoot
out of its window across open farmland at 300 to 700 m. Bullets fly real
trajectories: they drop, take time to arrive, and the wind moves them. The only
UI is the scope and the tools you hold.

This first prototype is the "First prototype" scope from the design doc:

- the barn loft with its window over flat ground
- targets at 300 m (fence-line sentry), 500 m (roadblock) and 700 m (supply yard)
- real ballistics: G7 drag, drop, time of flight, spin drift, a wind field that changes in space and time
- scope with an elevation dial, a laser rangefinder, a handheld wind meter
- one truck that drives in, stops and unloads soldiers who react to your shots

## Run it

Needs Node 20 or newer.

```bash
npm install
npm run dev
```

Then open the URL Vite prints (normally http://localhost:5173) in Chrome, Edge or
Firefox and click to take position. A desktop GPU is recommended.

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | ballistics and wind unit tests (Vitest) |
| `npm run build` | production build into `dist/` |
| `npm run preview` | serve the production build |
| `npm run build:artifact` | build for a claude.ai artifact (binary models re-encoded as base64 .txt) |
| `node tools/mc700.mjs [seed] [samples]` | Monte Carlo of the 700 m shot (see below) |

URL options: `?q=low` (lower shadows, less grass, for weak GPUs), `?debug`
(shows true wind, truck state and the last impact: this is a cheat view for
tuning only).

## Controls

| Input | Action |
| --- | --- |
| Mouse | look |
| Right mouse | shoulder the rifle / lower it |
| Left mouse | fire (scope) or lase (rangefinder) |
| Wheel | scope magnification, 5–25x |
| W / S | elevation dial up / down, 0.1 mil per click |
| X | dial back to zero |
| Shift | hold breath (up to ~10 s, then it costs you) |
| F | rangefinder |
| G | wind meter: hold it out of the window. It only reads where you are, needs a moment to spin up, and gusts make an old reading stale |
| R | reload (5-round magazine) |

The dope card and range card are pinned to the post left of the window.

## How a 700 m shot works

1. Range the target with the rangefinder (F, click).
2. Read the dope card for that range and dial the elevation (W). At 700 m that is about 7.3 mil.
3. Lower the rifle and read the wind meter (G). It shows speed and the clock
   direction the wind comes from. Full value at 3 or 9 o'clock moves the bullet
   about 0.48 mil per m/s at 700 m.
4. Look downrange: the flag at the 500 m roadblock, the grass, drifting dust and
   mirage in the scope tell you whether the wind out there matches the barn.
5. Shoulder, hold off into the wind on the reticle, hold breath, fire.
6. The bullet takes about 1.2 s. If you miss you only see where the dust kicks up.

## Tech

- **three.js** (r187) in the browser, built with **Vite**. The engine choice was
  made with Miles. three.js gives full control of the rendering and the
  simulation loop, no install for players, and quick iteration. The cost is that
  everything Unreal or Unity give for free (terrain, foliage, LODs, animation
  tools) is written by hand here.
- Rendering: physically based materials, an HDR sky for lighting and reflections,
  sun shadows that follow where you look, exponential haze, neutral tone mapping,
  SMAA, a scope-only mirage shader, logarithmic depth for the 2 km view.
- Simulation (`src/sim/`): point-mass G7 ballistics with 1 ms Heun steps in game
  time, Litz spin drift, and a wind field built from advected noise (wandering
  mean wind, gusts carried downwind, ~170 m patches, a log boundary layer).
  The same wind texture drives grass and tree sway on the GPU, so what you see
  moving is what the bullet meets.
- Assets: Poly Haven models and textures (CC0), optimised in Blender (decimation,
  Draco compression, merged alpha maps). The truck is an original model built in
  Blender for this project.

Code map:

```
src/sim/        ballistics.js, wind.js, bullets.js (flight + hits), colliders.js
src/world/      terrain, barn, vegetation, props, atmosphere, wind texture, layout
src/actors/     truck.js, soldiers.js (perception, cover, rescue, retreat)
src/player/     player.js (states, breathing, recoil), scope.js (reticle, LRF, mirage), tools.js (wind meter)
src/fx/         effects.js (impacts, dust, distant front), audio.js (synthesised sound)
tests/          Vitest unit tests
tools/          mc700.mjs, Monte Carlo of the 700 m wind call
```

## Asset credits

- Models, textures and the HDR sky (`kloofendal_48d_partly_cloudy_puresky`): [Poly Haven](https://polyhaven.com), CC0.
- Soldier: **placeholder** — the rigged "Soldier.glb" that ships with the
  three.js examples (originally a Mixamo character), re-coloured in code. It is
  only here to prove the hit boxes and animation layering; replace it with an
  original rigged soldier before any release.
- Truck: original, built in Blender for FAR LOFT.
- Sound: synthesised at runtime with Web Audio, no sample files.
