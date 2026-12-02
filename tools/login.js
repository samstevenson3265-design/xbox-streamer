// Step 1: sign in to Xbox and find your consoles.
//
// Uses the same sign-in as Greenlight: a short code you type in at
// microsoft.com/link on your phone. Nothing is typed on this computer.
//
// Run:   npm run login
// Reset: npm run logout

const path = require('path')
const fs = require('fs')
const { Msal, TokenStore } = require('xal-node')

const TOKEN_FILE = path.join(__dirname, '..', 'tokens.json')

async function main() {
    if (process.argv.includes('--logout')) {
        if (fs.existsSync(TOKEN_FILE)) fs.unlinkSync(TOKEN_FILE)
        console.log('Signed out (tokens.json removed).')
        return
    }

    const tokenStore = new TokenStore()
    tokenStore.load(TOKEN_FILE, true)
    const msal = new Msal(tokenStore)

    // 1. Sign in (only needed the first time, or after a logout)
    if (tokenStore.getUserToken() === undefined) {
        await signIn(msal)
    } else {
        console.log('Using saved sign-in from tokens.json')
    }

    // 2. Get an Xbox Live token and list consoles on your account
    let webToken
    try {
        webToken = await msal.getWebToken()
    } catch (error) {
        console.log('\nSaved sign-in has expired. Signing in again...')
        await signIn(msal)
        webToken = await msal.getWebToken()
    }

    const gamertagHash = webToken.data.DisplayClaims.xui[0].uhs
    const consoles = await listConsoles(gamertagHash, webToken.data.Token)

    console.log('\nConsoles on your account:')
    if (consoles.length === 0) {
        console.log('  (none found)')
    }
    for (const xbox of consoles) {
        console.log('  - ' + xbox.name)
        console.log('      type:        ' + (xbox.consoleType || 'unknown'))
        console.log('      power:       ' + (xbox.powerState || 'unknown'))
        console.log('      remote play: ' + describeFlag(xbox.consoleStreamingEnabled))
        console.log('      id:          ' + xbox.id)
    }

    // 3. Check this account is allowed to stream from a home console
    const gssvToken = await msal.getGssvToken()
    const homeToken = await msal.getStreamToken(gssvToken.data.Token, 'xhome')
    const region = homeToken.getDefaultRegion()

    console.log('\nRemote Play access: OK')
    console.log('  streaming server: ' + region.name + ' (' + region.baseUri + ')')

    const needsSetting = consoles.some((xbox) => xbox.consoleStreamingEnabled === false)
    if (needsSetting) {
        console.log('\nTip: on the Xbox, turn on Settings > Devices & connections > Remote features > Enable remote features.')
    }

    console.log('\nStep 1 done.')
}

async function signIn(msal) {
    const code = await msal.doDeviceCodeAuth()

    console.log('')
    console.log('==============================================')
    console.log('  On your phone, open: ' + code.verification_uri)
    console.log('  Enter this code:     ' + code.user_code)
    console.log('==============================================')
    console.log('Waiting for you to finish signing in...')

    await msal.doPollForDeviceCodeAuth(code.device_code)
    console.log('Signed in. Saved to tokens.json')
}

async function listConsoles(gamertagHash, token) {
    const response = await fetch('https://xccs.xboxlive.com/lists/devices?queryCurrentDevice=false&includeStorageDevices=true', {
        headers: {
            'Authorization': 'XBL3.0 x=' + gamertagHash + ';' + token,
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

function describeFlag(value) {
    if (value === true) return 'on'
    if (value === false) return 'OFF'
    return 'unknown'
}

main().catch((error) => {
    console.error('\nSomething went wrong:')
    console.error(error && error.message ? error.message : error)
    process.exit(1)
})
