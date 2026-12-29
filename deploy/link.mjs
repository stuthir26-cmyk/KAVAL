// The private line between the two laptops: Kaval on one, the shops on the other.
//
// The shops laptop opens one port. Everything through it is encrypted with a key both laptops
// hold (TLS with a pre-shared key), so nobody else on the wifi can read it or use it. Prometheus,
// Jaeger and the cluster have no sign-in of their own, so they are never opened to the network.
//
// Each connection starts by naming a target, such as "atlas/prometheus". Only targets the shops
// laptop lists can be reached.

import { randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";
import tls from "node:tls";

const TLS = { ciphers: "ECDHE-PSK-CHACHA20-POLY1305", minVersion: "TLSv1.2", maxVersion: "TLSv1.2" };
const WHO = "kaval";

export const newKey = () => randomBytes(32).toString("base64url");
/** @typedef {{ host: string, port: number, key: string }} Link */
/** @param {string} code host:port/key @returns {Link | null} */
export function parseCode(code) {
  const m = code.trim().match(/^([\w.-]+):(\d{1,5})\/([\w-]{43})$/);
  return m && { host: m[1], port: Number(m[2]), key: m[3] };
}

function join(a, b) {
  for (const [x, y] of [[a, b], [b, a]]) {
    x.on("error", () => y.destroy());
    x.on("close", () => y.destroy());
  }
  a.pipe(b).pipe(a);
}

/**
 * The shops laptop's side.
 * @param {string} key
 * @param {(target: string) => { host: string, port: number } | http.Server | undefined} find
 */
export function serveLink(key, find) {
  const server = tls.createServer({ ...TLS, pskCallback: (_socket, who) => (who === WHO ? Buffer.from(key, "base64url") : null) }, (s) => {
    s.on("error", () => {});
    s.setTimeout(10000, () => s.destroy());
    s.once("data", (line) => {
      s.pause();
      s.setTimeout(0);
      const target = find(line.toString("utf8", 0, 100).trim());
      if (!target) return void s.end("no\n");
      if (target instanceof http.Server) {
        s.write("ok\n");
        target.emit("connection", s);
        return void s.resume();
      }
      const up = net.connect(target.port, target.host);
      const failed = () => s.end("no\n");
      up.once("error", failed);
      up.once("connect", () => {
        up.off("error", failed);
        s.write("ok\n");
        join(s, up);
      });
    });
  });
  server.on("tlsClientError", () => {}); // a wrong key, or something else knocking
  return server;
}

/** Opens one encrypted connection to a target. @param {Link} link @param {string} target @returns {Promise<tls.TLSSocket>} */
export function dial(link, target) {
  return new Promise((done, fail) => {
    const s = tls.connect({ ...TLS, host: link.host, port: link.port, pskCallback: () => ({ psk: Buffer.from(link.key, "base64url"), identity: WHO }), checkServerIdentity: () => undefined });
    const stop = (why) => {
      s.destroy();
      fail(new Error(why));
    };
    const onError = (e) =>
      stop(/ssl|tls|alert|decrypt/i.test(e.code + e.message) ? "The shops laptop refused the key. Copy the current command from its screen." : `Cannot reach the shops laptop at ${link.host}:${link.port} (${e.code ?? e.message}).`);
    const onClose = () => stop("The shops laptop closed the connection.");
    s.setTimeout(8000, () => stop(`The shops laptop at ${link.host}:${link.port} did not answer.`));
    s.once("error", onError);
    s.once("close", onClose);
    s.once("secureConnect", () => s.write(target + "\n"));
    s.once("data", (d) => {
      s.pause();
      if (d.toString("utf8", 0, 3) !== "ok\n") return stop(`${target} is not running on the shops laptop.`);
      s.setTimeout(0);
      s.removeAllListeners("timeout");
      s.off("error", onError);
      s.off("close", onClose);
      s.on("error", () => {});
      if (d.length > 3) s.unshift(d.subarray(3));
      done(s);
    });
  });
}

/** Makes a target of the shops laptop appear on this laptop, for this laptop only. Port 0 picks a free one. */
export function forward(link, target, port) {
  return new Promise((done, fail) => {
    const server = net.createServer((c) => {
      c.on("error", () => {});
      dial(link, target).then((s) => (c.destroyed ? s.destroy() : join(c, s)), () => c.destroy());
    });
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => done(server));
  });
}

/** One JSON request to the shops laptop itself. */
export async function ask(link, method, path, body) {
  const line = await dial(link, "control");
  return new Promise((done, fail) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      { method, path, headers: { host: "shops", connection: "close", ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) }, createConnection: () => line },
      async (res) => {
        try {
          let text = "";
          for await (const chunk of res.setEncoding("utf8")) text += chunk;
          const json = JSON.parse(text);
          if (res.statusCode === 200) done(json);
          else fail(new Error(json.error ?? `HTTP ${res.statusCode}`));
        } catch (e) {
          fail(e);
        }
      },
    );
    req.setTimeout(170000, () => req.destroy(new Error("The shops laptop took too long.")));
    req.on("error", fail);
    req.once("socket", (s) => s.resume()); // dial() hands it over paused
    req.end(data);
  });
}
