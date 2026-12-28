// Release validation used by the original insurer.
export async function validate(routes) {
  for (const service of ["checkout", "issuance"]) {
    if (!/^\/v\d+\/[a-z]+$/.test(routes[service])) throw Error("Invalid route");
  }
}
