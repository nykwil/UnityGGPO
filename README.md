# UnityGGPO: GekkoNet for Unity and SharedGame

> **Looking for the GGPO version?** It is kept at the [`ggpo-final`](https://github.com/nykwil/UnityGGPO/tree/ggpo-final) tag, and is no longer developed. Add the tag to your package URLs, because the old ones without it no longer work:
>
> ```
> https://github.com/nykwil/UnityGGPO.git?path=/Unity/Packages/UnityGGPO#ggpo-final
> https://github.com/nykwil/UnityGGPO.git?path=/Unity/Packages/SharedGame#ggpo-final
> ```
>
> To move to this version, see the [migration guide](docs/API-MIGRATION.md).

> **This version is vibe coded.** AI (Claude) wrote most of it under my direction. It has automated tests, described in [validation](docs/VALIDATION.md), but treat it as a pre-release and test it with your own game before you rely on it. Please [report problems](https://github.com/nykwil/UnityGGPO/issues).

Rollback netcode for Unity built on the pinned upstream [GekkoNet](https://github.com/HeatXD/GekkoNet) C API. Write a deterministic game against a small contract; SharedGame runs it locally, peer-to-peer, as a spectator or under a rollback stress test, on Windows and, for two players, directly between browsers. The integration is **game → runner → manager → view**.

| Package | Purpose | Dependencies |
|---|---|---|
| **GekkoNet for Unity** (`com.nykwil.gekkonet`) | Native bindings with Windows x64 and Web libraries, plus the engine-independent session core: game/input contracts, `GekkoRunner`, session options, 60 Hz pacing and diagnostics data. Includes a WebRTC transport for Unity Web builds | None |
| **SharedGame** (`com.nykwil.sharedgame`) | Unity session lifecycle (`GameManager`), local runner, validation harness; optional UI Toolkit session and diagnostics panels in separate assemblies | GekkoNet for Unity |

The repository also contains **VectorWar**, a fixed-point example game, and two importable SharedGame samples: **Rollback Duel** (minimal complete integration) and **Unity Transport** (a NetworkDriver-backed packet adapter).

## Requirements and platform support

| | Supported |
|---|---|
| Unity | 6.7 LTS (6000.7); the example project is pinned to 6000.7.1f1 |
| Platforms | Windows x64 (requires the Microsoft Visual C++ x64 runtime) and Web |
| Windows networking | Direct, reachable numeric IPv4 UDP endpoints; 2–4 players, up to 16 spectators |
| Web networking | WebRTC data channel between two browsers; 2 players, no spectators |

Versions are released as tags. `master` holds the latest development version.

Matchmaking, relay servers, NAT traversal for UDP sessions, replays, runahead controls and other platform binaries are not provided. Tests and validation runs are described in [validation](docs/VALIDATION.md).

## Installation

Add both packages to your project's `Packages/manifest.json`. Git dependencies are not resolved transitively, so list GekkoNet explicitly. Keep the `#` suffix, so you stay on one release instead of following `master`.

```json
"dependencies": {
  "com.nykwil.gekkonet": "https://github.com/nykwil/UnityGGPO.git?path=/Unity/Packages/com.nykwil.gekkonet#v2.0.0-pre.4",
  "com.nykwil.sharedgame": "https://github.com/nykwil/UnityGGPO.git?path=/Unity/Packages/SharedGame#v2.0.0-pre.4"
}
```

Alternatively, in Package Manager choose **Install package from disk** for `Unity/Packages/com.nykwil.gekkonet/package.json`, then `Unity/Packages/SharedGame/package.json`.

A game that drives `GekkoRunner` itself can install only `com.nykwil.gekkonet`: its `Nykwil.GekkoNet.Session` assembly has no UnityEngine references. With SharedGame, the `Runtime/UI` and `Runtime/Diagnostics` folders are optional; the core assembly references neither. The diagnostics panel depends on the basic UI for its visibility toggle.

## Getting started

1. Import the **Rollback Duel** sample from SharedGame's Samples tab and choose **GekkoNet → Create SharedGame Rollback Duel Scene** for a working scene.
2. Implement `IGame` and `ILocalInputSource` for your game and subclass `GameManager`. The [SharedGame guide](Unity/Packages/SharedGame/README.md) walks through a complete minimal game, determinism rules, session options, lifecycle and the optional UI.
3. Start a session from the optional session UI or from code with `GameManager.StartSession(new SessionOptions { ... })`.

Upgrading from the original UnityGGPO packages? See the [migration guide](docs/API-MIGRATION.md).

## Sessions

Choose local, peer, spectator or stress mode. Every peer must use the same ordered 2–4-player roster; array order defines stable simulation indices. Choose the local player index and local controller separately. Player 0 is the default spectator host. Enter spectator endpoints separately from the roster and give each spectator its own listening port. The host registers spectators after player startup, so absent viewers cannot block the game.

Defaults are two input-delay frames, eight prediction frames and a five-second disconnect timeout. Disconnects use native synchronized zero inputs; reconnecting a player starts a fresh session. Spectators use native snapshot synchronization, including late joins.

## Web builds

Browsers have no UDP sockets, so `WebRtcTransport` carries GekkoNet's packets over an unordered, unreliable WebRTC data channel. The two browsers connect directly when they can, with an optional relay for networks that block that. They must exchange one code each way first:

```csharp
var connection = WebRtcConnection.Host();          // guest: WebRtcConnection.Join(inviteCode)
// Send connection.LocalCode to the other player once State is WaitingForPeer.
connection.AcceptReply(replyCode);                 // host only
// When State is Connected, start a two-player Peer session whose CreateTransport returns
// new WebRtcTransport(connection, options).
```

- **Codes** can travel by any means. The demo puts the invite in a link and has the guest send back a reply code; a matchmaking service could pass both along automatically. They contain network addresses, so share them only with the other player.
- **STUN** servers tell each browser its public address. The default is Google's public server; set `WebRtcOptions.IceServers` to your own for a production game.
- **A relay (TURN server)** carries the traffic when two networks cannot connect directly, which is common on corporate and mobile networks. There is none by default, and the connection then closes with an error. Add yours to `WebRtcOptions.IceServers`; one player having it is enough. `WebRtcConnection.Route` tells whether a connection is relayed, and `RelayOnly` forces it for testing.
- **Relay logins** must be short-lived, because players can read anything a web page contains. [relay/cloudflare](relay/cloudflare/README.md) is a small Worker that creates them for Cloudflare's hosted relay.
- **Hidden tabs** pause: browsers stop running a game nobody can see, so the other player stalls and eventually disconnects.
- Web and desktop players cannot play together, because they use different transports.

`VectorWarBuild.BuildWeb` builds the VectorWar demo as a static site in `build/players/Web`, ready for a host such as GitHub Pages. [VwWebLobby.cs](Unity/Assets/VectorWar/Runtime/Web/VwWebLobby.cs) is a complete integration.

## VectorWar example

Open the `Unity` directory with Unity 6000.7.1f1 and play the VectorWar scene. Controller 0 uses arrows, Right Ctrl (fire; in a browser also Enter or Space) and Right Shift (bomb); controller 1 uses WASD, F (fire) and G (bomb). The bomb bit is kept from the original mappings but has no gameplay effect. Controllers 2/3 or missing keyboards supply neutral input; remote peers normally select controller 0.

## Building the native libraries

Initialize the pinned submodule, then run `./build_gekkonet.ps1`. The script selects Visual Studio's bundled CMake when needed, applies the checked-in [disconnect and late-spectator fixes](gekkonet-disconnect.patch) to an isolated source copy and records source, patch, toolchain and binary provenance. The upstream checkout stays clean, and two builds produced identical DLL bytes.

`./build_gekkonet_web.ps1` (PowerShell 7) does the same for the Web library with the Emscripten toolchain inside the Unity editor's Web Build Support module. Rebuild it when the supported Unity version changes its Emscripten version. Third-party licenses ship beside the native package.

## Validation

Run `dotnet run --project Validation/SharedGame.Validation.csproj -c Release` with .NET 10 for interop, snapshot, rollback-stress, lifecycle and allocation checks, and `./scripts/check-packages.ps1` for package hygiene (committed `.meta` files, native binary provenance, submodule pin and version consistency). The [Validate workflow](.github/workflows/validate.yml) runs both on Windows, plus the native ABI layout check and four-player, spectator, player-leave and impaired-network sessions. `node scripts/run-web-validation.mjs` plays the built web demo between two headless browsers. Unity test scripts and further network/proxy commands are listed in [validation](docs/VALIDATION.md).

## License

MIT; see [LICENSE](LICENSE). The bundled GekkoNet library, Asio and zpp_bits are distributed under their own licenses in the GekkoNet package.
