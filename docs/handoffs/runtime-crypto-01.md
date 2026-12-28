# RUNTIME-CRYPTO-01 — SHA-256 con varios GM (P0, bloqueante de v1.4.8)

Base `9919296` (develop) · RED `5a3a29d` · GREEN `81c146d` · Riesgo CRÍTICO (identidad de receipts) · QA independiente: pendiente (Codex)

## Causa
- `createReceiptFingerprint` exigía `crypto.subtle`. Los navegadores sólo la exponen en contextos seguros (HTTPS o `localhost`): por `http://<ip>:puerto` no existe.
- La huella se calcula sólo en el Primary GM (GM activo de id menor, `authority-service.js`). Si ese cliente no tiene Web Crypto, fallan las operaciones de todos: GM Hosting, otros GM y jugadores.
- El reinicio del Escenario B no interviene: cambia el resultado porque el GM remoto ya no está conectado y Hosting pasa a ser Primary. En la prueba automática basta con desconectar al remoto, sin reiniciar.

## Cambio
- Nuevo `scripts/runtime/sha256.js`: usa Web Crypto si funciona y, si falta o falla, calcula SHA-256 en JavaScript con el mismo resultado.
- `receipt-store.js`: `createReceiptFingerprint` lo usa. Formato `sha256:<hex>`, canonicalización y conflictos de identidad sin cambios; los receipts ya guardados siguen siendo válidos.
- Sin cambios en la elección de autoridad, sockets ni datos.

## M9b — relevo mientras el GM que hereda espera su propio pedido
- Hallado en la matriz runtime; igual en develop, sin relación con Web Crypto. GM-B pide equipar, GM-A (Primary) cae entre el slot y el flag, GM-B hereda la autoridad. Su pedido pendiente ocupaba la exclusión del Actor (hasta 30 s), la recuperación se posponía y nadie la reintentaba: slot ocupado, objeto sin equipar, receipt en `applying`.
- `equipment-engine.js`: la exclusión distingue la espera de un pedido remoto (`remote`), que no escribe. La recuperación reutiliza ese token y reconcilia en el momento; no libera la espera. Las transiciones locales siguen excluyendo como antes y la cola del TransactionCoordinator serializa las escrituras.
- El GM que hizo el pedido igual ve, al vencer los 30 s, el aviso de que no se confirmó, y hasta entonces no puede lanzar otro cambio de equipamiento sobre ese Actor.
- Tests: dos casos en `tests/equipment-recovery-relay-r4.test.mjs` (mismo pedido y otro pedido sobre el mismo Actor), RED 2/2 fallan.

## Consumidores de receipt-store.js
| Consumidor | Usa SHA-256 | Efecto antes del arreglo con Primary sin Web Crypto |
| --- | --- | --- |
| `items/equipment-engine.js` | Sí, tras validar permisos y antes de abrir el receipt | Equipar/desequipar fallaba sin escribir nada |
| `runtime/command-registry.js` | Sí, sólo en los commands registrados como idempotentes: `trade.*` (crear, aceptar, ofertar, confirmar, cancelar, pausar, reanudar, recuperar), `opposition.declare-response`, `opposition.resolve`, `opposition.cancel`, `opposition.reaction-complete` y `ground.reconcile` | Comercio, cierre de oposiciones y reconciliación Ground fallaban antes de ejecutar el handler |
| `runtime/ground-commands.js` | Sí: payload, snapshot de origen e inspección en recovery | El drop fallaba antes del receipt; en recovery el origen quedaba `UNREADABLE` |
| `runtime/recovery-coordinator.js`, `runtime/runtime-foundation.js`, `runtime/transaction-coordinator.js`, `ground/ground-receipt-scope.js`, `trade/trade-runtime-repository.js`, `trade/trade-execution-correspondence.js`, `trade/trade-recovery-diagnosis.js`, `actions/action-engine.js`, `actions/action-damage-engine.js`, `actions/action-lifecycle-evidence.js`, `actions/response-attempt.js` | No: claves, lectura, scopes o canonicalización | Sin efecto directo |

No pasan por SHA-256 (no fallaban por esta causa): daño, MP, Dharma, consumibles, movimiento, turnos, estados, progresión, Forja y Orbe.

Otros usos de `crypto` en `scripts/`: sólo `randomUUID`, que tampoco existe en contexto no seguro. Todos usan antes `foundry.utils.randomID` o acceden con `?.` y tienen esa alternativa: no bloquean.

## Pruebas
- `tests/runtime-crypto-01-multi-gm.test.mjs`: cada cliente con su propio motor, autoridad y Web Crypto. RED 10 de 13 fallan; GREEN 13/13. Los tres que pasaban en RED son los de Primary con Web Crypto.
- Chromium real, mismo servidor: `http://localhost` (`subtle` presente) y `http://<ip>` (`subtle` ausente) dan la misma huella.
- Runtime Foundry 14.365 sobre `68fc04d` (mundo sintético, `http://localhost` y `http://<ip LAN>` en la misma PC): RED reproducido en develop, también sin reiniciar; M1–M9, comercio, Ground y oposición sin errores de SHA-256. M9b falló por el defecto descripto arriba; su repetición con la corrección se informa en el PR. No probado: otra máquina, HTTPS, caída real de red.

## Riesgos
- Costo del cálculo en JavaScript: 1,5 ms por 50 KB en Chromium.
- Si el Primary sigue abierto con una versión anterior del sistema en memoria, el error persiste hasta que recargue. Todos los clientes deben recargar tras actualizar.

## Rollback
Revertir el merge. No hay migraciones ni cambios de datos.
