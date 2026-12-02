// Shared Xbox sign-in helpers.
//
// Sign-in uses a short code you enter at microsoft.com/link (same as
// Greenlight). The sign-in is saved to ~/.config/xbox-streamer/tokens.json
// (or $XBOX_STREAMER_HOME/tokens.json), so it survives updates and works
// the same whether you run from the git folder or a Homebrew install.

const path = require('path')
const fs = require('fs')
const os = require('os')
const { Msal, TokenStore } = require('xal-node')

const CONFIG_DIR = process.env.XBOX_STREAMER_HOME || path.join(os.homedir(), '.config', 'xbox-streamer')
const TOKEN_FILE = path.join(CONFIG_DIR, 'tokens.json')

// Where steps 1-4 used to save it (inside the project folder)
const OLD_TOKEN_FILE = path.join(__dirname, '..', 'tokens.json')

// Load the saved sign-in (if any) and return a ready-to-use Msal client.
function loadAuth() {
    prepareConfigDir()

    const tokenStore = new TokenStore()
    tokenStore.load(TOKEN_FILE, true)
    const msal = new Msal(tokenStore)
    return { msal, tokenStore }
}

// Make the private settings folder, and move an old sign-in into it.
function prepareConfigDir() {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })

    if (!fs.existsSync(TOKEN_FILE) && fs.existsSync(OLD_TOKEN_FILE)) {
        fs.copyFileSync(OLD_TOKEN_FILE, TOKEN_FILE)
        fs.chmodSync(TOKEN_FILE, 0o600)
        fs.unlinkSync(OLD_TOKEN_FILE)
        console.log('Moved your saved sign-in to ' + TOKEN_FILE)
    }
}

function signOut() {
    for (const file of [TOKEN_FILE, OLD_TOKEN_FILE]) {
        if (fs.existsSync(file)) fs.unlinkSync(file)
    }
}

// Show a code, wait for the user to enter it at microsoft.com/link.
async function signIn(msal) {
    const code = await msal.doDeviceCodeAuth()

    console.log('')
    console.log('==============================================')
    console.log('  On your phone, open: ' + code.verification_uri)
    console.log('  Enter this code:     ' + code.user_code)
    console.log('==============================================')
    console.log('Waiting for you to finish signing in...')

    await msal.doPollForDeviceCodeAuth(code.device_code)
    try {
        fs.chmodSync(TOKEN_FILE, 0o600)
    } catch (error) {
        // not important
    }
    console.log('Signed in. Saved to ' + TOKEN_FILE)
}

// Make sure we're signed in and return an Xbox Live web token.
// Signs in again automatically if the saved sign-in has expired.
async function getWebToken(msal, tokenStore) {
    if (tokenStore.getUserToken() === undefined) {
        await signIn(msal)
    }

    try {
        return await msal.getWebToken()
    } catch (error) {
        console.log('\nSaved sign-in has expired. Signing in again...')
        await signIn(msal)
        return await msal.getWebToken()
    }
}

// List the consoles on the account.
async function listConsoles(webToken) {
    const gamertagHash = webToken.data.DisplayClaims.xui[0].uhs

    const response = await fetch('https://xccs.xboxlive.com/lists/devices?queryCurrentDevice=false&includeStorageDevices=true', {
        headers: {
            'Authorization': 'XBL3.0 x=' + gamertagHash + ';' + webToken.data.Token,
            'x-xbl-contract-version': '4',
            'skillplatform': 'RemoteManagement',
            'Content-Type': 'application/json',
        },
    })

    if (!response.ok) {
        throw new Error('Console list failed: HTTP ' + response.status + ' ' + (await response.text()))
    }

    const body = await response.json()
    return body.result || []
}

// Get the token and server address used for streaming from a home console.
async function getHomeStreaming(msal) {
    const gssvToken = await msal.getGssvToken()
    const homeToken = await msal.getStreamToken(gssvToken.data.Token, 'xhome')
    const region = homeToken.getDefaultRegion()

    return {
        token: homeToken.data.gsToken,
        host: region.baseUri,
        regionName: region.name,
    }
}

module.exports = {
    TOKEN_FILE,
    loadAuth,
    signIn,
    signOut,
    getWebToken,
    listConsoles,
    getHomeStreaming,
}
