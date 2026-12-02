// Step 2: ask your Xbox to start a Remote Play session.
//
// No video yet. This checks the console accepts a stream request and
// reaches "ready". The session is closed again at the end.
//
// Run: npm run session
// Pick a console by name if you have more than one: npm run session -- "My Xbox"

const { loadAuth, getWebToken, listConsoles, getHomeStreaming } = require('../src/auth')
const xhome = require('../src/xhome')

let openSession = null // { streaming, sessionPath } while a session is open

async function main() {
    const { msal, tokenStore } = loadAuth()

    // 1. Find the console to stream from
    const webToken = await getWebToken(msal, tokenStore)
    const consoles = await listConsoles(webToken)
    const xbox = xhome.pickConsole(consoles, process.argv[2])

    console.log('Console: ' + xbox.name + ' (' + (xbox.consoleType || 'unknown type') + ', ' + (xbox.powerState || 'unknown power') + ')')

    // 2. Ask the streaming service to start a session on it
    const streaming = await getHomeStreaming(msal)
    console.log('Streaming server: ' + streaming.regionName)

    const sessionPath = await xhome.startSession(streaming, xbox.id)
    openSession = { streaming, sessionPath }
    console.log('Session requested. Waiting for the Xbox...')

    // 3. Wait for the console to say it's ready
    const startTime = Date.now()
    await xhome.waitUntilReady(streaming, sessionPath, msal, (state) => {
        console.log('  state: ' + state)
    })

    const seconds = Math.round((Date.now() - startTime) / 1000)
    console.log('\nThe Xbox is ready to stream (took ' + seconds + 's).')

    // 4. Close the session again so the Xbox isn't left waiting
    await closeSession()
    console.log('Session closed.')
    console.log('\nStep 2 done.')
}

async function closeSession() {
    if (!openSession) return
    const { streaming, sessionPath } = openSession
    openSession = null
    try {
        await xhome.closeSession(streaming, sessionPath)
    } catch (error) {
        console.log('(Could not close the session cleanly: ' + error.message + ')')
    }
}

// Close the session if you press Ctrl+C
process.on('SIGINT', async () => {
    console.log('\nStopping...')
    await closeSession()
    process.exit(130)
})

main().catch(async (error) => {
    console.error('\nSomething went wrong:')
    console.error(error && error.message ? error.message : error)
    if (error && error.message && error.message.includes('WaitingForServerToRegister')) {
        console.error('\nTip: the Xbox has lost its link to Xbox servers. Hold its power button for 10 seconds to restart it, wait a minute, then try again.')
    }
    await closeSession()
    process.exit(1)
})
