# xbox-streamer

Xbox Remote Play for a rooted LG webOS TV (LG C4). Streams from your own
Xbox Series X, aiming for 1440p. Sign-in and streaming are based on how
[Greenlight](https://github.com/unknownskl/greenlight) works (MIT licence).

## Install with Homebrew (Mac)

```sh
brew tap samstevenson3265-design/xbox-streamer https://github.com/samstevenson3265-design/xbox-streamer
brew install --HEAD samstevenson3265-design/xbox-streamer/xbox-streamer
```

Then use the `xbox-streamer` command from any folder:

```sh
xbox-streamer login     # step 1: sign in and list your consoles
xbox-streamer session   # step 2: test that the Xbox accepts a session
xbox-streamer stream    # steps 3-4: stream to a browser tab
xbox-streamer logout    # forget the saved sign-in
```

Update to the latest version on GitHub:

```sh
brew upgrade --fetch-HEAD xbox-streamer
```

## Or run from the git folder (for development)

Needs Node.js 18 or newer (`brew install node`).

```sh
git clone https://github.com/samstevenson3265-design/xbox-streamer.git
cd xbox-streamer
npm install
```

Then use `npm run login`, `npm run session`, `npm run stream` and
`npm run logout`, which do the same as the commands above.

## Your sign-in

Saved to `~/.config/xbox-streamer/tokens.json` (only readable by you).
Both the Homebrew command and the git folder use it, so you only sign in
once. An older sign-in saved inside the git folder is moved there
automatically. `xbox-streamer logout` deletes it.

## Step 1: sign in and find your Xbox

```sh
xbox-streamer login
```

It shows a code. Open microsoft.com/link on your phone, enter the code and
sign in with your Xbox account. It then lists your consoles and checks
that Remote Play access works.

## Step 2: start a Remote Play session

The Xbox must be on, or in Sleep power mode.

```sh
xbox-streamer session
```

It asks the Xbox to start a session, waits until the Xbox says it's ready,
then closes the session again. No video yet.

If you have more than one console, pick one by name:
`xbox-streamer session "My Xbox"`

If it fails with `WaitingForServerToRegister`, the Xbox has lost its link
to Xbox's servers: hold its power button for 10 seconds, turn it back on,
wait a minute and try again.

## Step 3: stream to a browser tab

```sh
xbox-streamer stream
```

This starts a small local web server and opens http://localhost:8090.
Press **Start** on the page. The Xbox screen appears in the tab.

- Controller: connect an Xbox controller to the Mac (Bluetooth or USB) and
  press a button so the browser notices it.
- No controller: use the keyboard (arrows = D-pad, Enter = A,
  Backspace = B, X, Y, N = Xbox button, M = Menu, V = View).
- **Stats** shows resolution and connection details.
- Press Ctrl+C in Terminal to stop the server.

If the picture doesn't appear in Safari, try Chrome.

## Step 4: try for 1440p

Same command as step 3. Pick a quality in the dropdown before pressing
**Start**:

- **1080p (standard)**: what step 3 used.
- **1080p HQ (Samsung TV)**: higher bitrate 1080p (known from Better xCloud).
- **1440p try: LG TV** / **1440p try: Xbox**: experiments to see if
  Xbox's servers will send 1440p.

The top-right corner shows what's actually arriving (resolution, frame
rate, bitrate, codec), and Terminal logs it every 10 seconds.

1440p needs the Xbox's own video output set to 1440p or 4K
(Settings > General > TV & display options).

## How it fits together

- `bin/xbox-streamer.js`: the `xbox-streamer` command.
- `src/auth.js`: Xbox sign-in (device code), console list, streaming token.
- `src/xhome.js`: talks to Xbox's home streaming service.
- `tools/`: the scripts behind each command.
- `web/`: the streaming page. `web/player.js` is built from `player/`
  (Greenlight's player, see `player/index.ts`) with `npm run build:player`.
- `Formula/xbox-streamer.rb`: the Homebrew formula (this repo is also the tap).
