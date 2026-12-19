# G3B1-CERT-01 — Snippets de consola (inventario)

Versión: `g3b1-snippets/3` · Procedimiento: `docs/runtime/g3b1-runtime-certification.md` **v1.2** (§17.1 y §17.2: mapa hallazgo de Codex → cambio).
**Estado: pendientes de revisión específica de Codex. No ejecutar** sin QA específica favorable y GO runtime.

Los snippets son documentación revisable: viven en `docs/`, no en `tools/` ni `scripts/` (congelados), y Foundry no sirve `docs/`. Se usan copiando el bloque `js` completo en la consola de DevTools del cliente indicado.

| ID | Archivo | Cliente | Alcance DEC-R2-03 | Naturaleza |
|---|---|---|---|---|
| S-PRIM | `S-PRIM-primary-gm-a.md` | GM-A (Primary efectivo) | Primary | Wrappers reversibles REJECT / APPLY_THEN_THROW / HOLD, observación de sockets, retención de respuesta (F12-a, `confirmDurable` con receipt `completed` y mismo Ground), modo X3 de dos contendientes, `hostsCurrent()`, `SOCKET_IN_DIGEST` y `verifyReplay` (procedencia del replay), rechazo de digest nulo |
| S-READ | `S-READ-reader-gm-b.md` | GM-B | Lector | Solo lectura: IDs y tx vinculados, listas de BASELINE, `ABSENT_PROVEN` con receipt y huella preparada, `freshProof`, `carry` con procedencia verificada, oráculo, digests (nulos bajo incertidumbre), hooks pasivos |
| S-P1 | `S-P1-emitter-p1.md` | P1 | P1 solo en X1–X3, F12, F14 (nunca F15-c) | Observador de `socket.emit` (paso transparente), CIM correlacionado, captura vinculada del intent, envíos por el adaptador real (`itemUuid`, `x`, `y` obligatorios), reenvío por `requestPrimaryGM` con procedencia acreditada (sujeto a autorización), corte F14 preservado con su registro de origen |

P2 y P3 **no** se instrumentan.

## Reglas comunes (R2.1 B.2; R2.2 G2 y §6.6)

1. Filtrado por entidad + transición `prev → arg` + tx; las llamadas ajenas pasan al original en el mismo tick.
2. Una sola activación por corrida; de un solo disparo.
3. APPLY_THEN_THROW espera la promesa real del original; antes de lanzar exige que el lector independiente (GM-B) confirme por digest el **valor nuevo de esa escritura**; sin confirmación no lanza y el caso queda BLOCKED.
4. HOLD nunca invoca al original y nunca se reanuda: no existe API de liberación.
5. Registro exportado (`copy(await <ns>.export())`) **antes** de cerrar o recargar cualquier pestaña. Todo export lleva `runId`, `caseId` y `exportDigest` (SHA-256 del cuerpo canónico).
6. Restauración verificada por identidad de función (`restore()` → `true`) o por reload/cierre de la pestaña.
7. Prohibido: forzar flags, receipts, permisos o respuestas de éxito; devolver Actors o Items ficticios; eludir guardas; recrear el Item fuente.
8. Una ausencia solo se certifica con `ABSENT_PROVEN` (S-READ); una relectura solo es fresca con `freshProof.proven: true`.
9. `TX_AMBIGUOUS` bloquea en todos los casos salvo los dos contendientes previstos de X3 (correlacionados por `requestId` y tx); un tercer tx es `TX_UNEXPECTED` (BLOCKED).
10. Las escrituras de `tradeRuntime` están bajo la excepción de autoridad del ledger (procedimiento §9.1): los snippets no acreditan la guarda del ledger frente a un escritor vivo caducado.
11. Un replay (F12-b, F12-c, X2, F14) solo cuenta con procedencia acreditada en P1 (`RESEND` con `provenance: "PROVEN"`) y en el Primary (`REPLAY_PROVEN`); la posición solo varía en F12-c.
12. Bajo cualquier incertidumbre de lectura, GM-B devuelve `digest: null` y el caso queda BLOCKED; un `carry` sin procedencia acreditada (`CARRY_REFUSED`) impide acreditar ausencias.
