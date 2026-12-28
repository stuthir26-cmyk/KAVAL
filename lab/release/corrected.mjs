// Check the actual contract before switching the active configuration.
export async function validate(routes, probe) {
  for (const service of ["checkout", "issuance"]) {
    if (!/^\/v\d+\/[a-z]+$/.test(routes[service])) throw Error("Invalid route");
    const status = await probe(service, routes[service]);
    if (status !== 200)
      throw Error(
        service + " refused on " + routes[service] + " (HTTP " + status + ")",
      );
  }
}
