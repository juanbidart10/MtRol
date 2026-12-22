# LEDGER-AUTH-01 R3.1 · Inventario de escritores Trade legados sin contexto

Estado: vigente desde R3.1 (Q-C4, decisión de Dirección del 19/12/2026). Sin QA de Codex aún.

## Regla

- Todas las rutas mutantes de `SharedReservationLedger` exigen autoridad Primary legítima: `{ authority: AuthorityScope }` o `{ authorityContext }`, validados contra el `AuthorityService` configurado o el de por defecto, más la identidad local (`NOT_PRIMARY_GM`). Si no hay ninguno de los dos, la ruta rechaza con `AUTHORITY_CONTEXT_REQUIRED` antes de encolar y de persistir. El ledger nunca usa el marcador legado.
- `TradeRuntimeRepository.write/mutate` sin `writeGuard` (función) ni `authority` (`AuthorityScope`) sólo persiste si recibe `legacyUnscopedWriter: "<id>"` y ese id está en `LEGACY_UNSCOPED_TRADE_WRITERS` (array congelado, `scripts/trade/trade-runtime-repository.js`). Sin marcador → `AUTHORITY_CONTEXT_REQUIRED`. Con un id desconocido → `LEGACY_WRITER_NOT_INVENTORIED`. En los dos casos `mutate` rechaza antes de ejecutar el mutator.
- `isolatedTestDouble: true` en el constructor del ledger o del repositorio es un doble explícito, sólo para tests aislados. No otorga autoridad: un ledger doble sobre un repositorio de producción sigue rechazando. Ningún archivo de `scripts/` lo declara (lo comprueba un guardrail) y los singletons de producción tienen `false`.
- Esta excepción no sirve como permiso para rutas nuevas. Añadir un id al inventario requiere decisión de Dirección y QA.

## Inventario

| Id | Ruta | Función | Llamadores | Motivo | Test |
|---|---|---|---|---|---|
| `trade.session.persistRuntime` | `scripts/trade/trade-session-service.js` | `TradeSessionStore#persistRuntime` → `repository.mutate(…, { legacyUnscopedWriter })` | todas las mutaciones de sesión del `TradeSessionStore` (crear/oferta/confirmar/cancelar/ejecutar, `adoptAuthority`) vía `trade-authority.js` (entradas `requirePrimaryGM()`) | Trade todavía no propaga `AuthorityScope` desde la entrada (opción B). Riesgo residual H5: sobrescritura del valor completo por un escritor caducado | `tests/ledger-auth-legacy-writers-r31.test.mjs` LW-1 |
| `trade.recovery.marker` | `scripts/trade/trade-authority.js` | `recoverTradeTransactionsAuthoritative` → marcador `draft.recovery.*` | recovery Trade del Primary (`ready`/handoff) | igual que arriba; el marcador del pase no recibe todavía el scope del pase | LW-2 |
| `trade.tc.receipts` | `scripts/trade/trade-runtime-repository.js` | `tradeReceiptScope` = `createReceiptScope(createLegacyUnscopedTradeRepository(tradeRuntimeRepository, "trade.tc.receipts"))` | `ReceiptStore` (begin/complete/update/transition/fail) vía `TransactionCoordinator` de `scripts/runtime/trade-commands.js` | los receipts TC Trade sin contexto; con `writeGuard`/`authority` la llamada pasa intacta y cruza la frontera | LW-3, LW-3b |

Negativos: LW-N1 (mutate sin marcador), LW-N2 (write sin marcador), LW-N3 (id desconocido en mutate, write y adaptador), LW-N4 (`writeGuard` que no es función o `authority` que no es `AuthorityScope`). Guardrail: los marcadores literales de `scripts/` son exactamente los tres anteriores y ninguno está en el ledger.

## Plan de retirada

La opción B (TRADE-AUTH-01), después de #21, propaga `liveAuthorityScope()` desde cada entrada autoritativa de `trade-authority.js` hasta `#persistRuntime`, el marcador de recovery y el TC Trade. Al terminar, cada id se retira del inventario junto con su marcador. **Condición: el inventario tiene que estar vacío, o tener la aceptación explícita de Dirección, antes del GO de release 1.5.0.**
