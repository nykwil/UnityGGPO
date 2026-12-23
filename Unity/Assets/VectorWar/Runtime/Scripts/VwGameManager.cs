using SharedGame;
using Nykwil.GekkoNet.Session;
using Nykwil.GekkoNet.WebRtc;
namespace VectorWar {
    public sealed class VwGameManager : GameManager {
        /// <summary>Connected browser peer for the next network session; null uses the built-in UDP adapter.</summary>
        public WebRtcConnection WebConnection { get; set; }
        protected override IGame CreateGame(int playerCount) => new VwGame(playerCount);
        protected override ILocalInputSource CreateInputSource() => new VwInputSource();
        protected override IGekkoNetworkTransport CreateTransport(SessionOptions options) =>
            WebConnection != null ? new WebRtcTransport(WebConnection, options) : null;
    }
}
