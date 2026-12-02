/*
 * Background service for the Xbox Streamer TV app.
 * The TV app calls these luna methods; this talks to Xbox's servers
 * (the TV app itself isn't allowed to, because of browser security rules).
 *
 *   status    (subscribe)  live updates for the app; keeps this service running
 *   restore   {userToken}  give back the saved sign-in when the app starts
 *   signIn                 start signing in: returns a code to show on screen
 *   signOut                forget the sign-in
 *   consoles               list consoles on the account
 *   profiles               quality options
 *   start     {profile, console}  start a Remote Play session and wait until it's ready
 *   sdp       {sdp}        swap video details with the Xbox
 *   ice       {candidates} swap network details with the Xbox
 *   keepalive              keep the session open
 *   stop                   close the session
 *   info                   versions, for troubleshooting
 *
 * Events sent to status subscribers:
 *   { type: 'tokens', userToken }      save this (null = signed out)
 *   { type: 'signedIn' }
 *   { type: 'signInFailed', error }
 *   { type: 'state', state }           session progress
 */
'use strict';

var pkg = require('./package.json');
var Service = require('webos-service');
var xbox = require('./xbox');

var service = new Service(pkg.name);

var auth = new xbox.Auth(function (userToken) {
  broadcast({ type: 'tokens', userToken: userToken });
});

var session = null;       // current xbox.Session
var signIn = null;        // { code, cancelled } while waiting for the user to enter the code

// ---------- keep the service running while the app is open ----------

var subscribers = {};
var keepAlive = null;
var creatingKeepAlive = false;
var wantAlive = false;

function syncKeepAlive() {
  try {
    if (wantAlive && !keepAlive && !creatingKeepAlive) {
      creatingKeepAlive = true;
      service.activityManager.create('xboxstreamer-keepalive', function (activity) {
        creatingKeepAlive = false;
        keepAlive = activity;
        syncKeepAlive();
      });
    } else if (!wantAlive && keepAlive) {
      var a = keepAlive;
      keepAlive = null;
      service.activityManager.complete(a, function () {});
    }
  } catch (e) {
    console.error('keepAlive: ' + e.message);
  }
}

function broadcast(payload) {
  payload.returnValue = true;
  payload.subscribed = true;
  Object.keys(subscribers).forEach(function (token) {
    try { subscribers[token].respond(payload); } catch (e) { delete subscribers[token]; }
  });
}

// ---------- helpers ----------

// Register a method whose handler returns a promise (or a value).
function method(name, handler) {
  service.register(name, function (message) {
    Promise.resolve()
      .then(function () { return handler(message.payload || {}); })
      .then(function (result) {
        var reply = Object.assign({ returnValue: true }, result || {});
        message.respond(reply);
      })
      .catch(function (error) {
        console.error(name + ': ' + (error && error.stack ? error.stack : error));
        message.respond({
          returnValue: false,
          errorText: error && error.message ? error.message : String(error),
          signInNeeded: !!(error && error.signInNeeded)
        });
      });
  });
}

function requireSession() {
  if (!session || !session.path) throw new Error('No session running.');
  return session;
}

function closeSession() {
  if (!session) return Promise.resolve();
  var old = session;
  session = null;
  return old.close().catch(function (error) {
    console.error('close: ' + error.message);
  });
}

function snapshot() {
  return {
    type: 'snapshot',
    signedIn: auth.isSignedIn(),
    signingIn: signIn ? { userCode: signIn.code.user_code, verificationUri: signIn.code.verification_uri } : null,
    streaming: !!(session && session.path),
    node: process.version
  };
}

// ---------- methods ----------

var status = service.register('status');

status.on('request', function (message) {
  if (message.isSubscription) {
    subscribers[message.uniqueToken] = message;
    wantAlive = true;
    syncKeepAlive();
  }
  var reply = snapshot();
  reply.returnValue = true;
  reply.subscribed = !!message.isSubscription;
  message.respond(reply);
});

status.on('cancel', function (message) {
  delete subscribers[message.uniqueToken];
  if (Object.keys(subscribers).length === 0) {
    // The app has closed: tidy up
    if (signIn) signIn.cancelled = true;
    signIn = null;
    closeSession();
    wantAlive = false;
    syncKeepAlive();
  }
});

method('restore', function (payload) {
  if (!auth.isSignedIn() && payload.userToken) auth.restore(payload.userToken);
  return { signedIn: auth.isSignedIn() };
});

method('signIn', async function () {
  if (signIn) {
    return { userCode: signIn.code.user_code, verificationUri: signIn.code.verification_uri };
  }

  var code = await auth.startDeviceCode();
  var attempt = { code: code, cancelled: false };
  signIn = attempt;

  // Wait for the code in the background; the app hears via 'status'
  auth.waitForDeviceCode(code, function () { return attempt.cancelled; })
    .then(function () {
      if (signIn === attempt) signIn = null;
      broadcast({ type: 'signedIn' });
    })
    .catch(function (error) {
      if (signIn === attempt) signIn = null;
      if (!attempt.cancelled) broadcast({ type: 'signInFailed', error: error.message });
    });

  return { userCode: code.user_code, verificationUri: code.verification_uri, expiresIn: code.expires_in };
});

method('signOut', async function () {
  if (signIn) signIn.cancelled = true;
  signIn = null;
  await closeSession();
  auth.clear();
  return {};
});

method('consoles', async function () {
  var consoles = await auth.listConsoles();
  return {
    consoles: consoles.map(function (x) {
      return {
        name: x.name,
        type: x.consoleType,
        power: x.powerState,
        remotePlay: x.consoleStreamingEnabled
      };
    })
  };
});

method('profiles', function () {
  return { profiles: xbox.listProfiles() };
});

method('start', async function (payload) {
  await closeSession();

  var profile = xbox.getProfile(payload.profile);
  var consoles = await auth.listConsoles();
  var target = xbox.pickConsole(consoles, payload.console);
  var streaming = await auth.getHomeStreaming();

  var next = new xbox.Session(auth, streaming, profile);
  session = next;
  broadcast({ type: 'state', state: 'Requesting' });
  await next.start(target.id);
  await next.waitUntilReady(function (state) {
    broadcast({ type: 'state', state: state });
  });

  if (session !== next) throw new Error('Stopped.');
  return { console: target.name, profile: profile.label, display: profile.display, region: streaming.regionName };
});

method('sdp', async function (payload) {
  var sdp = await requireSession().exchangeSdp(payload.sdp);
  return { sdp: sdp };
});

method('ice', async function (payload) {
  var candidates = await requireSession().exchangeIce(payload.candidates || []);
  return { candidates: candidates };
});

method('keepalive', async function () {
  await requireSession().keepalive();
  return {};
});

method('stop', async function () {
  await closeSession();
  return {};
});

method('info', function () {
  return { node: process.version, versions: process.versions, arch: process.arch, service: pkg.version };
});
