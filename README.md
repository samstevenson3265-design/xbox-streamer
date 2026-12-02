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
