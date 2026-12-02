/*
 * Tests tv/service/xbox.js against a fake Microsoft/Xbox server.
 * Uses only old-Node-compatible code so it can run on the same Node as the TV.
 *
 * Run: npm run test:tv
 */
'use strict';

var http = require('http');
var https = require('https');
var assert = require('assert');

var log = [];
var tokenCalls = 0;
var stateCalls = 0;
var sdpPolls = 0;
var future = new Date(Date.now() + 3600 * 1000).toISOString();

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

var server = http.createServer(function (req, res) {
  var body = '';
  req.on('data', function (c) { body += c; });
  req.on('end', function () {
    var host = req.headers['x-test-host'];
    var key = req.method + ' ' + host + req.url;
    log.push(key);

    if (key === 'POST login.microsoftonline.com/consumers/oauth2/v2.0/devicecode') {
      assert(/client_id=/.test(body));
      return reply(res, 200, { user_code: 'ABCD1234', device_code: 'DEV', verification_uri: 'https://www.microsoft.com/link', expires_in: 60, interval: 0.01 });
    }
    if (key === 'POST login.microsoftonline.com/consumers/oauth2/v2.0/token') {
      if (/grant_type=urn/.test(body)) {
        tokenCalls++;
        if (tokenCalls === 1) return reply(res, 400, { error: 'authorization_pending' });
        return reply(res, 200, { access_token: 'A1', refresh_token: 'R1', expires_in: 3600 });
      }
      if (/grant_type=refresh_token/.test(body)) {
        assert(/refresh_token=R1/.test(body));
        return reply(res, 200, { access_token: 'A2', refresh_token: 'R2', expires_in: 3600 });
      }
    }
    if (key === 'POST user.auth.xboxlive.com/user/authenticate') {
      var u = JSON.parse(body);
      assert(/^d=A[12]$/.test(u.Properties.RpsTicket));
      return reply(res, 200, { Token: 'UX', NotAfter: future, DisplayClaims: { xui: [{ uhs: 'H' }] } });
    }
    if (key === 'POST xsts.auth.xboxlive.com/xsts/authorize') {
      var x = JSON.parse(body);
      assert.strictEqual(x.Properties.UserTokens[0], 'UX');
      return reply(res, 200, { Token: 'XSTS:' + x.RelyingParty, NotAfter: future, DisplayClaims: { xui: [{ uhs: 'H' }] } });
    }
    if (key === 'GET xccs.xboxlive.com/lists/devices?queryCurrentDevice=false&includeStorageDevices=true') {
      assert.strictEqual(req.headers.authorization, 'XBL3.0 x=H;XSTS:http://xboxlive.com');
      return reply(res, 200, { result: [{ id: 'F4', name: 'XBOX', consoleType: 'XboxSeriesX', powerState: 'On', consoleStreamingEnabled: true }] });
    }
    if (key === 'POST xhome.gssv-play-prod.xboxlive.com/v2/login/user') {
      assert.strictEqual(JSON.parse(body).token, 'XSTS:http://gssv.xboxlive.com/');
      return reply(res, 200, { gsToken: 'GS', offeringSettings: { regions: [{ name: 'UkSouth', baseUri: 'https://uks.example', isDefault: true }] } });
    }
    if (host === 'uks.example') {
      assert.strictEqual(req.headers.authorization, 'Bearer GS');
      var info = JSON.parse(req.headers['x-ms-device-info']);
      if (key === 'POST uks.example/v5/sessions/home/play') {
        var play = JSON.parse(body);
        assert.strictEqual(play.serverId, 'F4');
        assert.strictEqual(play.settings.osName, info.dev.os.name);
        return reply(res, 200, { sessionPath: 'v5/sessions/home/S1' });
      }
      if (key === 'GET uks.example/v5/sessions/home/S1/state') {
        stateCalls++;
        var states = ['Provisioning', 'ReadyToConnect', 'Provisioned'];
        return reply(res, 200, { state: states[Math.min(stateCalls - 1, 2)] });
      }
      if (key === 'POST uks.example/v5/sessions/home/S1/connect') {
        assert.strictEqual(JSON.parse(body).userToken, 'LPT');
        return reply(res, 202);
      }
      if (key === 'POST uks.example/v5/sessions/home/S1/sdp') {
        assert.strictEqual(JSON.parse(body).sdp, 'OFFER');
        return reply(res, 202);
      }
      if (key === 'GET uks.example/v5/sessions/home/S1/sdp') {
        sdpPolls++;
        if (sdpPolls === 1) return reply(res, 204);
        return reply(res, 200, { exchangeResponse: JSON.stringify({ sdp: 'ANSWER' }) });
      }
      if (key === 'POST uks.example/v5/sessions/home/S1/ice') {
        assert.strictEqual(typeof JSON.parse(body).candidates[0], 'string');
        return reply(res, 202);
      }
      if (key === 'GET uks.example/v5/sessions/home/S1/ice') {
        return reply(res, 200, { exchangeResponse: JSON.stringify([{ candidate: 'a=candidate:1 1 UDP 1 192.168.1.5 9002 typ host', sdpMid: '0', sdpMLineIndex: 0 }]) });
      }
      if (key === 'POST uks.example/v5/sessions/home/S1/keepalive') return reply(res, 200, {});
      if (key === 'DELETE uks.example/v5/sessions/home/S1') return reply(res, 200);
    }
    if (key === 'POST login.live.com/oauth20_token.srf') {
      assert(/PURPOSE_XBOX_CLOUD_CONSOLE_TRANSFER_TOKEN/.test(body));
      return reply(res, 200, { access_token: 'LPT' });
    }

    reply(res, 404, { error: 'unexpected ' + key });
  });
});

