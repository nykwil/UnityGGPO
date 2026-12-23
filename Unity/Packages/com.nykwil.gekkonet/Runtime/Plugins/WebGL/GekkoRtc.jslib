// One WebRTC data channel per handle: unordered and never retransmitted, like UDP.
// The offer and answer are complete (no trickle ICE), so each travels as one text code by any means.
mergeInto(LibraryManager.library, {
  $GekkoRtc: {
    links: {}, next: 1,
    // Packets nobody polls (a hidden tab does not run the game) are dropped, oldest first.
    inboxLimit: 512,
    // An unreachable STUN server must not hold the code back for the browser's full timeout, but a code
    // without its relay address may be useless, so that one gets longer.
    gatherLimitMs: 5000, relayLimitMs: 12000,

    pack: async function (text) {
      var stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      var bytes = new Uint8Array(await new Response(stream).arrayBuffer()), binary = "";
      for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    },
    unpack: async function (code) {
      var binary = atob(code.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/"));
      var bytes = Uint8Array.from(binary, function (c) { return c.charCodeAt(0); });
      return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    },
    // Codes start with the format version and the role that made them: "1o" offer, "1a" answer.
    decode: async function (code, role) {
      code = code.trim();
      if (code.slice(0, 2) !== "1" + role) throw new Error(role === "o" ? "That is not an invite code." : "That is not a reply code.");
      try { return await GekkoRtc.unpack(code.slice(2)); }
      catch (e) { throw new Error("The code is incomplete or damaged. Copy all of it."); }
    },
    publish: async function (link, role) {
      var peer = link.peer, started = Date.now();
      while (peer.iceGatheringState !== "complete") {
        var missingRelay = link.relay && !/ typ relay/.test(peer.localDescription.sdp);
        if (Date.now() - started > (missingRelay ? GekkoRtc.relayLimitMs : GekkoRtc.gatherLimitMs)) break;
        await new Promise(function (r) { setTimeout(r, 25); });
      }
      link.code = "1" + role + await GekkoRtc.pack(peer.localDescription.sdp);
    },
    // 1 direct, 2 relayed. The browser can switch routes, so this repeats while the link is open.
    watchRoute: async function (link) {
      while (link.channel.readyState === "open") {
        var stats = await link.peer.getStats(), pair = null;
        stats.forEach(function (s) {
          if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
          else if (s.type === "candidate-pair" && s.selected) pair = s; // Firefox
        });
        var local = pair && stats.get(pair.localCandidateId), remote = pair && stats.get(pair.remoteCandidateId);
        if (local) link.route = local.candidateType === "relay" || (remote && remote.candidateType === "relay") ? 2 : 1;
        await new Promise(function (r) { setTimeout(r, link.route ? 5000 : 250); });
      }
    },
    run: function (id, work) {
      var link = GekkoRtc.links[id];
      if (!link.peer) return;
      work(link).catch(function (e) { if (!link.error) link.error = e.message || String(e); });
    }
  },

  // WebRtcConnection.cs is the only caller and never uses an id after closing it.
  // iceServers: one line per server, "url url\tusername\tcredential"; may be empty. See WebRtcOptions.Serialize.
  GekkoRtc_Create__deps: ["$GekkoRtc"],
  GekkoRtc_Create: function (iceServers, relayOnly) {
    var id = GekkoRtc.next++;
    var servers = UTF8ToString(iceServers).split("\n").filter(Boolean).map(function (line) {
      var parts = line.split("\t"), server = { urls: parts[0].split(" ") };
      if (parts[1]) { server.username = parts[1]; server.credential = parts[2]; }
      return server;
    });
    var link = GekkoRtc.links[id] = { inbox: [], code: "", error: "", notice: "", opened: false, answered: false, route: 0,
      relay: servers.some(function (s) { return s.urls.some(function (u) { return /^turns?:/.test(u); }); }) };
    try {
      var peer = link.peer = new RTCPeerConnection({ iceServers: servers, iceTransportPolicy: relayOnly ? "relay" : "all" });
      var channel = link.channel = peer.createDataChannel("gekkonet", { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
      channel.binaryType = "arraybuffer";
      channel.onopen = function () { link.opened = true; link.notice = ""; GekkoRtc.watchRoute(link).catch(function () { /* closed */ }); };
      channel.onmessage = function (e) {
        // The other player controls this: only binary messages of a size the transport accepts.
        if (!(e.data instanceof ArrayBuffer) || !e.data.byteLength || e.data.byteLength > 65536) return;
        if (link.inbox.length >= GekkoRtc.inboxLimit) link.inbox.shift();
        link.inbox.push(new Uint8Array(e.data));
      };
      peer.onconnectionstatechange = function () {
        if (peer.connectionState === "failed" && !link.error)
          link.error = link.opened ? "The connection was lost."
            : link.relay ? "These two networks could not be connected, not even through the relay."
            : "No direct connection could be made between these two networks.";
      };
    } catch (e) { link.error = "WebRTC is unavailable: " + (e.message || e); }
    return id;
  },

  GekkoRtc_Host__deps: ["$GekkoRtc"],
  GekkoRtc_Host: function (id) {
    GekkoRtc.run(id, async function (link) {
      await link.peer.setLocalDescription(await link.peer.createOffer());
      await GekkoRtc.publish(link, "o");
    });
  },

  GekkoRtc_Join__deps: ["$GekkoRtc"],
  GekkoRtc_Join: function (id, codePointer) {
    var code = UTF8ToString(codePointer);
    GekkoRtc.run(id, async function (link) {
      await link.peer.setRemoteDescription({ type: "offer", sdp: await GekkoRtc.decode(code, "o") });
      await link.peer.setLocalDescription(await link.peer.createAnswer());
      await GekkoRtc.publish(link, "a");
    });
  },

  // A bad reply code is reported by GekkoRtc_Error and leaves the invite usable.
  GekkoRtc_Accept__deps: ["$GekkoRtc"],
  GekkoRtc_Accept: function (id, codePointer) {
    var code = UTF8ToString(codePointer), link = GekkoRtc.links[id];
    if (!link.peer || link.answered) return;
    link.notice = "";
    GekkoRtc.decode(code, "a").then(function (sdp) {
      if (link.answered) return; // submitted twice
      link.answered = true;
      return link.peer.setRemoteDescription({ type: "answer", sdp: sdp }).catch(function (e) { link.answered = false; throw e; });
    }).catch(function (e) { link.notice = e.message || String(e); });
  },

  // 0 creating the code, 1 code ready, 2 open, 3 failed or closed
  GekkoRtc_State__deps: ["$GekkoRtc"],
  GekkoRtc_State: function (id) {
    var link = GekkoRtc.links[id];
    if (link.error || !link.channel) return 3;
    var state = link.channel.readyState;
    return state === "open" ? 2 : state !== "connecting" ? 3 : link.code ? 1 : 0;
  },

  GekkoRtc_Route__deps: ["$GekkoRtc"],
  GekkoRtc_Route: function (id) { return GekkoRtc.links[id].route; },

  GekkoRtc_Code__deps: ["$GekkoRtc", "$stringToNewUTF8"],
  GekkoRtc_Code: function (id) { return stringToNewUTF8(GekkoRtc.links[id].code); },

  GekkoRtc_Error__deps: ["$GekkoRtc", "$stringToNewUTF8"],
  GekkoRtc_Error: function (id) {
    var link = GekkoRtc.links[id];
    return stringToNewUTF8(link.error || link.notice);
  },

  GekkoRtc_Send__deps: ["$GekkoRtc"],
  GekkoRtc_Send: function (id, data, length) {
    var link = GekkoRtc.links[id];
    if (!link.channel || link.channel.readyState !== "open") return 0;
    // A full send buffer throws; GekkoNet treats the packet as lost and resends its inputs.
    try { link.channel.send(HEAPU8.slice(data, data + length)); return 1; } catch (e) { return 0; }
  },

  // Length of the packet copied to buffer, -1 when there is none, or 0 when the next one does not fit.
  GekkoRtc_Receive__deps: ["$GekkoRtc"],
  GekkoRtc_Receive: function (id, buffer, capacity) {
    var link = GekkoRtc.links[id];
    if (!link.inbox.length) return -1;
    if (link.inbox[0].length > capacity) return 0;
    var bytes = link.inbox.shift();
    HEAPU8.set(bytes, buffer);
    return bytes.length;
  },

  GekkoRtc_Close__deps: ["$GekkoRtc"],
  GekkoRtc_Close: function (id) {
    var link = GekkoRtc.links[id];
    if (link.peer) link.peer.close();
    delete GekkoRtc.links[id];
  }
});
