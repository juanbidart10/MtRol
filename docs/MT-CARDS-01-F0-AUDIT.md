# MT-CARDS-01 · F0 · Inventario estático

Base develop 37c80d2bc6154149a8937239a42000910f9de059 · MTROL 1.4.11 · 30/12/2026

Estado parcial. Se inspeccionó el código, no una mesa. No se modificó la UI. Pendientes el ancho útil y los tiempos reales en Foundry, las capturas y el GO visual. El paquete incluye CLAUDE-MASTER.md, tres referencias, inventario y veinte WebP. No incluye MASTER.md separado. Rige AGENTS.md y el cambio de roles de Dirección.

## Matriz de presentación

Las rutas de scripts son relativas a scripts/. Los datos indicados son máximos, sólo si ya están en el contenido visible al destinatario. Nunca consultar actor, objeto o escena privados para enriquecer un mensaje. Conservar destinatarios originales, whisper, blind, autor, speaker y modo de tirada. Si no hay contenido visible no decorar. Para mensajes históricos sin metadatos suficientes conservar el nodo nativo.

|Familia y variantes|Productor → consumidor|Contenido, estados y acciones que deben sobrevivir|Prueba de control|
|---|---|---|---|
|Físico, magia, híbrido, básico, especial, atributo, competencia y pasivas que alteran tiradas|rolls/mtrol-rolls.js y rolls/chat-rolls.js → ui/chat-roll-card-renderer.js|flags.mtrol.rollCard, Roll nativo, natural, cadena crítica, pifia, bonos y total ya resueltos. No transformar todos los dados en d10. Conservar Dice So Nice y su temporización.|chat-roll-breakdown, premium-chat-cards, chat-roll-write-guard|
|Daño, zona, crítico, defensa y absorción|combat/combat-card.js, damage-authorized.js y damage-localized.js → .mtrol-combat-card|Mantener detalle inicial, armadura y aplicado separados. Nunca deducir aplicado de calculado.|opposed-damage-flow|
|Oposición, espera, esquiva, defensa, contraataque, rechazo, recuperación, cancelación|actions/pending-action-presentation.js → action-engine.js y action-damage-engine.js|Actualizar el mismo mensaje, conservar pendingActionId, data-action, data-pending-action-id y data-mp-decision. Visibilidad por participante, turno y GM vigente. No recrear botones ni eventos. Espera termina al resolver.|chat-cancel-damage-contrast y pruebas de oposición|
|Curación, HP, MP, sin cambio y última unidad|items/consumable-service.js → ui/consumable-chat-card.js|Usar recibo, imagen autorizada, recurso y cantidad real. Sin crear botones de consumo.|consumable-service|
|Comercio, confirmación, oferta y cierre|trade/trade-authority.js → .mtrol-trade-chat. templates/apps/trade-app.html para sesión|El chat de cierre sólo lleva nombres. Inventarios, cantidades, precios y acciones pertenecen a la aplicación de participantes. No copiar ofertas al chat. Monitor, auditoría y recovery son vistas de GM.|trade-transfer, trade-gm-recovery|
|Equipo, rotura, escudo, inventario y entrega|items/item-destruction-engine.js y shield-wear-engine.js|Preservar createChatMessage condicional. Arrastre, entrega y suelo sin emisor adicional detectado. No inventar avisos ni publicar inventarios.|ground-drop-canary, personaje-object-drop|
|Dharma, Karma y quema|rolls/mtrol-dharma-karma.js → ui/destiny-chat-card.js y destiny-reveal.js. Quema en rolls/dharma-engine.js y desglose|Conservar revelación y trazas existentes. No animar de nuevo al releer historial.|destiny-chat-cards, chat-roll-breakdown|
|Estados, declaración narrativa y avisos|states/state-engine.js, effects/narrative-capability-service.js → ui/narrative-capability-card.js|Texto autorizado, flags.mtrol.narrativeCapability. No inferir estados ocultos. Separar avisos de la ficha de los FX de escena.|states y narrative|
|Progresión, despertares, descanso, iniciativa, turnos y GM|sheets/actors/personaje-sheet.js, combat/initiative-engine.js y acciones|Separar diálogo de ascenso y controles del GM de mensajes de restauración y tiradas. Sin emisor independiente identificado para cada despertar o cambio de turno. No añadir controles donde sólo hay texto.|initiative, awakening y turn|

