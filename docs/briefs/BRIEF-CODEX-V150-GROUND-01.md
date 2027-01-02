# Brief Codex: V150-GROUND-01 (revisión preventiva)

Base: `develop@37c80d2bc6154149a8937239a42000910f9de059`. Sólo documentos y arnés de QA: no hay código de MtRol nuevo que revisar. Dictamen pedido por punto: `PASS` / `CHANGES_REQUIRED` / `BLOCKED`, con archivo y línea.

## Leer
1. `docs/briefs/v150-pickup-01.md` (contrato) y `docs/briefs/v150-roadmap.md`.
2. `scripts/runtime/ground-commands.js`, `scripts/ground/ground-repository.js`, `ground-lifecycle-service.js`, `ground-reconciliation-service.js`, `scripts/runtime/shared-reservation-ledger.js`, `authority-boundary.js`.
3. Antecedente: `docs/briefs/wave3-pickup-01.md` en `docs/wave3-contracts-150@16b30a0`.

## Preguntas
| ID | Pregunta | Cómo refutarla |
| --- | --- | --- |
| C-1 | La sonda S1 descartó el lote (§7): se usa la opción B, crear y después cerrar. ¿La reserva de creación de PK-D01 cubre el intervalo con el objeto en el personaje y el Ground sin cerrar? | Usar, equipar, comerciar, soltar o borrar el objeto en ese intervalo |
| C-2 | Creación tardía del Primary anterior después de que el nuevo entregó y el jugador gastó o comerció el objeto: el `_id` vuelve a estar libre. ¿El riesgo cabe en el límite declarado en §8 o exige otra barrera? | Relevo con la escritura en vuelo |
| C-3 | Objeto ausente y Ground `PICKUP_PENDING`: ¿siempre significa «no entregado» con la reserva de creación activa, y reenviar con el mismo `_id` es seguro? | Corte después de crear y antes de cerrar |
| C-4 | ¿Alcanza la evidencia de permiso de §6? | Escena importada, receipt ausente, decisión con huella vieja |
| C-5 | ¿`ground.describe` respeta el lector público y no filtra datos de más? | Objeto que pasa de visible a oculto entre pedido y respuesta |
| C-6 | Turno: ¿la firma evita el doble avance si el jugador pulsa «Finalizar turno» a la vez? | Carrera entre recoger y finalizar |
| C-7 | ¿Es completa la matriz de §9? | Personaje, Token o escena borrados; dos escenas; recarga del jugador |
| C-8 | LEDGER-AUTH-01 sólo en el ledger: ¿queda alguna escritura de Ground sin validar el Primary al escribir? | Cambiar el Primary entre el guard y `settings.set` |

## Riesgos que MASTER ya conoce
- El lote de Foundry no es todo o nada si un hook cancela la segunda operación (probado en 14.365). Un `_id` repetido se rechaza sin pisar el objeto.
- G3B1-CERT-01 ejecutada: PARTIAL, nada perdido ni duplicado (`docs/runtime/g3b1-cert-150/RESULTADO.md`).
- PK-H2, la reserva huérfana y la imagen residual están corregidas en el PR #105, en borrador. Los cortes por caída del GM tras reservar siguen retenidos sin salida: PK-8 los cubre.

## Prohibido
Producción, merges, cambios de reglas, implementar PICKUP.

## Formato
`PICKUP_CONTRACT_QA`, `C-1` a `C-8`, `NEW_FINDINGS` (ID, severidad, evidencia, reproducción), `NOT_VERIFIED`, `VERDICT`.
