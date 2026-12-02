// The page that shows your Xbox stream (steps 3 and 4).
//
// Uses Greenlight's player (web/player.js, built from player/) for the
// video, audio and controller. Talks to tools/stream.js for everything
// that needs your Xbox sign-in.

import { xCloudPlayer, Gamepad } from '/player.js'

const profileSelect = document.getElementById('profile')
const startButton = document.getElementById('start')
const stopButton = document.getElementById('stop')
const fullscreenButton = document.getElementById('fullscreen')
const statsButton = document.getElementById('stats')
const statusText = document.getElementById('status')
const panel = document.getElementById('panel')
const readout = document.getElementById('readout')
const keysHint = document.getElementById('keys')

let player = null
let gamepad = null
let keepaliveTimer = null
let readoutTimer = null

startButton.addEventListener('click', start)
stopButton.addEventListener('click', () => stop('Stopped.'))
fullscreenButton.addEventListener('click', () => document.documentElement.requestFullscreen())
statsButton.addEventListener('click', () => player && player.toggleDebugOverlay())
profileSelect.addEventListener('change', () => remember('profile', profileSelect.value))

loadProfiles()

async function loadProfiles() {
    try {
        const { profiles } = await api('profiles')
        for (const profile of profiles) {
            const option = document.createElement('option')
            option.value = profile.key
            option.textContent = profile.label
            profileSelect.appendChild(option)
        }
        const saved = recall('profile')
        if (saved && profiles.some((profile) => profile.key === saved)) {
            profileSelect.value = saved
        }
    } catch (error) {
        setStatus('Could not load quality options: ' + error.message)
    }
}

async function start() {
    startButton.disabled = true
    profileSelect.disabled = true
    stopButton.disabled = false

    try {
        // 1. Ask the Xbox to start a session (the server waits until it's ready)
        setStatus('Waking the Xbox and starting a session...')
        const session = await api('start', { profile: profileSelect.value })

        // 2. Create the player and swap video details with the Xbox
        setStatus('Connecting to ' + session.console + '...')
        player = new xCloudPlayer('player', { display: session.display })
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

        // 6. Show what we're actually receiving
        startReadout(player)

        statsButton.disabled = false
        setStatus('Streaming from ' + session.console + ' (' + session.profile + ')')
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
    stopReadout()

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
    profileSelect.disabled = false
    setStatus(message)
}

// ---- Resolution / bitrate readout ----

function startReadout(activePlayer) {
    let lastBytes = 0
    let lastTime = 0
    let ticks = 0

    readout.style.display = 'block'
    readout.textContent = 'Measuring...'

    readoutTimer = setInterval(async () => {
        const video = document.querySelector('#player video')
        if (!video || !activePlayer._peerConnection) return

        let fps = 0
        let mbps = 0
        let codec = ''

        const stats = await activePlayer._peerConnection.getStats()
        const codecs = {}
        stats.forEach((report) => {
            if (report.type === 'codec') codecs[report.id] = report.mimeType
        })
        stats.forEach((report) => {
            if (report.type === 'inbound-rtp' && report.kind === 'video') {
                fps = Math.round(report.framesPerSecond || 0)
                if (lastTime > 0) {
                    const seconds = (report.timestamp - lastTime) / 1000
                    mbps = ((report.bytesReceived - lastBytes) * 8) / seconds / 1000000
                }
                lastBytes = report.bytesReceived
                lastTime = report.timestamp
                codec = (codecs[report.codecId] || '').replace('video/', '')
            }
        })

        const text = video.videoWidth + '×' + video.videoHeight + ' · ' + fps + ' fps · ' + mbps.toFixed(1) + ' Mbps' + (codec ? ' · ' + codec : '')
        readout.textContent = text

        // Also log it in Terminal every 10 seconds
        ticks++
        if (ticks % 10 === 0) {
            api('report', { text }).catch(() => {})
        }
    }, 1000)
}

function stopReadout() {
    clearInterval(readoutTimer)
    readoutTimer = null
    readout.style.display = 'none'
}

// ---- Helpers ----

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

// Remember small settings in this browser (ignored if storage isn't available)
function remember(key, value) {
    try {
        localStorage.setItem('xbox-streamer.' + key, value)
    } catch (error) {
        // not important
    }
}

function recall(key) {
    try {
        return localStorage.getItem('xbox-streamer.' + key)
    } catch (error) {
        return null
    }
}

// Close the session if the tab is closed
window.addEventListener('pagehide', () => {
    if (player) navigator.sendBeacon('/api/stop', '{}')
})
