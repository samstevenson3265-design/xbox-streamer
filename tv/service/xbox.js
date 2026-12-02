/*
 * Xbox sign-in and Remote Play calls for the TV's background service.
 *
 * No npm packages and only older JavaScript, so it runs on the TV's own
 * Node.js whatever its version. Same requests as src/auth.js + src/xhome.js
 * (which follow Greenlight and xal-node, both MIT licence).
 */
'use strict';

var https = require('https');
var urlLib = require('url');
var querystring = require('querystring');

var CLIENT_ID = '1f907974-e22b-4810-a9de-d9647380c97e';

// ---------- quality profiles (same as src/xhome.js) ----------

var PROFILES = {
  standard: { label: '1080p (standard)', osName: 'windows', screen: { width: 1920, height: 1080 }, display: { width: 1920, height: 1080 } },
  hq: { label: '1080p HQ (Samsung TV)', osName: 'tizen', screen: { width: 4096, height: 2160 }, display: { width: 1920, height: 1080 } },
  webos: { label: '1440p try: LG TV', osName: 'webOS', screen: { width: 4096, height: 2160 }, display: { width: 2560, height: 1440 } },
  xboxos: { label: '1440p try: Xbox', osName: 'xboxOS', screen: { width: 4096, height: 2160 }, display: { width: 2560, height: 1440 } }
};

function getProfile(key) {
  return PROFILES[key] || PROFILES.standard;
}

function listProfiles() {
  return Object.keys(PROFILES).map(function (key) {
    return { key: key, label: PROFILES[key].label };
  });
}

// ---------- HTTPS helper ----------

// Returns { status, text, json } and rejects for HTTP errors (status >= 400).
function request(method, url, headers, body) {
  return new Promise(function (resolve, reject) {
    var parsed = urlLib.parse(url);
    var data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    var allHeaders = Object.assign({}, headers || {});
    if (data !== null) allHeaders['Content-Length'] = Buffer.byteLength(data);

    var req = https.request({
      method: method,
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.path,
      headers: allHeaders
    }, function (res) {
      var chunks = [];
      res.on('data', function (chunk) { chunks.push(chunk); });
      res.on('end', function () {
        var text = Buffer.concat(chunks).toString('utf8');
        var json = null;
        if (text !== '') {
          try { json = JSON.parse(text); } catch (e) { json = null; }
        }
        if (res.statusCode >= 400) {
          var error = new Error(method + ' ' + parsed.hostname + parsed.pathname + ' failed: HTTP ' + res.statusCode + ' ' + text.slice(0, 300));
          error.status = res.statusCode;
          error.json = json;
          reject(error);
          return;
        }
        resolve({ status: res.statusCode, text: text, json: json });
      });
    });

    req.setTimeout(30000, function () {
      req.abort();
      reject(new Error(method + ' ' + parsed.hostname + parsed.pathname + ' timed out'));
    });
    req.on('error', reject);
    if (data !== null) req.write(data);
    req.end();
  });
}

