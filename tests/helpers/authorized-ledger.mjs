// Ledger real para suites de capacidad que no prueban autoridad: representa a
// un único GM que es siempre el Primary y firma cada mutación persistente.
// No afloja nada en producción. Los relevos se prueban en
// tests/ledger-authority-boundary.test.mjs con el servicio real.
import { AuthorityService } from "../../scripts/core/authority-service.js";
import { SharedReservationLedger as RealLedger } from "../../scripts/runtime/shared-reservation-ledger.js";
export { RESERVATION_STATES } from "../../scripts/runtime/shared-reservation-ledger.js";

const gm = { id: "gm", isGM: true, active: true };

const singleGm = new AuthorityService({ getUsers: () => [gm], getCurrentUser: () => gm });

export class SharedReservationLedger extends RealLedger {
  signed(options) {
    if (this.repository) this.authority ??= singleGm;
    if (this.authority !== singleGm || options?.authorityContext) return options;
    return { ...options, authorityContext: singleGm.createWriteContext() };
  }
  reserve(input, options) { return super.reserve(input, this.signed(options)); }
  mutateReservationSet(input, options) { return super.mutateReservationSet(input, this.signed(options)); }
  replaceReservationsBatch(input, options) { return super.replaceReservationsBatch(input, this.signed(options)); }
  transition(id, state, options) { return super.transition(id, state, this.signed(options)); }
  quarantineResource(input, options) { return super.quarantineResource(input, this.signed(options)); }
}
