// Stream your Xbox into a browser tab on this computer (steps 3 and 4).
//
// Starts a small local web server. The page (web/) shows the video and
// sends controller input; this server does the talking to Xbox's servers,
// because browsers aren't allowed to call them directly.
//
// Run: npm run stream   (then open http://localhost:8090 if it doesn't open itself)
// Pick a console by name: npm run stream -- "My Xbox"

const http = require('http')
const fs = require('fs')
const path = require('path')
const { exec } = require('child_process')

const { loadAuth, getWebToken, listConsoles, getHomeStreaming } = require('../src/auth')
const xhome = require('../src/xhome')

const PORT = 8090
const WEB_DIR = path.join(__dirname, '..', 'web')

// Only these files are served
const FILES = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
    '/player.js': { file: 'player.js', type: 'text/javascript; charset=utf-8' },
}

const { msal, tokenStore } = loadAuth()
let current = null // { streaming, sessionPath, xbox } while a session is open

// ---- API used by the page ----

const api = {
    // List the quality profiles for the page's dropdown
    async profiles() {
        return {
            profiles: Object.entries(xhome.PROFILES).map(([key, profile]) => ({ key, label: profile.label })),
        }
    },

    // Start a session and wait until the Xbox is ready
    async start(body) {
        await stopSession()

        const profile = xhome.getProfile(body.profile)
        const webToken = await getWebToken(msal, tokenStore)
        const consoles = await listConsoles(webToken)
        const xbox = xhome.pickConsole(consoles, process.argv[2])
        const streaming = { ...(await getHomeStreaming(msal)), profile }

        log('Starting session on ' + xbox.name + ' via ' + streaming.regionName + ' (quality: ' + profile.label + ')...')
        const sessionPath = await xhome.startSession(streaming, xbox.id)
        current = { streaming, sessionPath, xbox }

        await xhome.waitUntilReady(streaming, sessionPath, msal, (state) => log('  state: ' + state))
        log('Xbox is ready.')

        return { console: xbox.name, profile: profile.label, display: profile.display }
    },

    // Swap video offer/answer
    async sdp(body) {
        const session = requireSession()
        const sdp = await xhome.exchangeSdp(session.streaming, session.sessionPath, body.sdp)
        log('Video offer accepted.')
        return { sdp }
    },

    // Swap network candidates
    async ice(body) {
        const session = requireSession()
        const candidates = await xhome.exchangeIce(session.streaming, session.sessionPath, body.candidates)
        log('Network details swapped (' + candidates.length + ' from the Xbox).')
        return { candidates }
    },

    async keepalive() {
        const session = requireSession()
        await xhome.keepalive(session.streaming, session.sessionPath)
        return {}
    },

    // The page reports what it's actually receiving, so it shows up here too
    async report(body) {
        log('Receiving: ' + body.text)
        return {}
    },

    async stop() {
        await stopSession()
        return {}
    },
}

function requireSession() {
    if (!current) throw new Error('No session running. Press Start first.')
    return current
}

async function stopSession() {
    if (!current) return
    const { streaming, sessionPath } = current
    current = null
    try {
        await xhome.closeSession(streaming, sessionPath)
        log('Session closed.')
    } catch (error) {
        log('(Could not close the session cleanly: ' + error.message + ')')
    }
}

// ---- Web server ----

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')

    // API calls: POST /api/<name>
    if (url.pathname.startsWith('/api/') && req.method === 'POST') {
        const name = url.pathname.slice('/api/'.length)
        const handler = api[name]
        if (!handler) return sendJson(res, 404, { error: 'Unknown API call: ' + name })

        try {
            const body = await readJson(req)
            const result = await handler(body)
            sendJson(res, 200, result)
        } catch (error) {
            log('Error in ' + name + ': ' + error.message)
            sendJson(res, 500, { error: error.message })
        }
        return
    }

    // Static files
    const entry = FILES[url.pathname]
    if (entry && req.method === 'GET') {
        fs.readFile(path.join(WEB_DIR, entry.file), (error, content) => {
            if (error) {
                res.writeHead(500)
                res.end('Could not read ' + entry.file)
                return
            }
            res.writeHead(200, { 'Content-Type': entry.type, 'Cache-Control': 'no-store' })
            res.end(content)
        })
        return
    }

    res.writeHead(404)
    res.end('Not found')
})

function readJson(req) {
    return new Promise((resolve, reject) => {
        let data = ''
        req.on('data', (chunk) => { data += chunk })
        req.on('end', () => {
            if (data === '') return resolve({})
            try {
                resolve(JSON.parse(data))
            } catch (error) {
                reject(new Error('Bad JSON from page'))
            }
        })
        req.on('error', reject)
    })
}

function sendJson(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
}

function log(message) {
    const time = new Date().toLocaleTimeString('en-GB')
    console.log('[' + time + '] ' + message)
}

// ---- Start up ----

async function main() {
    // Make sure we're signed in before opening the page
    await getWebToken(msal, tokenStore)

    server.listen(PORT, '127.0.0.1', () => {
        const address = 'http://localhost:' + PORT
        console.log('\nStreaming page running at ' + address)
        console.log('Press Ctrl+C here to stop.\n')

        if (process.platform === 'darwin') {
            exec('open ' + address)
        }
    })
}

// Close the session if you press Ctrl+C
process.on('SIGINT', async () => {
    console.log('\nStopping...')
    await stopSession()
    process.exit(0)
})

main().catch((error) => {
    console.error('\nSomething went wrong:')
    console.error(error && error.message ? error.message : error)
    process.exit(1)
})
