/*
 * Xbox Streamer TV app.
 *
 * Screens: loading -> sign in (first time) -> home -> streaming.
 * The background service (luna://com.sam.xboxstreamer.service) does the
 * talking to Xbox's servers. Video, audio and controller input use
 * Greenlight's player (player.js, built from player/ in the repo).
 */
(function () {
  'use strict';

  var SERVICE = 'luna://com.sam.xboxstreamer.service/';
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, ESC: 27, BLUE: 406 };
  var STORE = 'xbox-streamer.';

  var S = {
    screen: 'loading',
    profiles: [],
    profileIndex: 0,
    focus: 0,
    nodeVersion: '',
    signInCode: null,
    streaming: false
  };

  var stream = {
    player: null,
    gamepad: null,
    keepaliveTimer: null,
    readoutTimer: null,
    hintTimer: null,
    stopping: false
  };

  var $ = function (id) { return document.getElementById(id); };

  // ---------------------------------------------------------------- storage

  function remember(key, value) {
    try {
      if (value === null || value === undefined) localStorage.removeItem(STORE + key);
      else localStorage.setItem(STORE + key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch (e) { /* not important */ }
  }

  function recall(key) {
    try { return localStorage.getItem(STORE + key); } catch (e) { return null; }
  }

  // ---------------------------------------------------------------- luna

  var bridges = []; // keep bridges alive until they answer

  function lunaRaw(method, params, onReply, keep) {
    if (!window.PalmServiceBridge) {
      onReply({ returnValue: false, errorText: 'This app only works on the TV' });
      return null;
    }
    var bridge = new window.PalmServiceBridge();
    bridges.push(bridge);
    bridge.onservicecallback = function (raw) {
      var res;
      try { res = JSON.parse(raw); } catch (e) { res = { returnValue: false, errorText: String(raw) }; }
      if (!keep) {
        var i = bridges.indexOf(bridge);
        if (i >= 0) bridges.splice(i, 1);
      }
      onReply(res);
    };
    bridge.call(SERVICE + method, JSON.stringify(params || {}));
    return bridge;
  }

  // One-off call. Resolves with the reply, rejects with an Error.
  function luna(method, params) {
    return new Promise(function (resolve, reject) {
      lunaRaw(method, params, function (res) {
        if (res.returnValue === false) {
          var error = new Error(res.errorText || ('Service call failed: ' + method));
          error.signInNeeded = !!res.signInNeeded;
          reject(error);
        } else {
          resolve(res);
        }
      });
    });
  }

  // Live updates from the service. Also keeps the service running.
  var statusBridge = null;
  var resubscribeTimer = null;

  function subscribe() {
    if (statusBridge) { try { statusBridge.cancel(); } catch (e) { /* ignore */ } }
    statusBridge = lunaRaw('status', { subscribe: true }, onStatus, true);
  }

  function onStatus(res) {
    if (res.returnValue === false || res.errorCode) {
      setMessage('Background service stopped: ' + (res.errorText || 'unknown') + '. Retrying…');
      clearTimeout(resubscribeTimer);
      resubscribeTimer = setTimeout(subscribe, 3000);
      return;
    }

    if (res.type === 'snapshot') {
      S.nodeVersion = res.node || '';
      updateDiagnostics();
      if (S.screen === 'loading') boot(res);
    } else if (res.type === 'tokens') {
      remember('userToken', res.userToken);
    } else if (res.type === 'signedIn') {
      if (S.screen === 'signin') goHome('Signed in.');
    } else if (res.type === 'signInFailed') {
      if (S.screen === 'signin') showSignInError(res.error);
    } else if (res.type === 'state') {
      if (S.screen === 'stream') setOverlay(stateText(res.state));
    }
  }

  // ---------------------------------------------------------------- screens

  function show(name) {
    S.screen = name;
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) screens[i].classList.remove('active');
    $('screen-' + name).classList.add('active');
  }

  function setMessage(text, ok) {
    var el = $('home-message');
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
  }

  function updateDiagnostics() {
    var chrome = (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1];
    var parts = ['App 0.1.1'];
    if (S.nodeVersion) parts.push('Service Node ' + S.nodeVersion);
    if (chrome) parts.push('Browser Chrome ' + chrome);
    parts.push(window.RTCPeerConnection ? 'WebRTC yes' : 'WebRTC NO');
    parts.push(navigator.getGamepads ? 'Gamepads yes' : 'Gamepads NO');
    $('diagnostics').textContent = parts.join('  ·  ');
  }

  // ---------------------------------------------------------------- start-up

  function boot(snapshot) {
    $('loading-text').textContent = 'Checking your sign-in…';

    var saved = null;
    try { saved = JSON.parse(recall('userToken') || 'null'); } catch (e) { saved = null; }

    luna('restore', { userToken: saved })
      .then(function (res) {
        if (res.signedIn) goHome();
        else startSignIn();
      })
      .catch(function (error) {
        $('loading-text').textContent = 'Could not reach the background service: ' + error.message;
      });
  }

  // ---------------------------------------------------------------- sign in

  function startSignIn() {
    show('signin');
    $('signin-code').textContent = '········';
    $('signin-status').textContent = 'Getting a code…';
    $('signin-retry').hidden = true;

    luna('signIn', {})
      .then(function (res) {
        $('signin-code').textContent = res.userCode;
        $('signin-url').textContent = (res.verificationUri || 'https://www.microsoft.com/link').replace(/^https?:\/\/(www\.)?/, '');
        $('signin-status').textContent = 'Waiting for you to sign in with your Xbox account…';
      })
      .catch(function (error) {
        showSignInError(error.message);
      });
  }

  function showSignInError(text) {
    $('signin-status').textContent = 'Sign-in failed: ' + text;
    $('signin-retry').hidden = false;
    $('signin-retry').classList.add('focused');
  }

  // ---------------------------------------------------------------- home

  function goHome(message, ok) {
    show('home');
    setMessage(message || '', ok !== false);
    setFocus(0);
    loadProfiles();
    loadConsoles();
  }

  function loadProfiles() {
    if (S.profiles.length) return renderQuality();
    luna('profiles', {})
      .then(function (res) {
        S.profiles = res.profiles || [];
        var saved = recall('profile');
        for (var i = 0; i < S.profiles.length; i++) {
          if (S.profiles[i].key === saved) S.profileIndex = i;
        }
        renderQuality();
      })
      .catch(function (error) { setMessage('Could not load quality options: ' + error.message); });
  }

  function renderQuality() {
    var profile = S.profiles[S.profileIndex];
    $('quality-value').textContent = profile ? profile.label : '…';
  }

  function changeQuality(step) {
    if (!S.profiles.length) return;
    S.profileIndex = (S.profileIndex + step + S.profiles.length) % S.profiles.length;
    remember('profile', S.profiles[S.profileIndex].key);
    renderQuality();
  }

  function loadConsoles() {
    $('console-line').textContent = 'Looking for your Xbox…';
    luna('consoles', {})
      .then(function (res) {
        var list = res.consoles || [];
        if (!list.length) {
          $('console-line').textContent = 'No Xbox found on this account.';
          return;
        }
        $('console-line').textContent = list.map(function (x) {
          var type = (x.type || '').replace(/^Xbox/, 'Xbox ').replace(/Series([XS])/, 'Series $1');
          var bits = [x.name, type, x.power];
          if (x.remotePlay === false) bits.push('Remote Play is OFF');
          return bits.filter(Boolean).join(' · ');
        }).join('   |   ');
      })
      .catch(handleError);
  }

  function rows() {
    return Array.prototype.slice.call(document.querySelectorAll('#rows [data-row]'));
  }

  function setFocus(index) {
    var list = rows();
    S.focus = Math.max(0, Math.min(index, list.length - 1));
    list.forEach(function (row, i) { row.classList.toggle('focused', i === S.focus); });
  }

  function activate(row) {
    if (row.id === 'row-start') startStream();
    else if (row.id === 'row-quality') changeQuality(1);
    else if (row.id === 'row-signout') signOut();
  }

  function signOut() {
    luna('signOut', {})
      .then(function () {
        remember('userToken', null);
        startSignIn();
      })
      .catch(handleError);
  }

  function handleError(error) {
    if (error.signInNeeded) {
      remember('userToken', null);
      startSignIn();
      return;
    }
    if (S.screen === 'home') setMessage(error.message);
  }

  // ---------------------------------------------------------------- streaming

  function stateText(state) {
    switch (state) {
      case 'Requesting': return 'Asking your Xbox to start…';
      case 'Provisioning': return 'Your Xbox is getting ready…';
      case 'ReadyToConnect': return 'Checking it\'s you…';
      case 'Provisioned': return 'Connecting video…';
      default: return state;
    }
  }

  function setOverlay(text) {
    $('overlay').classList.remove('hidden');
    $('overlay-text').textContent = text;
  }

  function hideOverlay() {
    $('overlay').classList.add('hidden');
  }

  function startStream() {
    if (S.streaming) return;
    S.streaming = true;
    stream.stopping = false;

    show('stream');
    setOverlay('Waking your Xbox…');
    $('readout').style.display = 'none';

    var profile = S.profiles[S.profileIndex];
    var player = null;

    luna('start', { profile: profile ? profile.key : 'standard' })
      .then(function (session) {
        setOverlay('Connecting to ' + session.console + '…');
        player = new XboxPlayer.xCloudPlayer('player', { display: session.display });
        stream.player = player;
        window.xboxPlayer = player; // for troubleshooting
        player.init();
        return player.createOffer().then(function (offer) {
          return luna('sdp', { sdp: offer.sdp });
        }).then(function (answer) {
          return player.setRemoteSDP(answer.sdp);
        }).then(function () {
          return waitForIceGathering(player._peerConnection, 3000);
        }).then(function () {
          return player.getICECandidates();
        }).then(function (local) {
          var candidates = local.map(function (c) {
            return { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment };
          });
          return luna('ice', { candidates: candidates });
        }).then(function (remote) {
          player.setRemoteIceCandidates(remote.candidates);
          watchConnection(player._peerConnection);

          stream.keepaliveTimer = setInterval(function () {
            luna('keepalive', {}).catch(function (error) { console.warn('keepalive: ' + error.message); });
          }, 30000);

          setOverlay('Waiting for your Xbox to say hello…');
          return waitForHandshake(player, 15000);
        }).then(function () {
          stream.gamepad = new XboxPlayer.Gamepad(0, { enable_keyboard: true });
          stream.gamepad.attach(player);
          startReadout(player);
          hideOverlay();
          showHint();
        });
      })
      .catch(function (error) {
        console.error(error);
        stopStream('Couldn\'t stream: ' + error.message, false, error);
      });
  }

  function stopStream(message, ok, error) {
    if (stream.stopping) return;
    stream.stopping = true;

    clearInterval(stream.keepaliveTimer);
    clearInterval(stream.readoutTimer);
    clearTimeout(stream.hintTimer);
    stream.keepaliveTimer = null;
    stream.readoutTimer = null;

    var gamepad = stream.gamepad;
    var player = stream.player;
    stream.gamepad = null;
    stream.player = null;
    window.xboxPlayer = null;

    try { if (gamepad) gamepad.detach(); } catch (e) { /* ignore */ }
    try { if (player) player.destroy(); } catch (e) { /* ignore */ }
    $('player').innerHTML = '';

    luna('stop', {}).catch(function () { /* ignore */ });

    S.streaming = false;
    if (error && error.signInNeeded) {
      handleError(error);
    } else {
      goHome(message, ok);
    }
  }

  function watchConnection(peerConnection) {
    peerConnection.addEventListener('connectionstatechange', function () {
      var state = peerConnection.connectionState;
      if (state === 'failed') stopStream('The video connection failed.', false);
      else if (state === 'disconnected' || state === 'closed') {
        if (S.streaming && !stream.stopping) stopStream('Disconnected from your Xbox.', false);
      }
    });
  }

  function waitForIceGathering(peerConnection, timeoutMs) {
    return new Promise(function (resolve) {
      if (peerConnection.iceGatheringState === 'complete') return resolve();
      var timer = setTimeout(done, timeoutMs);
      function done() {
        clearTimeout(timer);
        peerConnection.removeEventListener('icegatheringstatechange', check);
        resolve();
      }
      function check() {
        if (peerConnection.iceGatheringState === 'complete') done();
      }
      peerConnection.addEventListener('icegatheringstatechange', check);
    });
  }

  function waitForHandshake(player, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var start = Date.now();
      var timer = setInterval(function () {
        if (!stream.player) {
          clearInterval(timer);
          reject(new Error('Stopped.'));
        } else if (player._channels.message._handshakeCompleted) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          reject(new Error('Your Xbox never finished connecting.'));
        }
      }, 200);
    });
  }

  function showHint() {
    var hint = $('hint');
    hint.classList.add('show');
    clearTimeout(stream.hintTimer);
    stream.hintTimer = setTimeout(function () { hint.classList.remove('show'); }, 6000);
  }

  // What's arriving, in the top-right corner. Line 2 helps track down freezes:
  // stalls = times the picture stopped for a second or more.
  function startReadout(player) {
    var lastBytes = 0;
    var lastTime = 0;
    var lastDecoded = -1;
    var stalledSince = 0;     // when the picture last stopped changing (0 = not stalled)
    var stallCount = 0;
    var longestStall = 0;     // seconds
    var readout = $('readout');
    readout.style.display = 'block';
    readout.textContent = 'Measuring…';

    stream.readoutTimer = setInterval(function () {
      var video = document.querySelector('#player video');
      if (!video || !player._peerConnection) return;

      player._peerConnection.getStats().then(function (stats) {
        var byId = {};
        stats.forEach(function (r) { byId[r.id] = r; });

        var video_ = null;
        var pair = null;
        stats.forEach(function (r) {
          if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) video_ = r;
          if (r.type === 'transport' && r.selectedCandidatePairId) pair = byId[r.selectedCandidatePairId] || pair;
        });
        if (!pair) {
          stats.forEach(function (r) {
            if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || !pair)) pair = r;
          });
        }
        if (!video_) return;

        // Line 1: resolution, frame rate, bitrate, codec
        var fps = Math.round(video_.framesPerSecond || 0);
        var mbps = 0;
        if (lastTime > 0) mbps = ((video_.bytesReceived - lastBytes) * 8) / ((video_.timestamp - lastTime) / 1000) / 1000000;
        lastBytes = video_.bytesReceived;
        lastTime = video_.timestamp;
        var codec = byId[video_.codecId] ? String(byId[video_.codecId].mimeType || '').replace('video/', '') : '';

        // Stalls: no new frames decoded since the last check
        var now = Date.now();
        var decoded = video_.framesDecoded || 0;
        if (lastDecoded >= 0 && decoded === lastDecoded) {
          if (!stalledSince) {
            stalledSince = now - 1000;
            stallCount++;
          }
          longestStall = Math.max(longestStall, (now - stalledSince) / 1000);
        } else {
          stalledSince = 0;
        }
        lastDecoded = decoded;

        // Network: how the video reaches the TV
        var ping = pair && pair.currentRoundTripTime ? Math.round(pair.currentRoundTripTime * 1000) + ' ms' : '?';
        var local = pair ? byId[pair.localCandidateId] : null;
        var remote = pair ? byId[pair.remoteCandidateId] : null;
        var link = local && local.networkType && local.networkType !== 'unknown' ? (local.networkType === 'wifi' ? 'TV on Wi-Fi' : local.networkType === 'ethernet' ? 'TV on cable' : 'TV on ' + local.networkType) : '';
        var remoteIp = remote ? (remote.address || remote.ip || '') : '';
        var route = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(remoteIp) ? 'direct at home' : (remoteIp ? 'via internet' : '');

        var line1 = video.videoWidth + '×' + video.videoHeight + ' · ' + fps + ' fps · ' + mbps.toFixed(1) + ' Mbps' + (codec ? ' · ' + codec : '');
        var line2 = 'Stalls ' + stallCount + (stallCount ? ' (longest ' + longestStall.toFixed(0) + ' s)' : '') +
          ' · Lost ' + (video_.packetsLost || 0) + ' packets' +
          ' · Dropped ' + (video_.framesDropped || 0) + ' frames' +
          ' · Ping ' + ping +
          (link ? ' · ' + link : '') +
          (route ? ' · ' + route : '');

        readout.textContent = line1 + '\n' + line2;
      }).catch(function () { /* ignore */ });
    }, 1000);
  }

  // ---------------------------------------------------------------- keys

  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;

    if (S.screen === 'stream') {
      // Everything else goes to the Xbox (arrows = D-pad, OK = A)
      if (k === KEY.BACK || k === KEY.ESC) {
        e.preventDefault();
        stopStream('Stopped streaming.');
      } else if (k === KEY.BLUE && stream.player) {
        stream.player.toggleDebugOverlay();
      }
      return;
    }

    if (S.screen === 'signin') {
      if (k === KEY.OK && !$('signin-retry').hidden) { e.preventDefault(); startSignIn(); }
      else if (k === KEY.BACK || k === KEY.ESC) { e.preventDefault(); exitApp(); }
      return;
    }

    if (S.screen === 'home') {
      var list = rows();
      if (k === KEY.UP) { e.preventDefault(); setFocus(S.focus - 1); }
      else if (k === KEY.DOWN) { e.preventDefault(); setFocus(S.focus + 1); }
      else if (k === KEY.LEFT && list[S.focus].id === 'row-quality') { e.preventDefault(); changeQuality(-1); }
      else if (k === KEY.RIGHT && list[S.focus].id === 'row-quality') { e.preventDefault(); changeQuality(1); }
      else if (k === KEY.OK) { e.preventDefault(); activate(list[S.focus]); }
      else if (k === KEY.BACK || k === KEY.ESC) { e.preventDefault(); exitApp(); }
      return;
    }

    if (k === KEY.BACK || k === KEY.ESC) { e.preventDefault(); exitApp(); }
  });

  // Magic Remote pointer: hover focuses, click activates
  rows().forEach(function (row, i) {
    row.addEventListener('mouseenter', function () { if (S.screen === 'home') setFocus(i); });
    row.addEventListener('click', function () { if (S.screen === 'home') { setFocus(i); activate(row); } });
  });
  $('signin-retry').addEventListener('click', startSignIn);

  // Stop streaming if the app goes into the background (Home button etc.)
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && S.streaming) stopStream('Stopped because the app was closed.');
  });

  function exitApp() {
    if (window.PalmSystem && window.PalmSystem.platformBack) window.PalmSystem.platformBack();
    else window.close();
  }

  // ---------------------------------------------------------------- go

  updateDiagnostics();
  subscribe();
})();
