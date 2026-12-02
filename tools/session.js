// Step 2: ask your Xbox to start a Remote Play session.
//
// No video yet. This checks the console accepts a stream request and
// reaches "ready". The session is closed again at the end.
//
// Run: npm run session
// Pick a console by name if you have more than one: npm run session -- "My Xbox"

const { loadAuth, getWebToken, listConsoles, getHomeStreaming } = require('../src/auth')

const READY_TIMEOUT_SECONDS = 90

let openSession = null // { streaming, sessionPath } while a session is open

async function main() {
    const { msal, tokenStore } = loadAuth()

    // 1. Find the console to stream from
    const webToken = await getWebToken(msal, tokenStore)
    const consoles = await listConsoles(webToken)
    const xbox = pickConsole(consoles, process.argv[2])

    console.log('Console: ' + xbox.name + ' (' + (xbox.consoleType || 'unknown type') + ', ' + (xbox.powerState || 'unknown power') + ')')

    // 2. Ask the streaming server to start a session on it
    const streaming = await getHomeStreaming(msal)
    console.log('Streaming server: ' + streaming.regionName)

    const play = await request(streaming, 'POST', '/v5/sessions/home/play', {
        clientSessionId: '',
        titleId: '',
        systemUpdateGroup: '',
        settings: {
            nanoVersion: 'V3;WebrtcTransport.dll',
            enableOptionalDataCollection: false,
            enableTextToSpeech: false,
            highContrast: 0,
            locale: 'en-GB',
            useIceConnection: false,
            timezoneOffsetMinutes: -new Date().getTimezoneOffset(),
            sdkType: 'web',
            osName: 'windows',
        },
        serverId: xbox.id,
        fallbackRegionNames: [],
    })

    openSession = { streaming, sessionPath: '/' + play.sessionPath }
    console.log('Session requested. Waiting for the Xbox...')

    // 3. Wait for the console to say it's ready
    const startTime = Date.now()
    let lastState = ''
    let sentConnect = false

    while (true) {
        const status = await request(streaming, 'GET', openSession.sessionPath + '/state')

        if (status.state !== lastState) {
            console.log('  state: ' + status.state)
            lastState = status.state
        }

        if (status.state === 'Provisioned') {
            break
        }

        if (status.state === 'ReadyToConnect' && !sentConnect) {
            // The console wants proof it's really you before it accepts
            const msalToken = await msal.getMsalToken()
            await request(streaming, 'POST', openSession.sessionPath + '/connect', {
                userToken: msalToken.data.lpt,
            })
            sentConnect = true
        }

        if (status.state === 'Failed') {
            throw new Error('The Xbox refused the session: ' + JSON.stringify(status.errorDetails || status))
        }

        if (Date.now() - startTime > READY_TIMEOUT_SECONDS * 1000) {
            throw new Error('Timed out after ' + READY_TIMEOUT_SECONDS + 's (last state: ' + lastState + ')')
        }

        await sleep(1000)
    }

    const seconds = Math.round((Date.now() - startTime) / 1000)
    console.log('\nThe Xbox is ready to stream (took ' + seconds + 's).')

    // 4. Close the session again so the Xbox isn't left waiting
    await closeSession()
    console.log('Session closed.')
    console.log('\nStep 2 done.')
}

function pickConsole(consoles, wantedName) {
    if (consoles.length === 0) {
        throw new Error('No consoles found on this account.')
    }

    if (wantedName) {
        const match = consoles.find((xbox) => xbox.name.toLowerCase() === wantedName.toLowerCase())
        if (!match) {
            throw new Error('No console called "' + wantedName + '". Found: ' + consoles.map((xbox) => xbox.name).join(', '))
        }
        return match
    }

    // Prefer a Series X|S with Remote Play turned on
    const streamable = consoles.filter((xbox) => xbox.consoleStreamingEnabled !== false)
    const series = streamable.find((xbox) => /series/i.test(xbox.consoleType || ''))
    const chosen = series || streamable[0]

    if (!chosen) {
        throw new Error('Remote Play is off on your console(s). On the Xbox: Settings > Devices & connections > Remote features > Enable remote features.')
    }
    return chosen
}

// Talk to the Xbox streaming server.
async function request(streaming, method, path, body) {
    const response = await fetch(streaming.host + path, {
        method: method,
        headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + streaming.token,
            'X-Gssv-Client': 'XboxComBrowser',
            'X-MS-Device-Info': deviceInfo(),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })

    const text = await response.text()

    if (!response.ok) {
        throw new Error(method + ' ' + path + ' failed: HTTP ' + response.status + ' ' + text)
    }

    if (text === '') {
        return {}
    }
    return JSON.parse(text)
}

// Describes this "device" to the streaming server (same as Greenlight).
function deviceInfo() {
    return JSON.stringify({
        appInfo: {
            env: {
                clientAppId: 'www.xbox.com',
                clientAppType: 'browser',
                clientAppVersion: '21.1.98',
                clientSdkVersion: '8.5.3',
                httpEnvironment: 'prod',
                sdkInstallId: '',
            },
        },
        dev: {
            hw: { make: 'Microsoft', model: 'unknown', sdktype: 'web' },
            os: { name: 'windows', ver: '22631.2715', platform: 'desktop' },
            displayInfo: {
                dimensions: { widthInPixels: 1920, heightInPixels: 1080 },
                pixelDensity: { dpiX: 2, dpiY: 2 },
            },
            browser: { browserName: 'chrome', browserVersion: '119.0' },
        },
    })
}

async function closeSession() {
    if (!openSession) return
    const { streaming, sessionPath } = openSession
    openSession = null
    try {
        await request(streaming, 'DELETE', sessionPath)
    } catch (error) {
        console.log('(Could not close the session cleanly: ' + error.message + ')')
    }
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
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
    await closeSession()
    process.exit(1)
})
