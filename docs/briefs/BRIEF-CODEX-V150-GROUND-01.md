# Brief Codex: V150-GROUND-01 (revisión preventiva)

Base: `develop@37c80d2bc6154149a8937239a42000910f9de059`. Sólo documentos: no hay código nuevo que revisar. Dictamen pedido por punto: `PASS` / `CHANGES_REQUIRED` / `BLOCKED`, con archivo y línea.

## Leer
1. `docs/briefs/v150-pickup-01.md` (contrato) y `docs/briefs/v150-roadmap.md`.
2. `scripts/runtime/ground-commands.js`, `scripts/ground/ground-repository.js`, `ground-lifecycle-service.js`, `ground-reconciliation-service.js`, `scripts/runtime/shared-reservation-ledger.js`, `authority-boundary.js`.
3. Antecedente: `docs/briefs/wave3-pickup-01.md` en `docs/wave3-contracts-150@16b30a0`.

## Preguntas
| ID | Pregunta | Cómo refutarla |
| --- | --- | --- |
| C-1 | ¿El lote «crear objeto + cerrar Ground» (§7, opción A) vuelve innecesaria la reserva de creación de PK-D01? | Buscar un orden de fallos en que Ground `PICKUP_PENDING` y objeto ausente no signifique «no entregado» |
| C-2 | Lote tardío del Primary anterior después de que el nuevo entregó y el jugador gastó o comerció el objeto: el `_id` vuelve a estar libre. ¿El riesgo cabe en el límite declarado en §8 o exige otra barrera? | Relevo con la escritura en vuelo |
| C-3 | ¿Crear primero dentro del lote alcanza si el servidor se corta a la mitad? | Los dos parciales posibles |
| C-4 | ¿Alcanza la evidencia de permiso de §6? | Escena importada, receipt ausente, decisión con huella vieja |
| C-5 | ¿`ground.describe` respeta el lector público y no filtra datos de más? | Objeto que pasa de visible a oculto entre pedido y respuesta |
| C-6 | Turno: ¿la firma evita el doble avance si el jugador pulsa «Finalizar turno» a la vez? | Carrera entre recoger y finalizar |
| C-7 | ¿Es completa la matriz de §9? | Personaje, Token o escena borrados; dos escenas; recarga del jugador |
| C-8 | LEDGER-AUTH-01 sólo en el ledger: ¿queda alguna escritura de Ground sin validar el Primary al escribir? | Cambiar el Primary entre el guard y `settings.set` |

## Riesgos que MASTER ya conoce
- Atomicidad de `modifyBatch`: documentada por Foundry, no probada en 14.365.
- G3B1-CERT-01 no se ejecutó todavía. El arnés automatizado (`g3b1/harness-150`) tampoco se probó.
- PK-H2 y el drop cortado entre reserva y Ground (queda retenido sin salida automática) salen de leer el código.

## Prohibido
Producción, merges, cambios de reglas, implementar PICKUP.

## Formato
`PICKUP_CONTRACT_QA`, `C-1` a `C-8`, `NEW_FINDINGS` (ID, severidad, evidencia, reproducción), `NOT_VERIFIED`, `VERDICT`.
