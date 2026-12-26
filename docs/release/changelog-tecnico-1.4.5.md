# Changelog técnico v1.4.5 (interno, no publicar)

Trazabilidad de 1.4.3 (`main` 49fc8a9) al candidato 1.4.5. Las notas públicas están en `docs/release/notas-1.4.5.md`.

## 1. Base verificada
| Dato | Valor |
| --- | --- |
| Composición usada para verificar | `7a3528e8c91f14c1c47bbae7c53df2c38ab51391` = develop `cb18f5a` + #65, #66, #67, #68, #69, #64 |
| Árbol de esa composición | `83fe7eea5ce82bcfc8833db1ce20ce07647a8143` |
| SHA de distribución | **pendiente**; se completa y se compara al congelar |
| Diferencia total | 395 archivos, +62.662 / −1.384 |
| Sólo lo que se distribuye (scripts, styles, templates, lang, assets, system.json) | 193 archivos, +19.173 / −1.249 (`scripts/` y demás código: 136 archivos) |
| `template.json` | sin cambios |
| `system.json` | sólo `version` 1.4.3 → 1.4.5; compatibilidad 14/14/14, `manifest` y `download` iguales |
| Pruebas | 1.4.3: 1.637 pass, 0 fail, 1 omitida. Composición: 3.464 pass, 0 fail, 1 omitida |

Los números de pruebas son los informados por la planificación y la revisión; no se corrieron de nuevo para este documento. La omitida («Owner contra Owner») necesita dos sesiones reales de Foundry.

## 2. Cambios integrados
«HEAD» es el commit revisado; «Merge», el commit en develop.

### Combate, daño y tiradas
| PR | HEAD | Merge | Contenido |
| --- | --- | --- | --- |
| #5 CORE-01 | cc5665d | c02da32 | Cadena crítica de 2.000 ms por dado; espera de Dice So Nice acotada (4 s por dado, 10 s por cadena); un Roll no se evalúa dos veces; cierre de daño y MP con recibo estable |
| #37 FG-H12 | 6bc6045 | e5bead5 | Intento durable único por respuesta; clasificación de la interrupción y decisiones del GM |
| #42 E1 | b464d88 | 1975c35 | Ejecución de daño por pasos con evidencia; variante de contraataque; revisión de turno; convergencia del estado de muerte |
| #48 (#43) E2a | 7c4cbe8 | 7aa1642 | Consecuencia por uso en el motor |
| #34 E3 | d306290 | d6e1031 | Parser de `@atributosTirada.*` y traza por dado |
| #44 E4b | 89ad557 | 6d6bc17 | Dado de atributo habilitado; multiplicador por componente; desglose con paréntesis |
| #51 DMG-F5 | 0b46bd9 | 7388c94 | LANZAR DAÑO sale del derecho persistido |
| #53 | 3e1dd49 | 97714bb | Contraste de CANCELAR DAÑO |
| #55 | 11ad42a | 525275b | Sólo un cambio de ronda o turno abre un turno |
| #56 | 26a2123 | 32e657d | Daño en contraataque editable en habilidades con Ataque |
| #63 | 43ba3c6 | c8c924b | Modalidades en combate y al responder |
| #65 | 5e7ae43 | 90fda33 | Retiro del botón ya montado cuando falta el derecho durable |
| #66 ORB-RESP-01 | 9337fde | 0ecddc4 | Contexto especial validado antes de cobrar la respuesta |
| #67 | 1b7aea1 | 9d2deb3 | Cancelación, recibo y turno en el combate de origen |
| #68 | 692a126 | 4f2048f | Estado del panel del GM por combate, en memoria del cliente |
| #69 | 1208d1e | **pendiente** | Recibo de MP de la respuesta en el combate de la oposición |

### Forja, Despertares y HUD
| PR | HEAD | Merge | Contenido |
| --- | --- | --- | --- |
| #33 E4a | 3093820 | 46af2fb | Cupos y selección autoritativa de Despertares. Sin interfaz |
| #35 V1b | be0ba9a | 527ce01 | Guardado con comparación de tres valores y GM revalidado |
| #49 (#36, #38) V1 | 36cf9f3 | 7e2d030 | Interfaz de la Forja |
| #50 | c5e5bce | c2b8808 | Editor único; sólo Guardar escribe |
| #61 E2b | cf60bfa | 4a147ce | Elección del uso desde la ficha y regla de consecuencia en la Forja |
| #62 V2 | abf8ef4 | a6b5bcd | Usos y daño en contraataque en la lectura del motor y el HUD |
| #15 HUD-01 | 2eb8e65 | 1863e64 | Base del HUD, persistencia y atajos |
| #26, #27, #28 | — | 17d0f18, e9ec630 (#28, HEAD 46f39bf) | Astrolabio fase 1, assets e integridad |
| #47 (#22) | 5ae2f91 | 6ba732f | Preparación pura y `describeAction` |
| #54 (#23) | 57a2397 | bae36c7 | Tooltip sobre `describeAction` |
| #57 (#29) | 9d031a8 | 21e8c09 | Astrolabio fase 2, visual |
| #59 | e3ad906 | bb3dda3 | Clics de ranura sin la capa de brillo |
| #39 | d3bc5b5 | b5d4741 | Arrastre, teclado, atajos efectivos y Dharma desde el HUD |
| #58 | b7ba763 | 588850b | Dharma de la ficha conservado al redibujar |

