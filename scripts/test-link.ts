// The private line between the two laptops: npm run test:link
import assert from "node:assert/strict";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { ask, dial, forward, newKey, parseCode, serveLink } from "../deploy/link.mjs";

const portOf = (s: net.Server) => (s.address() as AddressInfo).port;
const up = <T extends net.Server>(s: T) => new Promise<T>((done) => s.listen(0, "127.0.0.1", () => done(s)));

async function main() {
  const big = "x".repeat(3_000_000);
  const shop = await up(http.createServer((req, res) => (req.url === "/big" ? res.end(big) : req.pipe(res))));
  const control = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    res.writeHead(req.url === "/bad" ? 500 : 200).end(JSON.stringify(req.url === "/bad" ? { error: "no such patch" } : { got: body }));
  });
  const key = newKey();
  const server = await up(serveLink(key, (t: string) => (t === "control" ? control : t === "atlas/shop" ? { host: "127.0.0.1", port: portOf(shop) } : t === "atlas/off" ? { host: "127.0.0.1", port: 1 } : undefined)));
  const link = parseCode(`127.0.0.1:${portOf(server)}/${key}`)!;

  const local = await forward(link, "atlas/shop", 0);
  const base = `http://127.0.0.1:${portOf(local)}`;
  assert.equal(await (await fetch(base + "/big")).text(), big);
  assert.equal(await (await fetch(base + "/", { method: "POST", body: "hello" })).text(), "hello");
  assert.equal((await Promise.all(Array.from({ length: 30 }, () => fetch(base + "/big").then((r) => r.text())))).every((t) => t === big), true);
  console.log("PASS  A shop on the other laptop works as if it were local, 30 requests at once included");

  assert.deepEqual(await ask(link, "POST", "/x", { a: 1 }), { got: '{"a":1}' });
  await assert.rejects(ask(link, "GET", "/bad"), /no such patch/);
  console.log("PASS  Kaval can ask the shops laptop, and sees its errors");

  await assert.rejects(dial({ ...link, key: newKey() }, "atlas/shop"), /refused the key/);
  await assert.rejects(dial(link, "atlas/other"), /not running/);
  await assert.rejects(dial(link, "atlas/off"), /not running/);
  await assert.rejects(fetch(`http://127.0.0.1:${portOf(server)}/`));
  await assert.rejects(dial({ ...link, port: 1 }, "control"), /Cannot reach/);
  assert.equal(await (await fetch(base + "/", { method: "POST", body: "still up" })).text(), "still up");
  console.log("PASS  A wrong key, an unlisted target and plain HTTP are refused, and the line stays up");

  for (const bad of ["", "host", "1.2.3.4:4400", "1.2.3.4:4400/short", `1.2.3.4/${key}`]) assert.equal(parseCode(bad), null);
  console.log("PASS  Only a whole join code is accepted");
}
main().then(() => process.exit(0), (e) => {
  console.error("FAIL ", e);
  process.exit(1);
});
