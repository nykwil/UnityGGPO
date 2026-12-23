# GekkoNet for Unity

Direct P/Invoke bindings to the pinned upstream GekkoNet C API, native statistics types and Windows x64 and Web libraries, plus an engine-independent session core and a WebRTC transport for browsers. This package has no UI, gameplay or Unity package dependencies. SharedGame adds a Unity session lifecycle (`GameManager`), a local runner and optional UI; its importable Rollback Duel sample demonstrates integration.

## Session core

The `Nykwil.GekkoNet.Session` assembly and namespace have no UnityEngine references. It contains the game and input contracts (`IGame`, `ILocalInputSource`, `ISnapshotChecksum`, `IGameRunner`, `IGekkoNetworkTransport`), `GekkoRunner`, `SessionOptions` and `SessionEndpoint`, `GameInfo`, `SessionDiagnostics`, `SnapshotChecksum` and `SessionScheduler`. Drive a runner with `Poll`, then `Tick` zero or more times, then `EndFrame`, once per presentation update on the creating thread; `SessionScheduler` is optional pacing.

- **Checksums.** Each save's checksum is a hash of the saved bytes unless the game implements `ISnapshotChecksum`. Implement it when the saved bytes differ between peers (for example a frame number or a handle into the game's own snapshot store). Peers compare roughly every confirmed frame, so an expensive canonical hash can run every Nth frame with a constant returned on the others.
- **Desyncs.** By default a desync throws from `Poll` or `Tick`. With `SessionOptions.ThrowOnDesync = false` the runner records `SessionDiagnostics.LastDesync`, raises `GekkoRunner.Desynced` with the frame and both checksums, and keeps running; dispose the runner after `Poll` or `Tick` returns to stop.
- **Load depth.** A load restores one of the most recent `SessionOptions.SavedStateDepth` saves (prediction limit + 2, or stress distance + 2). A game that keeps its own snapshot ring needs at least that many entries.
- **Diagnostics** never call `SaveState`: `SampleDiagnostics` reports the frame and checksum of the latest native save (frame -1, checksum 0 before the first save).
- **Late spectators** receive the host's portable save, so a game whose saves are only handles cannot serve spectators that join after the start.

## Web

`Nykwil.GekkoNet.WebRtc` connects two Unity Web players directly, or through a TURN relay you supply in `WebRtcOptions` when their networks do not allow that. `WebRtcConnection` opens the data channel: the host shares its `LocalCode` with the guest, the guest calls `Join` with it and returns its own `LocalCode`, and the host passes that to `AcceptReply`. When `State` is `Connected`, create a `WebRtcTransport` in the runner's transport factory for a two-player peer session. `Route` tells whether the traffic is relayed. The runner disposes the transport; dispose the connection yourself.

The assembly compiles on every platform, but `WebRtcConnection.IsSupported` is true only in Web players. The Web library has no UDP adapter, so a network session there always needs a transport. See the repository README for STUN, relay and hidden-tab limits.

## Ownership and ABI

Create a session, configure it, add actors in stable player-index order and consume every returned save/load/advance event in order. Write snapshot length and FNV-1a checksum through save output pointers. Returned pointers are native-owned and must not survive an update. Use one creating thread.

The built-in UDP adapter owns a process-wide socket. Allow one network session per process. Destroy the session before the adapter, including every failed startup. Calling gekko_default_adapter a second time replaces the previous socket; SharedGame prevents that misuse.

Bindings cover players, spectators, stress sessions, disconnects, timeouts, input delay, prediction configuration and statistics. Replay APIs and runahead controls are outside this release scope. C bool fields use bytes; bool return values use I1 marshalling.

Validation/native_abi.cpp checks native sizes, offsets, unions, enums and bool representation against the layouts tested by managed CoreChecks. These checks are Windows x64 specific.

## Native build

build_gekkonet_web.ps1 builds the static Web library with the Emscripten toolchain of the supported Unity editor. For Windows:

Run build_gekkonet.ps1 from the repository using Visual Studio C++ tools and CMake supporting the selected generator. The script initializes the pinned submodule, builds the direct upstream shared library and records source revision, header/binary SHA-256 and toolchain provenance. The Microsoft Visual C++ x64 runtime is required.

The pinned revision is 45dac7e50fd3ac2d5c94be1fafa6f0d3214a9cea. The reproducible build applies gekkonet-disconnect.patch to a copy of that source. This makes disconnection terminal for the session: delayed handshake replies cannot revive departed actors and cause collateral disconnect claims. It also keeps the host from sending a late spectator a state that still contains a wrong input prediction, which made that spectator show a different game. The C API and ABI remain unchanged; build-provenance.json records the patch and DLL hashes. The BSD, Asio and zpp_bits licenses are included.

## Compatibility

Supported: Unity 6.7 LTS (6000.7) on Windows x64 and Web. See the repository's docs/VALIDATION.md for tests and limitations. No other platform binaries are shipped or promised.
