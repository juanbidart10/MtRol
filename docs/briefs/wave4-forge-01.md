# Brief — FORGE-01 · Forja de Habilidades (descubrimiento + contrato técnico) · R8

RIESGO: CRÍTICO (persistencia de PendingAction, recovery de daño, motor compartido) · OWNER: A5 (motor), A2 (hoja), MASTER (HUD, esquema) · BASE: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`
REVISIÓN PREVENTIVA CODEX: requerida, sobre el SHA exacto de este documento.
ESTADO: `READY_FOR_FOCUSED_QA`, sólo sobre el delta R8. Estado por paquete en §25.5. **Bloqueados hasta PASS:** E1, E2a, E2b, E4b y V2.

Cambios de R2: decisiones de Dirección del 2026-12-22 sobre herencia del daño de contraataque (§7.1) e implementación visual (§21), maqueta aprobada incorporada al repositorio, y decisiones pendientes renumeradas desde DEC-FORGE-07 (§18).

Cambios de R3: resolución de Dirección del 2026-12-22 (versión, fuentes, orden de paquetes, MP, redondeo, pifias y cupos; §18), planificación contra v1.4.5 (§22), impacto del redondeo sobre fórmulas legacy (§23), E2 dividido en motor y selector, y una corrección: `getCanonicalDamageFormula` conserva su firma (§7).

Cambios de R4: DEC-FORGE-14 y 15 cerradas (§9, §10.1, §18); regla de cupos de Despertar con tres defectos actuales que la violan (§10.1); derecho de daño con la fórmula de su variante (FI-9); paralelización por olas (§22.4); decisiones pendientes: 0. Resolución de F-01 a F-09: versión de reglas (§7.2), declaración previa a todo efecto (§7.3), uso y modalidad (§8.1), sintaxis por componente (§9.1), identidad de componente (§10.2), activación de Despertares (§10.1), guardado con conflicto (§21.3), matriz de aceptación (§15).

Cambios de R5: recuperación de una respuesta interrumpida (§7.4), con un defecto actual reproducido en `develop` (FG-H12); matriz M2-R corregida y M7 nueva; alcance y planificación RED/GREEN de los paquetes autorizados (§25). MASTER no recibió el informe completo de la QA de R4, sólo el hallazgo principal del consolidado (§24.1).

Cambios de R6: exclusión durante el relevo de Primary, escritores tardíos y cierre concurrente (§7.4), según lo implementado para FG-H12 en el PR #37; la fórmula cambiada antes de `rolling` queda definida en FI-3, FI-9, AC-33 y M2-F; pruebas de reenvío con otra capacidad y de Primary anterior activo (M7-13 a 21); rutas equivalentes acotadas a lo probado; estado por paquete (§25.5). No cambia ninguna decisión funcional.

Cambios de R7: recibo de MP ilegible o contradictorio y varios débitos ambiguos (§7.4), según lo implementado en FG-H12; autoridad y evidencia en cada escritura irreversible del daño, de `rolling` al cierre de turno (§7.6, nueva); M2-A y M7-22 a 27; estado por paquete (§25.5). No cambia ninguna decisión funcional.

Cambios de R8 (QA de R7): la ausencia de un recibo de MP sólo vale como "no cobrado" si la respuesta no llegó a la intención de escribir (§7.4); el turno se reconcilia aparte del daño y un avance incierto tiene precedencia (§7.6); versión de ejecución, pasos aplicables y criterio cerrado de legacy (§7.6); sincronización de muerte como D-16; M2-A9 ampliado, M2-A12 a 15, M7-28 y 29; estado por paquete (§25.5). No cambia ninguna decisión funcional.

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
| FG-H12 | **P1** | Una respuesta interrumpida por un reinicio se puede repetir con otra identidad: **segundo débito y segunda tirada** **[P]**. Detalle en §7.4. Existe hoy en `develop`, sin la Forja. Corrección independiente autorizada: PR #37, previa a E1. |

FG-H1..H5 no se manifiestan en habilidades de un solo uso, que es lo que la configuración vigente recomienda.

## 3. REUSABLE_COMPONENTS

`getCanonicalDamageFormula`, `validateCanonicalFormula`, `resolveCanonicalDamageContext`, `evaluateOppositionResponsePolicy`, `responseDeclaration` (hoy no siempre persistida antes de tirar, §7.3), operación de daño completa (`runResolvedDamageOperation`, recibos, reconciliación), `buildCompetencyFormulaContext` como precedente de referencias que expanden a dados, `resolveEffects`, `resolveActivePassives` (ya admite `providers`), `validateAwakeningSelection`, `runActorResourceTransaction`, modo `attack`/`movement` del handler `orb-contextual`, `legacy-world-census.js`, `prepareActionEvaluation` y `describeAction` (PR #22).

## 4. MISSING_CAPABILITIES

- Segunda fórmula de daño y contexto de daño persistido.
- Consecuencia por uso y selección de uso al responder.
- Referencia de atributo como dado, y límite de dos en la Forja.
- Multiplicador por componente con piso.
- Elección de Despertar (servicio, comando, UI) y su proveedor de pasivas.
- Descripción canónica de la fórmula de contraataque en HUD-ENGINE-API.
- Interfaz de la Forja según la maqueta aprobada (§21).

## 5. DATA_MODEL_PROPOSAL

Sólo campos nuevos, opcionales, en `CompetenciaDataModel`:

| Campo | Tipo e inicial | Significado |
| --- | --- | --- |
| `counterDamageFormula` | String, `""` | Daño del ganador en contraataque. Vacío = hereda la fórmula normal (§7.1) |
| `counterDamageSourceAttribute` | String nullable, `null` | Atributo de origen de esa variante. Null = hereda `damageSourceAttribute` |
| `useResolution` | `"legacy"` \| `"by-use"`, `"legacy"` | Activa la consecuencia por uso (§8) |
| `executionModes[].counterDamageFormula` | String, `""` | Vacío = hereda la fórmula normal **de ese modo**, nunca la segunda fórmula del Item |

En runtime:

| Campo | Valores | Significado |
| --- | --- | --- |
| `PendingAction.rulesVersion` | ausente = legacy; `1` | Reglas con las que nació la oposición (§7.2) |
| `PendingAction.sourceUseResolution`, `responseDeclaration.useResolution` | `legacy` \| `by-use` | Regla de consecuencia de cada lado, fijada al crear y al declarar |
| `PendingAction.damage.damageVariant` | `NORMAL` \| `COUNTERATTACK` | Variante fijada al conceder el derecho |

En `system.awakening.selections[]`: `activationVersion` (Number nullable, `null`). Sólo lo escribe el comando de §10.1. Sin él, la selección no produce efectos.

**La cadena de fórmula sigue siendo la única fuente ejecutable.** La Forja compone y lee esa cadena; no se guarda una segunda representación estructurada que pueda divergir. Si no reconoce la fórmula, la muestra como "fórmula avanzada" y la deja intacta.

## 6. MIGRATION_PROPOSAL

- Sin migración de datos. Ningún campo nuevo se deriva, se rellena ni se escribe al cargar el mundo.
- Los valores iniciales reproducen el comportamiento actual: fórmula de contraataque vacía, uso `legacy`, `@atributos.x` plano.
- `migrateData` no se modifica. Los parches parciales conservan la regla vigente (`options.partial`).
- PendingAction en curso sin `rulesVersion`: termina con las reglas anteriores (§7.2).
- Selecciones de Despertar ya guardadas: siguen sin efecto hasta que el GM las confirme (§10.1).
- Adopción voluntaria, habilidad por habilidad, desde la Forja: vista previa antes/después y guardado explícito del GM.
- Censo de sólo lectura (extensión de `legacy-world-census.js`): habilidades multiuso, fórmulas no reconocidas, selecciones de Despertar ya guardadas.
- Rollback: volver a una versión previa ignora los campos nuevos. Las habilidades que ya usen `@atributosTirada` fallarían su validación en la versión vieja. Se exige backup y se listan con el censo.

## 7. OPPOSITION_DAMAGE_CONTRACT (DEC-FORGE-01)

**Determinación.** En `resolvePendingActionAuthoritative`, al conceder el derecho:

```
rulesVersion ausente → damageVariant = "NORMAL"
rulesVersion 1      → damageVariant = responseDeclaration.selectedCapability === "COUNTERATTACK"
                                      ? "COUNTERATTACK" : "NORMAL"
