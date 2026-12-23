using System;
using System.Runtime.InteropServices;

namespace Nykwil.GekkoNet.WebRtc {
    public enum WebRtcState {
        /// <summary>The browser is collecting addresses for the local code.</summary>
        CreatingCode,
        /// <summary><see cref="WebRtcConnection.LocalCode"/> is ready; waiting for the other player.</summary>
        WaitingForPeer,
        Connected,
        /// <summary>Failed or closed. The connection cannot be reused.</summary>
        Closed
    }
    public enum WebRtcRoute { Unknown, Direct, Relayed }
    /// <summary>
    /// A browser-to-browser data channel for one remote player, available in Unity Web builds.
    /// The host sends its <see cref="LocalCode"/> (the invite) to the guest, the guest passes it to <see cref="Join"/>
    /// and sends its own LocalCode (the reply) back, and the host passes that to <see cref="AcceptReply"/>. How the two
    /// codes travel is up to the game: a link, a chat message or a matchmaking service.
    /// </summary>
    /// <remarks>
    /// Browsers connect directly when they can. Some pairs of networks cannot, and then need a TURN relay in
    /// <see cref="WebRtcOptions.IceServers"/>; there is none by default. Codes contain the player's network
    /// addresses, so share them only with the other player.
    /// </remarks>
    public sealed class WebRtcConnection : IDisposable {
        /// <summary>True in a Unity Web build; elsewhere creating a connection throws.</summary>
        public static bool IsSupported =>
#if UNITY_WEBGL && !UNITY_EDITOR
            true;
#else
            false;
#endif
        int handle;
        WebRtcConnection(WebRtcOptions options) {
            if (!IsSupported) throw new PlatformNotSupportedException("WebRTC connections are available only in Unity Web builds.");
            options ??= new WebRtcOptions();
            handle = GekkoRtc_Create(options.Serialize(), options.RelayOnly ? 1 : 0);
        }
        /// <summary>Starts hosting. Null uses the default options.</summary>
        public static WebRtcConnection Host(WebRtcOptions options = null) {
            var connection = new WebRtcConnection(options);
            GekkoRtc_Host(connection.handle);
            return connection;
        }
        /// <summary>Joins the host that created <paramref name="inviteCode"/>.</summary>
        public static WebRtcConnection Join(string inviteCode, WebRtcOptions options = null) {
            if (string.IsNullOrWhiteSpace(inviteCode)) throw new ArgumentException("Enter an invite code.", nameof(inviteCode));
            var connection = new WebRtcConnection(options);
            GekkoRtc_Join(connection.handle, inviteCode);
            return connection;
        }
        /// <summary>Host only: completes the connection. A damaged code is reported in <see cref="Error"/> and can be entered again.</summary>
        public void AcceptReply(string replyCode) {
            if (handle == 0) throw new ObjectDisposedException(nameof(WebRtcConnection));
            GekkoRtc_Accept(handle, replyCode ?? "");
        }
        public WebRtcState State => handle == 0 ? WebRtcState.Closed : (WebRtcState)GekkoRtc_State(handle);
        /// <summary>Whether traffic goes straight to the other player or through a relay. Known shortly after connecting.</summary>
        public WebRtcRoute Route => handle == 0 ? WebRtcRoute.Unknown : (WebRtcRoute)GekkoRtc_Route(handle);
        /// <summary>The code to send to the other player, or an empty string while it is being created.</summary>
        public string LocalCode => handle == 0 ? "" : GekkoRtc_Code(handle);
        /// <summary>The latest problem, or an empty string.</summary>
        public string Error => handle == 0 ? "" : GekkoRtc_Error(handle);
        /// <summary>Sends one unreliable packet; false when it was dropped.</summary>
        public unsafe bool Send(byte* data, int length) => handle != 0 && GekkoRtc_Send(handle, data, length) != 0;
        /// <summary>Copies the next packet and returns its length, -1 when there is none, or 0 when it does not fit.</summary>
        public unsafe int Receive(byte* buffer, int capacity) => handle == 0 ? -1 : GekkoRtc_Receive(handle, buffer, capacity);
        public void Dispose() {
            if (handle == 0) return;
            GekkoRtc_Close(handle);
            handle = 0;
        }
#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] static extern int GekkoRtc_Create(string iceServers, int relayOnly);
        [DllImport("__Internal")] static extern void GekkoRtc_Host(int id);
        [DllImport("__Internal")] static extern void GekkoRtc_Join(int id, string code);
        [DllImport("__Internal")] static extern void GekkoRtc_Accept(int id, string code);
        [DllImport("__Internal")] static extern int GekkoRtc_State(int id);
        [DllImport("__Internal")] static extern int GekkoRtc_Route(int id);
        [DllImport("__Internal")] static extern string GekkoRtc_Code(int id);
        [DllImport("__Internal")] static extern string GekkoRtc_Error(int id);
        [DllImport("__Internal")] static extern unsafe int GekkoRtc_Send(int id, byte* data, int length);
        [DllImport("__Internal")] static extern unsafe int GekkoRtc_Receive(int id, byte* buffer, int capacity);
        [DllImport("__Internal")] static extern void GekkoRtc_Close(int id);
#else
        // Never reached: the constructor throws first. They keep the class compiling on every platform.
        static int GekkoRtc_Create(string iceServers, int relayOnly) => 0;
        static void GekkoRtc_Host(int id) { }
        static void GekkoRtc_Join(int id, string code) { }
        static void GekkoRtc_Accept(int id, string code) { }
        static int GekkoRtc_State(int id) => (int)WebRtcState.Closed;
        static int GekkoRtc_Route(int id) => 0;
        static string GekkoRtc_Code(int id) => "";
        static string GekkoRtc_Error(int id) => "";
        static unsafe int GekkoRtc_Send(int id, byte* data, int length) => 0;
        static unsafe int GekkoRtc_Receive(int id, byte* buffer, int capacity) => -1;
        static void GekkoRtc_Close(int id) { }
#endif
    }
}
