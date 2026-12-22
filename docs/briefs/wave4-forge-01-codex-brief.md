# Brief para Codex · QA preventiva · FORGE-01 (contrato R4)

Sujeto: `docs/briefs/wave4-forge-01.md`, rama `claude/project-thread-zfaga9`, PR #32 (draft). Auditar el **HEAD exacto** informado en la entrega de MASTER. Base: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`.

Cambio exclusivamente documental, más la maqueta en `docs/design/forja/`. No hay código que certificar: se audita el diseño contra el código de la base. No es QA de implementación ni autoriza a implementar.

**Estado: listo para auditar.** Reemplaza a la QA de R2 (`a26d736`, CHANGES_REQUIRED). R3 y los HEAD intermedios de R4 no se auditan.

Riesgo: CRÍTICO (persistencia de PendingAction, recovery de daño, motor compartido).

## Lectura

1. Contrato: empezar por §24, que ubica la corrección de cada hallazgo. Núcleo: §5 a §8, §12, §13, §15 y §22. §9 y §10 para E3 y E4. §21.3 define el guardado; el resto de §21 es visual, de riesgo bajo.
2. Código: `scripts/actions/{action-engine,action-damage-engine,action-definition-resolver,combat-ability-policy,opposition-policy,competence-mode-service}.js`, `scripts/combat/{damage-authorized,damage-localized,turn-state}.js`, `scripts/runtime/recovery-coordinator.js`, `scripts/effects/{effect-handlers,passive-assignment-resolver}.js`, `scripts/actors/awakening-service.js`, `scripts/rolls/dice-engine.js`, `scripts/sheets/items/competencia-sheet.js`, `models/{competencia,personaje}-model.js`.
3. Pruebas: `tests/opposed-damage-flow.test.mjs`, `tests/critical-chain-*.test.mjs`, `tests/damage-mp-*.test.mjs`.
4. Para V2: PR #22, `action-evaluation.js` y `action-description.js`.

## No se rediscute

Decisiones resueltas en §18: versión objetivo, herencia, maqueta, orden de paquetes, consumo de MP, fuentes, dados de atributo con crítico y pifia (DEC-FORGE-14) y cupos de Despertar (DEC-FORGE-15). Decisiones pendientes: 0. Sí corresponde señalar si el mecanismo propuesto **no las cumple**.

## Primero: cierre de F-01 a F-09

Dictaminar cada uno por separado contra §24. Un hallazgo está CLOSED si la regla escrita impide el escenario original, no si sólo lo menciona.

## Preguntas

Q-1 a Q-6 ya fueron respondidas y están incorporadas. Las demás se renumeran desde Q-20 para no confundirlas con las anteriores.

- **Q-20 (F-01):** ¿la comparación de tres valores en el Primary, con cola por habilidad, alcanza? ¿Es aceptable el límite declarado para escrituras directas por fuera de la Forja?
- **Q-21 (F-02):** ¿la sintaxis de §9.1 deja alguna expresión donde el ajuste por componente no equivalga a multiplicar el componente? ¿La mezcla de referencias legacy y nuevas es correcta?
- **Q-22 (F-03):** ¿`rulesVersion` cubre todos los estados? ¿Alguna ruta puede agregarlo a una oposición legacy?
- **Q-23 (F-04):** ¿queda alguna entrada que cobre o tire sin declaración persistida? ¿Es correcto limitar la ruta de tirada ya hecha a Defensa y Esquiva?
- **Q-24 (F-05):** ¿el cálculo de §10.1 impide acumular o transferir el segundo Despertar por cambio de raza, cupo del GM, cupos guardados, socket o repetición? ¿Es correcto dejar inactivas las selecciones excedentes y pedir confirmación para las previas?
- **Q-25 (F-06):** ¿falta algún consumidor en el inventario de §7, incluidos #15, #22, #23 y #29?
- **Q-26 (F-07):** ¿la traza de §10.2 identifica cada extra sin ambigüedad? Con DEC-FORGE-14, ¿el dado de atributo cumple cadena, anulación, Dharma y Karma sin excepciones? ¿Qué pruebas de CORE-01 se repiten?
- **Q-27 (F-09):** ¿las matrices M1 a M6 cubren cada invariante FI-1 a FI-9? Señalar filas que sólo comprueben ausencia de error.
- **Q-28:** ¿uso y modalidad (§8.1) pueden dar un resultado distinto entre declarar, resolver y recuperar?
- **Q-29:** ¿los frentes de cada ola de §22.4 son disjuntos en archivos y en estado persistido? ¿Se pueden certificar en una misma ronda, con un veredicto por SHA?

## Escenarios adversariales mínimos

1. F5 del ganador después de resolver y antes de Lanzar Daño.
2. Cambio de Primary GM entre la persistencia del derecho y la difusión.
3. Reenvío del mismo comando con otra capacidad seleccionada.
4. Contraataque declarado con dominio incompatible.
5. Fórmula de contraataque vacía, `"0"`, sólo espacios e inválida.
6. Empate con contraataque y pifia de cada lado.
7. Dos resoluciones simultáneas sobre la misma acción.
8. Oscuro con dos Despertares que pasa a Iluminado, y luego a una raza sin excepción.
9. Selección de Celestial como Despertar por payload directo.
10. Oposición de la base con Contraataque declarado, recuperada con el código nuevo.
11. Corte entre declaración, débito, tirada y consolidación de la respuesta.
12. Dos GM guardando el mismo campo, y campos distintos, a la vez.
13. Dos atributos y un d10 común, los tres con cadena crítica.

## Formato de respuesta

```
SUBJECT_SHA: <HEAD exacto auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
VERDICT_BY_PACKAGE: E1 | E2a | E2b | V1 | V1b | V2 | E3 | E4a | E4b → PASS | CHANGES_REQUIRED | BLOCKED
FINDINGS: <ID, severidad P0–P3, sección, evidencia archivo:línea, corrección propuesta>
PRIOR_FINDINGS: F-01..F-09 → CLOSED | PARTIAL | OPEN
QUESTIONS: Q-20..Q-29 → PASS | FAIL | N/A con justificación
HYPOTHESES: afirmaciones [H] que exigen laboratorio
```

Pedido expreso: veredicto **por paquete**, para que un hallazgo en E3 o E4 no frene E1. Entregar el informe completo inline, no sólo como ruta local.