function formPost(url, fields) {
  return request('POST', url, { 'Content-Type': 'application/x-www-form-urlencoded' }, querystring.stringify(fields));
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function secondsLeft(isoDate) {
  return Math.floor((new Date(isoDate).getTime() - Date.now()) / 1000);
}

// ---------- sign-in ----------

/*
 * Holds the sign-in. The TV app keeps the long-lived part (userToken) in its
 * own storage and gives it back with restore(); onTokens(userToken) is
 * called whenever it changes so the app can save the new one.
 */
function Auth(onTokens) {
  this.userToken = null;   // { access_token, refresh_token, expires_at }
  this.onTokens = onTokens || function () {};
  this._userXsts = null;
  this._gssv = null;
}

Auth.prototype.isSignedIn = function () {
  return !!(this.userToken && this.userToken.refresh_token);
};

Auth.prototype.restore = function (userToken) {
  this.userToken = userToken && userToken.refresh_token ? userToken : null;
  this._userXsts = null;
  this._gssv = null;
};

Auth.prototype.clear = function () {
  this.restore(null);
  this.onTokens(null);
};

Auth.prototype._setUserToken = function (body) {
  this.userToken = {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: Date.now() + (body.expires_in || 3600) * 1000
  };
  this._userXsts = null;
  this._gssv = null;
  this.onTokens(this.userToken);
};

// Step 1 of sign-in: get a code to show on screen.
Auth.prototype.startDeviceCode = async function () {
  var res = await formPost('https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode', {
    client_id: CLIENT_ID,
    scope: 'xboxlive.signin openid profile offline_access'
  });
  return res.json; // { user_code, device_code, verification_uri, expires_in, interval }
};

// Step 2: wait until the code has been entered. isCancelled() lets the caller stop waiting.
Auth.prototype.waitForDeviceCode = async function (code, isCancelled) {
  var interval = (code.interval || 5) * 1000;
  var deadline = Date.now() + (code.expires_in || 900) * 1000;

  while (Date.now() < deadline) {
    await sleep(interval);
    if (isCancelled && isCancelled()) throw new Error('Sign-in cancelled');

    try {
      var res = await formPost('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: CLIENT_ID,
        device_code: code.device_code
      });
      this._setUserToken(res.json);
      return;
    } catch (error) {
      var reason = error.json && error.json.error;
      if (reason === 'authorization_pending') continue;
      if (reason === 'slow_down') { interval += 5000; continue; }
      if (reason === 'expired_token') throw new Error('The code expired. Try signing in again.');
      throw error;
    }
  }
  throw new Error('The code expired. Try signing in again.');
};

Auth.prototype._userAccessToken = async function () {
  if (!this.isSignedIn()) throw new Error('Not signed in');
  if (this.userToken.access_token && this.userToken.expires_at - Date.now() > 60000) {
    return this.userToken.access_token;
  }

  try {
    var res = await formPost('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: this.userToken.refresh_token,
      scope: 'xboxlive.signin openid profile offline_access'
    });
    this._setUserToken(res.json);
    return this.userToken.access_token;
  } catch (error) {
    if (error.status === 400) {
      // The saved sign-in is no longer accepted
      this.clear();
      var expired = new Error('Your sign-in has expired. Please sign in again.');
      expired.signInNeeded = true;
      throw expired;
    }
    throw error;
  }
};

var XBL_HEADERS = {
  'x-xbl-contract-version': '1',
  'Cache-Control': 'no-cache',
  'Content-Type': 'application/json',
  'Origin': 'https://www.xbox.com',
  'Referer': 'https://www.xbox.com/'
};

Auth.prototype._xstsUser = async function () {
  if (this._userXsts && secondsLeft(this._userXsts.NotAfter) > 60) return this._userXsts;

  var accessToken = await this._userAccessToken();
  var res = await request('POST', 'https://user.auth.xboxlive.com/user/authenticate', XBL_HEADERS, {
    Properties: { AuthMethod: 'RPS', RpsTicket: 'd=' + accessToken, SiteName: 'user.auth.xboxlive.com' },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT'
  });
  this._userXsts = res.json;
  return this._userXsts;
};

Auth.prototype._xstsAuthorize = async function (relyingParty) {
  var user = await this._xstsUser();
  var res = await request('POST', 'https://xsts.auth.xboxlive.com/xsts/authorize', XBL_HEADERS, {
    Properties: { SandboxId: 'RETAIL', UserTokens: [user.Token] },
    RelyingParty: relyingParty,
    TokenType: 'JWT'
  });
  return res.json;
};

// Token for general Xbox Live calls (console list).
Auth.prototype.getWebToken = async function () {
  var token = await this._xstsAuthorize('http://xboxlive.com');
  return { uhs: token.DisplayClaims.xui[0].uhs, token: token.Token };
};