```

`responseDeclaration` persistida y validada (dominio, política de clase, permisos, guard, Item y modalidad) es la prueba de "contraataque válido". En la base no todas las rutas la persisten antes de tirar: §7.3 lo corrige. Vale para ambos ganadores: cada uno usa la variante de **su propia** habilidad.

**Resolución de fórmula.** Función nueva `resolveDamageFormula(item, declaredMode, { variant })`, que devuelve `{ formula, inherited, source }`. Es la única regla para motor, hoja, Forja y HUD. `getCanonicalDamageFormula(item, declaredMode)` sigue devolviendo una cadena con la fórmula normal, delegando en ella: el PR #22 y el censo dependen de esa firma. (R2 proponía cambiar su valor de retorno; habría roto a #22.)

1. Fórmula normal: exactamente lo que hoy devuelve `getCanonicalDamageFormula(item, declaredMode)`, incluido el fallback legacy `danio`.
2. Segunda fórmula sin modo: `counterDamageFormula`; si está vacía, la normal.
3. Segunda fórmula con modo: `mode.counterDamageFormula`; si está vacía, la normal **de ese modo**. La segunda fórmula del Item nunca se usa cuando hay modo, aunque la del modo esté vacía o ausente.
4. Modo declarado que ya no existe: con `rulesVersion: 1` se rechaza (`DECLARED_MODE_MISSING`). Hoy se cae en silencio a la fórmula del Item **[P]**; sólo los pendientes legacy conservan eso.

**Transición de la API (F-06).** Todo entra en un solo PR, el de E1; no hay estado intermedio integrable.

| Consumidor | Hoy | Cambio en E1 |
| --- | --- | --- |
| `combat-ability-policy.js`, `getCanonicalDamageFormula` | Devuelve texto | Sigue devolviendo texto; delega en `resolveDamageFormula` |
| ídem, `assertCanonicalOffensiveConfiguration` | Valida la normal | Valida normal y segunda, con modo |
| `action-definition-resolver.js`, `getItemDamageFormula`, `resolveCanonicalDamageContext` | Texto | El contexto recibe la variante; el resto no cambia |
| `action-damage-engine.js`, `runResolvedDamageOperation` | Texto | Usa `resolveDamageFormula` con la variante persistida |
| `competence-mode-service.js`, `getCompetenceExecutionModes` y recibo del modo | Copian `damageFormula`; **descartarían la segunda** **[C]** | Copian también `counterDamageFormula`, y conservan la diferencia entre ausente y vacío |
| `competencia-engine.js`, `legacy-world-census.js` | Texto | Sin cambios |
| #22 `action-evaluation.js`; #15, #23 y #29 `action-hud-engine.js` | Texto **[C]** | Sin cambios en E1; V2 agrega las variantes |

Un guardrail de arquitectura prohíbe leer `counterDamageFormula` fuera de `resolveDamageFormula`, la proyección de modos, el esquema y la Forja.

| Situación | Fórmula |
| --- | --- |
| Gana el atacante contra Contraataque | Segunda del atacante |
| Gana el contraatacante | Segunda del contraatacante |
| Pifia de uno de los dos con Contraataque declarado | Segunda del ganador |
| Empate con Contraataque declarado | Segunda de quien gane el desempate vigente |
| Defensa, Esquiva o sin contraataque | Normal |
| Segunda fórmula vacía | Normal (herencia) |

### 7.1 Herencia (DEC-FORGE-05, aprobada)

- La herencia se resuelve **al leer**. Nunca se copia la fórmula normal en el campo de contraataque: si cambia la normal, cambia la heredada.
- "Vacío" es exclusivamente `null`, `undefined` o texto que queda vacío tras `trim`. Se compara con la cadena vacía; está prohibido usar `||` o convertir a booleano.
- `"0"`, `" 0 "` y `0` son valores explícitos: no heredan. El motor actual ya acepta `"0"` como fórmula de daño, concede el derecho y completa la operación con total 0 **[P]**.
- Una fórmula inválida se rechaza en dos puntos: al guardar (no se escribe nada y se conserva el borrador) y en la autoridad al iniciar o declarar la acción. **Nunca** cae a la fórmula normal como reemplazo silencioso.
- La fórmula de contraataque sólo se usa con `damageVariant = COUNTERATTACK`. En Defensa, Esquiva o sin oposición de contraataque se usa la normal.
- `resolveDamageFormula` informa el origen con `inherited`. Hoja, Forja y HUD muestran ese dato; no lo deducen comparando textos. Una fórmula explícita igual a la normal **no** es heredada.
- Las habilidades existentes no tienen el campo, por lo que heredan y conservan su resultado sin reconfiguración.

La sintaxis la valida `Roll.validate` de Foundry. En las pruebas automáticas esa función no existe, así que `2d8 +` hoy pasa el validador bajo Node **[P]**. Las pruebas de E1 deben proveer un doble que rechace, y el laboratorio confirmar el rechazo real **[H]**.

**Invariantes**

- FI-1: la variante la calcula el Primary GM. Todo valor enviado por un cliente se ignora.
- FI-2: se persiste junto con el derecho, antes de difundir, y no cambia después. Reintento, reenvío, F5 y cambio de Primary la leen; nunca la recalculan desde el Item ni desde la declaración.
- FI-3: un intento nuevo, permitido sólo antes de efectos irreversibles, relee del Item la fórmula y el atributo de origen **de la variante persistida** (FG-H8). Los valida **antes** de pasar a `rolling` y de debitar MP. La misma escritura que pasa a `rolling` guarda la fórmula releída en el derecho (§7.5); desde ahí nadie la relee. Una operación aplicada o ambigua se reconcilia con sus recibos y su resultado original. Hoy la validación ocurre después del débito y se compensa con un reembolso **[C]**: se adelanta.
- FI-4: la identidad `damage:<pendingId>:<n>`, los recibos MP y la reconciliación no cambian. `damageVariant` se agrega a `metadata` de `damage.apply` sólo como auditoría.
- FI-5: `normalizeDamageContext` y `buildPendingAction` copian listas cerradas de campos: se agregan `damageVariant`, `rulesVersion` y `sourceUseResolution`. Serialización, sincronización e hidratación clonan y no requieren cambios. Una variante persistida desconocida, o ausente en un derecho ya concedido con `rulesVersion: 1`, bloquea la operación para revisión del GM. No se corrige ni se adivina. Es distinto de FI-1: lo que manda el cliente se ignora.
- FI-6: ambas fórmulas se validan al iniciar o declarar la acción, no recién al lanzar el daño. Se pasa `declaredMode` también en la respuesta (cierra FG-H4).
- FI-7: una habilidad de daño exige fórmula normal. La segunda es opcional.
- FI-9: al conceder el derecho, `formula`, `damageFormula`, `flatValue`, `available` y `damageSourceAttribute` se fijan con la variante, no con el contexto creado al declarar la acción. Es la fórmula **vigente al conceder**, no una promesa: si el Item cambia antes de `rolling`, vale FI-3 y §7.5 define cómo se actualiza. `normalizeDamageContext` copia una lista cerrada de campos y hoy descartaría `damageVariant` **[C]**: hay que agregarlo ahí.
- FI-8: `resolution-engine.js` (empates, comparación, pifias) no se modifica.

### 7.2 Versión de reglas (F-03)

`rulesVersion: 1` lo escribe sólo el Primary GM al **crear** la oposición. Normalizar, hidratar, sincronizar o recuperar nunca lo agrega. La ausencia de `damageVariant` deja de ser ambigua: lo que distingue lo viejo de lo nuevo es `rulesVersion`.

| Estado al actualizar | Sin `rulesVersion` (legacy) | Con `rulesVersion: 1` |
| --- | --- | --- |
| Esperando respuesta, sin declaración | Termina con reglas anteriores: consecuencia única y daño normal, aunque se responda con Contraataque | Sin variante todavía: normal |
| Respuesta declarada, sin resolver | Ídem | Variante al conceder el derecho |
| Daño disponible | NORMAL | Lee la variante; si falta, revisión del GM |
| En ejecución, ambiguo o en revisión | Reconciliación actual, sin variante | Reconciliación actual; la variante no se recalcula |
| Completado, cancelado o cerrado | Sin cambios | Sin cambios |

- Una habilidad pasada a `by-use` durante una oposición legacy no altera esa oposición.
- `useResolution` se fija en la oposición al crearla (iniciador) y en la declaración (quien responde). Un cambio posterior del Item no la afecta.
- Versión desconocida (por ejemplo, tras volver atrás y adelante): se bloquea con `RULES_VERSION_UNSUPPORTED`, sin efectos.
- E1 y E2 usan la misma versión porque se publican juntos. Un mundo de prueba con builds intermedios se reinicia; no se actualiza en caliente.

### 7.3 Declaración antes del primer efecto (F-04)

En la base, `applyDefenseRollAuthoritative` acepta una respuesta sin declaración previa: valida, cobra, tira y recién después arma `responseDeclaration` **[C]**. La hoja usa esa ruta. Con `rulesVersion: 1`:

1. Validar sin escribir: Item, permisos, uso, modalidad, dominio, escudo, ambas fórmulas y MP suficiente.
2. Si no hay declaración, el Primary la construye con la misma función que `declareOppositionResponseAuthoritative` y la **persiste**.
3. Recién entonces: checkpoint `response-write-intent` → débito → tirada → consolidación.
4. La consolidación agrega resultados. No reconstruye ni cambia Item, uso, modalidad ni dominio.

- Si falla el paso 1 no se escribe nada y se puede elegir otra respuesta. Si falla la persistencia del paso 2, no hay débito ni tirada.
- Ya declarada, un reintento usa la misma respuesta. La regla vigente de respuesta inmutable no cambia.
- Existe otra ruta que recibe una tirada **ya hecha** (habilidad con `actionType: defense` usada sin oposición detectada) **[C]**. No puede cumplir el orden, así que con `rulesVersion: 1` sólo admite Defensa y Esquiva sin `by-use`. Contraataque o `by-use` por esa vía se rechaza con `RESPONSE_DECLARATION_REQUIRED`, sin asociarse a la oposición.
- Recuperación: usa sólo la declaración persistida y los recibos. Nunca el Item actual ni un dato del cliente.

### 7.4 Respuesta interrumpida: una sola tirada, un solo débito

**Defecto actual [P].** Se cortó una respuesta de Contraataque (costo 5) en tres fronteras, se restauró sólo lo persistido, se ejecutó la recuperación y se respondió con otra identidad, como ocurre tras F5 porque la hoja guarda la identidad del intento sólo en memoria:

| Corte | Recibo tras recuperar | Oposición | Reintento |
| --- | --- | --- | --- |
| Antes del débito | `recovery-required` | Sigue admitiendo respuesta | Aceptado |
| Tras el débito | `recovery-required` | Ídem | **Aceptado: MP 5 → 0, segundo débito** |
| Tras guardar la tirada | `recovery-required` | Ídem | **Aceptado: segundo débito y tirada distinta** |

La recuperación marca el recibo pero no la oposición, y nada relaciona al segundo intento con el primero. R4 daba por hecho que el recibo alcanzaba: era incorrecto.

**Un intento por oposición.** Después de validar y antes de cualquier efecto, el Primary persiste el intento en una escritura que vuelve a comprobar, dentro de la cola, que la oposición espera respuesta y que no hay otro abierto:

```
pendingAction.responseAttempt = {
  attemptId, generation, state: "open" | "authorized" | "closed",
  itemId, selectedCapability, mode, specialContext,
  costTransactionId, paid, durableRoll, useFinalized,
  executorUserId, requestedByUserId, openedAt, previousAttemptId
}
```

- `attemptId` es la identidad de la activación. Todos los campos se escriben siempre: Foundry combina objetos y un campo omitido conservaría el valor de la generación anterior.
- Mientras el intento esté abierto o sea ambiguo, otra identidad se rechaza con `RESPONSE_ATTEMPT_OPEN`, sin cobrar ni tirar, aunque use otra habilidad o capacidad.
- Con un intento abierto o autorizado, el atacante no puede cancelar la oposición. Sólo el Primary GM.
- **También protege a las oposiciones legacy**, que no tienen `responseAttempt`: un recibo `opposition.response-activation` de esa oposición, no terminado y no marcado `no-effects`, equivale a un intento abierto. Es integridad, no una regla de juego: no contradice §7.2.

**Clasificación por evidencia.** Pura, en `scripts/actions/response-attempt.js`. Lee la oposición y los recibos; nunca el Item ni datos del cliente. Describe **lo que consta**, no lo que pasó: que falte un registro no prueba que el escritor anterior no pueda persistirlo o continuar. Por eso ninguna fila se libera sola.

| Estado | Evidencia durable | Decisiones del Primary GM |
| --- | --- | --- |
| `RESOLVED_DURABLE` | Resultado de la oposición guardado, recibo sin terminar | Confirmar |
| `RESOLUTION_AMBIGUOUS` | Tirada consolidada en la oposición, sin resultado | Cancelar |
| `ROLL_DURABLE` | Tirada guardada: en `response-roll`, enviada por el cliente o como evidencia tardía | Continuar con **esa** tirada, o cancelar |
| `ROLL_AMBIGUOUS` | `response-roll-intent` sin tirada, o recibo ausente o ilegible | Autorizar otra tirada, o cancelar |
| `DEBIT_AMBIGUOUS` | Débito ambiguo según la tabla siguiente | Declarar si se cobró, y continuar o cancelar |
| `DEBITED_NOT_ROLLED` | Débito completo, sin `response-roll-intent` | Continuar sin cobrar, o cancelar |
| `NO_EFFECTS` | Intento abierto; no consta débito ni tirada | Continuar, o cancelar |

- La recuperación al iniciar sólo clasifica y deja la oposición en revisión. **Nunca** debita, tira, aplica Dharma/Karma, consume enfriamientos ni reproduce efectos visuales. Ejecutarla dos veces deja el mismo estado. No toca una respuesta que ese mismo cliente todavía ejecuta.
- `NO_EFFECTS` y `DEBITED_NOT_ROLLED` tampoco continúan sin decisión. R5 permitía liberar la primera y retomar la segunda a pedido del jugador: se retira.
- Varias respuestas abiertas (posibles antes de esta corrección) o un débito registrado en otro combate: sólo cancelar, previa confirmación de cada débito ambiguo.
- La frontera entre evaluar el dado y guardar el resultado no se puede eliminar, sólo detectar: por eso la intención se persiste antes.

**Evidencia del débito.** El recibo se valida **antes** de leer sus checkpoints: que sea un objeto, su identidad (`transactionId`, comando, Actor), su versión, la forma de cada checkpoint y su coherencia con el estado, el resultado y el recibo de la respuesta.

| Qué se encuentra | Lectura |
| --- | --- |
| Recibo inexistente, y el recibo de la respuesta consta legible y **sin** `response-write-intent` ni pasos posteriores | No cobrado: el débito no llegó a empezar |
| Recibo inexistente con `response-write-intent` persistido, conste o no `response-cost` | Ambiguo |
| Recibo legible, con su objeto de checkpoints, sin `resource-write-intent`; o recién creado, todavía en `processing` o `prepared` | No cobrado |
| Intención y aplicado válidos y coherentes; o recibo compactado con resultado válido | Cobrado |
| Intención sin aplicado | Ambiguo |
| Ilegible: recibo o checkpoints nulos, ausentes después de `applying` o con otra forma; checkpoint inválido o sin importe; identidad o versión ajenas | Ambiguo |
| Contradictorio: aplicado sin intención, importes distintos, "sin efectos" con débito, o la respuesta siguió como si hubiera cobrado | Ambiguo |

Ambiguo exige una decisión guardada del Primary GM. Nunca se convierte solo en "no cobrado". `response-write-intent` se persiste antes del débito: es la prueba de que pudo empezar. Un corte entre esa intención y la escritura del MP también queda ambiguo, porque no se distingue de un débito cuya evidencia se perdió **[P]**.

**Varios débitos ambiguos.** Mientras haya más de uno, la única acción es confirmar **cada débito por separado** (`adjudicate`): cobrado o no cobrado.

- Cada confirmación cambia un solo recibo y se guarda en `responseAdjudications` con quién, cuándo y copia íntegra del recibo original. Los demás débitos siguen bloqueados hasta la suya.
- Repetirla no escribe. Una contraria se rechaza con `RESPONSE_DECISION_CONFLICT`. Evidencia nueva sobre un débito confirmado lo devuelve a revisión.
- Con uno o ninguno pendiente se habilita cancelar. La salida existe siempre, sin débitos, reembolsos, tiradas ni efectos.
- La constancia de que el ejecutor se detuvo se exige para **todas** las respuestas abiertas, no sólo para la primera.

**Ausencia válida de evidencia y escritura en curso.** No se distinguen leyendo el estado. Se distinguen por lo que consta del ejecutor:

| Qué consta | ¿El GM puede decidir? |
| --- | --- |
| La respuesta sigue en ejecución en este cliente | No: `RESPONSE_ATTEMPT_RUNNING` |
| El ejecutor dejó en su recibo la marca de que se detuvo | Sí |
| El ejecutor era este mismo usuario y ya no la tiene en curso | Sí |
| Otro GM, activo **o desconectado**, sin marca | Sólo si confirma que se detuvo (`previousAuthorityStopped`). La confirmación queda guardada |
| Oposición legacy, ejecutor desconocido | Ídem |

Un GM desconectado puede reconectar y terminar una escritura: la desconexión no alcanza. Un mismo usuario con dos sesiones abiertas no se distingue de una recarga; es riesgo residual. La confirmación del GM es un mecanismo operativo, **no una garantía**: sin exclusión en el servidor, una confirmación equivocada puede dejar pasar una escritura tardía.

**Decisión.** Sólo el Primary GM vigente. Una única escritura cambia a la vez el diario `responseDecisions` (quién, cuándo, motivo y evidencia), el recibo del intento, el recibo de MP, el intento y la oposición.

| Decisión | Efecto |
| --- | --- |
| Continuar | Cierra el intento y autoriza `generation + 1`. Con tirada guardada, se resuelve con ella. Sin tirada, el jugador responde de nuevo con la **misma** habilidad, capacidad y modalidad; otra se rechaza con `RESPONSE_ATTEMPT_MISMATCH` |
| Autorizar otra tirada | Ídem, sólo para `ROLL_AMBIGUOUS` |
| Cancelar | Cierra la oposición. Sin derecho de daño y sin reembolso automático |

- Un débito confirmado se hereda y **no** se cobra de nuevo, tampoco si el MP restante no alcanzaría.
- Con `ROLL_DURABLE`, si la tirada llegó a `response-roll`, el consumo posterior (enfriamiento, turno) no se repite. Si el corte cayó justo antes de ese consumo, puede no haber quedado registrado.
- Los Dharma/Karma con recibo completo se conservan. Si queda un ajuste de recurso del defensor sin confirmar, no se autoriza una acción que tire: `RESPONSE_RESOURCE_UNRESOLVED`; cancelar sigue disponible.
- El GM no reconstruye un resultado a partir del chat ni lo ingresa a mano.

**Cierre concurrente.** Vale la primera decisión persistida de cada generación. Repetirla devuelve la misma, sin escribir. Una distinta se rechaza con `RESPONSE_DECISION_CONFLICT`. Una decisión y una respuesta simultáneas se ordenan en la cola del combate, donde ambas releen el estado.

**Relevo y escritores tardíos.** Cada escritura de la respuesta y de su débito, y el momento previo a tirar, exigen dos cosas: la autoridad con la que la operación empezó y que el intento persistido siga siendo el suyo y esté abierto. Un Primary anterior que sigue ejecutando:

| Momento en que quedó | Resultado |
| --- | --- |
| Antes del débito | No cobra ni tira |
| Después del débito, antes de tirar | No tira |
| Con la tirada en curso | La tirada queda en su propio recibo como evidencia (`lateEvidence`), sin resolver la oposición |

Una tirada ya en curso termina también sus efectos propios: el ajuste de Dharma/Karma y su mensaje de chat no vuelven a validar el intento **[C]**. Ocurren una sola vez y no se repiten, porque la tirada tardía se conserva.

- Evidencia que aparece **después** de la decisión y antes de usar la autorización: la oposición vuelve a revisión con esa evidencia. Una tirada tardía pasa a `ROLL_DURABLE`; un débito tardío pide declarar el MP.
- Un escritor que repone un intento de una generación ya decidida no lo revive: se trata como revisión nueva, con la generación siguiente.
- **Límite:** Foundry no ofrece escritura condicional en el servidor. Una escritura ya enviada antes del relevo no se puede impedir. Si llega después de que la nueva generación también se ejecutó, queda como evidencia pero no se revierte nada. Por eso la decisión exige constancia de que el ejecutor se detuvo.

**Rutas equivalentes.** Esto es lo comprobado, no una garantía de que no existan otras rutas:

| Ruta | Comportamiento ante un corte | Evidencia |
| --- | --- | --- |
| Activación del iniciador | Turno bloqueado para revisión; otra identidad se rechaza | `opposed-damage-flow` (P0 de activación), `runtime-foundation` |
| Daño | Una operación huérfana queda en revisión y no se repite | `damage-*`, `pending-*` |
| Consumo de MP y recursos | Un recibo abierto bloquea otro del mismo Actor | `recovery-authority-*`, `phase6-*` |
| Recuperación | Sólo clasifica o completa recibos ya aplicados | `runtime-foundation`, `recovery-authority-*` |

E1 conserva esas regresiones y agrega los cortes de M2 y M7 con variante de contraataque. La ausencia de otras rutas repetibles se certifica con esas pruebas y el laboratorio; este contrato no la declara. La ejecución de daño no valida hoy la autoridad en sus escrituras **[C]**: E1 la agrega según §7.6.

### 7.5 Fórmula cambiada antes de `rolling` (F-R4-02)

La **variante** se fija al conceder y no cambia nunca. La **fórmula** de esa variante es provisional hasta `rolling`. No hay contradicción entre FI-9 y FI-3: la primera define qué se muestra mientras el derecho está disponible; la segunda, qué se ejecuta.

| Momento | Derecho persistido | Tarjeta | Operación y recibo |
| --- | --- | --- | --- |
| Al conceder | `damageVariant`, `formula`, `damageFormula`, `flatValue`, `damageSourceAttribute`, `inherited` de esa variante | Esa fórmula | No existen |
| Item cambiado, derecho disponible | Sin cambios | Sin cambios: cambiar un Item no escribe en la oposición | No existen |
| Lanzar: validación | Sin cambios. Se resuelve en memoria la fórmula actual de la **misma** variante | Sin cambios | No existen |
| Validación fallida | Sin cambios; derecho disponible | Aviso del error | Sin débito, tirada ni recibo |
| Paso a `rolling` | Una sola escritura guarda `status`, los cinco campos releídos y `grantedFormula` (la mostrada al conceder) | Se actualiza desde lo persistido | La operación usa **sólo** lo persistido |
| Desde `rolling` | Inmutable | La misma | `metadata` de `damage.apply` lleva `damageVariant`, `formula` e `inherited` de ese registro |

- Orden: persistir `rolling` con la fórmula → actualizar la tarjeta → debitar → tirar. Si falla la tarjeta, la operación sigue y la recuperación la rehace desde el derecho.
- Un fallo sin efectos que devuelve el derecho a disponible conserva `damageVariant` y la última fórmula persistida. El siguiente intento repite la validación.
- `inherited` se recalcula con la fórmula. Pasar de heredada a explícita, o al revés, no cambia la variante.
- Reenvío, F5 y relevo leen el registro; nunca vuelven a resolver después de `rolling`.

### 7.6 Autoridad y evidencia en la ejecución de daño (Q-40)

R6 pedía a E1 tres puntos de control: `rolling`, débito y tirada. Son necesarios e insuficientes. Hoy, después de tirar, un Primary relevado sigue escribiendo Dharma/Karma, armadura, HP, efectos, recibos y turno **[C]**.

**Regla.** Inmediatamente antes de cada escritura de la tabla, sin `await` intermedio, se comprueban dos cosas:

1. La autoridad con la que empezó la operación (`AuthorityScope`, por `authoritativeWrite`).
2. Que el derecho persistido siga en `rolling`, con el mismo `transactionId` y el mismo `executorUserId`. Para D-01 debe seguir disponible; para D-13, en `rolled` con ese mismo `transactionId`.

El scope se crea una vez al entrar y viaja hasta la última escritura. No se crea otro a mitad de camino: legitimaría a un Primary que perdió la autoridad y la recuperó. En las escrituras del runtime y de recibos, la comprobación corre dentro de la cola.

| # | Escritura | Código en `17d0f18` | Evidencia previa → posterior |
| --- | --- | --- | --- |
| D-01 | Paso a `rolling` con la fórmula | `action-damage-engine.js` L1333 | — → derecho en `rolling` |
| D-02 | Débito de MP | L1336 | `resource-write-intent` → `resource-applied` |
| D-03 | Primera evaluación de dados | L1341, L457 | `execution.rollIntentAt` (nueva) → D-05 |
| D-04 | Cada dado extra de una cadena | L481 | La misma de D-03 |
| D-05 | Guardar la tirada completa | No existe | — → `execution.roll` (nueva): total, extras, pifia, localización |
| D-06 | Dharma/Karma y mensaje de carta | L492; `mtrol-dharma-karma.js` | Recibo `…:destiny` |
| D-07 | Desgaste o destrucción de armadura | L556; `damage-authorized.js`, `aplicarDanioCanonicoAutorizado` | `armor-write-intent` (nueva) → `armor-applied` |
| D-08 | HP | Ídem | `hp-write-intent` (nueva) → `hp-applied` |
| D-09 | Recibo `damage.apply`: apertura, checkpoints y cierre | Ídem | Transiciones del recibo |
| D-10 | Cada recurso de un efecto derivado (Virtus, Maldición) | `applyAfterDamageEffects` | Recibo propio `…:effect:…` |
| D-11 | Efectos derivados en el recibo | `amendCompletedResult` | — → `afterDamageEffects` |
| D-12 | Derecho en `rolled` con su resultado | L1376 | Recibo completo → derecho en `rolled` |
| D-13 | Cierre de turno: marca, avance y confirmación | L1382; `turn-advance-service.js` | `turnAdvance` con `completionId` estable |
| D-14 | Ramas de error: reembolso, revisión o devolución del derecho | `catch` de `runResolvedDamageOperation` | Recibo `…:refund`; estado del derecho |
| D-15 | Mensajes de pifia y de resultado | L502, L581 | Presentación: se rehace desde lo persistido |
| D-16 | Estado de muerte, por el hook de la escritura de HP | `death-engine.js`, `syncDeathState` | Efecto indirecto: se deriva del HP persistido |

- `execution` es un campo aditivo del derecho; todos sus subcampos se escriben siempre. No cambia dados, orden, pausas, críticos, pifias ni importes: sólo registra.
- `execution.version` se guarda en D-01, en la misma escritura que `rolling`, y se copia en `metadata` al abrir `damage.apply`.
- D-07 destruye en varias escrituras (desequipar, borrar y avisar). La comprobación va antes de **cada una**, bajo la misma intención.
- El cierre de turno ya acepta un scope (`advanceTurnOnce`); el cierre por daño debe pasárselo.
- **D-16 no lleva el scope del daño.** Lo ejecuta el cliente que escribió el HP y es una sincronización independiente y convergente: el estado es función del HP persistido, no del importe ni de la operación. Justo antes de escribir relee el HP y sólo activa si es 0 o menos, o desactiva si es mayor; si el estado ya coincide, no escribe. Hoy decide con el valor capturado al empezar y no lo relee **[C]**: E1 agrega esa lectura y la registra como excepción documentada en `authority-write-boundaries.md`. Si el corte cae entre el HP y el estado, el Primary vigente lo recalcula una vez al reconciliar esa operación, sin efectos visuales. Nunca escribe HP.
- La recuperación usa las mismas comprobaciones con el scope de su propio pase.

**Pérdida de autoridad.** El Primary relevado no escribe nada más. No reembolsa, no devuelve el derecho a disponible, no lo marca en revisión y no cierra el turno: esas ramas de error son decisiones del Primary vigente. Única excepción, la ya documentada: marcar su propio recibo como interrumpido, sin degradar uno completo. Una tirada que ya estaba en curso puede quedar además como evidencia tardía, igual que en §7.4.

**Reconciliación.** El Primary nuevo lee evidencia; **nunca repite un efecto**.

| Consta | Resultado |
| --- | --- |
| `damage.apply` completo, con los checkpoints aplicables y `afterDamageEffects` | Se completa el **derecho** desde el recibo, una vez. El turno se evalúa aparte |
| Pifia registrada en `execution.roll`, con Dharma/Karma completo o sin ajuste que aplicar | Se completa como pifia, sin daño |
| `rolling`, sin débito ni intención de tirar | Revisión. No se libera solo |
| Débito hecho, sin intención de tirar | Revisión, con el débito visible |
| Intención de tirar, sin tirada | Revisión. No se tira de nuevo |
| Tirada guardada, sin aplicar o aplicada en parte | Revisión, con el total y los pasos que constan |
| Intención de armadura, HP o recurso, sin confirmación | Revisión de ese paso. Los demás no se tocan |
| Daño completo, sin efectos derivados confirmados | Revisión. No se vuelven a sumar recursos |

**Turno.** Derecho y turno son dos cierres separados: completar el primero no autoriza el segundo. D-01 guarda en `execution.turn`, junto con la versión, la firma del turno que corresponde cerrar (combate, ronda, turno, combatiente) y el `completionId`. Se aplica la primera fila que corresponda:

| Orden | Consta | Turno |
| --- | --- | --- |
| 1 | Marca `advancing` de esa firma, ilegible, o contradictoria con `execution.turn`; o falta `execution.turn` | Avance incierto: revisión manual. **Nunca** se despacha otra vez, aunque el daño esté completo |
| 2 | Marca `complete` de esa firma | Cerrado; no se avanza |
| 3 | El combate ya no está en esa firma | No se avanza |
| 4 | Sin marca, combate en esa firma y derecho completado | Se avanza una vez, con marca previa |

- La revisión del turno no reabre el derecho ni repite daño. El GM la cierra confirmando si el turno avanzó; esa decisión se guarda.
- La marca sólo se libera si consta que `nextTurn` **no se envió**, es decir, si la autoridad falló antes. Hoy `advanceTurnOnce` también la libera cuando `nextTurn` se envió y falló la respuesta, y sin scope la libera ante cualquier error **[C]**: E1 lo corrige para el cierre por daño.

**Pasos aplicables.** Se deciden desde `prepared`, ya persistido antes de cualquier efecto. No se deducen de los checkpoints que haya.

| Paso | Aplica si | Si aplica | Si no aplica |
| --- | --- | --- | --- |
| Armadura | `armorItemId` y `durabilityBefore > 0` | Exige `armor-applied` | No se exige; si aparece, es contradictorio |
| HP | `hpDamage > 0` | Exige `hp-applied` | Ídem. Cubre daño cero y absorción total |

- Destrucción interrumpida: intención de armadura sin `armor-applied`. Revisión, aunque el objeto ya no exista.
- Armadura que desapareció entre preparar y aplicar: `armor-applied` se guarda con `skipped: "missing"`, sin tocar nada.
- `prepared` ausente o ilegible después de la fase `prepared`: revisión.

**Nuevas y legacy.** La falta de evidencia no convierte una operación en legacy. La primera vez que un Primary con esta versión recupera un combate, y siempre antes de su primer D-01, guarda en el runtime `damageExecution: { version, legacyTransactionIds }` con las operaciones de daño abiertas en ese momento. Se escribe una sola vez.

| Operación | Reconciliación |
| --- | --- |
| Su identidad está en `legacyTransactionIds` y no tiene ningún dato de `execution` | La actual, sin repetir efectos |
| Cualquier otra | La de esta sección. Si falta `execution.version` o un checkpoint aplicable, está dañada: revisión |
| Falta el registro `damageExecution` y alguna operación ya tiene `execution` | Registro dañado: no se vuelve a crear y ninguna se trata como legacy |

- La salida de una revisión es el cierre actual del Primary GM (`close-pending`, con decisión sobre el MP). E1 no agrega reembolsos ni reaplicaciones.
- **Que HP o armadura tengan el valor esperado no prueba que esta operación los escribió**: otro efecto pudo dejar el mismo número. Hoy `reconcile` de `damage.apply` se conforma con eso **[C]**. En operaciones nuevas exige los checkpoints aplicables; una intención sin confirmación va a revisión aunque el valor coincida.
- El recibo de MP del daño se valida con la misma función que §7.4. Hoy `classifyMpEvidence` acepta uno completo sin mirar su contenido y toma una entrada nula como ausente **[C]**. En el daño, la intención es `additionalCostTransactionId`, persistido con `rolling` antes de debitar: con ese dato y sin recibo, el débito es ambiguo y lo decide el Primary GM. Sólo su ausencia, sin pasos posteriores, prueba que no hubo débito.
- **Límite:** una escritura ya enviada al servidor antes del relevo no se puede impedir (§7.4). La intención previa permite detectarla.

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

### 8.1 Uso y modalidad son dimensiones distintas

El **uso** (`selectedCapability`) dice para qué se ejecuta la habilidad. La **modalidad** (`declaredMode`) dice con qué configuración. Se declaran y persisten juntas.

| Con `by-use` | Uso | Modalidad |
| --- | --- | --- |
| Consecuencia | La fija el uso | Sólo la cambia en Ataque, con su `resolutionResult` |
| Fórmulas y atributo de origen | — | Las suyas (§7) |
| Elegibilidad | Debe estar entre las capacidades de la habilidad | Si define capacidades propias, también debe estar en ellas |

- Contraataque exige una fórmula normal no vacía en el ámbito elegido (Item o modalidad). Si falta, se rechaza al declarar, sin cobrar.
- **Turno propio:** sólo Ataque y Movimiento. **Reacción:** sólo Defensa, Esquiva y Contraataque, y sólo con una oposición pendiente dirigida al personaje. Una habilidad Ofensiva + Esquiva puede atacar en su turno; intentar esquivar sin oposición se rechaza sin cobrar.
- **Item o modalidad eliminados** antes de lanzar un daño concedido: la operación falla antes de cualquier efecto, el derecho se conserva y el GM puede cerrarlo. No se usa otra fórmula.

## 9. ATTRIBUTE_CONTRACT (DEC-FORGE-03)

- Nueva raíz `@atributosTirada.<atributo>`, válida en ambas fórmulas y expandida por `mtrolPrepararRollData` a `(1d10 + <valor>)`, igual que hoy hace `@competencias`. `@atributos.x` conserva su valor plano.
- La Forja permite 0, 1 o 2 atributos distintos por fórmula. El límite es de la Forja: las fórmulas legacy con más atributos siguen siendo válidas.
- Hasta que E3 esté integrado, la autoridad rechaza `@atributosTirada` por referencia desconocida **[P]**, también si se escribe a mano. No hace falta una regla adicional.
- El d10 entra al Roll como dado real, así que cumple las reglas vigentes: 1 es crítico y abre cadena (con sus 2.000 ms), 2 es pifia y anula **toda** la tirada, y ambos suman Dharma o Karma.
- Modificadores contextuales y orbes se suman igual que hoy.
- Dharma: la selección de dados recorre sólo términos de primer nivel **[C]**, por lo que un dado entre paréntesis no sería elegible, como los de `@competencias`. Propuesta: mantener ese criterio en esta iteración.

**DEC-FORGE-14 = opción A (aprobada).** El dado de atributo usa la regla general por dado: genera críticos, encadenamientos y pifias, y Dirección acepta el aumento. No se crea ninguna excepción en el motor de dados.

**Impacto en el balance.** Más dados significan más pifias. Probabilidad de pifia por tirada, incluida la cadena crítica (cálculo exacto con la regla de `mtrolReglaDado`):

| Fórmula | Pifia |
| --- | --- |
| 1d20 | 5,3 % |
| 1d20 + 1 atributo | 15,8 % |
| 1d20 + 2 atributos | 25,1 % |
| 1d20 + competencia nivel 3 (1d8) | 18,8 % |
| 1d20 + competencia nivel 3 + 2 atributos | 35,8 % |

Se aplica por separado a la confrontación y al daño.

### 9.1 Qué expresiones admiten ajuste por componente (F-02)

**Hay dos semánticas y no se mezclan.** La decide la referencia, no el personaje ni la habilidad.

| Referencia | Multiplicador | Redondeo |
| --- | --- | --- |
| `@atributos.x` (legacy) | El actual: multiplica el valor dentro de los datos de la fórmula, con cualquier expresión | Ninguno, como hoy |
| `@atributosTirada.x` (nueva) | Ajuste por componente (§10) | Piso |

E1 a E4 **no modifican** `applyAttributeDamageMultiplier`. `2 * @atributos.fuerza` con Fuerza 5 y ×1,5 sigue dando 15.

`@atributosTirada.x` sólo es válida como sumando positivo de primer nivel, con coeficiente 1:

| Fórmula | Resultado |
| --- | --- |
| `1d8 + @atributosTirada.fuerza` | Válida |
| `@atributosTirada.fuerza + @atributosTirada.aura` | Válida: dos componentes |
| `@atributos.fuerza + @atributosTirada.fuerza` | Válida: cada término con su regla |
| `2 * @atributosTirada.fuerza`, `@atributosTirada.fuerza / 2` | Rechazada |
| `1d8 - @atributosTirada.fuerza`, `-@atributosTirada.fuerza` | Rechazada |
| `floor(@atributosTirada.fuerza)`, `(1d8 + @atributosTirada.fuerza)` | Rechazada |
| `@atributosTirada.fuerza + @atributosTirada.fuerza` | Rechazada: el mismo atributo dos veces |

- El rechazo ocurre al guardar y en la autoridad, antes de cobrar. El análisis trabaja sobre los términos de la fórmula, no con una búsqueda de texto.
- La expansión escribe el bonificador como **número**, no como `@atributos.x`. Así el multiplicador legacy no lo alcanza y no hay doble multiplicación. La detección legacy actual tampoco confunde `@atributosTirada.fuerza` con `@atributos.fuerza` **[P]**.
- El modificador contextual y los orbes se agregan después y no forman parte de ningún componente.

## 10. PASSIVE_AWAKENING_CONTRACT (DEC-FORGE-04)

**Multiplicador por componente**

```
C = dado resuelto del atributo (natural, o valor de cadena si fue crítico) + bonificador
ajuste = floor(multiplicador × C) − C
total = base + extras + Σ ajustes → orbes → localización → armadura → mitigación → HP
```

- No multiplica d20, competencias, armas, modificadores ni el otro atributo.
- Se calcula **después** de evaluar: las reglas y la cadena de CORE-01 no cambian. `mtrolEvaluarDadosMtrol` sólo agrega al resultado una traza por dado (aditiva).
- La asociación entre dado, extras y atributo se define en §10.2. Si no es inequívoca, no hay multiplicador.
- Pifia: el total es 0 y no hay ajuste.
- Varios multiplicadores sobre un mismo atributo: se multiplican entre sí y se redondea una sola vez.
- Sigue siendo exclusivo del daño y respeta `requiresCombat`.
- El piso se aplica sólo a los componentes `@atributosTirada`. `@atributos.x` no cambia (§9.1).
- Frenesí (×2 con HP ≤ 25 %) no es un multiplicador de atributo y no se toca.

**Despertar**

- `awakeningPassiveSourceProvider` se suma a `resolveActivePassives`, que ya elimina duplicados.
- `selectAwakeningAuthoritative`: GM, mediante `runActorResourceTransaction` y un comando nuevo del registro de progresión. Usa `validateAwakeningSelection`, consume un cupo, escribe `activationVersion: 1` y es idempotente. El guard de escritura directa sigue vigente.
- Sin requisito de raza. Se mantienen nivel de desbloqueo, no duplicar la pasiva propia y tener cupo.
- Cupos: ver §10.1.
- Las pasivas sin automatización (Trascendental, posesión) se muestran como "a cargo del GM", no como funcionales.
- `sourceCategory` sigue siendo `racialPassive` para que Bendición conserve su alcance.

### 10.1 Cupos de Despertar (DEC-FORGE-15, aprobada)

Regla: una pasiva racial y un Despertar por personaje. Subyugador (Oscuro) y Celestial (Iluminado) conservan un segundo Despertar **por su raza**. La excepción no se acumula ni se transfiere eligiendo esas pasivas como Despertar.

El código actual no la cumple. Comprobado con una sonda **[P]**:

| ID | Hoy | Corrección |
| --- | --- | --- |
| FG-H9 | Un personaje de otra raza puede elegir Celestial o Subyugador como Despertar (`eligible: true`) | Rechazar con `PASSIVE_EXCEPTION_NOT_TRANSFERABLE`. Ambas pasan a `awakeningEligible: false` |
| FG-H10 | El cupo racial persistido no se retira al cambiar de raza. Oscuro → Iluminado queda con 3 cupos sobre una capacidad de 2, y **valida un tercer Despertar** | El cálculo único de abajo: un cupo racial sólo cuenta si su pasiva es la de la raza actual, y el total nunca supera la capacidad |
| FG-H11 | La capacidad se calcula con todas las pasivas activas **[C]**. Al agregar el proveedor de Despertar, una pasiva elegida podría sumar cupos | La política de capacidad usa sólo el proveedor racial, nunca el de Despertar |

**Cálculo único**, en `awakening-service.js`, para validar, mostrar y activar:

```
cupos válidos = min(1, cupos otorgados por el GM) + min(1, cupo racial cuya pasiva es la de la raza actual)
capacidad     = 1, o 2 si la raza actual es Oscuro o Iluminado
cupos útiles  = min(cupos válidos, capacidad)
candidatas    = selecciones con activationVersion, pasiva elegible, nivel suficiente,
                sin repetir otra ni la pasiva racial actual
