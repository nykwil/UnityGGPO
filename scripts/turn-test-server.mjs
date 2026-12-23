// A minimal TURN relay (RFC 8656, UDP, IPv4) so the web demo's relayed path can be tested without an account.
// For tests only: it keeps no quotas and accepts one login.
import { createSocket } from "node:dgram";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const COOKIE = 0x2112a442, REALM = "test";
const ATTR = { username: 0x06, integrity: 0x08, error: 0x09, channel: 0x0c, lifetime: 0x0d, peer: 0x12, data: 0x13, realm: 0x14, nonce: 0x15, relayed: 0x16, transport: 0x19, mapped: 0x20 };

const attribute = (type, value) => {
  const out = Buffer.alloc(4 + Math.ceil(value.length / 4) * 4);
  out.writeUInt16BE(type, 0); out.writeUInt16BE(value.length, 2); value.copy(out, 4);
  return out;
};
const u32 = value => { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; };
const xorAddress = (address, port) => {
  const out = Buffer.alloc(8);
  out[1] = 1; out.writeUInt16BE(port ^ (COOKIE >>> 16), 2);
  out.writeUInt32BE((Buffer.from(address.split(".").map(Number)).readUInt32BE() ^ COOKIE) >>> 0, 4);
  return out;
};
const readAddress = value => ({ port: value.readUInt16BE(2) ^ (COOKIE >>> 16), address: [...u32((value.readUInt32BE(4) ^ COOKIE) >>> 0)].join(".") });
const message = (type, id, attributes, key) => {
  const body = Buffer.concat(attributes), header = Buffer.alloc(20);
  header.writeUInt16BE(type, 0); header.writeUInt16BE(body.length + (key ? 24 : 0), 2); header.writeUInt32BE(COOKIE, 4); id.copy(header, 8);
  const plain = Buffer.concat([header, body]);
  return key ? Buffer.concat([plain, attribute(ATTR.integrity, createHmac("sha1", key).update(plain).digest())]) : plain;
};
const parse = packet => {
  const attributes = new Map(), end = Math.min(packet.length, 20 + packet.readUInt16BE(2));
  let integrityAt = -1;
  for (let at = 20; at + 4 <= end;) {
    const type = packet.readUInt16BE(at), length = packet.readUInt16BE(at + 2);
    if (type === ATTR.integrity) integrityAt = at;
    if (!attributes.has(type)) attributes.set(type, packet.subarray(at + 4, at + 4 + length));
    at += 4 + Math.ceil(length / 4) * 4;
  }
  return { type: packet.readUInt16BE(0), id: packet.subarray(8, 20), attributes, integrityAt };
};

/** Starts a relay on one address. Returns its URL, login, counters and close(). */
export async function startTurnServer(address) {
  const username = "test", credential = randomBytes(12).toString("hex"), nonce = randomBytes(8).toString("hex");
  const key = createHash("md5").update(`${username}:${REALM}:${credential}`).digest();
  const server = createSocket("udp4"), allocations = new Map(), stats = { allocations: 0, relayedPackets: 0, rejected: 0 };
  const authentic = (packet, request) => {
    if (request.integrityAt < 0 || request.attributes.get(ATTR.username)?.toString() !== username) return false;
    const signed = Buffer.from(packet.subarray(0, request.integrityAt));
    signed.writeUInt16BE(request.integrityAt - 20 + 24, 2);
    const expected = createHmac("sha1", key).update(signed).digest(), actual = request.attributes.get(ATTR.integrity);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  const release = name => { allocations.get(name)?.socket.close(); allocations.delete(name); };

  server.on("message", async (packet, from) => {
    const name = from.address + ":" + from.port, allocation = allocations.get(name);
    const send = data => server.send(data, from.port, from.address);
    if (packet.length >= 4 && packet[0] >= 0x40 && packet[0] < 0x80) { // ChannelData
      const peer = allocation?.channels.get(packet.readUInt16BE(0));
      if (peer) { stats.relayedPackets++; allocation.socket.send(packet.subarray(4, 4 + packet.readUInt16BE(2)), peer.port, peer.address); }
      return;
    }
    if (packet.length < 20 || packet.readUInt32BE(4) !== COOKIE) return;
    const request = parse(packet), { type, id, attributes } = request;
    if (type === 0x0001) return send(message(0x0101, id, [attribute(ATTR.mapped, xorAddress(from.address, from.port))]));
    if (type === 0x0016) { // Send indication
      const peer = attributes.get(ATTR.peer) && readAddress(attributes.get(ATTR.peer));
      if (peer && allocation?.permissions.has(peer.address)) { stats.relayedPackets++; allocation.socket.send(attributes.get(ATTR.data), peer.port, peer.address); }
      return;
    }
    if (![0x0003, 0x0004, 0x0008, 0x0009].includes(type)) return;
    const fail = (code, reason) => send(message(type | 0x0110, id, [
      attribute(ATTR.error, Buffer.concat([Buffer.from([0, 0, Math.floor(code / 100), code % 100]), Buffer.from(reason)])),
      attribute(ATTR.realm, Buffer.from(REALM)), attribute(ATTR.nonce, Buffer.from(nonce))]));
    if (!authentic(packet, request)) { if (request.integrityAt >= 0) stats.rejected++; return fail(401, "Unauthorized"); }
    const succeed = (list = []) => send(message(type | 0x0100, id, list, key));
    if (type === 0x0003) {
      if (allocation) return fail(437, "Allocation Mismatch");
      const socket = createSocket("udp4"), created = { socket, permissions: new Set(), channels: new Map() };
      allocations.set(name, created);
      await new Promise(done => socket.bind(0, address, done));
      stats.allocations++;
      socket.on("error", () => { });
      socket.on("message", (data, peer) => {
        if (!created.permissions.has(peer.address)) return;
        stats.relayedPackets++;
        const bound = [...created.channels].find(([, p]) => p.port === peer.port && p.address === peer.address);
        if (bound) { const header = Buffer.alloc(4); header.writeUInt16BE(bound[0], 0); header.writeUInt16BE(data.length, 2); send(Buffer.concat([header, data])); }
        else send(message(0x0017, randomBytes(12), [attribute(ATTR.peer, xorAddress(peer.address, peer.port)), attribute(ATTR.data, data)]));
      });
      return succeed([attribute(ATTR.relayed, xorAddress(address, socket.address().port)), attribute(ATTR.lifetime, u32(600)), attribute(ATTR.mapped, xorAddress(from.address, from.port))]);
    }
    if (!allocation) return fail(437, "Allocation Mismatch");
    if (type === 0x0004) {
      const lifetime = attributes.get(ATTR.lifetime)?.readUInt32BE() ?? 600;
      if (!lifetime) release(name);
      return succeed([attribute(ATTR.lifetime, u32(lifetime && 600))]);
    }
    const peer = readAddress(attributes.get(ATTR.peer));
    allocation.permissions.add(peer.address);
    if (type === 0x0009) allocation.channels.set(attributes.get(ATTR.channel).readUInt16BE(0), peer);
    succeed();
  });
  server.on("error", () => { });
  await new Promise((done, failed) => { server.once("error", failed); server.bind(0, address, done); });
  return { url: `turn:${address}:${server.address().port}?transport=udp`, username, credential, stats,
    close() { for (const name of [...allocations.keys()]) release(name); server.close(); } };
}
