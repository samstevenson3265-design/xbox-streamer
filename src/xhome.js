// Talks to Xbox's home streaming service (Remote Play from your own console).
//
// Request formats follow Greenlight (MIT licence).
// https://github.com/unknownskl/greenlight

// Describes this "device" to the streaming service (same as Greenlight).
const DEVICE_INFO = JSON.stringify({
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

// Pick which console to stream from.
// wantedName: optional console name. Otherwise prefers a Series X|S with Remote Play on.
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

    const streamable = consoles.filter((xbox) => xbox.consoleStreamingEnabled !== false)
    const series = streamable.find((xbox) => /series/i.test(xbox.consoleType || ''))
    const chosen = series || streamable[0]

    if (!chosen) {
        throw new Error('Remote Play is off on your console(s). On the Xbox: Settings > Devices & connections > Remote features > Enable remote features.')
    }
    return chosen
}

// Low-level request. Returns { status, data } (data is null for empty replies).
async function request(streaming, method, path, body) {
    const response = await fetch(streaming.host + path, {
        method: method,
        headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + streaming.token,
            'X-Gssv-Client': 'XboxComBrowser',
            'X-MS-Device-Info': DEVICE_INFO,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })

    const text = await response.text()

    if (!response.ok) {
        const error = new Error(method + ' ' + path + ' failed: HTTP ' + response.status + ' ' + text)
        error.status = response.status
        throw error
    }

    return { status: response.status, data: text === '' ? null : JSON.parse(text) }
}

// Ask the service to start a session on the console. Returns the session path.
async function startSession(streaming, serverId) {
    const result = await request(streaming, 'POST', '/v5/sessions/home/play', {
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
        serverId: serverId,
        fallbackRegionNames: [],
    })

    return '/' + result.data.sessionPath
}

// Wait until the console says it's ready ("Provisioned").
// msal is needed for the "ReadyToConnect" step. onState(state) is called on each change.
async function waitUntilReady(streaming, sessionPath, msal, onState, timeoutSeconds = 90) {
    const startTime = Date.now()
    let lastState = ''
    let sentConnect = false

    while (true) {
        const { data } = await request(streaming, 'GET', sessionPath + '/state')
        const state = data.state

        if (state !== lastState) {
            onState(state)
            lastState = state
        }

        if (state === 'Provisioned') {
            return
        }

        if (state === 'ReadyToConnect' && !sentConnect) {
            // The console wants proof it's really you before it accepts
            const msalToken = await msal.getMsalToken()
            await request(streaming, 'POST', sessionPath + '/connect', { userToken: msalToken.data.lpt })
            sentConnect = true
        }

        if (state === 'Failed') {
            throw new Error('The Xbox refused the session: ' + JSON.stringify(data.errorDetails || data))
        }

        if (Date.now() - startTime > timeoutSeconds * 1000) {
            throw new Error('Timed out after ' + timeoutSeconds + 's (last state: ' + lastState + ')')
        }

        await sleep(1000)
    }
}

// Send our video offer, get the console's answer. Returns the answer SDP text.
async function exchangeSdp(streaming, sessionPath, offerSdp) {
    await request(streaming, 'POST', sessionPath + '/sdp', {
        messageType: 'offer',
        sdp: offerSdp,
        requestId: '1',
        configuration: {
            chatConfiguration: {
                bytesPerSample: 2,
                expectedClipDurationMs: 20,
                format: { codec: 'opus', container: 'webm' },
                numChannels: 1,
                sampleFrequencyHz: 24000,
            },
            chat: { minVersion: 1, maxVersion: 1 },
            control: { minVersion: 1, maxVersion: 3 },
            input: { minVersion: 1, maxVersion: 9 },
            message: { minVersion: 1, maxVersion: 1 },
            reliableinput: { minVersion: 9, maxVersion: 9 },
            unreliableinput: { minVersion: 9, maxVersion: 9 },
        },
    })

    const reply = await pollExchange(streaming, sessionPath + '/sdp')
    const answer = JSON.parse(reply.exchangeResponse)
    return answer.sdp
}

// Send our network candidates, get the console's. Returns an array of candidates.
async function exchangeIce(streaming, sessionPath, candidates) {
    try {
        // Format used by Greenlight's newest player
        await request(streaming, 'POST', sessionPath + '/ice', {
            candidates: candidates.map((candidate) => JSON.stringify(candidate)),
        })
    } catch (error) {
        if (error.status !== 400) throw error
        // Older format (Greenlight 2.x)
        await request(streaming, 'POST', sessionPath + '/ice', {
            messageType: 'iceCandidate',
            candidate: candidates,
        })
    }

    const reply = await pollExchange(streaming, sessionPath + '/ice')
    return JSON.parse(reply.exchangeResponse)
}

// The service replies "204 not ready yet" until the console has answered.
async function pollExchange(streaming, path, attempts = 40) {
    for (let i = 0; i < attempts; i++) {
        const { status, data } = await request(streaming, 'GET', path)

        if (status !== 204 && data !== null) {
            if (data.errorDetails && data.errorDetails.code) {
                throw new Error('Console rejected ' + path + ': ' + JSON.stringify(data.errorDetails))
            }
            if (data.exchangeResponse) {
                return data
            }
        }

        await sleep(750)
    }
    throw new Error('No reply from the console for ' + path)
}

async function keepalive(streaming, sessionPath) {
    await request(streaming, 'POST', sessionPath + '/keepalive', {})
}

async function closeSession(streaming, sessionPath) {
    await request(streaming, 'DELETE', sessionPath)
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

module.exports = {
    pickConsole,
    startSession,
    waitUntilReady,
    exchangeSdp,
    exchangeIce,
    keepalive,
    closeSession,
}
