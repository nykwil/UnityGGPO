#if UNITY_WEBGL && !UNITY_EDITOR
using System;
using System.Runtime.InteropServices;
using Nykwil.GekkoNet.Session;
using Nykwil.GekkoNet.WebRtc;
using SharedGame.UI;
using UnityEngine;
using UnityEngine.Scripting;

namespace VectorWar {
    /// <summary>
    /// Connects the web demo's page (WebGLTemplates/VectorWar) to the game. The page calls the public methods with
    /// SendMessage and receives <see cref="PageState"/> as a "vectorwar" event. It replaces the in-game session menu,
    /// whose UDP modes do not work in a browser.
    /// </summary>
    [Preserve]
    public sealed class VwWebLobby : MonoBehaviour {
        const string ObjectName = "WebLobby";
        [DllImport("__Internal")] static extern void VwWebPage_Publish(string json);
        [Serializable] sealed class PageState {
            /// <summary>menu, creating, waiting, local, syncing, playing</summary>
            public string phase;
            public string code, error;
            /// <summary>Unknown, Direct or Relayed</summary>
            public string route;
            public bool host;
            public int frame, ping, rollbacks, desyncs;
        }
        /// <summary>The page's connection settings: the iceServers of RTCPeerConnection, with urls always an array.</summary>
        [Serializable] sealed class PageOptions {
            [Serializable] public sealed class Server { public string[] urls; public string username, credential; }
            public Server[] iceServers;
            public bool relayOnly;
        }
        readonly PageState state = new PageState();
        VwGameManager manager;
        SharedGameUI menu;
        WebRtcConnection connection;
        WebRtcOptions options;
        string lastJson;
        double nextPublish;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Create() {
            var manager = FindAnyObjectByType<VwGameManager>();
            if (manager == null) return;
            var lobby = new GameObject(ObjectName).AddComponent<VwWebLobby>();
            lobby.manager = manager;
            lobby.menu = FindAnyObjectByType<SharedGameUI>();
            if (lobby.menu != null) lobby.menu.gameObject.SetActive(false);
        }
        void Awake() {
            // Otherwise Unity swallows every key press, including typing in the page's text boxes.
            WebGLInput.captureAllKeyboardInput = false;
            Application.runInBackground = true;
        }
        /// <summary>Sets the STUN and relay servers for the next connection.</summary>
        [Preserve] public void SetConnectionOptions(string json) {
            var page = JsonUtility.FromJson<PageOptions>(json);
            options = new WebRtcOptions { RelayOnly = page.relayOnly };
            // The package's default STUN server stays in place when the page has no servers of its own.
            if (page.iceServers != null && page.iceServers.Length > 0)
                options.IceServers = Array.ConvertAll(page.iceServers, server => new WebRtcIceServer {
                    Urls = server.urls, Username = server.username, Credential = server.credential
                });
        }
        [Preserve] public void HostGame() => Connect(true, () => WebRtcConnection.Host(options));
        [Preserve] public void JoinGame(string invite) => Connect(false, () => WebRtcConnection.Join(invite, options));
        [Preserve] public void AcceptReply(string reply) => connection?.AcceptReply(reply);
        [Preserve] public void PlayLocal() { Leave(); Attempt(() => manager.StartSession(new SessionOptions())); }
        [Preserve] public void ToggleStats() { if (menu != null) menu.SetDiagnosticsVisible(!menu.DiagnosticsVisible); }
        [Preserve] public void Leave() {
            manager.StopSession();
            manager.WebConnection = null;
            connection?.Dispose();
            connection = null;
            state.error = "";
        }
        void Connect(bool host, Func<WebRtcConnection> open) {
            Leave();
            state.host = host;
            Attempt(() => connection = open());
        }
        void Attempt(Action action) {
            try { action(); } catch (Exception error) { Fail(error.Message); }
        }
        void Fail(string error) { Leave(); state.error = error; }
        void Update() {
            if (connection != null) {
                if (connection.State == WebRtcState.Closed) Fail(string.IsNullOrEmpty(connection.Error) ? "The other player left." : connection.Error);
                else if (connection.State == WebRtcState.Connected && !manager.IsRunning) StartOrFinish();
                else if (manager.IsRunning && RemoteLeft()) Fail("The other player left.");
            }
            if (Time.unscaledTimeAsDouble >= nextPublish) { nextPublish = Time.unscaledTimeAsDouble + .1; Publish(); }
        }
        void StartOrFinish() {
            // A session that stopped by itself failed; its connection is not reused.
            if (manager.WebConnection != null) { Fail(manager.LastError ?? "The session ended."); return; }
            manager.WebConnection = connection;
            int player = state.host ? 0 : 1;
            // The roster only orders the two players; packets travel over the data channel.
            Attempt(() => manager.StartSession(new SessionOptions {
                Mode = SessionMode.Peer, LocalPlayerIndex = player, Players = SessionEndpoint.LoopbackRoster(2, player, 7000)
            }));
        }
        bool RemoteLeft() => manager.Runner.GameInfo.Players[state.host ? 1 : 0].State == PlayerConnectState.Disconnected;
        void Publish() {
            var runner = manager.Runner;
            state.code = connection?.LocalCode ?? "";
            if (connection != null) state.error = connection.Error;
            state.phase = runner != null
                ? connection == null ? "local" : runner.GameInfo.Status == "Running" ? "playing" : "syncing"
                : connection == null ? "menu" : state.code.Length > 0 ? "waiting" : "creating";
            state.route = (connection?.Route ?? WebRtcRoute.Unknown).ToString();
            state.frame = runner?.Game.FrameNumber ?? 0;
            if (runner != null && connection != null) {
                state.ping = Mathf.RoundToInt(runner.Diagnostics.Network[state.host ? 1 : 0].AveragePing);
                state.rollbacks = (int)runner.Diagnostics.Current.Rollback.TotalCount;
                state.desyncs = runner.Diagnostics.DesyncCount;
            } else state.ping = state.rollbacks = state.desyncs = 0;
            string json = JsonUtility.ToJson(state);
            if (json == lastJson) return;
            lastJson = json;
            VwWebPage_Publish(json);
        }
        void OnDestroy() => connection?.Dispose();
    }
}
#endif
