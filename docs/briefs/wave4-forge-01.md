# Brief — FORGE-01 · Forja de Habilidades (descubrimiento + contrato técnico) · R1

RIESGO: CRÍTICO (persistencia de PendingAction, recovery de daño, motor compartido) · OWNER: A5 (motor), A2 (hoja), MASTER (HUD, esquema) · BASE: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`
REVISIÓN PREVENTIVA CODEX: requerida, sobre el SHA exacto de este documento.
ESTADO: `DESIGN_READY_FOR_PREVENTIVE_QA`. Sin cambios funcionales. Implementar requiere aprobación de Dirección.

Convenciones: **[P]** comprobado con una sonda ejecutada sobre la base (reutiliza el arnés de `tests/opposed-damage-flow.test.mjs`; no se commiteó). **[C]** leído en el código. **[H]** hipótesis que exige laboratorio Foundry 14.

---

## 1. Resumen

1. El motor ya soporta capacidades múltiples, modos con fórmula propia, dominio, respuestas permitidas y una operación de daño durable e idempotente. No hace falta otro motor.
2. Falta la distinción daño normal / daño de contraataque: hoy el ganador usa siempre su única `damageFormula` **[P]**.
3. Los usos múltiples no funcionan aunque se puedan marcar: la consecuencia es única por habilidad. Una habilidad Ofensiva + Esquiva que gana esquivando obtiene **daño** y ningún movimiento **[P]**.
4. `@atributos.x` es un número plano, no `1d10 + bonificador` **[C]**. Cambiar su significado alteraría todas las habilidades existentes: se agrega una referencia nueva.
5. El Despertar tiene esquema, cupos y validación, pero nada permite elegirlo y una elección guardada no produce ningún efecto **[P]**.
6. Los multiplicadores no redondean: Fuerza 5 × 1,5 = 7,5 **[P]**.

## 2. EXISTING_CAPABILITIES

| Tema | Soporte actual | Evidencia |
| --- | --- | --- |
| Capacidades | `capabilities[]`: OFFENSIVE, DEFENSE, DODGE, COUNTERATTACK, REACTION, MOVEMENT, con mapeo legacy | `opposition-policy.js` `resolveActionCapabilities` **[C]** |
| Respuestas | `allowedResponses[]`, preset único `responseCapability`; la autoridad acepta `selectedCapability` por ejecución | `evaluateOppositionResponsePolicy`, `declareOppositionResponseAuthoritative` **[C]** |
| Restricción de dominio | Un ataque mágico no admite contraataque físico, ni al revés; además política por clase | ídem, `COUNTERATTACK_DOMAIN_MISMATCH`, `CLASS_POLICY_REJECTED` **[C]** |
| Modalidades | `executionModes[]` con `resolutionResult` y `damageFormula` propios. No se editan en la hoja | `models/competencia-model.js`, `competence-mode-service.js` **[C]** |
| Fórmulas | `formula` (confrontación) y `damageFormula` (daño), validador único | `validateCanonicalFormula` **[C]** |
| Atributo de origen | `damageSourceAttribute`: uno, usado por efectos posteriores | `resolveAfterDamageEffects` **[C]** |
| Daño autoritativo | Derecho persistido, identidad estable, reintento, unión de reenvíos, reconciliación por recibo, cierre GM | `action-damage-engine.js` **[C]** |
| Pasivas | Una por raza; 10 fases y 10 tipos de efecto | `effect-types.js`, `racial-passive-catalog.js` **[C]** |
| Recuperación HP/MP | Maldición: 25 % del HP realmente perdido → HP. Virtus: 10 % → MP, sólo si el atributo de origen es Aura. Con piso, tope en el máximo e idempotencia por transacción hija | `applyDamageToResource`, `applyAfterDamageEffects` **[C]** |
| Despertar | Cupos, concesión GM y validación de elegibilidad (acepta pasivas de otra raza) | `awakening-service.js` **[P]** |

### Hallazgos de la auditoría

| ID | Sev. propuesta | Hallazgo |
| --- | --- | --- |
| FG-H1 | P2 | Consecuencia única por habilidad: Ofensiva + Esquiva con resultado `damage` concede daño al esquivar y no concede movimiento **[P]**. |
| FG-H2 | P2 | Habilidad con dos o más respuestas compatibles y sin preset: el atacante ni siquiera puede iniciar la acción ("El objetivo no tiene respuestas compatibles") si es la única respuesta del objetivo **[P]**. |
| FG-H3 | P2 | Un modo `damage` sobre una habilidad cuya consecuencia base no es daño gana, pero no recibe derecho de daño: `resolveCanonicalDamageContext` ignora el modo al calcular `resolutionResult` **[P]**. |
| FG-H4 | P2 | La validación de la respuesta no recibe `declaredMode`: valida la fórmula base, no la del modo **[C]**. |
| FG-H5 | P3 | `actionType: defense` clasifica como reacción aunque declare OFFENSIVE **[P]**; y la hoja impide usar en turno propio toda habilidad con DODGE + REACTION, aunque también sea Ofensiva **[C]** (`personaje-sheet.js`, `_executeCompetenciaRoll`). |
| FG-H6 | P2 | Multiplicadores sin redondeo **[P]**. HP es entero en el esquema; con daño fraccionario el HP persistido puede diferir de `hpAfter` y hacer fallar la comparación exacta de `reconcile` de `damage.apply` **[H]**. |
| FG-H7 | P3 | La pasiva racial aplica sin mirar `unlockLevel`: un Orco nivel 1 ya tiene Sed de Batalla (nivel 2) **[P]**. `unlockLevel` sólo filtra el Despertar. Puede ser intencional. |
| FG-H8 | info | La fórmula de daño se relee del Item al pulsar Lanzar Daño **[P]**. Es deliberado: permite corregir y reintentar (test "un fallo de ejecución conserva el derecho"). |

FG-H1..H5 no se manifiestan en habilidades de un solo uso, que es lo que la configuración vigente recomienda.

## 3. REUSABLE_COMPONENTS

`getCanonicalDamageFormula`, `validateCanonicalFormula`, `resolveCanonicalDamageContext`, `evaluateOppositionResponsePolicy`, `responseDeclaration` (persistida antes de tirar), operación de daño completa (`runResolvedDamageOperation`, recibos, reconciliación), `buildCompetencyFormulaContext` como precedente de referencias que expanden a dados, `resolveEffects`, `resolveActivePassives` (ya admite `providers`), `validateAwakeningSelection`, `runActorResourceTransaction`, modo `attack`/`movement` del handler `orb-contextual`, `legacy-world-census.js`, `prepareActionEvaluation` y `describeAction` (PR #22).

## 4. MISSING_CAPABILITIES

- Segunda fórmula de daño y contexto de daño persistido.
- Consecuencia por uso y selección de uso al responder.
- Referencia de atributo como dado, y límite de dos en la Forja.
- Multiplicador por componente con piso.
- Elección de Despertar (servicio, comando, UI) y su proveedor de pasivas.
- Descripción canónica de la fórmula de contraataque en HUD-ENGINE-API.
- Interfaz de la Forja. **La maqueta aprobada no está en el repositorio ni en los archivos del proyecto.**

## 5. DATA_MODEL_PROPOSAL

Sólo campos nuevos, opcionales, en `CompetenciaDataModel`:

| Campo | Tipo e inicial | Significado |
| --- | --- | --- |
| `counterDamageFormula` | String, `""` | Daño del ganador en contraataque. Vacío = hereda la fórmula normal |
| `counterDamageSourceAttribute` | String nullable, `null` | Atributo de origen de esa variante. Null = hereda `damageSourceAttribute` |
| `useResolution` | `"legacy"` \| `"by-use"`, `"legacy"` | Activa la consecuencia por uso (§8) |
| `executionModes[].counterDamageFormula` | String, `""` | Vacío = hereda la fórmula normal **de ese modo**, nunca la del Item |

En `PendingAction.damage` (runtime): `damageVariant: "NORMAL" | "COUNTERATTACK"`.

**La cadena de fórmula sigue siendo la única fuente ejecutable.** La Forja compone y lee esa cadena; no se guarda una segunda representación estructurada que pueda divergir. Si no reconoce la fórmula, la muestra como "fórmula avanzada" y la deja intacta.

## 6. MIGRATION_PROPOSAL

- Sin migración de datos. Ningún campo nuevo se deriva, se rellena ni se escribe al cargar el mundo.
- Los valores iniciales reproducen el comportamiento actual: fórmula de contraataque vacía, uso `legacy`, `@atributos.x` plano.
- `migrateData` no se modifica. Los parches parciales conservan la regla vigente (`options.partial`).
- PendingAction en curso sin `damageVariant`: se lee como `NORMAL`, igual que hoy.
- Adopción voluntaria, habilidad por habilidad, desde la Forja: vista previa antes/después y guardado explícito del GM.
- Censo de sólo lectura (extensión de `legacy-world-census.js`): habilidades multiuso, fórmulas no reconocidas, selecciones de Despertar ya guardadas.
- Rollback: volver a una versión previa ignora los campos nuevos. Las habilidades que ya usen `@atributosTirada` fallarían su validación en la versión vieja. Se exige backup y se listan con el censo.

## 7. OPPOSITION_DAMAGE_CONTRACT (DEC-FORGE-01)

**Determinación.** En `resolvePendingActionAuthoritative`, al conceder el derecho:

```
damageVariant = responseDeclaration.selectedCapability === "COUNTERATTACK" ? "COUNTERATTACK" : "NORMAL"
```

`responseDeclaration` ya pasó dominio, política de clase, permisos y guard, y se persiste antes de la tirada. Es la prueba de "contraataque válido". Vale para ambos ganadores: cada uno usa la variante de **su propia** habilidad.

**Resolución de fórmula.** `getCanonicalDamageFormula(item, declaredMode, { variant })`, única función para motor, hoja, Forja y HUD:

1. Con modo: `mode.counterDamageFormula` → `mode.damageFormula`.
2. Sin modo: `counterDamageFormula` → fórmula normal vigente (incluye el fallback legacy `danio`).

| Situación | Fórmula |
| --- | --- |
| Gana el atacante contra Contraataque | Segunda del atacante |
| Gana el contraatacante | Segunda del contraatacante |
| Pifia de uno de los dos con Contraataque declarado | Segunda del ganador |
| Empate con Contraataque declarado | Segunda de quien gane el desempate vigente |
| Defensa, Esquiva o sin contraataque | Normal |
| Segunda fórmula vacía | Normal (herencia) |

**Invariantes**

- FI-1: la variante la calcula el Primary GM. Todo valor enviado por un cliente se ignora.
- FI-2: se persiste junto con el derecho, antes de difundir, y no cambia después. Reintento, reenvío, F5 y cambio de Primary la leen; nunca la recalculan.
- FI-3: `runResolvedDamageOperation` relee la fórmula del Item (FG-H8) pero con la variante persistida. Al pasar a `rolling` se guarda la fórmula efectivamente usada.
- FI-4: la identidad `damage:<pendingId>:<n>`, los recibos MP y la reconciliación no cambian. `damageVariant` se agrega a `metadata` de `damage.apply` sólo como auditoría.
- FI-5: `normalizeDamageContext` y la serialización conservan el campo. Una variante desconocida se rechaza, no se convierte.
- FI-6: ambas fórmulas se validan al iniciar o declarar la acción, no recién al lanzar el daño. Se pasa `declaredMode` también en la respuesta (cierra FG-H4).
- FI-7: una habilidad de daño exige fórmula normal. La segunda es opcional.
- FI-8: `resolution-engine.js` (empates, comparación, pifias) no se modifica.

**Costo.** `damageCostType` y MP por categoría no dependen de la variante.

## 8. Usos múltiples (DEC-FORGE-02)

Se reutiliza `capabilities`. No se crea otra lista. Con `useResolution: "by-use"`, la consecuencia depende del uso ejecutado:

| Uso | Momento | Consecuencia |
| --- | --- | --- |
| Ataque (OFFENSIVE) | Turno propio | `resolutionResult` configurado |
| Movimiento (MOVEMENT) | Turno propio | `movement` |
| Defensa | Reacción | `defense` |
| Esquiva | Reacción | `movement` (un cuadro, como hoy) |
| Contraataque | Reacción | `damage`, variante COUNTERATTACK |

- Una función pura `resolveActionUse({ item, use, reactive })` deriva consecuencia y clase de acción. La consumen `resolveActionDefinition`, `classifyTurnAction`, la hoja y el HUD.
- En turno propio con Ataque y Movimiento se elige el uso antes de tirar, con el mecanismo `attack`/`movement` ya existente.
- Al responder con más de una opción válida se elige el uso y se envía como `selectedCapability`, que la autoridad ya valida y persiste. El preset `responseCapability` pasa a ser la opción sugerida.
- La compatibilidad técnica es verdadera si **al menos un** uso es válido (cierra FG-H2). Cada candidato pasa por la política completa, incluido el dominio.
- `resolveCanonicalDamageContext` recibe la consecuencia ya resuelta en vez de recalcularla (cierra FG-H1 y FG-H3).
- `REACTION` se agrega automáticamente al guardar un uso reactivo desde la Forja. La Forja no reemplaza `executionModes`.
- El costo de MP sigue saliendo de la categoría, sin importar el uso.
- Con `"legacy"`, todas las rutas devuelven exactamente lo actual.

## 9. ATTRIBUTE_CONTRACT (DEC-FORGE-03)

- Nueva raíz `@atributosTirada.<atributo>`, válida en ambas fórmulas y expandida por `mtrolPrepararRollData` a `(1d10 + <valor>)`, igual que hoy hace `@competencias`. `@atributos.x` conserva su valor plano.
- La Forja permite 0, 1 o 2 atributos distintos por fórmula. El límite es de la Forja: las fórmulas legacy con más atributos siguen siendo válidas.
- Sólo se admite como término sumando de primer nivel. `2 * @atributosTirada.x` se rechaza.
- El d10 entra al Roll como dado real, así que cumple las reglas vigentes: 1 es crítico y abre cadena (con sus 2.000 ms), 2 es pifia y anula **toda** la tirada, y ambos suman Dharma o Karma.
- Modificadores contextuales y orbes se suman igual que hoy.
- Dharma: la selección de dados recorre sólo términos de primer nivel **[C]**, por lo que un dado entre paréntesis no sería elegible, como los de `@competencias`. Propuesta: mantener ese criterio en esta iteración.

**Impacto en el balance.** Más dados significan más pifias. Probabilidad de pifia por tirada, incluida la cadena crítica (cálculo exacto con la regla de `mtrolReglaDado`):

| Fórmula | Pifia |
| --- | --- |
| 1d20 | 5,3 % |
| 1d20 + 1 atributo | 15,8 % |
| 1d20 + 2 atributos | 25,1 % |
| 1d20 + competencia nivel 3 (1d8) | 18,8 % |
| 1d20 + competencia nivel 3 + 2 atributos | 35,8 % |

Se aplica por separado a la confrontación y al daño.

## 10. PASSIVE_AWAKENING_CONTRACT (DEC-FORGE-04)

**Multiplicador por componente**

```
C = dado resuelto del atributo (natural, o valor de cadena si fue crítico) + bonificador
ajuste = floor(multiplicador × C) − C
total = base + extras + Σ ajustes → orbes → localización → armadura → mitigación → HP
```

- No multiplica d20, competencias, armas, modificadores ni el otro atributo.
- Se calcula **después** de evaluar: las reglas y la cadena de CORE-01 no cambian. `mtrolEvaluarDadosMtrol` sólo agrega al resultado una traza por dado (aditiva).
- El dado se asocia a su atributo con una etiqueta en la expansión (`1d10[attr:fuerza]`). Que Foundry 14 la conserve entre paréntesis es **[H]**: si falla, se usa el orden de términos.
- Pifia: el total es 0 y no hay ajuste.
- Varios multiplicadores sobre un mismo atributo: se multiplican entre sí y se redondea una sola vez.
- Sigue siendo exclusivo del daño y respeta `requiresCombat`.
- Para `@atributos.x` plano, C es el bonificador. Aplicarle el piso baja 0,5 el resultado con atributos impares (Fuerza 5: 7,5 → 7) y corrige FG-H6. Es el único cambio propuesto sobre habilidades existentes, y necesita aprobación expresa.
- Frenesí (×2 con HP ≤ 25 %) no es un multiplicador de atributo y no se toca.

**Despertar**

- `awakeningPassiveSourceProvider` se suma a `resolveActivePassives`, que ya elimina duplicados.
- `selectAwakeningAuthoritative`: GM, mediante `runActorResourceTransaction` y un comando nuevo del registro de progresión. Usa `validateAwakeningSelection`, consume un cupo y es idempotente. El guard de escritura directa sigue vigente.
- Sin requisito de raza. Se mantienen nivel de desbloqueo, no duplicar la pasiva propia y tener cupo.
- "Una pasiva y un despertar" choca con Subyugador y Celestial, que hoy conceden un segundo cupo. Propuesta: regla general 1 + 1, conservando esa excepción.
- Las pasivas sin automatización (Trascendental, posesión) se muestran como "a cargo del GM", no como funcionales.
- `sourceCategory` sigue siendo `racialPassive` para que Bendición conserve su alcance.

**Recuperación**

- Maldición y Virtus conservan porcentaje, base (HP realmente perdido), piso, tope e idempotencia, y funcionan también como Despertar.
- Virtus compara con el atributo de origen **de la variante usada** (`counterDamageSourceAttribute`).
- Con dos atributos, la recuperación se calcula sobre todo el HP perdido si el origen declarado coincide. No se prorratea.

## 11. HUD_DEPENDENCIES

- `prepareActionEvaluation` y `describeAction` están en el PR #22, no en `develop`. La Forja se monta después de integrar #22.
- Cambio aditivo: `damage.variants = { normal, counterattack }` con `formula`, `resolved` e `inherited`, más `uses[]`. `ACTION_EVALUATION_VERSION` pasa a 2; los campos actuales no cambian.
- Hoja, Forja y HUD muestran esa proyección. Ninguno interpreta fórmulas por su cuenta.
- El selector de uso al responder se comparte entre hoja y HUD.
- No bloquea la Fase 3 ni la Fase 4 de Astrolabio, pero no debe editar en paralelo `personaje-sheet.js`.

## 12. FILES_TO_MODIFY

| Paquete | Archivos | Dueño |
| --- | --- | --- |
| E1 Contraataque | `models/competencia-model.js`, `scripts/actions/{combat-ability-policy,action-definition-resolver,action-engine,action-damage-engine}.js`, `scripts/combat/damage-authorized.js` (metadata) | A5 |
| E2 Usos | `opposition-policy.js`, `action-definition-resolver.js`, `action-engine.js`, `scripts/combat/turn-state.js`, `personaje-sheet.js` (selector) | A5 + A2 |
| E3 Atributos | `formula-parser.js`, `combat-ability-policy.js`, `dice-engine.js` (traza aditiva) | A1 + A5 |
| E4 Pasivas | `effect-handlers.js`, `effect-types.js`, `passive-assignment-resolver.js`, `awakening-service.js`, `progression-commands.js`, `action-damage-engine.js` | A5 + A1 |
| V1 Forja visual | `competencia-sheet.js`, `competencia-sheet.html`, estilos y assets nuevos, compositor puro nuevo | A2 |
| V2 HUD | `action-evaluation.js`, `action-description.js`, `action-hud-actions.js` | MASTER |

No se modifican `resolution-engine.js`, `transaction-coordinator.js`, recibos MP ni la autoridad.

**Separación visual / motor.** V1 puede entregarse primero sobre los campos actuales (nombre, categoría, capacidades, consecuencia, fórmulas, dominio) sin tocar el motor. Los controles de E1 a E4 se incorporan recién cuando su paquete esté integrado, para no mostrar controles inertes.

## 13. RISK_MATRIX

| Riesgo | Nivel | Mitigación |
| --- | --- | --- |
| Perder la variante en reintento, F5 o cambio de Primary (E1) | Crítico | FI-1..FI-5 y pruebas de recovery |
| Regresión de CORE-01 al tocar el motor de dados (E3/E4) | Alto | Sólo traza aditiva; suites `critical-chain-*` sin cambios |
| Regresión de habilidades existentes (E2) | Alto | `legacy` por defecto y prueba diferencial antes/después |
| Aumento de pifias (E3) | Alto, de diseño | Tabla §9 a decisión de Dirección |
| Doble multiplicación o piso incorrecto (E4) | Medio | Función pura con tabla de casos |
| Activar Despertares guardados por fuera del sistema (E4) | Medio | Censo previo; no hay código que escriba selecciones |
| Conflicto con #22, #29 y Fase 3 en `personaje-sheet.js` | Medio | Montar después de #22; un dueño por vez |
| Reabrir certificaciones de la v1.4.5 | Alto | Ver §16 |

## 14. PARALLELIZATION

- Independientes: V1 sobre campos actuales; compositor de fórmulas puro; censo; función pura de multiplicador.
- En serie: E1 → E2 (comparten `action-engine.js` y `action-definition-resolver.js`). E3 → E4 (la traza por dado).
- E1 y E3 pueden ir a la vez si E3 espera a E1 en `combat-ability-policy.js`.
- V2 después de #22 y de E1/E2.

| Requiere QA preventiva | No la requiere (QA normal por SHA) |
| --- | --- |
| E1, E2, E3, E4 | V1 sobre campos actuales, compositor puro, censo, V2 |

## 15. QA_ACCEPTANCE_CRITERIA

RED antes de cada GREEN.

- AC-01 a AC-06: una prueba por cada fila de la tabla de §7, para ambos ganadores.
- AC-07: variante enviada por el cliente ignorada; variante desconocida rechazada.
- AC-08: la variante sobrevive a F5, reenvío, reintento tras fallo, cambio de Primary y reconciliación. Una sola aplicación de daño.
- AC-09: fórmula corregida entre fallo y reintento: usa la corregida **de la misma variante**.
- AC-10: contraataque de dominio incompatible sigue rechazado y no cambia la variante.
- AC-11: diferencial: todas las habilidades sin campos nuevos dan el mismo resultado que en `17d0f18`, salvo el piso si se aprueba.
- AC-12: Ofensiva + Esquiva `by-use` que gana esquivando concede un cuadro y ningún daño. FG-H2, FG-H3 y FG-H4 cubiertos.
- AC-13: `@atributosTirada` expande a dado real; crítico, pifia, Dharma/Karma y 2.000 ms conformes. Tercer atributo bloqueado sólo en la Forja.
- AC-14: multiplicador con dado normal, crítico simple, cadena, pifia, dos atributos y piso. Ejemplo: Fuerza 5, d10 = 4, ×1,5 → floor(13,5) = 13.
- AC-15: Despertar de otra raza activo; duplicado, sin cupo, sin nivel o no GM rechazado; repetición idempotente.
- AC-16: Virtus y Maldición recuperan una sola vez ante reintento, también con la variante de contraataque.
- AC-17: paridad exacta de fórmula entre hoja, Forja, HUD y ejecución.
- AC-18: abrir y cerrar la Forja no escribe nada; una fórmula avanzada queda idéntica byte a byte.
- AC-19: MP cobrado una vez, sin cambios por uso o variante.
- Runtime Foundry 14: dos jugadores + GM, contraataque ganado por cada lado, F5 a mitad de operación, DSN, y confirmación de la etiqueta de dado.

## 16. V145_FEASIBILITY

**Forja completa: NO VIABLE en v1.4.5.** El brief RELEASE-145-CLOSURE-01 R2 la deja fuera de alcance y pide no adelantar sus mecánicas. El plan de release ya ubica el candidato cerca del 27/12, sin margen. Además, los cuatro paquetes de motor necesitan QA preventiva, QA de implementación y runtime en el único laboratorio.

**Sólo E1 (dos fórmulas): viable con costo.** Es el paquete más chico y sus archivos centrales no están tocados por los PR del candidato. Aun así, modifica la persistencia y la ejecución del daño: suma dos rondas de QA y obliga a repetir en runtime el flujo de daño y su recovery sobre el candidato.

**Recomendación:** v1.4.5 sin Forja; la Forja completa pasa a v1.5.0, y la QA preventiva de este contrato corre desde ahora porque no compite por el laboratorio.

## 17. ESTIMATED_HOURS

Tiempo activo de agente, incluidas pruebas automáticas. No incluye a Codex, las decisiones ni el laboratorio.

| Paquete | Horas |
| --- | --- |
| E1 | 1–1,5 |
| E2 | 1–2 |
| E3 | 0,75–1,25 |
| E4 | 1–2 |
| V1 (con maqueta) | 1,5–2,5 |
| V2 | 0,5–1 |
| Censo, documentación y correcciones de QA | 1,5–2,5 |
| **Total** | **7–13** |

El calendario lo definen las rondas de QA y el laboratorio, no estas horas.

## 18. Decisiones de Dirección

Si se aprueba el contrato sin comentarios, rigen las propuestas.

| ID | Pregunta | Propuesta |
| --- | --- | --- |
| DEC-FORGE-05 | Versión de la Forja | v1.5.0 completa |
| DEC-FORGE-06 | Aplicar el piso también a las habilidades actuales con multiplicador | Sí (−0,5 con atributo impar) |
| DEC-FORGE-07 | Aceptar el aumento de pifias de §9 | A confirmar: cambia el balance |
| DEC-FORGE-08 | Segundo cupo de Despertar de Subyugador y Celestial | Conservarlo como excepción |
| DEC-FORGE-09 | Segunda fórmula vacía | Hereda la normal |
| DEC-FORGE-10 | Pasiva racial activa antes de su `unlockLevel` | Dejarla como está |
| DEC-FORGE-11 | Costo de MP según el uso | No: sigue por categoría |

## 19. Preguntas para la QA preventiva (Codex)

- Q-1: ¿alcanza `responseDeclaration.selectedCapability` como prueba única de contraataque válido en todas las rutas, incluida la recuperación?
- Q-2: ¿queda alguna ruta que reconstruya `pendingAction.damage` y pierda `damageVariant`?
- Q-3: ¿es correcto releer la fórmula en el reintento con la variante fija (FI-3)?
- Q-4: ¿el ajuste posterior por componente es equivalente a multiplicar el componente, en toda combinación de cadena crítica?
- Q-5: ¿FG-H6 afecta hoy la reconciliación de `damage.apply` en Foundry real? De ser así, ¿merece un arreglo propio antes de la Forja?

## 20. NEXT_ACTION

1. Dirección: DEC-FORGE-05 a 11 y entrega de la maqueta aprobada.
2. Codex: QA preventiva sobre el SHA exacto.
3. Con ambos: E1 RED/GREEN en rama propia, y V1 cuando esté la maqueta.
