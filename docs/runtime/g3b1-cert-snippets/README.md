# G3B1-CERT-01 — Snippets de consola (inventario)

Versión: `g3b1-snippets/1` · Procedimiento: `docs/runtime/g3b1-runtime-certification.md`.
**Estado: pendientes de revisión específica de Codex. No ejecutar** sin QA específica favorable y GO runtime.

Los snippets son documentación revisable: viven en `docs/`, no en `tools/` ni `scripts/` (congelados), y Foundry no sirve `docs/`. Se usan copiando el bloque `js` completo en la consola de DevTools del cliente indicado.

| ID | Archivo | Cliente | Alcance DEC-R2-03 | Naturaleza |
|---|---|---|---|---|
| S-PRIM | `S-PRIM-primary-gm-a.md` | GM-A (Primary efectivo) | Primary | Wrappers reversibles REJECT / APPLY_THEN_THROW / HOLD, observación de sockets, retención de respuesta (F12-a) |
| S-READ | `S-READ-reader-gm-b.md` | GM-B | Lector | Solo lectura: snapshots, oráculo, digests, hooks pasivos |
| S-P1 | `S-P1-emitter-p1.md` | P1 | P1 solo en X1–X3, F12, F14 | Observador de `socket.emit` (paso transparente), envíos por el adaptador real, corte F14 |

P2 y P3 **no** se instrumentan.

## Reglas comunes (R2.1 B.2; R2.2 G2 y §6.6)

1. Filtrado por entidad + transición `prev → arg` + tx; las llamadas ajenas pasan al original en el mismo tick.
2. Una sola activación por corrida; de un solo disparo.
3. APPLY_THEN_THROW espera la promesa real del original; antes de lanzar exige que el lector independiente (GM-B) confirme por digest el **valor nuevo de esa escritura**; sin confirmación no lanza y el caso queda BLOCKED.
4. HOLD nunca invoca al original y nunca se reanuda: no existe API de liberación.
5. Registro exportado (`copy(<ns>.export())`) **antes** de cerrar o recargar cualquier pestaña.
6. Restauración verificada por identidad de función (`restore()` → `true`) o por reload/cierre de la pestaña.
7. Prohibido: forzar flags, receipts, permisos o respuestas de éxito; devolver Actors o Items ficticios; eludir guardas.