activas       = las primeras "cupos útiles" candidatas, por selectedAt y luego por grantId
```

| Situación | Resultado |
| --- | --- |
| Elegir un Despertar nuevo | Permitido sólo si candidatas < cupos útiles |
| Oscuro ↔ Iluminado | Hasta dos activos. Nunca tres |
| Oscuro o Iluminado → otra raza | Uno si el GM otorgó el cupo general; si sólo tenía el racial, ninguno |
| La raza nueva ya tiene la pasiva elegida | Esa selección queda inactiva; el efecto no se duplica |
| Baja el nivel por debajo del desbloqueo | Inactiva hasta recuperarlo |
| Vuelve la condición perdida | Se reactiva sin escribir ni volver a elegir |

- Las selecciones que no entran **no se borran**. La ficha las muestra inactivas, con el motivo, y se avisa al GM.
- Una selección nueva usa un cupo válido que ninguna candidata tenga asignado.
- Otorgar un cupo del GM cuenta sólo los cupos válidos, así que uno racial vencido no lo bloquea.
- **Idempotencia y capacidad son controles separados.** El recibo evita repetir la misma operación; el cálculo de arriba limita el total aunque las operaciones sean distintas. Dos elecciones simultáneas se serializan por personaje y la segunda se valida de nuevo.

**Selecciones guardadas antes de E4 (F-05).** Hoy no producen efectos y ningún código del sistema las escribe **[C]**. Sin `activationVersion` siguen sin efecto: actualizar no cambia a ningún personaje. La ficha las muestra como "pendiente de confirmar". El GM las confirma con el mismo comando, que vuelve a validar todo, o las descarta de forma explícita. No ocupan un cupo mientras tanto.

### 10.2 Identidad de componente y cadenas críticas (F-07)

Cada `@atributosTirada` se expande con una etiqueta reservada y única: `(1d10[mtrol:attr:fuerza] + 5)`. El validador rechaza fórmulas que ya contengan `[mtrol:`.

`mtrolEvaluarDadosMtrol` agrega a su resultado una traza por dado inicial. No cambia el orden, la cantidad de tiradas ni los tiempos:

| Campo | Contenido |
| --- | --- |
| `componentId` | `attr:<atributo>`, o `null` para dados comunes |
| `dieIndex`, `resultIndex` | Posición del resultado inicial en la tirada |
| `initial` | Valor natural |
| `extraIndexes[]` | Posición en `extraRolls` de cada extra de **ese** dado |
| `chainValue` | Valor terminal × multiplicador de cadena; `null` si no fue crítico |

El motor resuelve la cadena completa de un resultado antes de pasar al siguiente **[C]**. Por eso cada extra se asigna en el momento de tirarlo, no por orden ni por cantidad de caras.

```
C = (chainValue si hubo crítico; si no, initial) + bonificador
```

El 1 inicial de un crítico no se suma, porque el motor ya lo descuenta del total base.

**Comprobación de identidad.** Antes de evaluar se verifica que cada etiqueta aparezca en exactamente un dado, con `1d10`. Después, que tenga exactamente un resultado activo. Si algo falla:
- el componente se marca ambiguo y **no recibe multiplicador**;
- la tirada y el daño continúan con su valor sin multiplicar;
- se registra un diagnóstico y se avisa al GM;
- no hay asignación alternativa por orden de términos.

E4b no se integra hasta comprobar en Foundry 14 que la etiqueta sobrevive dentro del paréntesis **[H]**. Si no sobrevive, E4b vuelve a contrato.

**Recuperación**

- Maldición y Virtus conservan porcentaje, base (HP realmente perdido), piso, tope e idempotencia, y funcionan también como Despertar.
- Virtus compara con el atributo de origen **de la variante usada** (`counterDamageSourceAttribute`), capturado al pasar a `rolling` junto con la fórmula (FI-3).
- Con dos atributos, la recuperación se calcula sobre todo el HP perdido si el origen declarado coincide. No se prorratea.

## 11. HUD_DEPENDENCIES

- `prepareActionEvaluation` y `describeAction` están en el PR #22, no en `develop`. La Forja se monta después de integrar #22.
- `prepareActionEvaluation` es la única preparación compartida. `describeAction`, la Forja y el HUD son proyecciones: no tiran, no escriben y no consumen. Lo que depende de la tirada se muestra como condicional, sin inventar un total.
- La invalidación (`revisionKey`) incluye ambas fórmulas, uso, modalidad, pasivas activas y atributos de origen. La ejecución siempre vuelve a preparar.
- Cambio aditivo: `damage.variants = { normal, counterattack }` con `formula`, `resolved` e `inherited`, más `uses[]`. `ACTION_EVALUATION_VERSION` pasa a 2; los campos actuales no cambian.
- Hoja, Forja y HUD muestran esa proyección. Ninguno interpreta fórmulas por su cuenta.
- El selector de uso al responder se comparte entre hoja y HUD.
- No bloquea la Fase 3 ni la Fase 4 de Astrolabio, pero no debe editar en paralelo `personaje-sheet.js`.

## 12. FILES_TO_MODIFY

| Paquete | Archivos | Dueño |
| --- | --- | --- |
| E1 Contraataque | `models/competencia-model.js`, `scripts/actions/{combat-ability-policy,action-definition-resolver,competence-mode-service,action-engine,action-damage-engine}.js`, `scripts/combat/damage-authorized.js` (metadata) | A5 |
| E2a Usos, motor | `opposition-policy.js`, `action-definition-resolver.js`, `action-engine.js`, `scripts/combat/turn-state.js` | A5 |
| E2b Usos, selector | `personaje-sheet.js` | A2 |
| E3 Atributos | `formula-parser.js`, `combat-ability-policy.js`, `dice-engine.js` (traza aditiva) | A1 + A5 |
| E4 Pasivas | `effect-handlers.js`, `effect-types.js`, `passive-assignment-resolver.js`, `awakening-service.js`, `progression-commands.js`, `models/personaje-model.js` (`activationVersion`), `action-damage-engine.js` | A5 + A1 |
| V1 Forja visual | `competencia-sheet.js`, `competencia-sheet.html`, `styles/sheets/competencia.css` (o hoja nueva con el mismo alcance), fuentes locales, SVG nuevos, proyección pura de vista previa | A2 |
| V1b Guardado | Servicio nuevo `competence-forge-save-service.js` y su comando en el registro | A5 |
| V2 HUD | `action-evaluation.js`, `action-description.js`, `action-hud-actions.js` | MASTER |

No se modifican `resolution-engine.js`, `transaction-coordinator.js`, recibos MP ni la autoridad.

**Separación visual / motor.** La maqueta muestra dos controles que dependen del motor: Daño en contraataque (E1) y Usos permitidos combinables (E2). Como no se admiten controles sin funcionalidad, V1 se **integra** después de E1 y E2. Maquetado, estilos, SVG y vista previa pueden desarrollarse antes, en su rama. E3 y E4 no tienen controles en la maqueta y no bloquean V1.

## 13. RISK_MATRIX

| Riesgo | Nivel | Mitigación |
| --- | --- | --- |
| Repetir débito o tirada tras un reinicio (FG-H12, ya presente) | Crítico | §7.4, M7 |
| Perder la variante en reintento, F5 o cambio de Primary (E1) | Crítico | FI-1..FI-5 y pruebas de recovery |
| Regresión de CORE-01 al tocar el motor de dados (E3/E4) | Alto | Sólo traza aditiva; suites `critical-chain-*` sin cambios |
| Regresión de habilidades existentes (E2) | Alto | `legacy` por defecto y prueba diferencial antes/después |
| Aumento de pifias (E3) | Aceptado | DEC-FORGE-14, opción A |
| Doble multiplicación o piso incorrecto (E4) | Medio | Función pura con tabla de casos |
| Activar Despertares guardados por fuera del sistema (E4) | Medio | Censo previo; no hay código que escriba selecciones |
| Conflicto con #22, #29 y Fase 3 en `personaje-sheet.js` | Medio | Montar después de #22; un dueño por vez |
| Reabrir certificaciones de la v1.4.5 | Alto | Ver §16 y §22 |
| Selector de uso en `personaje-sheet.js` a la vez que la Fase 3 | Alto | E2b empieza después de integrar la Fase 3 |

## 14. PARALLELIZATION

- Independientes: desarrollo de V1 en rama propia (integra después de E1 y E2); censo; función pura de multiplicador.
- En serie: E1 → E2 (comparten `action-engine.js` y `action-definition-resolver.js`). E3 → E4 (la traza por dado).
- E1 y E3 pueden ir a la vez si E3 espera a E1 en `combat-ability-policy.js`.
- V2 después de #22 y de E1/E2.

| Requiere QA preventiva | No la requiere (QA normal por SHA) |
| --- | --- |
| E1, E2, E3, E4, V1b (guardado autoritativo) | V1 visual, censo, V2 |

## 15. QA_ACCEPTANCE_CRITERIA

RED antes de cada GREEN.

- AC-01 a AC-06: una prueba por cada fila de la tabla de §7, para ambos ganadores.
- AC-07: variante enviada por el cliente ignorada; variante persistida desconocida, o ausente en un derecho concedido con `rulesVersion: 1`, bloqueada para revisión.
- AC-08: la variante sobrevive a F5, reenvío, reintento tras fallo, cambio de Primary y reconciliación. Una sola aplicación de daño.
- AC-09: fórmula corregida entre fallo y reintento: usa la corregida **de la misma variante**.
- AC-10: contraataque de dominio incompatible sigue rechazado y no cambia la variante.
- AC-11: diferencial: habilidades sin campos nuevos, oposiciones legacy en curso y selecciones de Despertar guardadas dan el mismo resultado que en `17d0f18`, sin excepciones.
- AC-12: Ofensiva + Esquiva `by-use` que gana esquivando concede un cuadro y ningún daño. FG-H2, FG-H3 y FG-H4 cubiertos.
- AC-13: `@atributosTirada` expande a dado real; crítico, pifia, Dharma/Karma y 2.000 ms conformes. Tercer atributo bloqueado sólo en la Forja.
- AC-14: tabla completa de M5. Ejemplo: Fuerza 5, d10 = 4, ×1,5 → floor(13,5) = 13.
- AC-15: Despertar de otra raza activo; duplicado, sin cupo, sin nivel o no GM rechazado; repetición idempotente.
- AC-29: Oscuro e Iluminado admiten dos Despertares; el resto, uno.
- AC-30: Celestial y Subyugador rechazados como Despertar en todas las razas, sin escribir ni consumir cupo.
- AC-31: Oscuro → Iluminado → Oscuro nunca supera dos; Oscuro → otra raza vuelve a uno. Datos guardados intactos.
- AC-32: agregar un Despertar no cambia la capacidad.
- AC-33: desde `rolling`, tarjeta, operación y recibo muestran la misma fórmula y la variante concedida. Antes, la tarjeta muestra la fórmula vigente al conceder; si el Item cambió, el paso a `rolling` las iguala en una sola escritura (§7.5, M2-F1 a F1c).
- AC-16: Virtus y Maldición recuperan una sola vez ante reintento, también con la variante de contraataque.
- AC-17: paridad según HUD-ENGINE-API §3 y §6: hoja, Forja, HUD y ejecución producen la misma representación normalizada `{ formula, data }`, con variante, uso, modalidad y revisiones congelados. **No** se comparan cadenas literales. "Heredado" es un metadato (`inherited`) y se comprueba aparte.
- AC-18: abrir, cerrar con X, Cancelar y volver a dibujar no producen ninguna escritura; una fórmula avanzada queda idéntica byte a byte. Guardado y conflictos: M4.
- AC-19: MP cobrado una vez, sin cambios por uso o variante.
- AC-20: vacío, espacios, `null` y ausente heredan; `"0"`, `" 0 "` y `0` no heredan y completan con daño 0.
- AC-21: cambiar la fórmula normal cambia la heredada sin escribir el campo de contraataque.
- AC-22: fórmula de contraataque inválida rechazada al guardar y en la autoridad, sin caer a la normal y sin cobrar MP.
- AC-23: vista previa con ambas fórmulas y marca "heredado" según `inherited`; explícita igual a la normal no se marca.
- AC-24 a AC-28: criterios visuales de §21.6.
- AC-34: oposición sin `rulesVersion` resuelta con reglas anteriores en cada estado de §7.2 (M3).
- AC-35: ninguna respuesta debita ni tira sin declaración persistida (M2, fronteras R).
- AC-36: guardado concurrente (M4).
- AC-37: selección de Despertar sin `activationVersion` sin efecto hasta la confirmación del GM (M6).
- AC-38: identidad de componente ambigua: sin multiplicador, daño completo y aviso al GM (M5).
- AC-39: Item o modalidad eliminados, o fórmula inválida, después de concedido el derecho: sin débito, tirada ni daño; el derecho se conserva.

- AC-40: una oposición admite un solo intento de respuesta abierto, también después de un reinicio (M7-01 a 03, 11).
- AC-41: la recuperación clasifica según §7.4 sin producir efectos ni liberar ningún estado; nada continúa sin decisión del GM (M7-02 a 06, 10, 13).
- AC-42: la decisión del GM es explícita, durable, idempotente y no duplica débitos ni Dharma/Karma (M7-07 a 09, 12).
- AC-43: una identidad nueva con otra habilidad, capacidad o modalidad se rechaza con el intento abierto y también con la respuesta autorizada (M7-14, 15).
- AC-44: un Primary anterior activo no cobra, no tira ni resuelve después del relevo; lo que ya hizo queda como evidencia (M7-16 a 19).
- AC-45: decidir exige constancia o confirmación guardada de que el ejecutor se detuvo; la primera decisión gana (M7-13, 20, 21).
- AC-46: un recibo de MP ilegible, contradictorio o perdido después de `response-write-intent` nunca se lee como "no cobrado"; exige decisión guardada. Con MP 10, costo 5 y un débito hecho, ninguna reanudación sin decisión deja MP en 0 (M7-10, 22 a 24, 28, 29).
- AC-47: con dos o más débitos ambiguos, el Primary GM siempre puede cerrar la oposición, confirmando cada uno y sin producir efectos (M7-25 a 27).
- AC-48: tras perder la autoridad, la ejecución de daño no hace ninguna escritura de D-01 a D-15 y ningún efecto se repite (M2-A). D-16 converge al HP persistido (M2-A13).
- AC-49: un avance de turno enviado y sin confirmar nunca se repite solo, aunque el daño esté completo (M2-A9, 15).
- AC-50: una operación nueva con evidencia faltante nunca usa la reconciliación legacy; un paso no aplicable no la manda a revisión (M2-A14).

### 15.1 Matrices de casos (F-09)

Cada fila es al menos una prueba con nombre propio (`M2-R3`, por ejemplo). Un AC se cumple sólo si pasan todas sus filas. Todas comprueban también: un solo débito por costo, una sola aplicación de daño, una sola recuperación de Virtus o Maldición y un solo mensaje final.

**M1 · Oposición y variante** (AC-01 a 06, 10, 12, 20 a 22). Normal = 3 y segunda = 9 en ambas habilidades, salvo indicación.

| Caso | Estado inicial | Resultado esperado |
| --- | --- | --- |
| M1-01 | Contraataque; gana el atacante | 9 del atacante sobre el defensor |
| M1-02 | Contraataque; gana quien contraataca | 9 del defensor sobre el atacante |
| M1-03 | Pifia del atacante / del defensor | 9 del ganador que determine el motor vigente |
| M1-04 | Doble pifia | Lo que determine el motor vigente; sin ganador no hay derecho |
| M1-05 | Empate, con ambos desenlaces | Un solo derecho, segunda del ganador |
| M1-06 | Defensa, Esquiva y sin contraataque | Variante NORMAL: si gana el atacante, 3. Si gana quien defiende: `by-use`, sin daño; `legacy`, igual que en `17d0f18` |
| M1-07 | Segunda vacía, espacios, `null`, ausente; ambos ganadores | 3, `inherited: true` |
| M1-08 | Segunda `"0"`, `" 0 "`, `0` | Daño 0, `inherited: false` |
| M1-09 | Modalidad normal 5 / segunda 7, Item 3 / 9 | 7 |
| M1-10 | Modalidad normal 5 / segunda vacía, Item 3 / 9 | 5; nunca 9 |
| M1-11 | Modalidad contra modalidad, y contra Item | Cada ganador usa su propio ámbito |
| M1-12 | Dominio incompatible, con y sin preset | Rechazo antes de cobrar |
| M1-13 | Segunda inválida | Rechazo antes de cobrar; no usa la normal |
| M1-14 | Cada uso × con y sin modalidad × `legacy` y `by-use` | Tabla de §8; `legacy` idéntico a `17d0f18` |
| M1-15 | Ofensiva + Esquiva: atacar en turno propio; esquivar sin oposición | Permitido; rechazado sin cobrar |

**M2 · Interrupciones** (AC-08, 09, 16, 19, 35, 39). En cada frontera se prueban: F5 del jugador, reenvío con la misma identidad y relevo del Primary GM.

| Frontera | Corte | Resultado esperado |
| --- | --- | --- |
| M2-R1 | Validada, antes de persistir la declaración | Nada escrito; puede elegir otra respuesta |
| M2-R2 | Declaración e intento persistidos, antes del débito | `NO_EFFECTS`; revisión; no se libera sola |
| M2-R3 | Tras el débito, antes de la intención de tirar | `DEBITED_NOT_ROLLED`; un débito; nada automático |
| M2-R4a | Intención de tirar persistida, tirada sin guardar | `ROLL_AMBIGUOUS`; revisión; cero dados y cero débitos nuevos |
| M2-R4b | Tirada guardada, antes de consolidar | `ROLL_DURABLE`; se usa esa tirada |
| M2-R5 | Consolidada, antes de conceder el derecho | Revisión del GM, como hoy, salvo recibo completo; la variante sale de la declaración persistida |
| M2-D1 | Derecho concedido, antes de `rolling` | Disponible, misma variante; relee la fórmula corregida |
| M2-D2 | `rolling` persistido, antes del débito | Sin repetición automática si se perdió la autoridad; revisión del GM |
| M2-D3 | Tras el débito, antes de tirar | Fallo con autoridad viva: reembolso y reintento. Autoridad perdida: revisión |
| M2-D4 | Tras la tirada o Dharma/Karma, antes de aplicar | Revisión; no se vuelve a tirar |
| M2-D5 | Armadura aplicada, HP no | Revisión; no se repite la armadura |
| M2-D6 | HP aplicado, efectos posteriores no | Revisión; HP una sola vez |
| M2-D7 | Todo aplicado, antes de publicar | Completado desde el recibo, con el total original |
| M2-F1 | Fórmula cambiada entre el derecho y el primer intento | Misma variante con la fórmula nueva, validada antes de cobrar y guardada al pasar a `rolling`; tarjeta, operación y recibo coinciden; `grantedFormula` conserva la anterior |
| M2-F1a | Ídem, corte justo después de persistir `rolling` | La recuperación muestra la fórmula nueva; no la relee del Item |
| M2-F1b | Se vacía la segunda fórmula: pasa a heredar | Variante `COUNTERATTACK`, fórmula normal, `inherited: true` |
| M2-F1c | Cambia la fórmula de la **otra** variante | Sin efecto |
| M2-F2 | Fórmula cambiada después de `rolling` | Se conserva la guardada; el resultado no cambia |
| M2-F3 | Fórmula inválida, Item o modalidad eliminados tras el derecho | Falla sin efectos; el derecho se conserva |

Las fronteras D2 a D7 conservan la política actual, con una precisión de §7.6: un valor de HP o armadura que coincide no alcanza como evidencia en operaciones nuevas.

**M2-A · Autoridad en el daño** (AC-48). Cada fila se ejecuta con el relevo en tres momentos: antes de enviar la escritura, mientras se espera y después de enviarla sin respuesta. También con autoridad perdida y recuperada por el mismo GM.

| Caso | Escritura | Antes de enviarla | Enviada, sin confirmar |
| --- | --- | --- | --- |
| M2-A1 | D-01, D-02 | Sin `rolling` o sin débito, según el paso; ningún dado | Revisión; no se cobra otra vez |
| M2-A2 | D-03, D-04 | Ningún dado nuevo; una cadena no sigue | Revisión; no se vuelve a tirar |
| M2-A3 | D-05 | La tirada queda como evidencia tardía o como intención sin resultado | Revisión; no se vuelve a tirar |
| M2-A4 | D-06, con y sin entrega de carta | Recursos y mensaje sin cambios | Un solo ajuste |
| M2-A5 | D-07: desgaste, y cada paso de la destrucción | Armadura sin cambios desde ese paso; HP intacto | Revisión; no se desgasta otra vez |
| M2-A6 | D-08, también si otro efecto deja el HP en el valor esperado | HP sin cambios | Revisión; no se descuenta otra vez |
| M2-A7 | D-09, D-11, D-12 | Recibo y derecho sin degradar | Se completa sólo con recibo completo |
| M2-A8 | D-10, con dos recursos | El segundo no se aplica | Ninguno se suma dos veces |
| M2-A9 | D-13: marca, avance y confirmación; con `damage.apply` completo | El turno no avanza | A lo sumo un avance; derecho completo y turno en revisión |
| M2-A10 | D-14: reembolso, revisión y devolución | El relevado no reembolsa ni libera el derecho | Un solo reembolso |
| M2-A11 | Recorrido completo sin relevo | Mismos dados, orden, pausas, importes y mensajes que en la base | — |
| M2-A12 | D-15: mensajes de pifia y de resultado; también respuesta tardía | El relevado no publica | Un mensaje por identidad; reconstruirlo no aplica efectos |
| M2-A13 | D-16: HP en 0, recuperación de HP y relevo entre HP y estado; dos clientes a la vez | — | Un solo estado de muerte, igual a lo que indica el HP persistido; HP sin cambios |

Casos sin relevo:

| Caso | Situación | Resultado esperado |
| --- | --- | --- |
| M2-A14 | Sin armadura; absorción total; daño cero; operación nueva a la que se le quita la versión o un checkpoint aplicable; operación de `legacyTransactionIds` | Las tres primeras se completan sin revisión; la dañada va a revisión; la legacy conserva la política actual |
| M2-A15 | `nextTurn` enviado, respuesta perdida, recarga y dos recuperaciones; ídem con la autoridad perdida antes de enviarlo | Ningún segundo avance y turno en revisión; en el segundo caso, un avance del Primary vigente |

**M7 · Intento de respuesta** (AC-40 a 47). Se ejecuta en cada corte de M2-R, con costo 5 y MP inicial 10.

| Caso | Situación | Resultado esperado |
| --- | --- | --- |
| M7-01 | Recuperar y responder con otra identidad | `RESPONSE_ATTEMPT_OPEN`; MP y dados sin cambios |
| M7-02 | Recuperar dos veces, y con relevo de Primary entre ambas | Mismo estado; cero efectos |
| M7-03 | Dos respuestas simultáneas con identidades distintas | Una aceptada; un débito; una tirada |
| M7-04 | `DEBITED_NOT_ROLLED`, el GM continúa; también con MP inicial 5 | MP sin otro débito; una tirada |
| M7-05 | `ROLL_DURABLE`, retomar | Total guardado; ningún `Roll` nuevo; consumo posterior no repetido |
| M7-06 | `ROLL_AMBIGUOUS`: jugador, atacante y GM secundario intentan seguir o cancelar | Rechazado |
| M7-07 | `ROLL_AMBIGUOUS`: el GM autoriza otra | Generación 2; MP sigue en 5; una tirada nueva |
| M7-08 | `ROLL_AMBIGUOUS`: el GM cancela | Sin daño; sin tirada |
| M7-09 | Corte después de persistir la decisión del GM | Se retoma la misma decisión |
| M7-10 | Recibo de MP sin terminar, ilegible o contradictorio | Revisión; nunca se interpreta como "no cobrado" |
| M7-11 | Oposición legacy con recibo interrumpido | Bloqueada igual que una nueva |
| M7-12 | Dharma/Karma aplicados antes del corte | Un solo ajuste, también tras autorizar otra |
| M7-13 | Relevo tras el débito, sin `response-roll-intent`; el GM anterior activo y luego desconectado | Decidir sin confirmación se rechaza en ambos casos |
| M7-14 | Reenvío con otra habilidad y capacidad, intento abierto | `RESPONSE_ATTEMPT_OPEN`; MP y dados sin cambios |
| M7-15 | Ídem, respuesta ya autorizada; también al declarar | `RESPONSE_ATTEMPT_MISMATCH`; la autorización se conserva |
| M7-16 | Primary anterior detenido antes del débito; relevo, decisión, y después continúa | No cobra ni tira; la respuesta autorizada cobra una vez |
| M7-17 | Primary anterior con la tirada en curso; termina **antes** de la decisión | `ROLL_DURABLE` con esa tirada |
| M7-18 | Ídem, termina **después** de autorizar otra tirada | Vuelve a revisión; se usa la tirada tardía; ningún `Roll` nuevo |
| M7-19 | Una escritura vieja repone el intento ya decidido | No revive; revisión con la generación siguiente |
| M7-20 | Dos decisiones distintas simultáneas; repetir la primera | Una aceptada, otra en conflicto; la repetición no escribe |
| M7-21 | Decidir, recuperar o responder mientras la respuesta sigue en ejecución local | Decisión y respuesta rechazadas; recuperación sin cambios; termina normal |
| M7-22 | Débito real y recibo dañado: ausente, nulo, con otra forma, parcial o contradictorio | `ambiguous`; continuar sin declarar el MP se rechaza; declarado "cobrado", MP sigue en 5 |
| M7-23 | Ausencia válida: sin recibo y sin `response-write-intent`, o recibo de MP legible sin `resource-write-intent` | `NO_EFFECTS`; sin decisión de MP |
| M7-24 | Desaparece el recibo de la respuesta con el intento abierto; se reenvía la misma identidad | Rechazado; ningún dado ni débito nuevo |
| M7-25 | Oposición legacy con dos y con tres débitos ambiguos | Cancelar se rechaza hasta confirmar cada uno; luego cierra; MP y dados sin cambios; el personaje vuelve a poder gastar MP |
| M7-26 | Confirmar dos veces, confirmar lo contrario, y evidencia tardía sobre uno confirmado | Sin escribir; conflicto; vuelve a revisión |
| M7-27 | M7-25 sólo con los botones de la tarjeta | La oposición termina cerrada |
| M7-28 | Débito real; se pierden a la vez el recibo de MP y `response-cost`, queda `response-write-intent` | `DEBIT_AMBIGUOUS`; continuar o cancelar sin declarar el MP se rechaza; declarado "cobrado", repetido y recuperado otra vez, MP sigue en 5 con una tirada |
| M7-29 | Corte entre `response-write-intent` y el débito | Ambiguo; declarado "no cobrado", se cobra una vez |

`tests/fg-h12-response-recovery.test.mjs` y `tests/fg-h12-cost-evidence.test.mjs` (PR #37) cubren los casos M7 con dobles, no con un Foundry real. M7-10 ya está cubierto, con 21 formas de daño del recibo y cuatro de pérdida del registro entero. Quedan para E1: M7-02 con relevo entre ambas recuperaciones y M7-03 con dos respuestas lanzadas a la vez. E1 repite toda la matriz con variante de contraataque.

**M3 · Oposiciones legacy** (AC-11, 34). Se crean con datos de la base, sin `rulesVersion`, con segunda fórmula ya cargada en el Item.

| Caso | Estado al actualizar | Resultado esperado |
| --- | --- | --- |
| M3-01 | Esperando respuesta; se responde con Contraataque | Fórmula normal |
| M3-02 | Contraataque declarado, sin resolver | Fórmula normal |
| M3-03 | Daño disponible, sin variante | Fórmula normal |
| M3-04 | En ejecución, con y sin recibo completo | Reconciliación actual |
| M3-05 | Habilidad pasada a `by-use` durante la oposición | Consecuencia anterior |
| M3-06 | Hidratar, sincronizar y volver a guardar | Sigue sin `rulesVersion` |
| M3-07 | `rulesVersion` desconocida | Bloqueada, sin efectos |

**M4 · Guardado de la Forja** (AC-18, 36). A = valor original, B = guardado por otro GM, C = borrador.

| Caso | Situación | Resultado esperado |
| --- | --- | --- |
| M4-01 | Cancelar, X y volver a dibujar | Cero escrituras |
| M4-02 | Mismo campo: A → B guardado, borrador C | Conflicto; queda B; el borrador conserva C |
| M4-03 | Campos distintos | Ambos cambios quedan guardados |
| M4-04 | Dos guardados simultáneos del mismo campo | Uno guarda, el otro recibe conflicto |
| M4-05 | Reenvío del mismo guardado | Ya aplicado; sin segunda escritura |
| M4-06 | Cambios compatibles por separado, inválidos en conjunto | Rechazo; no se escribe nada |
| M4-07 | Cambio externo con la ventana abierta | Borrador intacto; aviso; el campo no editado muestra el valor nuevo |
| M4-08 | Habilidad eliminada; usuario sin rol GM; relevo del Primary | Rechazo sin escritura; borrador conservado |
| M4-09 | Conflicto en usos permitidos | La lista completa se trata como un solo campo |

**M5 · Fórmulas y componentes** (AC-13, 14, 38). Fuerza 5, ×1,5.

| Caso | Fórmula y dados | Resultado esperado |
| --- | --- | --- |
| M5-01 | `2 * @atributos.fuerza` | 15, como hoy |
| M5-02 | `@atributos.fuerza + @atributos.fuerza`; `-@atributos.fuerza`; con función | Idéntico a `17d0f18` |
| M5-03 | `@atributosTirada.fuerza`, d10 = 4 | 13 |
| M5-04 | d10 = 1, extra 6 | C = 6 × 2 + 5 = 17 → 25 |
| M5-05 | d10 = 1, extras 1 y 6 | C = 6 × 3 + 5 = 23 → 34 |
| M5-06 | Pifia inicial o en la cadena, de cualquier dado | 0, sin ajuste |
| M5-07 | `1d10 + @atributosTirada.fuerza + @atributosTirada.aura`, los tres con cadena | Sólo se multiplica Fuerza, con sus propios extras |
| M5-08 | `@atributos.fuerza + @atributosTirada.fuerza`, d10 = 4 | 7,5 + 13 = 20,5 |
| M5-09 | Las expresiones rechazadas de §9.1 | Rechazo al guardar y en la autoridad, sin cobrar |
| M5-10 | Etiqueta perdida o repetida | Sin multiplicador, daño completo, aviso |
| M5-11 | `@atributosTirada` antes de integrar E3 | Referencia desconocida |

M5-08 conserva el decimal del término legacy por AC-11. La Forja no genera esa mezcla y avisa si la encuentra.

**M6 · Despertar** (AC-15, 29 a 32, 37)

| Caso | Situación | Resultado esperado |
| --- | --- | --- |
| M6-01 | Humano con cupo del GM | Uno; el segundo se rechaza |
| M6-02 | Oscuro e Iluminado con ambos cupos | Dos; el tercero se rechaza |
| M6-03 | Elegir Celestial o Subyugador, por ficha y por payload directo | Rechazo; nada escrito |
| M6-04 | Oscuro → Iluminado → Oscuro, con dos elegidos | Nunca más de dos; datos intactos |
| M6-05 | Oscuro → Humano, con y sin cupo del GM | Uno activo; ninguno activo |
| M6-06 | Selección guardada antes de E4 | Sin efecto; activa sólo tras confirmar |
| M6-07 | Dos elecciones simultáneas con un cupo | Una aceptada |
| M6-08 | Reenvío de la misma elección | Una sola selección |
| M6-09 | La raza nueva trae la misma pasiva elegida | Un solo efecto |

### 15.2 Laboratorio Foundry 14

- Dos jugadores y dos GM. Contraataque ganado por cada lado, F5 y relevo de Primary en las fronteras de M2 alcanzables a mano.
- CORE-01: un lanzamiento por dado, 2.000 ms reales entre extras, Dice So Nice presente y ausente, sin chat ni resolución dobles.
- Etiqueta de componente dentro de paréntesis, y HP fraccionario con su reconciliación (FG-H6). Si FG-H6 se reproduce, se corrige por separado con su RED/GREEN; el piso de la Forja no la da por cerrada.
- Dos GM guardando la misma habilidad (M4-02 a M4-04).

La evidencia se entrega en tres bloques separados: lectura estática, pruebas automáticas y runtime. Ninguno reemplaza a otro.

## 16. V145_FEASIBILITY

Dirección mantiene **v1.4.5** como versión objetivo de FORGE-01 completa, con la publicación condicionada a certificación (DEC-FORGE-07). MASTER no traslada paquetes de versión: si uno no llega, lo informa y decide Dirección.

- **E1, E2, V1, V2:** viables técnicamente. No hay impedimento de diseño conocido. Corren la fecha del candidato (§22).
- **E3:** viable. DEC-FORGE-14 resolvió la contradicción que lo bloqueaba.
- **E4:** viable. Aplica la regla de cupos de §10.1. Depende de la traza por dado de E3 sólo para multiplicar `@atributosTirada`; el Despertar no depende de ella.

## 17. ESTIMATED_HOURS

Tiempo activo de agente, incluidas pruebas automáticas. No incluye a Codex, las decisiones ni el laboratorio.

| Paquete | Horas |
| --- | --- |
| E1 | 1,5–2 |
| E2 | 1–2 |
| E3 | 0,75–1,25 |
| E4 | 1,5–2,5 |
| V1 (con pruebas visuales) | 2–3 |
| V1b Guardado con conflicto | 0,75–1,25 |
| V2 | 0,5–1 |
| Censo, documentación y correcciones de QA | 1,5–2,5 |
| **Total** | **9,25–15,75** |

El calendario lo definen las rondas de QA y el laboratorio, no estas horas.

## 18. Decisiones de Dirección

**Resueltas (2026-12-22):**

| ID | Resolución |
| --- | --- |
| DEC-FORGE-01 a 04 | Brief original |
| DEC-FORGE-05 | Herencia del daño en contraataque (§7.1) |
| DEC-FORGE-06 | Maqueta definitiva, identidad negro y dorado (§21) |
| DEC-FORGE-07 | Versión objetivo v1.4.5; publicación condicionada a certificación |
| DEC-FORGE-08 | El redondeo hacia abajo es regla aprobada. Las fórmulas legacy no se modifican en FORGE-01; su impacto queda informado en §23 |
| DEC-FORGE-09 | Reemplazada por DEC-FORGE-14 |
| DEC-FORGE-10 | Reemplazada por DEC-FORGE-15 |
| DEC-FORGE-11 | Sin cambios: la pasiva racial sigue como hoy |
| DEC-FORGE-12 | El consumo de MP no cambia; la vista previa muestra el costo real |
| DEC-FORGE-13 | Cinzel y Noto Sans locales, con licencia OFL 1.1, aisladas a la Forja |
| DEC-FORGE-14 | **Opción A.** Los dados de atributo generan críticos, encadenamientos y pifias; se acepta el aumento de probabilidad (§9) |
| DEC-FORGE-15 | **Opción B.** Una pasiva y un Despertar. Subyugador y Celestial conservan su segundo Despertar racial, no acumulable ni transferible (§10.1) |

**Pendientes: 0.**

En R3, el número 15 identificaba el redondeo sobre fórmulas legacy. Ese punto dejó de ser una decisión de FORGE-01 y se sigue como SEG-01 (§23).

## 19. Preguntas para la QA preventiva (Codex)

Q-1 a Q-6 fueron respondidas en la QA de R2 e incorporadas: Q-1 en §7.3, Q-2 en FI-5, Q-3 en FI-3, Q-4 en §9.1 y §10.2, Q-5 en §15.2 y Q-6 en §7. Las preguntas vigentes están en `docs/briefs/wave4-forge-01-codex-brief.md`.

## 20. NEXT_ACTION

1. Codex: QA de FG-H12 (PR #37) sobre su SHA, y revisión focalizada del delta R8 con `docs/briefs/wave4-forge-01-codex-brief.md`.
2. Con PASS de ambos y FG-H12 integrado con autorización de Dirección: E1.

## 21. VISUAL_CONTRACT (DEC-FORGE-06, aprobada)

### 21.1 Referencia

- Archivo: `docs/design/forja/maqueta-aprobada.png`, 1536×1024.
- SHA-256: `5fdc3c22c0361dab994fd3e9d3a2b3b13b31a5ae104426f7e7d4b13c9d75d5fa`.
- La imagen ya incluye los dos campos de daño. No se proponen variantes ni se altera la distribución.
- Es referencia de diseño: no se empaqueta en `mtrol.zip` ni se usa como fondo.

### 21.2 Controles y datos

| Maqueta | Dato | Estado |
| --- | --- | --- |
| Icono | `img` | Existe |
| Nombre | `name` | Existe |
| Nivel − / + | `system.nivel`, 1 a 5 | Existe; botones deshabilitados en los extremos |
| Categoría | `system.categoria` | Existe |
| Dominio | `system.actionDomain` | Existe; `responseDomain` vacío ya lo hereda |
| Ataque, Movimiento | `OFFENSIVE`, `MOVEMENT` | Existe el dato; hoy `MOVEMENT` está oculto en la hoja. Combinar usos requiere E2 |
| Defensa, Esquiva, Contraataque | `DEFENSE`, `DODGE`, `COUNTERATTACK` | Ídem; `REACTION` se deriva al guardar |
| Tirada | `system.formula` | Existe |
| Daño normal | `system.damageFormula` | Existe |
| Daño en contraataque (opcional) | `system.counterDamageFormula` | Requiere E1 |
| Imagen de vista previa | `system.banner`; si falta, `img` | Existe |
| Costo base | `calcularConsumoMP` | Existe, sólo lectura |
| Animaciones y sonido | `system.fx.*` | Existe; lo ejecuta Sequencer |
| Opciones avanzadas | Todos los demás campos de la hoja actual | Existe; ninguno se pierde |
| Cancelar / Guardar habilidad | Ver §21.3 | Cambio de comportamiento |

### 21.3 Comportamiento

- **Guardado explícito.** La hoja de Item hereda de Foundry el guardado al cambiar cada campo y al cerrar. Con Cancelar y Guardar, la Forja trabaja sobre un borrador: sólo Guardar escribe. Cancelar y la X descartan.
- **Guardado con conflicto (F-01).** `_renderedSubmission` detecta qué campos editó el usuario, pero no si otro GM los cambió mientras tanto **[C]**. La Forja compara tres valores por campo:

| Original | Actual | Borrador | Resultado |
| --- | --- | --- | --- |
| A | A | C | Se escribe C |
| A | B | A (sin editar) | Queda B; la ventana lo muestra |
| A | C | C | Ya aplicado; no se escribe |
| A | B | C | **Conflicto**: no se escribe ningún campo del envío |

  - La comparación y la escritura ocurren juntas en el Primary GM, con un comando nuevo y una cola por habilidad. El cliente envía sólo campos editados, con su valor original y el nuevo.
  - Antes de escribir se valida el resultado combinado completo, no cada campo por separado.
  - Todo se guarda en una sola actualización o no se guarda nada. Las listas (usos, respuestas, modalidades) cuentan como un campo.
  - Ante un conflicto el borrador queda intacto y se muestran ambos valores. El usuario elige conservar el actual o confirmar el suyo; confirmar vuelve a comparar contra el último valor.
  - Un cambio externo nunca reconstruye el formulario encima del borrador: sólo refresca los campos sin editar.
  - Un reenvío se reconoce por contenido (actual igual al borrador), por lo que no necesita recibo.
  - Límite: serializa a la Forja, que es la única interfaz de edición. Una macro o módulo que escriba directo sobre el Item no pasa por la cola. Si escribió antes, se detecta como conflicto; si escribe en el instante entre comparación y guardado, Foundry no ofrece un bloqueo de servidor que lo impida.
- **Daño en contraataque vacío:** el campo muestra como texto de ayuda la fórmula que hereda, y la vista previa la muestra con la marca "heredado".
- **Vista previa:** se actualiza al escribir, con una proyección pura que usa las mismas funciones que el motor. No tira dados ni escribe.
- **"Configuración válida"** refleja el validador real. Si falla, muestra el motivo y bloquea Guardar.
- Usuario sin rol GM: sólo lectura, sin Guardar, como hoy.
- Se conserva la cabecera funcional de Foundry (arrastrar, cerrar), estilizada como la maqueta. Sus acciones extra pasan a Opciones avanzadas.
- Teclado, foco visible y etiquetas accesibles en casillas, botones y desplegables.

### 21.4 Diferencias de contenido

- **Costo.** La maqueta muestra 5 MP para un Hechizo de nivel 1. La regla vigente cobra el nivel: 1 MP **[P]**. Se trata como texto de ejemplo; la vista previa muestra el costo real.
- **Atributos (E3).** No hay selector en la maqueta: se escriben en las fórmulas y se validan. No se agrega un control.
- **Pasiva y Despertar (E4).** Son del personaje, no de la habilidad. No van en esta pantalla.
- **Consecuencia y respuestas permitidas al rival.** Quedan en Opciones avanzadas.

### 21.5 Recursos: qué se reproduce y qué falta

| Elemento | Solución |
| --- | --- |
| Marcos, esquinas, divisores, placas, brillos, botones | CSS y SVG |
| Fondo oscuro con textura | Degradados CSS y ruido SVG |
| Monograma MT | SVG; `medallon-mt.webp` como referencia existente |
| Espadas cruzadas | `assets/ui/hud/astrolabio/combate.svg` |
| Bota, escudo, pluma, espada, dado, tilde | SVG nuevos y simples |
| Arte de vista previa e icono | Contenido de cada habilidad. Ya existen `muro-de-fuego.png` y `ojo-de-ulghur.png`; el dibujo exacto de la maqueta no está en el repositorio y no es imprescindible |
| **Tipografía de títulos** | Faltaba. Cinzel Bold, aprobada |
| **Tipografía de textos** | Faltaba. Noto Sans, aprobada |

**Único recurso imprescindible: las tipografías.**

- `assets/fonts/morpheus.ttf` no es una fuente: son 144 bytes de texto CSS, y ningún `@font-face` la carga. Los títulos de MTROL usan hoy la serif genérica del equipo, salvo que Morpheus esté instalada.
- Comparadas contra la maqueta, **Cinzel Bold** en versalitas y **Noto Sans** son las más próximas de las seis probadas. Ambas tienen licencia SIL OFL 1.1.
- Aprobado (DEC-FORGE-13): archivos `woff2` locales con su licencia, unos 15 KB por peso, declarados con nombres propios de la Forja. Sin CDN. No se cambia la tipografía del resto del sistema ni se arregla `morpheus.ttf` en este trabajo.

### 21.6 Criterios visuales

- AC-24: a 1536×1024, posición y tamaño de cada panel, campo y botón a no más de 8 px de la maqueta.
- AC-25: comparación lado a lado y superpuesta por región, adjunta al PR. Se excluyen de la medición el arte y los textos variables.
- AC-26: aislamiento. Todos los selectores cuelgan de la clase raíz de la Forja; las capturas de hoja de personaje, hoja de objeto y HUD son idénticas antes y después.
- AC-27: estados cubiertos: heredado, explícito, cero, inválido, sólo lectura, nivel 1 y 5, y secciones desplegadas.
- AC-28: ventana reducida sin controles cortados ni superpuestos. Ningún control sin efecto.

Las capturas se generan con un script de QA que usa el Chromium del entorno. No se agrega una dependencia al sistema ni al CI actual. La maqueta es una ilustración, así que la igualdad píxel a píxel no es un criterio alcanzable: la medida es geometría, color y revisión de Dirección. La captura final se hace en Foundry 14.

- Las fuentes y sus licencias van en `assets/fonts/forja/`. El manifiesto de empaquetado del PR #31 ya incluye `assets/` completo.
- `@font-face` se declara en `styles/sheets/competencia.css`, ya importada: V1 no necesita tocar `styles/mtrol.css`.

## 22. Planificación contra v1.4.5

Comparada con el roadmap RELEASE-145-CLOSURE-01 R2 y con la composición de prueba del candidato (`8713525`: develop + #29 + #28 + #25 + #21 + #24). El calendario del release lo mantiene ese roadmap; aquí sólo se fijan dependencias y conflictos.

### 22.1 Dependencias y conflictos de archivos

Diferencia real entre `develop` y la composición sobre los archivos de la Forja: sólo `competencia-engine.js`, `personaje-sheet.js` y `styles/mtrol.css` **[P]**.

| Orden | Paquete | Empieza después de | Conflicto con el release |
| --- | --- | --- | --- |
| 1 | E1 | QA preventiva y aprobación | Ninguno de archivos. Cambia el flujo de daño que certifica el runtime |
| 2a | E2a motor | E1 | Ninguno de archivos |
| 2b | E2b selector | E2a, #22 y Fase 3 del Astrolabio | `personaje-sheet.js` |
| 3 | V1 Forja | Desarrollo: en paralelo con E1. Integración: E1, E2a y E2b | Ninguno |
| 4 | V2 HUD | #22, #23, #29, Fase 3 y E2a | `action-evaluation.js`, `action-description.js`, `action-hud-actions.js` |
| 5 | E3 | Dados y parser: aprobación. Integración con la validación de fórmulas: E1 | `dice-engine.js`: obliga a repetir la regresión de dados de CORE-01 |
| 6 | E4 | Despertar (E4a): aprobación. Multiplicador (E4b): E1 y E3 | Ninguno de archivos |

### 22.2 Camino crítico

En serie estricta son siete rondas de Codex. Agrupando paquetes con archivos disjuntos (§22.4) quedan **cinco**: QA del contrato, olas 1, 2 y 3, y candidato. Con hasta 12 h por ronda, son unos 2,5 días de QA sin correcciones. Ninguna certificación se elimina: cada paquete conserva su SHA, sus pruebas y su veredicto.

### 22.3 Bloqueos

| ID | Bloqueo | Afecta | Quién lo destraba |
| --- | --- | --- | --- |
| BF-01 | QA preventiva de este contrato | Todos los de motor | Codex |
| BF-02 | Aprobación del contrato | Todos | Dirección |
| BF-04 | `personaje-sheet.js` y archivos del HUD ocupados por #22, #23, #29 y Fase 3 | E2b, V2 y la integración de V1 | Release |
| BF-05 | Un solo laboratorio, en secuencia | Certificación | Dirección |
| BF-06 | FG-H12 (PR #37) aprobado e integrado | E1 y todo lo que depende de E1 | Codex y Dirección |

BF-03 (regla del dado de atributo) quedó cerrado por DEC-FORGE-14.

### 22.4 Paralelización

**Ahora, sin código funcional ni dependencia de la QA:**

| Tarea | Resultado |
| --- | --- |
| Recursos de V1 | Fuentes con licencia y SVG, en rama propia, sin conectar |
| Especificación RED de E1, E4a y dados de E3 | Casos y datos de prueba escritos, sin implementación |
| Censo legacy de sólo lectura | Alcance de SEG-01 en el mundo real |
| Guion de laboratorio y script de comparación visual | Campaña de runtime lista antes del candidato |

**Autorizado el 2026-12-23, sin esperar el PASS de R5:** E4a → E3 parcial → V1b → V1, en un solo frente. El otro lo ocupan LEDGER-AUTH-01 y D-12. Alcance en §25.

**Después del PASS y la aprobación** (E4a y E3 parcial ya no ocupan estas olas):

| Ola | Frente A | Frente B | Por qué no chocan |
| --- | --- | --- | --- |
| 1 | E1 Contraataque | E4a Despertar y cupos | E1: acciones, daño y modelo. E4a: `awakening-service.js`, `passive-assignment-resolver.js`, `progression-commands.js`, `personaje-model.js`, catálogo |
| 1 bis | — | E3, dados y parser | `dice-engine.js` y `formula-parser.js`; ocupa el frente B al terminar E4a |
| 2 | E2a Usos, motor | E3 integración + E4b multiplicador | E2a: `opposition-policy.js`, `action-engine.js`, resolver y turno. E4b: `effect-handlers.js`, `effect-types.js`, `action-damage-engine.js` |
| 3 | E2b + V1 integrada | V2 HUD | Ambos esperan la Fase 3. Hoja contra archivos del HUD |

- V1 (maquetado y estilos) corre en su rama durante las olas 1 y 2. V1b (guardado) entra en la ola 3, antes de conectar la Forja.
- Máximo dos frentes a la vez, como fija AGENTS.md.
- Único archivo compartido entre E1 y E3: `combat-ability-policy.js`. Lo toca E1 primero; E3 agrega su referencia en la ola 2.
- Codex puede auditar los dos frentes de una ola en una sola ronda, con un veredicto por SHA.
- **No se paraleliza:** E1 con E2a (mismos archivos), E2b con la Fase 3 (`personaje-sheet.js`) ni las campañas de laboratorio.
- Después de cada ola se prueba la composición de los dos frentes antes de seguir.

### 22.5 SHAs de dependencias

Referencias leídas para este contrato. Al empezar cada ola se fijan de nuevo y se registra la composición probada.

| Dependencia | SHA |
| --- | --- |
| Base | `17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c` |
| Contrato HUD-ENGINE-API (`docs/briefs/wave3-hud-01.md`) | `2eb8e65b80f6cae5b00f6069b47611979a28f747` |
| #22 HUD-ENGINE-API | `5ae2f91082088cfa019f958c081562f071a1e85f` |
| #23 HUD visual | `4fbdd778ef8c0a6b89b673c3958fc2dfd0810f46` |
| #29 Astrolabio Fase 2 | `5b05bda123d223ebdd5b58a9526278702b0e645e` |

#22, #23 y #29 siguen abiertos. V2 no puede empezar hasta que haya una composición integrada de los tres con la Fase 3.

## 23. SEG-01 · Impacto del redondeo sobre fórmulas legacy

Seguimiento informativo, fuera de los paquetes de FORGE-01. No bloquea.

**Alcance real.** Sólo dos pasivas multiplican un atributo **[C]**:

| Pasiva | Raza | Atributo | Condición |
| --- | --- | --- | --- |
| Sed de Batalla ×1,5 | Orco | Fuerza | Sólo en combate |
| Elemental ×1,5 | Gnomo | Aura | Siempre |

Cambia únicamente el daño de esas razas, con **atributo impar**, en fórmulas que contienen `@atributos.fuerza` o `@atributos.aura`. La tirada de confrontación, los atributos pares y las demás razas no cambian.

**Magnitud**, con Fuerza 5 (7,5 → 7) **[P]** salvo indicación:

| Caso | Hoy | Con piso | Diferencia |
| --- | --- | --- | --- |
| Una referencia en la fórmula | 7,5 | 7 | −0,5 |
| `2 * @atributos.fuerza` | 15 | 14 | −1 |
| Frenesí activo (×2 posterior) **[C]** | +15 | +14 | −1 |
| Orbe Ignis (×1,05 con piso) sobre 15,5 de daño | 16 | 15 | −1 |

**HP realmente perdido.** El HP es un campo entero. Si Foundry redondea al entero más cercano al guardar, 92 HP − 7,5 = 84,5 queda en 85: el objetivo ya pierde 7, igual que con el piso. En el caso de una referencia, el jugador vería cambiar el número de la tarjeta pero no el HP. Depende del redondeo interno de Foundry **[H]** y debe confirmarse en laboratorio.

**Relación con FG-H6.** El recibo guarda `hpAfter = 84,5` y la recuperación compara con igualdad exacta contra el HP guardado **[C]**. Si Foundry lo guardó como entero, una recuperación interrumpida justo ahí no reconoce el daño ya aplicado. Es un defecto actual, independiente de la Forja, y se confirma en el mismo laboratorio.

**Procedimiento propuesto**

1. Ampliar el censo de sólo lectura para listar, en el mundo real, los personajes Orco y Gnomo con atributo impar y las habilidades afectadas.
2. Presentar la lista a Dirección con antes y después.
3. Sólo con esa aprobación, aplicar el piso a legacy en un cambio separado. Mientras tanto, E1 a E4 no modifican `applyAttributeDamageMultiplier` para `@atributos.x`.

## 24. Hallazgos de la QA preventiva

Origen: `FORGE-01 · PREVENTIVE QA R2`, SHA auditado `a26d736a21960fff7a45457d6c56842772891291`, veredicto CHANGES_REQUIRED, sin P0. MASTER contrastó cada hallazgo con R4 y con el código de la base: **los nueve son válidos**. "Corregido" significa que el contrato ya define la regla; el cierre lo dictamina Codex.

| ID | Sev. | Corrección en R4 | Dónde | Pruebas |
| --- | --- | --- | --- | --- |
| F-01 | P1 | Comparación de tres valores y escritura serializada en el Primary GM; borrador conservado | §21.3 | AC-36, M4 |
| F-02 | P1 | Dos semánticas separadas por referencia; legacy intacto; sintaxis nueva restringida | §9.1 | AC-11, AC-14, M5 |
| F-03 | P1 | `rulesVersion` desde la creación; tabla por estado | §7.2 | AC-34, M3 |
| F-04 | P1 | Declaración persistida antes del primer efecto en todas las rutas nuevas | §7.3 | AC-35, M2-R |
| F-05 | P1 | DEC-FORGE-15, cálculo único de cupos y confirmación de selecciones previas | §10.1 | AC-29 a 32, AC-37, M6 |
| F-06 | P1 | Firma textual conservada, inventario de consumidores y proyección de modalidades; un solo PR | §7 | AC-17, M1-09 a 11 |
| F-07 | P2 | Identidad estable por dado y extras; sin multiplicador si es ambigua | §10.2 | AC-38, M5 |
| F-08 | P2 | Paridad normalizada `{ formula, data }` | §11, AC-17 | AC-17 |
| F-09 | P2 | Matrices con estado inicial, frontera y resultado | §15.1 | M1 a M6 |

**Otras precisiones del informe:** uso y modalidad (§8.1); variante persistida inválida frente a dato del cliente (FI-1, FI-5); Item o modalidad eliminados (§8.1, AC-39); fórmula cambiada tras validar (FI-3, M2-F); sintaxis sin motor (§9, M5-11); SHAs de dependencias (§22.5); evidencia separada (§15.2).

**Decisiones que el informe pedía a Dirección:** DEC-FORGE-07, 08, 14 y 15 ya están resueltas (§18). El informe sugiere una entrega parcial; Dirección mantiene los seis paquetes en v1.4.5.

**Detecciones propias de MASTER en R4:** FG-H9 a FG-H11, FI-9, la modalidad inexistente que hoy cae a la fórmula del Item (§7) y la validación posterior al débito (FI-3).

### 24.1 QA preventiva de R4

SHA auditado `31c7fd9ee8a16dca30468eb208ed85b370917d2d`, veredicto CHANGES_REQUIRED. El informe original no se recuperó. Lo reemplaza el dictamen de R5 (§24.2), que da el estado de cada hallazgo.

### 24.2 QA independiente de R5

SHA auditado `32acc0a2a5609fd6b135fb8a57c44688841f3ff6`, veredicto CHANGES_REQUIRED. "Respondido" significa que el contrato define la regla; el cierre lo dictamina Codex.

| ID | Dictamen | Respuesta en R6 | Pruebas |
| --- | --- | --- | --- |
| F-R4-01 | PARTIAL | Exclusión durante el relevo: autoridad y propiedad del intento en cada escritura (§7.4) | AC-44, M7-13, 16 a 19 |
| F-R4-02 | OPEN | FI-3, FI-9 y AC-33 reconciliados; actualización de tarjeta, operación y recibo (§7.5) | AC-33, M2-F1 a F1c |
| F-R4-03 | PARTIAL | Otra capacidad y Primary anterior activo | AC-43, AC-44, M7-14 a 19 |
| Q-30 | FAIL | La tabla dice qué consta; ninguna fila se libera sola; tabla de ejecutor aparte (§7.4) | AC-41, M7-13 |
| Q-31 | FAIL | Se retira la afirmación. La ausencia de intención exige constancia o confirmación | AC-45, M7-13, 16 |
| Q-32 | PARTIAL | Escritores tardíos y cierre concurrente (§7.4) | AC-44, AC-45, M7-18 a 20 |
| Q-33 | PASS | Sin cambios | M7-11 |
| Q-34 | Pendiente de certificación | Rutas acotadas a lo probado; sin declarar ausencia global | §7.4, regresiones |
| Q-35 | PASS | PR #37, independiente y previo a E1 | BF-06 |
| Q-36 | PASS de alcance | Sin cambios | §25 |

### 24.3 QA independiente de R6

SHA auditado `70ca2ba807f063c82a557cb5b08e78a7a08e62d4`, veredicto CHANGES_REQUIRED.

| ID | Dictamen | Respuesta en R7 | Pruebas |
| --- | --- | --- | --- |
| F-R4-01 | PARTIAL | Autoridad y evidencia en todo el ciclo de daño (§7.6) | AC-48, M2-A |
| F-R4-02 | CLOSED contractual | Sin cambios | M2-F1 a F1c |
| F-R4-03 | PARTIAL | Primary anterior activo en cada escritura del daño (§7.6) | M2-A1 a A10 |
| Q-30, FG-H12-P1-01 | OPEN | Validación previa del recibo; ilegible o contradictorio es ambiguo (§7.4) | AC-46, M7-10, 22 a 24 |
| Q-31 | CLOSED contractual | Sin cambios | M7-13 |
| Q-32, FG-H12-P1-02 | OPEN | Confirmación por débito y cierre (§7.4) | AC-47, M7-25 a 27 |
| Q-34 | CLOSED documental | Sin cambios; certificación integral en runtime pendiente | §7.4 |
| Q-37 | PASS con riesgo residual | Límite de sesiones simultáneas documentado (§7.4) | — |
| Q-38 | PASS condicionado | Presentada como mecanismo operativo, no como garantía (§7.4) | M7-13 |
| Q-39 | PASS contractual | Sin cambios | AC-33 |
| Q-40 | FAIL | Quince escrituras con control y evidencia (§7.6) | AC-48, M2-A |
| Q-41 | FAIL | M7-10 cubierto en FG-H12; filas nuevas | M7-22 a 27 |

### 24.4 QA independiente de R7

SHA auditado `c799be51d3431d511493b9e900a0191f34f9cddf`, veredicto CHANGES_REQUIRED. Q-32, Q-43 y Q-46 quedan cerradas o aprobadas.

| ID | Respuesta en R8 | Pruebas |
| --- | --- | --- |
| FORGE-R7-P1-01, FG-H12-P1-03, Q-30, Q-42 | Condición positiva de ausencia: sin `response-write-intent` (§7.4); equivalente en el daño (§7.6) | AC-46, M7-22, 23, 28, 29 |
| FORGE-R7-P1-02 | Turno separado del derecho y precedencia del avance incierto (§7.6) | AC-49, M2-A9, 15 |
| FORGE-R7-P2-01, Q-46 | Versión, pasos aplicables y lista cerrada de legacy (§7.6) | AC-50, M2-A14 |
| FORGE-R7-P2-02, Q-44 | D-16, convergente y con dueño (§7.6) | M2-A13 |
| FORGE-R7-P2-03, Q-41 | Negativo de mensajes | M2-A12 |
| F-R4-01, F-R4-03, Q-40, Q-45 | Los puntos anteriores | AC-48 a 50 |

## 25. Paquetes autorizados: alcance y planificación RED/GREEN

Cada paquete tiene rama y worktree propios desde `develop@17d0f18`, un commit RED con pruebas que fallan por el motivo previsto, un commit GREEN, CI sobre el SHA y QA independiente. Ninguno activa E1, E2a, E2b, E4b ni V2.

### 25.1 E4a · Despertares y cupos — `wave4/forge-e4a`

- **Archivos:** `scripts/actors/awakening-service.js`, `scripts/effects/passive-assignment-resolver.js`, `scripts/races/racial-passive-catalog.js`, `scripts/runtime/progression-commands.js`, `models/personaje-model.js`.
- **Incluye:** cálculo único de §10.1, elegir, confirmar y descartar por comando del Primary GM, y proveedor de Despertar en las pasivas activas.
- **No incluye:** controles en la ficha (`personaje-sheet.js` está reservada a la Fase 3) ni el multiplicador por componente (E4b).
- **RED:** M6-01 a M6-09; capacidad sin contar pasivas elegidas; selección previa sin efecto; cambio de raza sin escrituras; no GM rechazado; relevo de autoridad.
- **Regresión:** `awakening*`, `race*`, `passive*`, `effect*`, `progression-*`.

### 25.2 E3 parcial · Dados y parser — `wave4/forge-e3-dice`

- **Archivos:** `scripts/rolls/dice-engine.js` (traza aditiva), módulo puro nuevo `scripts/rolls/attribute-roll-formula.js`.
- **Incluye:** análisis de §9.1, expansión con etiqueta e identidad de §10.2, y traza por resultado inicial.
- **No incluye:** habilitar la referencia. `combat-ability-policy.js` no se toca: la autoridad **sigue rechazando** `@atributosTirada` y ninguna habilidad puede usarla todavía. `mtrolPrepararRollData` tampoco cambia.
- **RED:** M5-03 a M5-07 y M5-09 a M5-11 sobre funciones puras y el evaluador real; misma cantidad, orden y pausas de tiradas que en la base.
- **Regresión:** `critical-chain-*`, `dice-engine-characterization`, `roll-visualization-single-source`, `dharma-*`.

### 25.3 V1b · Guardado — `wave4/forge-v1b-save`

- **Archivos:** servicio nuevo `scripts/competencies/competence-forge-save-service.js`, su comando y su ruta de socket.
- **Incluye:** §21.3 completo del lado de la autoridad y la función pura de comparación.
- **No incluye:** conectar la hoja actual. Los campos que dependen de E1 y E2 (`counterDamageFormula`, `useResolution`) se rechazan por desconocidos.
- **RED:** M4-02 a M4-09; payload con campos ajenos; Item que no es competencia; relevo de autoridad entre comparar y escribir.
- **Regresión:** `competencia-response-configuration`, `combat-ability-*`, `phase6-*`.

### 25.4 V1 · Interfaz — `wave4/forge-v1-ui`

- **Archivos:** plantilla y hoja de estilos propias de la Forja, `assets/fonts/forja/` con licencias, SVG, y proyección pura de vista previa.
- **Incluye:** pantalla completa según §21, con capturas comparadas contra la maqueta.
- **No incluye:** reemplazar la hoja registrada en Foundry. Daño en contraataque y usos combinables dependen de E1 y E2, y no se admiten controles sin función: la pantalla no se activa hasta entonces.
- **RED:** aislamiento de selectores, presencia de todos los campos actuales, fuentes locales con licencia, vista previa sin tiradas ni escrituras.
- **QA visual:** AC-24 a AC-28.

### 25.5 Estado por paquete

Dictamen de la QA independiente del 2026-12-23. Un PASS automatizado no certifica el comportamiento en Foundry.

| Paquete | PR · SHA auditado | Estado | Qué falta |
| --- | --- | --- | --- |
| FG-H12 | #37 · `fef479e` | CHANGES_REQUIRED | P1-03 corregido en `6bc6045`; QA focalizada de Codex e integración autorizada |
| E1 | — | BLOCKED | PASS de este contrato y FG-H12 |
| E2a | — | BLOCKED | E1 |
| E2b | #61, draft sobre #39 | En revisión | Integración de la Fase 3 y prueba en Foundry |
| E3 parcial | #34 · `d306290` | PASS automatizado | Etiquetas, cadenas críticas, multiplicadores y pifias en Foundry real antes de la integración completa |
| E4a | #33 · `3093820` | PASS automatizado | Certificación en Foundry |
| E4b | — | BLOCKED | Integración de E3 y E4a, y E1 |
| V1 | #36 · `03a64d5` | PASS automatizado | Certificación visual en Foundry. Sin botones conectados. Ajustes visuales en #38, sin auditar |
| V1b | #35 · `be0ba9a` | PASS automatizado | Certificación en Foundry |
| V2 | PR draft sobre #61 | En revisión | Integración de #39 y #61, y prueba en Foundry |

### 25.7 Editor único (DEC-FORGE-UI-01, 2026-12-24)

La Forja reemplaza a la hoja anterior en v1.4.5. Reparto:

| Parte | Paquete |
| --- | --- |
| Hoja registrada por defecto, borrador, guardado por `competence.forge-save`, conflictos, permisos, daño en contraataque | V1b |
| Refresco de ficha y HUD al guardar | Ya existe: hooks `updateItem` |
| Activar `useResolution: by-use`, y con eso el control Movimiento | E2b, que aporta el selector en la ficha |
| Usos y daño en contraataque en la descripción del HUD | V2 |

- `competencia-sheet.js` y su plantilla quedan en el código sin registrar, sólo para revertir. Se eliminan al certificar el reemplazo.
- **Regla de consecuencia (E2b).** «Opciones avanzadas» permite pasar una habilidad a `by-use`. Lo decide el GM en cada habilidad: ninguna cambia sola y las nuevas siguen en `legacy`. Con consecuencia única, Movimiento se muestra y se conserva si ya estaba, pero no se agrega ni se quita; la autoridad rechaza agregarlo.
- **Elección del uso (E2b).** La ficha pregunta sólo si hay más de un uso posible, después de la modalidad y antes de registrar, cobrar o tirar. Al responder ofrece los usos que la autoridad aceptaría, con `responseCapability` como sugerido. Cerrar no tiene efectos. Una respuesta ya declarada conserva su uso.
- Con `by-use` se guarda sólo si hay al menos un uso, y cada uno se valida con su consecuencia.
- Un número vacío o fuera de los límites del modelo se rechaza con su motivo, en la pantalla y en la autoridad. No se ajusta ni se escribe.
- Daño en contraataque se edita en toda habilidad que cause Daño y permita Ataque o Contraataque: el atacante también la usa si le contraatacan y gana (§7, M1-01). Con cualquier otro uso queda bloqueado y se conserva.
- Cerrar por cualquier vía suelta el borrador: eventos, imágenes o respuestas posteriores se ignoran.

### 25.6 E1 · Arranque — `wave4/forge-e1-counter-damage`

Sale de `develop` con FG-H12 ya integrado. No se crea la rama antes: E1 reutiliza `response-attempt.js`.

| Paso | RED | Archivos |
| --- | --- | --- |
| 1. Autoridad y evidencia del daño (§7.6), sin variante nueva | M2-A1 a A15 | `action-damage-engine.js`, `damage-authorized.js`, `turn-advance-service.js`, `death-engine.js`, inventario de autoridad |
| 2. Campo, herencia y variante del derecho (§7.1 a 7.3, 7.5) | M1, M2 restantes, M2-F | `competencia-model.js`, `combat-ability-policy.js`, `action-engine.js`, `action-damage-engine.js` |
| 3. Presentación del derecho y regresión de respuesta | M2-R, M7 con contraataque | `pending-action-presentation.js` |

El paso 1 no cambia ningún resultado (M2-A11 lo compara con la base) y va en su propio commit RED/GREEN, para poder auditarlo solo.
