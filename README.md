# xbox-streamer

Xbox Remote Play for a rooted LG webOS TV (LG C4). Streams from your own
Xbox Series X, aiming for 1440p. Sign-in and streaming are based on how
[Greenlight](https://github.com/unknownskl/greenlight) works (MIT licence).

## Setup (once)

Runs on your Mac. Needs Node.js 18 or newer (`node -v` to check;
`brew install node` if you don't have it).

```sh
git clone https://github.com/samstevenson3265-design/xbox-streamer.git
cd xbox-streamer
npm install
```

## Step 1: sign in and find your Xbox

```sh
npm run login
```

It shows a code. Open microsoft.com/link on your phone, enter the code and
sign in with your Xbox account. The script then lists your consoles and
checks that Remote Play access works.

Your sign-in is saved to `tokens.json`. Keep it private; it's in
`.gitignore` so it won't be committed. `npm run logout` deletes it.

## Step 2: start a Remote Play session

The Xbox must be on, or in Sleep power mode.

```sh
npm run session
```

It asks the Xbox to start a session, waits until the Xbox says it's ready,
then closes the session again. No video yet.

If you have more than one console, pick one by name:
`npm run session -- "My Xbox"`

If it fails with `WaitingForServerToRegister`, the Xbox has lost its link
to Xbox's servers: hold its power button for 10 seconds, turn it back on,
wait a minute and try again.

## Step 3: stream to a browser tab

```sh
npm run stream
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

## How it fits together

- `src/auth.js`: Xbox sign-in (device code), console list, streaming token.
- `src/xhome.js`: talks to Xbox's home streaming service.
- `tools/`: the scripts behind each `npm run` command.
- `web/`: the streaming page. `web/player.js` is built from `player/`
  (Greenlight's player, see `player/index.ts`) with `npm run build:player`.
