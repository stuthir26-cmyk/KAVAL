// Lets other devices on the same network open what normally answers only on this laptop.

import net from "node:net";
import { networkInterfaces } from "node:os";

// Docker's, virtual machines' and Kubernetes' own networks. No other device can reach them.
const VIRTUAL = /^(docker|br-|veth|cni|virbr|bridge|vmnet|vEthernet)/i;

/** This laptop's addresses on real networks. */
export function lanAddresses(all = networkInterfaces()) {
  return Object.entries(all).flatMap(([name, list]) => (VIRTUAL.test(name) ? [] : (list ?? []).filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => a.address)));
}

/** Passes connections to address:port on to the same port on this laptop. */
export function openPort(address, port) {
  return new Promise((done, fail) => {
    const server = net.createServer((from) => {
      const to = net.connect(port, "127.0.0.1");
      from.on("error", () => to.destroy()).on("close", () => to.destroy());
      to.on("error", () => from.destroy()).on("close", () => from.destroy());
      from.pipe(to).pipe(from);
    });
    server.once("error", fail).listen(port, address, () => done(server));
  });
}
