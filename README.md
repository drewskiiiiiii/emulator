# Romhack Arcade

A static web app for playing GBA and Nintendo DS romhacks in the browser, built on
[EmulatorJS](https://emulatorjs.org) (mGBA and melonDS cores). Hosted on GitHub Pages and
installable as an offline PWA.

- **Bring your own ROM.** Nothing is hosted or uploaded. Add a `.gba` or `.nds` file and,
  optionally, an `.ips`, `.ups` or `.bps` patch (or the `.zip` it came in), which is applied in
  the browser. If the patch was made for a different base ROM, you are told which one it needs
  before the game is added.
- **Library.** Patched ROMs, in-game saves and save states live in IndexedDB on your device.
  A game's card shows the screenshot from its latest save state.
- **Save states.** 8 slots per game with screenshots. Export or import any slot (`.state`)
  and the in-game save (`.sav`, also accepts `.srm` and DeSmuME `.dsv`).
  The emulator's own save/load state buttons and hotkeys use the highlighted slot.
- **Play.** Fast-forward (1×/2×/4×), gamepads, keyboard and on-screen touch controls on phones,
  all from EmulatorJS.
- **Offline.** A service worker precaches the app, EmulatorJS and both cores.

## Develop

```sh
npm test         # patcher unit tests
npm run serve    # build to dist/ and serve it at http://localhost:8080
```

There are no npm dependencies to install. `npm run build` downloads the pinned EmulatorJS
packages (`EJS_VERSION` in `scripts/build.mjs`) with `npm pack`, copies only the scripts and
the non-threaded mGBA/melonDS cores into `dist/`, and writes the service worker's precache list.
Threaded cores are left out because GitHub Pages can't send the COOP/COEP headers they need.

## Deploy

`.github/workflows/deploy.yml` tests, builds and deploys `dist/` to GitHub Pages on every push
to `main`. If the first run can't enable Pages by itself, set
**Settings → Pages → Build and deployment → Source** to **GitHub Actions** and re-run it.

## Notes

- DS games run without BIOS files (melonDS uses its built-in replacement).
- Browsers can evict site data under storage pressure. The app asks for persistent storage,
  but export saves you care about.
- EmulatorJS, mGBA and melonDS are GPL/MPL-licensed projects; their sources are linked above.
