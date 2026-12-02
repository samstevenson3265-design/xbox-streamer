# xbox-streamer

Xbox Remote Play for a rooted LG webOS TV (LG C4). Streams from your own
Xbox Series X, aiming for 1440p. Sign-in and streaming are based on how
[Greenlight](https://github.com/unknownskl/greenlight) works (MIT licence).

## On the TV

### Install from the Homebrew Channel

In the Homebrew Channel on the TV, open **Settings**, add this repository,
then find **Xbox Streamer** in the app list and install it:

```
https://raw.githubusercontent.com/samstevenson3265-design/xbox-streamer/main/webosbrew/apps.json
```

New versions show up there with an **Update** button.

### Use it

1. Open **Xbox Streamer**. The first time, it shows a code: go to
   microsoft.com/link on your phone, enter the code and sign in with your
   Xbox account. The TV remembers the sign-in.
2. Pair an Xbox controller with the TV (TV Settings > Bluetooth) if you
   haven't already.
3. Pick a **Quality** (◀ ▶ on the remote) and press **Start streaming**.
   Your Xbox must be on or in Sleep mode.

While streaming:

- The controller controls the Xbox. The remote's arrows and OK work as the
  D-pad and A too.
- **BACK** stops streaming.
- **BLUE** shows detailed stats.
- The top-right corner shows what's arriving: resolution, frame rate,
  bitrate and codec.

Quality options: **1080p (standard)**, **1080p HQ** (higher bitrate, known
from Better xCloud), and two experiments to see if Xbox's servers will send
1440p (**1440p try: LG TV** and **1440p try: Xbox**). 1440p needs the Xbox's
own video output set to 1440p or 4K (Settings > General > TV & display options).

The home screen's bottom line shows the TV's browser and Node.js versions,
which help when troubleshooting.

### Build the TV app

Needs the webOS CLI (`npm install -g @webos-tools/cli`).

```sh
npm install
npm run test:tv      # tests the TV service against a fake Xbox server
npm run tv:package   # builds dist/com.sam.xboxstreamer_<version>_all.ipk
npm run tv:release   # builds, then updates webosbrew/ (the Homebrew Channel listing)
```

To publish a new version: bump `version` in `tv/app/appinfo.json` (and
`tv/service/package.json`), run `npm run tv:release`, then commit and push.

## On a Mac (testing)

### Install with Homebrew (Mac)

```sh
brew tap samstevenson3265-design/xbox-streamer https://github.com/samstevenson3265-design/xbox-streamer
brew install --HEAD samstevenson3265-design/xbox-streamer/xbox-streamer
```

Then:

```sh
xbox-streamer login     # sign in and list your consoles
xbox-streamer session   # test that the Xbox accepts a session
xbox-streamer stream    # stream to a browser tab (http://localhost:8090)
xbox-streamer logout    # forget the saved sign-in
```

Update with `brew upgrade --fetch-HEAD xbox-streamer`.

### Or run from the git folder

Needs Node.js 18 or newer (`brew install node`).

```sh
git clone https://github.com/samstevenson3265-design/xbox-streamer.git
cd xbox-streamer
npm install
npm run login     # or: npm run session, npm run stream, npm run logout
```

The Mac sign-in is saved to `~/.config/xbox-streamer/tokens.json` (only
readable by you). An older sign-in saved inside the git folder is moved
there automatically.

### Streaming page (Mac)

`stream` opens http://localhost:8090. Pick a quality and press **Start**.
Connect a controller to the Mac (Bluetooth or USB) and press a button so
the browser notices it, or use the keyboard (arrows = D-pad, Enter = A,
Backspace = B, X, Y, N = Xbox button, M = Menu, V = View). If the picture
doesn't appear in Safari, try Chrome.

## Troubleshooting

- `WaitingForServerToRegister`: the Xbox has lost its link to Xbox's
  servers. Hold its power button for 10 seconds, turn it back on, wait a
  minute and try again.
- `ConsoleStreamingDisabled` or "Remote Play is OFF": on the Xbox, turn on
  Settings > Devices & connections > Remote features > Enable remote features.

## How it fits together

```
tv/app/        the TV app (screens, remote control, video via player.js)
tv/service/    the TV's background service: Xbox sign-in and Remote Play calls
               (xbox.js has no npm packages so it runs on the TV's own Node.js)
tv/tests/      tests for the TV service
webosbrew/     the Homebrew Channel listing and the released .ipk
player/        Greenlight's player (see player/index.ts), built into
               web/player.js (Mac) and tv/app/player.js (TV)
src/           Mac sign-in (src/auth.js) and Remote Play calls (src/xhome.js)
tools/         the Mac scripts behind each command, and tv-release.js
web/           the Mac streaming page
bin/           the `xbox-streamer` Mac command
Formula/       the Mac Homebrew formula (this repo is also the tap)
```
