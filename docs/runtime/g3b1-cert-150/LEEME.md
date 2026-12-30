# G3B1-CERT-01 automatizada (develop 37c80d2)

Estado: ejecutada el 30/12/2026, ver `RESULTADO.md`. **Los archivos de esta carpeta son la primera versión.** La que se ejecutó tiene correcciones (cierre ordenado de Foundry, `danio` numérico, PASS falsos en A01, A02 y A12, sondas X1 y X2) y está en la PC de QA, `C:/FoundryRuntime/MtRolFrenteA-QA/harness/g3b1-150`.

1. Sistema: copia propia de develop en 37c80d2 (`git rev-parse HEAD` = 37c80d2bc6154149a8937239a42000910f9de059) en `C:/FoundryRuntime/MtRolFrenteA-QA/sys-g3b1`. No reutilizar ni modificar `sys-dirtok`.
2. Datos: `data-g3b1-a`, `-b1`, `-b2`, `-c` en la misma carpeta, con la estructura de `data-dirtok` (Config y enlace `Data/systems/mtrol` a `sys-g3b1`). Son carpetas nuevas: si alguna ya existe, parar y avisar.
3. Definir `PW_BASE` como URL `file:///…/node_modules/` (con barra final) de una carpeta que tenga `playwright-core`. Correr: `SHA=37c80d2 G=A node run.mjs`, y lo mismo con B1, B2 y C. Pueden ir en paralelo (puertos 30021 a 30024). El mundo base se copia y se verifica por hash antes de usarlo.
4. Evidencia: `C:/FoundryRuntime/QA/evidencia/g3b1-cert-150/<grupo>/resultado.json`.

Estados: PASS, CONTENIDO (nada perdido ni duplicado, pero queda bloqueado para revisión; no es PASS), FAIL, DATOS, PERDIDA, DUPLICADO, BLOCKED (frontera no alcanzada), ERROR (arnés), DATO (sonda).

Prohibido: mundos productivos, puertos 30000 y 30012, matar procesos ajenos, borrar `plat01a.lock*`, falsificar flags o recibos, restaurar encima de un mundo existente, cortar Foundry de golpe.
Quedan BLOCKED por diseño: corte abrupto del servidor (F15-b), escritor viejo vivo tras el relevo (F13-a{k}.2) y A→B→A en el mismo tick (F13-b). El agregado máximo es PARTIAL.

## PR #103 (ST-H1) y PR #104 (LEDGER-AUTH-01): `st.mjs`
- `G=T SHA=9b991b5` (puerto 30025, `data-g3b1-t`, sistema `sys-st` en 9b991b5): casos H1-1 a H1-7. RETENIDO = el total no cierra pero el sistema lo declara para revisión del GM.
- `G=L SHA=177faf0` (30026, `data-g3b1-l`, `sys-led` en 177faf0): relevo del GM justo antes de guardar una reserva.
- `G=K SHA=37c80d2` (30027, `data-g3b1-k`, `sys-g3b1`): el mismo caso sin el arreglo, como control. Ahí se espera FAIL en LA; si da PASS, el caso L no demuestra nada.
