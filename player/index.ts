// Entry point for the browser player bundle (web/player.js).
//
// The code in player/lib is copied from Greenlight's @greenlight/player
// (https://github.com/unknownskl/greenlight, MIT licence, see GREENLIGHT-LICENSE),
// commit 30e31d9dcb3dd52707f7b1267459038c87f2daeb.
//
// Changes from the original:
// - lib/player.ts uses the plain <video> renderer instead of WebGPU.
// - lib/player.ts copes with a video/audio track that arrives without a stream.
//
// Rebuild after changing anything in player/: npm run build:player

export { default as xCloudPlayer } from './lib/player'
export { default as Gamepad } from './lib/input/gamepad'