## Integración propuesta y riesgos

El render actual identifica data-mtrol-premium=v10 y excluye destino. Revisar el orden del hook renderChatMessage tras reemplazos del contenido. Mantener foco, identidad de botones y accesibilidad. El CSS premium declara 303 px, que no equivale al ancho útil medido. Probar a 240, 303 y 480 px y además medir sidebar y popout reales en GM y dos jugadores. Registrar tiempo de render antes y después sobre los mismos mensajes, imágenes sin caché y con caché. Revisar desbordes, nombres largos, múltiples dados, ausencia de imagen, doble clic, reconexión y estados caducados. Presupuesto orientativo de trabajo, piloto 5–8 h y ampliación más QA 8–16 h, sujeto a medidas reales.

Principal.webp manda. R05 circular con imagen centrada, granito negro, R02 por esquinas, sin escudo ni marco doble. R04 sólo con el total real. R06–R09 para datos ya emitidos, R10 para botones existentes, R11 separador, R12 sólo con dos retratos autorizados, R13 sólo en espera y con movimiento reducido. Reservar R01 y R02-variante. Reutilizar fuentes locales de assets/fonts/forja. Mantener estilos limitados al chat MT, sin herencia hacia HUD, ficha o diálogos. No usar fondos completos ni forzar tipografías sobre iconos.

## Índice verificable de código

Los números corresponden a la base indicada. Incluye consumidores y referencias indirectas. Un selector citado no supone permiso de acción.

