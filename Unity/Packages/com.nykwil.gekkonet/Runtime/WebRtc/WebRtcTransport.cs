using System;
using System.Runtime.InteropServices;
using System.Text;
using AOT;
using Nykwil.GekkoNet.Session;

namespace Nykwil.GekkoNet.WebRtc {
    /// <summary>
    /// GekkoNet's network adapter over a connected <see cref="WebRtcConnection"/>, for two-player peer sessions.
    /// The runner owns the transport, but the connection belongs to the caller and outlives it.
    /// </summary>
    public sealed unsafe class WebRtcTransport : IGekkoNetworkTransport {
        const int MaxPackets = 256, MaxPacketBytes = 65536, ArenaBytes = 256 * 1024;
        // The native adapter callbacks have no user-data argument, so one transport can be active at a time.
        static WebRtcTransport active;
        static readonly Native.SendData send = Send;
        static readonly Native.ReceiveData receive = Receive;
        static readonly Native.FreeData free = Free;
        readonly WebRtcConnection connection;
        readonly int addressLength;
        IntPtr adapter, address, results, pointers, packets;
        int received;
        bool disposed;
        public IntPtr NativeAdapter => adapter;

        /// <param name="options">A two-player peer session. The remote endpoint is only a label: nothing is sent to it.</param>
        public WebRtcTransport(WebRtcConnection connection, SessionOptions options) {
            this.connection = connection ?? throw new ArgumentNullException(nameof(connection));
            if (options == null) throw new ArgumentNullException(nameof(options));
            var actors = options.RemoteActors();
            if (options.Mode != SessionMode.Peer || actors.Length != 1)
                throw new ArgumentException("WebRTC supports two-player peer sessions without spectators.", nameof(options));
            if (connection.State != WebRtcState.Connected) throw new InvalidOperationException("Connect to the other player before starting the session.");
            if (active != null) throw new InvalidOperationException("Only one WebRTC transport can be active.");
            active = this;
            try {
                var label = Encoding.ASCII.GetBytes(actors[0].Endpoint.Validate());
                addressLength = label.Length;
                address = Marshal.AllocHGlobal(label.Length);
                Marshal.Copy(label, 0, address, label.Length);
                results = Marshal.AllocHGlobal(MaxPackets * sizeof(Native.NetworkResult));
                pointers = Marshal.AllocHGlobal(MaxPackets * IntPtr.Size);
                packets = Marshal.AllocHGlobal(ArenaBytes);
                for (int i = 0; i < MaxPackets; i++) ((Native.NetworkResult**)pointers)[i] = (Native.NetworkResult*)results + i;
                adapter = Marshal.AllocHGlobal(sizeof(Native.NetworkAdapter));
                *(Native.NetworkAdapter*)adapter = new Native.NetworkAdapter {
                    Send = Marshal.GetFunctionPointerForDelegate(send),
                    Receive = Marshal.GetFunctionPointerForDelegate(receive),
                    Free = Marshal.GetFunctionPointerForDelegate(free)
                };
            } catch { Dispose(); throw; }
        }
        /// <summary>Copies waiting packets into this transport's buffers, where they stay until the next call.</summary>
        public void Poll() {
            if (disposed) throw new ObjectDisposedException(nameof(WebRtcTransport));
            received = 0;
            // Packets that do not fit wait in the browser for the next poll.
            for (int used = 0; received < MaxPackets && ArenaBytes - used >= MaxPacketBytes;) {
                byte* data = (byte*)packets + used;
                int length = connection.Receive(data, ArenaBytes - used);
                if (length <= 0) break;
                ((Native.NetworkResult*)results)[received++] = new Native.NetworkResult {
                    Address = new Native.Address { Data = (void*)address, Size = (uint)addressLength },
                    Length = (uint)length, Data = data
                };
                used += length;
            }
        }
        public void Flush() { } // The browser sends immediately.
        [MonoPInvokeCallback(typeof(Native.SendData))]
        static void Send(Native.Address* to, byte* data, int length) => active?.connection.Send(data, length);
        [MonoPInvokeCallback(typeof(Native.ReceiveData))]
        static Native.NetworkResult** Receive(int* count) {
            *count = 0;
            if (active == null) return null;
            *count = active.received;
            active.received = 0;
            return (Native.NetworkResult**)active.pointers;
        }
        [MonoPInvokeCallback(typeof(Native.FreeData))]
        static void Free(void* data) { } // The packets live in this transport's buffers.
        public void Dispose() {
            if (disposed) return;
            disposed = true;
            if (active == this) active = null;
            foreach (var block in new[] { adapter, address, results, pointers, packets })
                if (block != IntPtr.Zero) Marshal.FreeHGlobal(block);
            adapter = IntPtr.Zero;
        }
    }
}
