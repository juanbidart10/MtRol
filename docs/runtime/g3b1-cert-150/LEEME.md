# G3B1-CERT-01 automatizada (develop 37c80d2)

Estado: escrita el 30/12/2026, **todavía sin ejecutar** (la PC estaba desconectada). Los primeros errores pueden ser del arnés y no de MtRol: verificar antes de declarar un FAIL.

1. Sistema: copia propia de develop en 37c80d2 (`git rev-parse HEAD` = 37c80d2bc6154149a8937239a42000910f9de059) en `C:/FoundryRuntime/MtRolFrenteA-QA/sys-g3b1`. No reutilizar ni modificar `sys-dirtok`.
2. Datos: `data-g3b1-a`, `-b1`, `-b2`, `-c` en la misma carpeta, con la estructura de `data-dirtok` (Config y enlace `Data/systems/mtrol` a `sys-g3b1`). Son carpetas nuevas: si alguna ya existe, parar y avisar.
3. Definir `PW_BASE` como URL `file:///…/node_modules/` (con barra final) de una carpeta que tenga `playwright-core`. Correr: `SHA=37c80d2 G=A node run.mjs`, y lo mismo con B1, B2 y C. Pueden ir en paralelo (puertos 30021 a 30024). El mundo base se copia y se verifica por hash antes de usarlo.
4. Evidencia: `C:/FoundryRuntime/QA/evidencia/g3b1-cert-150/<grupo>/resultado.json`.

Estados: PASS, CONTENIDO (nada perdido ni duplicado, pero queda bloqueado para revisión; no es PASS), FAIL, DATOS, PERDIDA, DUPLICADO, BLOCKED (frontera no alcanzada), ERROR (arnés), DATO (sonda).

Prohibido: mundos productivos, puertos 30000 y 30012, matar procesos ajenos, borrar `plat01a.lock*`, falsificar flags o recibos, restaurar encima de un mundo existente, cortar Foundry de golpe.
Quedan BLOCKED por diseño: corte abrupto del servidor (F15-b), escritor viejo vivo tras el relevo (F13-a{k}.2) y A→B→A en el mismo tick (F13-b). El agregado máximo es PARTIAL.