- `scripts/actions/action-damage-engine.js` · líneas 600, 773, 774, 786, 1002, 1258, 2433, 2454, 2469, 2548, 2560, 2627, 2630, 2640, 2642, 2646, 2667 · data-action, mtrol-chat-card
- `scripts/actions/action-engine.js` · líneas 563, 1459, 2757, 2773, 2774, 2778, 2786, 2787, 2833, 2840 · data-action
- `scripts/actions/pending-action-presentation.js` · líneas 28, 30, 32, 86, 146, 188, 189, 192, 203, 211, 212, 214, 221, 244, 245, 246, 261, 264, 277, 289 · data-action, data-cost-transaction-id, data-decision, data-generation, data-mp-decision, data-pending-action-id, data-previous-stopped, mtrol-chat-card
- `scripts/combat/combat-card.js` · líneas 9, 109 · mtrol-combat-card
- `scripts/combat/damage-authorized.js` · líneas 140, 150, 164, 179, 328, 331, 586, 591, 602 · mtrol-chat-card
- `scripts/combat/damage-localized.js` · líneas 192, 195 · sin selector propio
- `scripts/combat/initiative-engine.js` · líneas 73, 86, 136, 155 · mtrol-chat-card
- `scripts/core/init.js` · líneas dependencia · sin selector propio
- `scripts/effects/narrative-capability-service.js` · líneas 13, 71, 73, 76, 78 · sin selector propio
- `scripts/items/consumable-service.js` · líneas 25, 155, 158 · sin selector propio
- `scripts/items/item-destruction-engine.js` · líneas 20, 70, 85, 86, 87, 89 · mtrol-chat-card
- `scripts/items/shield-wear-engine.js` · líneas 137, 140 · sin selector propio
- `scripts/rolls/chat-rolls.js` · líneas 10, 151, 169, 173, 182, 202, 212, 213 · data-mtrol-roll-index
- `scripts/rolls/dharma-engine.js` · líneas 11 · sin selector propio
- `scripts/rolls/mtrol-dharma-karma.js` · líneas 9, 70, 71, 90, 91, 105 · sin selector propio
- `scripts/rolls/mtrol-rolls.js` · líneas 196, 206, 285, 300 · mtrol-chat-card
- `scripts/runtime/recovery-coordinator.js` · líneas 441 · sin selector propio
- `scripts/sheets/actors/personaje-sheet.js` · líneas 929, 933, 937, 942, 945, 949, 961, 969, 973, 977, 981, 985, 989, 993, 1001, 1005, 1009, 1013, 1018, 1038, 1042, 1046, 1050, 1054, 1062, 1066, 1074, 1078, 1082, 1123, 1127, 1137, 1141, 1149, 1153, 1157, 2046, 2047, 2765, 2766, 2768, 2780, 2781, 2782, 2804, 2805, 2807 · data-field, data-item-id, data-mtrol-disclosure, data-requirement-key, data-resource, data-slot, data-tab, data-value, data-vital, mtrol-chat-card
- `scripts/states/state-engine.js` · líneas 65, 115, 116, 118 · mtrol-chat-card
- `scripts/trade/trade-authority.js` · líneas 501, 506, 507, 509, 520 · sin selector propio
- `scripts/ui/chat-card-assets.js` · líneas 65 · sin selector propio
- `scripts/ui/chat-roll-card-renderer.js` · líneas 6, 8, 34, 286, 623 · data-mtrol-premium, mtrol-chat-card, mtrol-combat-card, mtrol-roll-card, mtrol-roll-card__art, mtrol-roll-card__breakdown, mtrol-roll-card__dice, mtrol-roll-card__formula, mtrol-roll-card__header, mtrol-roll-card__modifier-grid, mtrol-roll-card__modifier-slot, mtrol-roll-card__modifier-value, mtrol-roll-card__result, mtrol-roll-card__title, mtrol-roll-card__total
- `scripts/ui/consumable-chat-card.js` · líneas 23, 40, 41, 43 · mtrol-chat-card, mtrol-consumable-card, mtrol-consumable-card__full, mtrol-consumable-card__header, mtrol-consumable-card__resource
- `scripts/ui/destiny-chat-card.js` · líneas 1 · data-mtrol-destiny, data-mtrol-destiny-asset, mtrol-destiny-card, mtrol-destiny-card--, mtrol-destiny-card__actor, mtrol-destiny-card__art, mtrol-destiny-card__content, mtrol-destiny-card__event, mtrol-destiny-card__reset, mtrol-destiny-card__resource
- `scripts/ui/destiny-reveal.js` · líneas 5 · sin selector propio
- `scripts/ui/narrative-capability-card.js` · líneas 8 · mtrol-chat-card, mtrol-narrative-capability-card
- `scripts/ui/trade-app.js` · líneas 141 · data-action, data-item-uuid, data-role, data-step, data-trade-entry, data-trade-list
- `templates/apps/trade-app.html` · líneas 33, 45, 54, 56, 58, 59, 76, 85, 98, 99, 100 · data-action, data-confirmation, data-item-id, data-item-uuid, data-maximum, data-offered, data-role, data-step, data-trade-entry, data-trade-list

## Recursos

- assets/ui/forja/ · 21 archivos versionados.
- assets/ui/hud/ · 37 archivos versionados.
- assets/ui/hoja/ · 178 archivos versionados.
- assets/fonts/forja/ · 6 archivos versionados.