// Token + server for streaming from a home console.
Auth.prototype.getHomeStreaming = async function () {
  if (!this._gssv || secondsLeft(this._gssv.NotAfter) <= 60) {
    this._gssv = await this._xstsAuthorize('http://gssv.xboxlive.com/');
  }

  var res = await request('POST', 'https://xhome.gssv-play-prod.xboxlive.com/v2/login/user', {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, must-revalidate, no-cache',
    'x-gssv-client': 'XboxComBrowser'
  }, { token: this._gssv.Token, offeringId: 'xhome' });

  var regions = res.json.offeringSettings.regions;
  var region = regions.filter(function (r) { return r.isDefault; })[0] || regions[0];
  return { token: res.json.gsToken, host: region.baseUri, regionName: region.name };
};

// Proof-of-identity token the console asks for in the "ReadyToConnect" step.
Auth.prototype.getConnectToken = async function () {
  await this._userAccessToken();
  var res = await formPost('https://login.live.com/oauth20_token.srf', {
    client_id: CLIENT_ID,
    scope: 'service::http://Passport.NET/purpose::PURPOSE_XBOX_CLOUD_CONSOLE_TRANSFER_TOKEN',
    grant_type: 'refresh_token',
    refresh_token: this.userToken.refresh_token
  });
  return res.json.access_token;
};

Auth.prototype.listConsoles = async function () {
  var web = await this.getWebToken();
  var res = await request('GET', 'https://xccs.xboxlive.com/lists/devices?queryCurrentDevice=false&includeStorageDevices=true', {
    'Authorization': 'XBL3.0 x=' + web.uhs + ';' + web.token,
    'x-xbl-contract-version': '4',
    'skillplatform': 'RemoteManagement',
    'Content-Type': 'application/json'
  });
  return (res.json && res.json.result) || [];
};

// ---------- consoles ----------

function pickConsole(consoles, wantedName) {
  if (consoles.length === 0) throw new Error('No consoles found on this account.');

  if (wantedName) {
    var match = consoles.filter(function (x) { return x.name.toLowerCase() === String(wantedName).toLowerCase(); })[0];
    if (match) return match;
  }

  var streamable = consoles.filter(function (x) { return x.consoleStreamingEnabled !== false; });
  var series = streamable.filter(function (x) { return /series/i.test(x.consoleType || ''); })[0];
  var chosen = series || streamable[0];
  if (!chosen) {
    throw new Error('Remote Play is off on your Xbox. On the Xbox: Settings > Devices & connections > Remote features > Enable remote features.');
  }
  return chosen;
}

// ---------- Remote Play session ----------

function deviceInfo(profile) {
  return JSON.stringify({
    appInfo: {
      env: {
        clientAppId: 'www.xbox.com',
        clientAppType: 'browser',
        clientAppVersion: '26.1.97',
        clientSdkVersion: '10.3.7',
        httpEnvironment: 'prod',
        sdkInstallId: ''
      }
    },
    dev: {
      hw: { make: 'Microsoft', model: 'unknown', sdktype: 'web' },
      os: { name: profile.osName, ver: '22631.2715', platform: 'desktop' },
      displayInfo: {
        dimensions: { widthInPixels: profile.screen.width, heightInPixels: profile.screen.height },
        pixelDensity: { dpiX: 1, dpiY: 1 }
      },
      browser: { browserName: 'chrome', browserVersion: '140.0.3485.54' }
    }
  });
}

/*
 * One Remote Play session. streaming = { host, token } from getHomeStreaming().
 */
function Session(auth, streaming, profile) {
  this.auth = auth;
  this.streaming = streaming;
  this.profile = profile;
  this.path = null;
}

Session.prototype._call = function (method, path, body) {
  return request(method, this.streaming.host + path, {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + this.streaming.token,
    'X-Gssv-Client': 'XboxComBrowser',
    'X-MS-Device-Info': deviceInfo(this.profile)
  }, body);
};

