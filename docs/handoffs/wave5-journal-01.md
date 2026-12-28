# Handoff — JOURNAL-01 · Diario del Personaje

```
TASK: JOURNAL-01
REVISION: R1
BASE_SHA: cf456737eb0adc6d81010a0173c4bce35c7254c4
HEAD_SHA: b82521858c978cb3146d5c793979bcf7b823f93d (código; después sólo documentación)
STATUS: JOURNAL-01_READY_FOR_QA (riesgo MEDIO)
DELTA:
- scripts/ui/character-journal.js: resolveCharacterJournal, openCharacterJournal, configureCharacterJournal, bindCharacterJournalTrigger, registerCharacterJournalHooks.
- styles/ui/character-journal.css: tema bajo .mtrol-character-journal. assets/ui/diario/: papiro (entregado) y cuero (entregado, corregido para que la repetición no muestre la unión).
- personaje-sheet.js (+import, +1 llamada), core/hooks.js (+1 registro), mtrol.css (+1 import), personaje-sheet.html (botón provisorio).
- Cambios respecto del ZIP entregado: selectores según el DOM de 14.365, DialogV2 en vez de window.prompt, sin escuchar renderApplicationV2, hooks registrados una vez, aviso único al jugador.
TESTS:
- Focalizados: tests/character-journal.test.mjs 18/18 (J01–J15)
- CI: npm test success @ a3c37d7 y @ b825218
- Runtime Foundry 14.365, un GM y dos jugadores: F1–F10 PASS @ a3c37d7; visual y aislamiento repetidos @ b825218 (sólo cambió CSS)
CONTRACTS:
- Única escritura: flags.mtrol.characterJournalId del Actor, sólo desde un GM. Nunca escribe JournalEntry, páginas ni ownership.
- OBSERVER se comprueba antes de abrir: JournalEntrySheet declara viewPermission NONE y no lo hace.
- Un vínculo explícito roto no cae en la búsqueda por nombre; con duplicados no se elige.
- El tema vive en un WeakSet hasta cerrar la hoja; no se modifica ningún prototipo.
RISKS:
- Foundry envía todos los JournalEntry a todos los clientes: un jugador puede leerlos desde la consola. Es del núcleo, previo a esta tarea.
- «Mostrar a jugadores» forzado concede lectura temporal en ese cliente; mientras dura, el libro también abre.
- Un módulo que reemplace la hoja por una que no derive de JournalEntrySheet no recibe el tema de forma permanente.
- El editor de página es otra ventana y conserva el aspecto nativo.
- No probado: textos nativos en español, desacoplar con el CSS final, módulos externos, lector de pantalla.
NEXT:
- QA independiente. Ficha nueva: poner data-mtrol-open-journal en el <button> de su libro y quitar .mtrol-journal-book de plantilla y CSS.
BLOCKERS:
- La ficha nueva (libro definitivo) y la biblioteca visual compartida no están en el repositorio.
```