### Inventario, comercio e infraestructura
| PR | HEAD | Merge | Contenido |
| --- | --- | --- | --- |
| #6 DND-01 | e9544cf | 48c5be4 | Equipamiento por el GM principal; movimiento con identidad única y posición `_source`; épocas de autoridad |
| #52 DND-HAB | 847f72b | 22e2f32 | Copia completa de habilidades y unicidad de catálogo |
| #41 TRADE-AUTH-01 | bf764a5 | c514ec0 | Autoridad en `tradeRuntime` y cierre con evidencia |
| #45 TRADE-GM-RECOVERY-01 | ea84fc6 | a8163bb | Comercios en revisión e informe |
| #20 W3-INFRA | 5150956 | 9691558 | Pasos de recuperación por dominio, aislados |
| #31 D12 | 58629f8 | 1592017 | Empaquetador reproducible con inventario |
| #40 CLEAN-01 | — | 4873fd4 | Limpieza de archivos sobrantes |
| #18 ATTR | 776372f | dd9a226 | Reglas puras de interacción de atributos. **No conectadas al juego**: no figuran en las notas |

### Sólo pruebas, CI, QA o documentación
#1 `06b3dc5`, #2 `f574e8a`, #3, #4, #7, #8, #10, #11, #14, #32 (`ce36883`), #46; #9 PLAT-01A `57e0452` → `d325e25`; #12 PLAT-01B `41a3597` → `cb18f5a`; #60 `da4ecb4` → `6b127d6`. #64 `19b0fdc` (versión y notas): merge **pendiente**.

### Abiertos, fuera de la 1.4.5
#13, #16, #17 (stacks), #19 (pickup), #21 (ST-H1), #24 (LEDGER-AUTH-01), #25 (documentación del Astrolabio), #30.

## 3. Contratos y datos
- **Autoridad** (ADR 0001, `docs/architecture/authority-write-boundaries.md`): `AuthorityScope` hasta la escritura efectiva; una época por cada transición del GM principal, que caduca los scopes previos aunque vuelva el mismo.
- **Posición de tokens** (ADR 0002): se valida y confirma sobre `_source`.
- **Un solo recibo por operación** en movimiento, daño, MP y respuesta. La reconciliación exige evidencia; sin ella queda `recovery-required`.

| Dato nuevo | Uso | Si falta |
| --- | --- | --- |
| Competencia `useResolution` | Consecuencia única o por uso (`by-use`) | Regla única anterior |
| Competencia `counterDamageFormula`, `counterDamageSourceAttribute` y fórmula por modalidad | Daño en contraataque | Hereda el daño normal |
| Selección de Despertar `activationVersion` | Marca de selección confirmada | Sin efecto; no hay activación automática |
| Banderas de usuario `mtrol.actionHud.actors.<id>` y `mtrol.actionHud.layout.<id>` | Bancos y ranuras; posición | Valores por defecto |
| Banderas de combate: intento de respuesta, revisión, ejecución de daño y cierre de turno | Recuperación | Flujo anterior |
| `tradeRuntime.recovery` y evidencia de ejecución | Revisión de comercios | Flujo anterior |

No hay migraciones destructivas registradas. Bajar de versión requiere restaurar el respaldo del mundo.

## 4. Riesgos residuales
| ID | Resumen | Estado |
| --- | --- | --- |
| TRADE-LIM-01 / 02 | Comercio retenido con entrega a medias / antes de empezar | Aceptados por Juan, 25/12 |
| TRADE-U1C | Reconfirmar un comercio retenido agrega recibos `failed` (unos 3 KB por intento) | Aceptado por Juan, 26/12 |
| COMBAT-2X-01 | Enfriamiento salteado y ataque nuevo en el otro combate | Juan: queda documentado, 26/12 |
| ORB-RESP-01 (inicio de acción) | Un cliente alterado pierde su propio MP con un slot inválido | P2, para 1.4.6; la decisión de Juan no consta |
| OPP-CANCEL-P2 | Dos observaciones sobre cancelar una oposición en espera; una cancelación fallida conserva el recibo `failed` | P2; la decisión de Juan no consta. Sólo por API |
| TURN-P2-01 / PRES-P2-01 | Relevo del GM en el cierre del turno | Documentados |
| DSN-VIS-01 | Render simultáneo de Dice So Nice | Pendiente, no es PASS |
| G3B.1 | Soltar al suelo, sin certificación completa en Foundry | Parcial |
| GM-PANEL-VIS-01 | Panel abierto con cuatro participantes tapa la lista | Para 1.4.6 |
| HUD-CLICK-01 | Clics a unos 6 por segundo | Documentado |

**Sin probar en Foundry:** identidad ambigua y relevo del GM con dos combates (#67, #69); respuesta desde el HUD con dos combates; pifia dentro de una cadena, sólo con azar fijado.

**Revisión independiente:** la matriz de `final-02/` registra los dictámenes de Codex de los PR integrados. Para #67 en `1b7aea1` el PASS lo informó Juan. Para #68, #69 y el delta final de #64 sólo hay revisión de Claude, que no equivale a un PASS de Codex.

## 5. Correcciones respecto del borrador del #64
| Borrador | Realidad en el código |
| --- | --- |
| HUD: «Posición, escala y bloqueo guardados» | Escala y bloqueo son datos internos, sin control en la interfaz. Sólo se anuncia la posición |
| Forja: «Una pasiva y un despertar» | Es una regla del personaje, no una función de la Forja |
| Despertares sin aclarar | Hay motor, pero no botones; la ficha muestra «Asignada» aunque no tenga efecto |
| Modalidades sin aclarar | La Forja no las crea ni las edita |
| #69: «ya no cobra el MP y deja la oposición trabada» | Se cobra una vez y se resuelve |
| #67: «pasa el turno» | Sólo cuando corresponde: con movimiento pendiente, espera |
| Cancelar una oposición en espera | No hay botón; sólo aparece cuando la respuesta quedó en revisión |

Aparte: el nombre del idioma en `system.json` es «EspaÃ±ol» (codificación rota), igual que en la 1.4.3. Es cosmético y no se modificó.
