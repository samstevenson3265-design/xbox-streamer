# xbox-streamer

Xbox Remote Play for a rooted LG webOS TV (LG C4). Streams from your own
Xbox Series X, aiming for 1440p. Sign-in and streaming are based on how
[Greenlight](https://github.com/unknownskl/greenlight) works (MIT licence).

## Step 1: sign in and find your Xbox

Runs on your Mac. Needs Node.js 18 or newer (`node -v` to check;
`brew install node` if you don't have it).

```sh
git clone https://github.com/samstevenson3265-design/xbox-streamer.git
cd xbox-streamer
npm install
npm run login
```

It shows a code. Open microsoft.com/link on your phone, enter the code and
sign in with your Xbox account. The script then lists your consoles and
checks that Remote Play access works.

Your sign-in is saved to `tokens.json`. Keep it private; it's in
`.gitignore` so it won't be committed. `npm run logout` deletes it.