|WebP|Dimensiones verificadas|Bytes|SHA-256|
|---|---|---|---|
|R01-marco.webp|1200x682|119466|8b82426e8e444c6849e79118c0ab2bba2df649f31e05d27e71f9014eadd196c4|
|R02-NorthEast.webp|320x264|22146|b7ab2b02fc7d3258a73b549086587a4fb8dacf945e04b472b3a2bfc7c5762c1b|
|R02-NorthWest.webp|320x263|23238|3470571892a122ec699b0c775fde00829a4815d8e6e069c3005c40253863f6c3|
|R02-SouthEast.webp|320x271|22872|1b6aa06c9969970fc759d55739ac3771a1b933f9c1cbb470e257f633b4dcab01|
|R02-SouthWest.webp|320x272|23416|39d83425b2561420e4d966c15f7b499f7abd25046d3e8601b30e088543b4ef18|
|R02-variante.webp|1200x676|151588|5582fef7ec25513e11f48e6b9b357cd003ebac15fe5fe7b79e9777f2ec6ae99e|
|R04-critico.webp|512x512|103662|9de24b93bf98697ef26047e5c42041542e1dad94b58a71f0b6df539b97af544c|
|R04-curacion.webp|512x512|98292|865afc9e6490d2d0a4cd583c9eee2ea70f825c14dcee979d3b3840a61ab40a16|
|R04-defensa.webp|512x512|77170|35cb54477483e37c3640b7ae62575da574f3aef9f6f4e7b0404c264513251549|
|R04-normal.webp|512x512|81436|1686d7dd077b3a15aacccb340baf1390a16c4fecc305a7021bb38f29983c7cb8|
|R04-pifia.webp|512x512|79154|fa18632fe39a4a1a53f379d560afc14d39d430e1161652bef8becafc35fd00b2|
|R05-aro.webp|512x512|35624|b76ddd65d6453ea51bc78b4767037ef0d1d605efb6a53799f350cdebee735e70|
|R06-bonos.webp|1200x688|71406|b88e3f0a2fbb6c485e11d90f1793e235bf26de5ce732c24a4563df318f0f01ec|
|R07-tirada.webp|1200x161|28918|b1cd2ce21359891497c2ce240cbd4d81d12088363e8c5414502b492a84676bce|
|R08-d10.webp|512x512|38252|70c9bb8392bf13f074d5a5525e9eea913ad9003252d7c2b44072e79750ffe4bd|
|R09-calculo.webp|1200x118|34650|bccbc1f99929e1bc902b0e0d2f33246b5b0daa7e4d2bb9f60d64162b1f3b0dd2|
|R10-boton.webp|1200x195|42166|1b6cf7fdb6d45944597377042c89027123b08089620ccb23aa82b2ca7c69bb81|
|R11-separador.webp|1200x19|12204|73de85b9a1d9892bc8a8db03a70f3b95e886fda0a3d39b20f5538c8af455c8e3|
|R12-vs.webp|512x512|56300|d58aeeb1889d7d7646abf0769f0a612d90a5b43bc53c91884369133745792567|
|R13-espera.webp|512x512|37120|b17c120424b642c2be35b17f82d4345364119935b41940a9cc593ff5f9372032|

## Medición del render actual en Chromium 131

Se cargó la hoja styles/mtrol.css y el módulo de presentación original en un DOM aislado. Se ejecutó enhanceMtrolChatRollCard con un hechizo de total 18, un nodo dice-roll y datos simulados. Cada muestra comprende el trabajo síncrono hasta medir el rectángulo. No incluye red, decodificación, Dice So Nice ni el ajuste asíncrono de Foundry.

|Contenedor en px|Tarjeta visible en px|Mediana de 30 renders|
|---|---|---|
|240|174,22 × 348,44|1,9 ms|
|303|174,22 × 348,44|1,6 ms|
|480|174,22 × 348,44|1,4 ms|

La regla de styles/combat/combat-chat.css línea 30 aplica zoom .575 al tamaño 303 × 606. Conservar esa regla global para los mensajes anteriores. El piloto necesita un selector propio que evite doble escala y altura fija. El CSS de combate también aplica sombras. Aislar el nuevo granito sin afectar formularios ni cartas de destino. Revisar en Foundry real los tres anchos, botones y permisos antes de extender la biblioteca. No hay certificación visual todavía.