Session.prototype.start = async function (serverId) {
  var res = await this._call('POST', '/v5/sessions/home/play', {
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
      osName: this.profile.osName
    },
    serverId: serverId,
    fallbackRegionNames: []
  });
  this.path = '/' + res.json.sessionPath;
};

// Wait for "Provisioned". onState(state) is called whenever the state changes.
Session.prototype.waitUntilReady = async function (onState, timeoutSeconds) {
  var startTime = Date.now();
  var limit = (timeoutSeconds || 90) * 1000;
  var lastState = '';
  var sentConnect = false;

  while (true) {
    var res = await this._call('GET', this.path + '/state');
    var state = res.json.state;

    if (state !== lastState) {
      onState(state);
      lastState = state;
    }

    if (state === 'Provisioned') return;

    if (state === 'ReadyToConnect' && !sentConnect) {
      var connectToken = await this.auth.getConnectToken();
      await this._call('POST', this.path + '/connect', { userToken: connectToken });
      sentConnect = true;
    }

    if (state === 'Failed') {
      var details = res.json.errorDetails || res.json;
      var message = 'The Xbox refused the session: ' + JSON.stringify(details);
      if (/WaitingForServerToRegister/.test(message)) {
        message += ' (Restart the Xbox: hold its power button for 10 seconds, turn it back on, wait a minute.)';
      }
      throw new Error(message);
    }

    if (Date.now() - startTime > limit) {
      throw new Error('Timed out waiting for the Xbox (last state: ' + lastState + ')');
    }

    await sleep(1000);
  }
};

Session.prototype._pollExchange = async function (path) {
  for (var i = 0; i < 40; i++) {
    var res = await this._call('GET', path);
    var data = res.json;
    if (res.status !== 204 && data) {
      if (data.errorDetails && data.errorDetails.code) {
        throw new Error('Xbox rejected ' + path + ': ' + JSON.stringify(data.errorDetails));
      }
      if (data.exchangeResponse) return data;
    }
    await sleep(750);
  }
  throw new Error('No reply from the Xbox for ' + path);
};

Session.prototype.exchangeSdp = async function (offerSdp) {
  await this._call('POST', this.path + '/sdp', {
    messageType: 'offer',
    sdp: offerSdp,
    requestId: '1',
    configuration: {
      chatConfiguration: {
        bytesPerSample: 2,
        expectedClipDurationMs: 20,
        format: { codec: 'opus', container: 'webm' },
        numChannels: 1,
        sampleFrequencyHz: 24000
      },
      chat: { minVersion: 1, maxVersion: 1 },
      control: { minVersion: 1, maxVersion: 3 },
      input: { minVersion: 1, maxVersion: 9 },
      message: { minVersion: 1, maxVersion: 1 },
      reliableinput: { minVersion: 9, maxVersion: 9 },
      unreliableinput: { minVersion: 9, maxVersion: 9 }
    }
  });
  var reply = await this._pollExchange(this.path + '/sdp');
  return JSON.parse(reply.exchangeResponse).sdp;
};

Session.prototype.exchangeIce = async function (candidates) {
  try {
    await this._call('POST', this.path + '/ice', {
      candidates: candidates.map(function (c) { return JSON.stringify(c); })
    });
  } catch (error) {
    if (error.status !== 400) throw error;
    await this._call('POST', this.path + '/ice', { messageType: 'iceCandidate', candidate: candidates });
  }
  var reply = await this._pollExchange(this.path + '/ice');
  return JSON.parse(reply.exchangeResponse);
};

Session.prototype.keepalive = function () {
  return this._call('POST', this.path + '/keepalive', {});
};

Session.prototype.close = function () {
  if (!this.path) return Promise.resolve();
  var path = this.path;
  this.path = null;
  return this._call('DELETE', path);
};

module.exports = {
  PROFILES: PROFILES,
  getProfile: getProfile,
  listProfiles: listProfiles,
  Auth: Auth,
  Session: Session,
  pickConsole: pickConsole,
  request: request
};
