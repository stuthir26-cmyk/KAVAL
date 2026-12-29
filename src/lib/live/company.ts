// The company this Kaval works for. Each company gets its own Kaval process with its own data,
// sign-ins and restricted cluster account, so one can never see another (deploy/kaval.ts).

import companies from "../../../deploy/companies.json";

export type CompanyId = keyof typeof companies;

export function company() {
  const id = process.env.KAVAL_COMPANY as CompanyId;
  return Object.hasOwn(companies, id ?? "") ? { id, ...companies[id] } : null;
}
