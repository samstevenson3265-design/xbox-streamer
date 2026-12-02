// Step 1: sign in to Xbox and find your consoles.
//
// Uses the same sign-in as Greenlight: a short code you type in at
// microsoft.com/link on your phone. Nothing is typed on this computer.
//
// Run:   npm run login
// Reset: npm run logout

const { loadAuth, signOut, getWebToken, listConsoles, getHomeStreaming } = require('../src/auth')

async function main() {
    if (process.argv.includes('--logout')) {
        signOut()
        console.log('Signed out (tokens.json removed).')
        return
    }

    const { msal, tokenStore } = loadAuth()

    if (tokenStore.getUserToken() !== undefined) {
        console.log('Using saved sign-in from tokens.json')
    }

    // 1. Sign in if needed, then list consoles on your account
    const webToken = await getWebToken(msal, tokenStore)
    const consoles = await listConsoles(webToken)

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

    // 2. Check this account is allowed to stream from a home console
    const streaming = await getHomeStreaming(msal)

    console.log('\nRemote Play access: OK')
    console.log('  streaming server: ' + streaming.regionName + ' (' + streaming.host + ')')

    const needsSetting = consoles.some((xbox) => xbox.consoleStreamingEnabled === false)
    if (needsSetting) {
        console.log('\nTip: on the Xbox, turn on Settings > Devices & connections > Remote features > Enable remote features.')
    }

    console.log('\nStep 1 done.')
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