server.listen(0, '127.0.0.1', function () {
  var port = server.address().port;

  // Send every HTTPS request to the fake server instead
  https.request = function (options, callback) {
    var headers = Object.assign({}, options.headers, { 'x-test-host': options.hostname });
    return http.request(Object.assign({}, options, { hostname: '127.0.0.1', port: port, headers: headers }), callback);
  };

  var xbox = require('../service/xbox');
  run(xbox).then(function () {
    console.log('xbox.js tests passed (' + log.length + ' requests, Node ' + process.version + ')');
    server.close();
  }).catch(function (error) {
    console.error('FAILED: ' + (error.stack || error));
    console.error('Requests: \n  ' + log.join('\n  '));
    process.exit(1);
  });
});

async function run(xbox) {
  var saved = [];
  var auth = new xbox.Auth(function (t) { saved.push(t); });
  assert.strictEqual(auth.isSignedIn(), false);

  // Sign in with a code
  var code = await auth.startDeviceCode();
  assert.strictEqual(code.user_code, 'ABCD1234');
  await auth.waitForDeviceCode(code, function () { return false; });
  assert.strictEqual(auth.isSignedIn(), true);
  assert.strictEqual(saved[saved.length - 1].refresh_token, 'R1');

  // Restore from what the app saved, with an expired access token (forces a refresh)
  var auth2 = new xbox.Auth(function (t) { saved.push(t); });
  auth2.restore({ access_token: 'A1', refresh_token: 'R1', expires_at: Date.now() - 1000 });
  var consoles = await auth2.listConsoles();
  assert.strictEqual(consoles[0].name, 'XBOX');
  assert.strictEqual(saved[saved.length - 1].refresh_token, 'R2');

  var picked = xbox.pickConsole(consoles);
  assert.strictEqual(picked.id, 'F4');

  // Streaming session
  var streaming = await auth2.getHomeStreaming();
  assert.strictEqual(streaming.host, 'https://uks.example');

  var session = new xbox.Session(auth2, streaming, xbox.getProfile('webos'));
  await session.start(picked.id);
  var states = [];
  await session.waitUntilReady(function (s) { states.push(s); });
  assert.deepStrictEqual(states, ['Provisioning', 'ReadyToConnect', 'Provisioned']);

  assert.strictEqual(await session.exchangeSdp('OFFER'), 'ANSWER');
  var remote = await session.exchangeIce([{ candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 }]);
  assert.strictEqual(remote.length, 1);
  await session.keepalive();
  await session.close();
  assert.strictEqual(session.path, null);

  assert.strictEqual(xbox.listProfiles().length, 4);
}
