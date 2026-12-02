#!/usr/bin/env node
// Command-line entry point (installed as `xbox-streamer` by Homebrew).
//
//   xbox-streamer login             sign in and list your consoles
//   xbox-streamer logout            forget the saved sign-in
//   xbox-streamer session [name]    test that the Xbox accepts a session
//   xbox-streamer stream [name]     stream to a browser tab
//
// [name] picks a console by name if you have more than one.

const path = require('path')

const COMMANDS = {
    login: { script: 'login.js', about: 'sign in and list your consoles' },
    logout: { script: 'login.js', about: 'forget the saved sign-in', args: ['--logout'] },
    session: { script: 'session.js', about: 'test that the Xbox accepts a session' },
    stream: { script: 'stream.js', about: 'stream to a browser tab (http://localhost:8090)' },
}

const [command, ...rest] = process.argv.slice(2)
const chosen = COMMANDS[command]

if (!chosen) {
    console.log('Usage: xbox-streamer <command> [console name]\n')
    for (const [name, info] of Object.entries(COMMANDS)) {
        console.log('  ' + name.padEnd(9) + info.about)
    }
    process.exit(command && command !== 'help' && command !== '--help' ? 1 : 0)
}

// The tool scripts read their options from process.argv, like `node tools/x.js ...`
const scriptPath = path.join(__dirname, '..', 'tools', chosen.script)
process.argv = [process.argv[0], scriptPath, ...(chosen.args || []), ...rest]
require(scriptPath)
