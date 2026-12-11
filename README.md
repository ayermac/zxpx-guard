<div align="center">

# ZXPX Guard

A Chrome / Edge extension that keeps the continuing-education player running when the window loses focus, the tab is switched, the cursor leaves the browser, or the mouse sits idle.

[English](README.md) | [简体中文](README.zh-CN.md)

![Version](https://img.shields.io/badge/version-2.7.0-2ea44f)
![Manifest](https://img.shields.io/badge/manifest-v3-blue)
![Chrome](https://img.shields.io/badge/Chrome-111%2B-yellow)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

</div>

---

## Overview

`zxpx-guard` targets the course player on `zxpx.mr.mct.gov.cn`. That page ships three anti-idle checks. Each one pauses the video and stops the study timer:

| Check | Trigger | Action |
|---|---|---|
| `ifvisible.setIdleDuration(600)` | 600 s without mouse or keyboard input | `playerVideo.pause()` |
| `window.top.onblur` | Window loses focus, user switches app | `playerVideo.pause()` |
| `document.visibilitychange` | Tab switch or minimize | `videoplayer.cypause()` |

The extension neutralizes all three and keeps `learnTime` growing in step with the actual video position.

## Features

- **Starts disabled** — no effect on the page until you click the corner icon
- **State is visible** — green 🛡 means running, red ⏸ means stopped
- **Input injection** — dispatches `mousemove` / `keyup` / `scroll` every 2 s to reset the idle timer
- **Three-layer pause interception** — `videoplayer.cypause` → `playerVideo.pause` → `HTMLMediaElement.pause`
- **Study-timer watchdog** — maintains `Tstate` from the real `<video>.paused` value every 500 ms
- **Player state resync** — 7-step escalation chain that fixes "audio plays, player thinks it is paused"
- **Progress alignment** — seeks the video to the recorded breakpoint when `learnTime` runs ahead
- **Auto next section** — clicks the "playback finished, continuing to the next section" confirmation
- **False-positive guard** — suppresses the misplaced "you have completed all courses" dialog
- **Live diagnostics** — video state, `Tstate`, study time, and the call stack behind every blocked pause
- **Zero dependencies** — plain JavaScript, no build step, no network calls

## Panel

The collapsed panel shows a single status line:

```
● Recording　25:21 / 41:25　61.2%
[Repair] [Upload] [Details ▾]
```

Expand **Details** for the full readout:

```
video     : playing　25:20 / 41:24
playerVideo: playing
consistency: normal　Tstate: 1
study time : 25:21 / 41:25　61.2%　target 41:00
video count: 1　aligned: 1
upload     : id=0ac5f54e-...(cached)　list=2　server 33.33%
```

## Installation

### Clone

```bash
git clone https://github.com/ayermac/zxpx-guard.git
```

### Or download the ZIP

Click **Code → Download ZIP** on the repository page and unpack it anywhere.

### Load the extension

1. Open `chrome://extensions/` (Edge: `edge://extensions/`)
2. Turn on **Developer mode**
3. Click **Load unpacked**
4. Select the repository root — the folder that contains `manifest.json`
5. Open the player page and **reload it** (`document_start` has to run before the page scripts)
6. A red ⏸ icon appears in the bottom-left corner: loaded, not active yet

Chrome 111+ is required: `world: "MAIN"` content scripts landed in that version.

## Usage

| Action | Result |
|---|---|
| Click the corner icon | Toggle enabled / stopped |
| Double-click the icon | Open the control panel |
| Panel button | Enable / stop |
| **Repair** | Rebuild the player state machine |
| **Upload** | Push one progress report immediately |
| **Details ▾** | Expand diagnostics and settings |

Enable it and leave the page alone. Switching windows, changing tabs, and long idle periods no longer interrupt playback.

## How It Works

```
input injection    →  resets the ifvisible idle timer
pause interception →  stops three pause call sites from landing
Tstate watchdog    →  study timer follows the real <video> state
state resync       →  repairs the gap between player and media element
```

Key implementation points:

- `world: "MAIN"` plus `run_at: "document_start"` gives the extension `Document.prototype`, `EventTarget.prototype`, and `HTMLMediaElement.prototype` before the page scripts run
- `addEventListener` interception uses a register-and-replay queue: stopping the guard re-installs the listeners it swallowed, enabling it removes the ones the page already registered
- The `pause` intercept carries a burst breaker: 25 calls within one second trigger a 2 s silent window, which stops the `play` / `pause` recursion inside the player

The full analysis is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (Chinese).

## Configuration

Inside **Details**:

| Option | Default | Description |
|---|---|---|
| Block auto pause | on | Turning it off disables pause interception |
| Progress alignment | on | Seeks the video when study time leads by more than 20 s |
| Auto next section | on | Clicks the next-section confirmation dialog |
| Synthetic click | off | Dispatches `click` to the video, which toggles playback |
| Injection interval | 2 s | Range 2–120 s |

Console API:

```js
__ZXPX_GUARD.on()                   // enable
__ZXPX_GUARD.off()                  // stop
__ZXPX_GUARD.fix()                  // repair the player state now
__ZXPX_GUARD.poke()                 // dispatch one activity event
__ZXPX_GUARD.set({ pokeMs: 5000 })  // change the injection interval
__ZXPX_STATE__                      // full state object
```

## FAQ

<details>
<summary>The corner icon is missing</summary>

The page was not reloaded, or the unpacked folder has no `manifest.json`. Reload the extension, then press F5.

</details>

<details>
<summary>The panel reports "desync"</summary>

The player state machine and the `<video>` element disagree. `Tstate: 1` next to it means the study timer is still running and the media keeps playing. The 7-step resync chain restores the state within a few hundred milliseconds.

</details>

<details>
<summary>Study time and video position disagree</summary>

After a reload the video starts at 0 while `learnTime` is restored from the saved record. Turn on **Progress alignment**: the video seeks to the breakpoint within 20 s.

</details>

<details>
<summary>The progress percentage stays flat</summary>

Course progress equals completed sections ÷ total sections. It jumps only when a section is fully studied (`learnTime >= cstime * 60`), so the values are 0% → 33.33% → 66.67% → 100%.

</details>

<details>
<summary>id turns into [object Object] after Upload</summary>

The page writes an object through `$("#id").val(data)` in its own success callback. The extension restores the cached uuid in `ajaxComplete`; the panel shows `(cached)` when that happens.

</details>

<details>
<summary>The reported video length is shorter than the file</summary>

The platform stores `CSTIME` as whole minutes. The extension prefers `video.duration` for display and adds a "target" label when the two differ by more than 5 s.

</details>

## Project Structure

```
zxpx-guard/
├── manifest.json          # MV3 manifest: world=MAIN + document_start
├── guard.js               # interception, injection, watchdog, panel
├── console-snippet.js     # console-only build, no extension needed
├── docs/
│   └── ARCHITECTURE.md    # detection mechanisms and design notes
├── CHANGELOG.md
├── README.md
├── README.zh-CN.md
└── LICENSE
```

## Development

No build step. Edit `guard.js`, hit the reload icon on the extension card, then reload the player page.

Syntax checks:

```bash
node --check guard.js
node --check console-snippet.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"
```

The version string lives in two places and both move together: `var VERSION` in `guard.js` and `version` in `manifest.json`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
