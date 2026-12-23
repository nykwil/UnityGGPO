using System;
using System.Text;

namespace Nykwil.GekkoNet.WebRtc {
    /// <summary>A STUN server (no login) or TURN relay (with a login).</summary>
    public sealed class WebRtcIceServer {
        /// <summary>For example "stun:stun.l.google.com:19302" or "turns:relay.example.com:443?transport=tcp".</summary>
        public string[] Urls = Array.Empty<string>();
        /// <summary>TURN login. Anyone can read what a web page contains, so use short-lived logins from your own service.</summary>
        public string Username = "", Credential = "";
        public WebRtcIceServer() { }
        public WebRtcIceServer(string url, string username = "", string credential = "") {
            Urls = new[] { url }; Username = username; Credential = credential;
        }
    }
    /// <summary>How a <see cref="WebRtcConnection"/> finds a route to the other player.</summary>
    public sealed class WebRtcOptions {
        /// <summary>
        /// STUN tells a browser its public address; a TURN relay carries the traffic when no direct route exists.
        /// One player with a relay is enough. Defaults to Google's public STUN server and no relay; provide your own
        /// for a production game. Leave empty for players on the same network only.
        /// </summary>
        public WebRtcIceServer[] IceServers = { new WebRtcIceServer("stun:stun.l.google.com:19302") };
        /// <summary>Use only the relay, to test it or to hide this player's address from the other player.</summary>
        public bool RelayOnly;
        /// <summary>One line per server for the browser plugin: URLs separated by spaces, then tab, username, tab, credential.</summary>
        internal string Serialize() {
            var text = new StringBuilder();
            foreach (var server in IceServers ?? Array.Empty<WebRtcIceServer>()) {
                if (server?.Urls == null || server.Urls.Length == 0) continue;
                string line = string.Join(" ", server.Urls) + "\t" + server.Username + "\t" + server.Credential;
                if (line.IndexOf('\n') >= 0 || line.Split('\t').Length != 3) throw new ArgumentException("ICE server settings cannot contain tabs or line breaks.");
                text.Append(line).Append('\n');
            }
            return text.ToString();
        }
    }
}
