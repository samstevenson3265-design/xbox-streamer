// Step 3: the page that shows your Xbox stream.
//
// Uses Greenlight's player (web/player.js, built from player/) for the
// video, audio and controller. Talks to tools/stream.js for everything
// that needs your Xbox sign-in.

import { xCloudPlayer, Gamepad } from '/player.js'

const startButton = document.getElementById('start')
const stopButton = document.getElementById('stop')
const fullscreenButton = document.getElementById('fullscreen')
const statsButton = document.getElementById('stats')
const statusText = document.getElementById('status')
const panel = document.getElementById('panel')
const keysHint = document.getElementById('keys')

let player = null
let gamepad = null
let keepaliveTimer = null

startButton.addEventListener('click', start)
stopButton.addEventListener('click', () => stop('Stopped.'))
fullscreenButton.addEventListener('click', () => document.documentElement.requestFullscreen())
statsButton.addEventListener('click', () => player && player.toggleDebugOverlay())

async function start() {
    startButton.disabled = true
    stopButton.disabled = false

    try {
        // 1. Ask the Xbox to start a session (the server waits until it's ready)
        setStatus('Waking the Xbox and starting a session...')
        const session = await api('start')

        // 2. Create the player and swap video details with the Xbox
        setStatus('Connecting to ' + session.console + '...')
        player = new xCloudPlayer('player')
        window.xboxPlayer = player // handy for debugging in the browser console
        player.init()

        const offer = await player.createOffer()
        const answer = await api('sdp', { sdp: offer.sdp })
        await player.setRemoteSDP(answer.sdp)

        // 3. Swap network details so the video can flow
        await waitForIceGathering(player._peerConnection, 3000)
        const candidates = (await player.getICECandidates()).map((candidate) => ({
            candidate: candidate.candidate,
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex,
            usernameFragment: candidate.usernameFragment,
        }))
        const remote = await api('ice', { candidates })
        player.setRemoteIceCandidates(remote.candidates)

        watchConnection(player._peerConnection)

        // 4. Keep the session alive while we're streaming
        keepaliveTimer = setInterval(() => {
            api('keepalive').catch((error) => console.warn('Keepalive failed:', error))
        }, 30 * 1000)

        // 5. Hook up the controller once the Xbox has said hello
        await waitForHandshake(player, 15000)
        gamepad = new Gamepad(0, { enable_keyboard: true })
        gamepad.attach(player)

        statsButton.disabled = false
        setStatus('Streaming from ' + session.console)
        panel.classList.add('faded')
        keysHint.style.display = 'none'
    } catch (error) {
        console.error(error)
        await stop('Failed: ' + error.message)
    }
}

async function stop(message) {
    clearInterval(keepaliveTimer)
    keepaliveTimer = null

    const oldGamepad = gamepad
    const oldPlayer = player
    gamepad = null
    player = null

    if (oldGamepad) oldGamepad.detach()
    if (oldPlayer) oldPlayer.destroy()

    try {
        await api('stop')
    } catch (error) {
        console.warn('Stop failed:', error)
    }

    panel.classList.remove('faded')
    keysHint.style.display = ''
    statsButton.disabled = true
    stopButton.disabled = true
    startButton.disabled = false
    setStatus(message)
}

function watchConnection(peerConnection) {
    peerConnection.addEventListener('connectionstatechange', () => {
        const state = peerConnection.connectionState
        console.log('Connection state:', state)

        if (state === 'connected') {
            setStatus('Connected. Waiting for picture...')
        } else if (state === 'failed') {
            stop('Connection failed. The video could not reach this computer.')
        } else if (state === 'disconnected' || state === 'closed') {
            if (player) stop('Disconnected.')
        }
    })
}

// Wait until the browser has listed its network addresses (or give up after a while)
function waitForIceGathering(peerConnection, timeoutMs) {
    return new Promise((resolve) => {
        if (peerConnection.iceGatheringState === 'complete') return resolve()

        const timer = setTimeout(done, timeoutMs)
        function done() {
            clearTimeout(timer)
            peerConnection.removeEventListener('icegatheringstatechange', check)
            resolve()
        }
        function check() {
            if (peerConnection.iceGatheringState === 'complete') done()
        }
        peerConnection.addEventListener('icegatheringstatechange', check)
    })
}

// The controller can only be added after the Xbox has answered the handshake
function waitForHandshake(activePlayer, timeoutMs) {
    return new Promise((resolve, reject) => {
        const startTime = Date.now()
        const timer = setInterval(() => {
            if (activePlayer._channels.message._handshakeCompleted) {
                clearInterval(timer)
                resolve()
            } else if (Date.now() - startTime > timeoutMs) {
                clearInterval(timer)
                reject(new Error('The Xbox never finished the handshake.'))
            }
        }, 200)
    })
}

async function api(name, body = {}) {
    const response = await fetch('/api/' + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
    const result = await response.json()
    if (!response.ok) {
        throw new Error(result.error || ('HTTP ' + response.status))
    }
    return result
}

function setStatus(message) {
    statusText.textContent = message
}

// Close the session if the tab is closed
window.addEventListener('pagehide', () => {
    if (player) navigator.sendBeacon('/api/stop', '{}')
})
