# DND-01: certificación runtime en Foundry aislado

Objetivo: certificar en Foundry v14 real el código funcional de PR #6 congelado en `9f34567` (QA PASS Codex R3). Nada de esto toca la instalación estable ni mundos reales.

## 1. Instalación aislada
Usar el mismo binario de Foundry v14 con **otra carpeta de datos y otro puerto**. La instalación estable no se modifica.

- Windows (app): crear un acceso directo a `FoundryVTT.exe` con destino
  `"C:\Program Files\Foundry Virtual Tabletop\FoundryVTT.exe" --dataPath="D:\FoundryRuntime\MtRolR3" --port=30001`
- Node/Linux: `node resources/app/main.js --dataPath=$HOME/FoundryRuntime/MtRolR3 --port=30001`
- Abrir `http://localhost:30001`. Si pide licencia, es la misma; no se crea otra instalación.
- Cerrar la instancia estable mientras se prueba si ambas comparten puerto o licencia en uso.

## 2. Sistema en la rama y SHA exactos
```
cd <dataPath>/Data/systems
git clone --branch wave1/dnd01-internal https://github.com/juanbidart10/MtRol.git mtrol
cd mtrol
git config core.autocrlf false
git checkout 9f34567
git rev-parse --short HEAD   # debe imprimir 9f34567
```
La carpeta debe llamarse `mtrol` (id del sistema). Si la rama tiene commits posteriores de solo documentación, `git diff 9f34567 origin/wave1/dnd01-internal -- . ':!docs'` debe salir vacío.

## 3. Mundo de prueba
- Crear mundo `mtrol-dnd-runtime`, sistema MtRol. **Ningún módulo activo** (Item Piles, Dice So Nice, etc. desactivados).
- Una Scene `Runtime` con grilla, activada.

## 4. Usuarios
| Usuario | Rol | Uso |
| --- | --- | --- |
| GM-A | Gamemaster | Primary GM (entra primero) |
| GM-B | Gamemaster | Primary de reemplazo |
| P1 | Player | Owner de Runtime A |
| P2 | Player | Owner de Runtime A (Owner/Owner) |
| P3 | Player | Owner de Runtime B (contraparte de Trade) |
Cada usuario en un perfil de navegador distinto o ventana privada distinta. Primary = GM activo con menor id; verificar con `game.users.activeGM?.name` en consola.

## 5. Fixtures (crear como GM-A)
Actor `Runtime A` (tipo `personaje`, permisos: P1 Owner, P2 Owner). Actor `Runtime B` (tipo `personaje`, P3 Owner). Ambos con token en la Scene, adyacentes.

Items tipo `objeto` en `Runtime A` (campo `system.slot`):
| Nombre | `system.slot` | `system.cantidad` | Uso |
| --- | --- | --- | --- |
| Casco Uno | `cabeza` | 1 | equipar / desequipar |
| Casco Dos | `cabeza` | 1 | reemplazo |
| Espada | `manoDer` | 1 | mano |
| Escudo | `manoIzq` | 1 | mano izquierda |
| Botas | `pies` | 1 | Trade / Ground |
| Pociones | (vacío) | 5 | drop incompatible |

Consola de inspección (cualquier GM):
```
a = game.actors.getName("Runtime A");
a.system.equipamiento;                                   // slots
a.items.filter(i => i.system.equipado).map(i => i.name); // flags
Object.values(a.flags.mtrol?.transactionRuntime?.receipts ?? {}).filter(r => r.command === "equipment.transition").map(r => [r.transactionId, r.status]);
```
Invariante en cada paso: cada slot referencia un Item con `equipado=true`, ningún Item `equipado=true` sin slot, y ningún Item equipado tiene reserva Trade/Ground activa.

## 6. Procedimiento
Marcar cada caso PASS/FAIL y recargar (F5) todos los clientes al final de cada bloque para verificar persistencia.

**A. Equipamiento básico (P1)**
- [ ] A1 Arrastrar Casco Uno al slot cabeza: queda equipado.
- [ ] A2 Arrastrarlo de vuelta al inventario: slot vacío, `equipado=false`.
- [ ] A3 Con Casco Uno equipado, soltar Casco Dos en cabeza: reemplazo, solo Casco Dos equipado.
- [ ] A4 Soltar Espada en `pies` y Pociones en cualquier slot: rechazo con aviso, sin cambios.
- [ ] A5 F5 en todos: estado idéntico.

**B. Permisos**
- [ ] B1 P3 abre la hoja de Runtime A (solo observador si se le da Limited): no puede equipar.
- [ ] B2 GM-A equipa/desequipa en Runtime A: funciona.

**C. Concurrencia**
- [ ] C1 GM-A y P1 sueltan a la vez Casco Uno y Casco Dos en cabeza: un único Casco equipado, sin mezcla.
- [ ] C2 P1 y P2 (ambos Owner) lo mismo: idem.
- [ ] C3 P1 abre dos hojas de Runtime A (hoja + token) y suelta en ambas casi a la vez: un único resultado.
- [ ] C4 P1 equipa Espada mientras P2 la desequipa: estado final coherente.

**D. Reservas en ambos órdenes**
- [ ] D1 Trade primero: P1 abre Trade con Runtime B (token objetivo adyacente) y pone Botas en la oferta; luego intenta equiparlas: rechazo `EQUIPMENT_ITEM_RESERVED`.
- [ ] D2 Equipar primero: P1 equipa Botas; luego intenta ofrecerlas en Trade: rechazo (`RESERVATION_ITEM_EQUIPPED` o validación de oferta).
- [ ] D3 Ground: con Botas desequipadas, arrastrarlas al canvas (drop Q=1) y, durante el PENDING, intentar equiparlas: rechazo. Con Botas equipadas, intentar soltarlas al canvas: rechazo.
- [ ] D4 Invariante del punto 5 verificada tras D1-D3 en consola de GM-A.

**E. ACK perdido y replay**
En la consola de GM-A (Primary), descartar la próxima respuesta:
```
const _emit = game.socket.emit.bind(game.socket); let drop = 1;
game.socket.emit = (ns, p, ...r) => { if (ns === "system.mtrol" && p?.action === "mtrolSocketResponse" && drop-- > 0) { console.warn("ACK descartado", p); return; } return _emit(ns, p, ...r); };
```
- [ ] E1 P1 equipa Espada. A los 30 s P1 ve aviso de resultado incierto (sin reintento automático). En GM-A la Espada quedó equipada y hay un único receipt `completed`.
- [ ] E2 P1 repite la misma acción: no se duplica ni se crean flags inconsistentes.
- [ ] E3 Restaurar: `game.socket.emit = _emit` (o F5 en GM-A).

**F. Recovery automático ante cambio de Primary**
GM-A y GM-B conectados. En la consola de GM-A, cortar a mitad de la transición (después de escribir el slot, antes de los flags):
```
Hooks.once("updateActor", actor => { if (actor.name === "Runtime A") location.href = "about:blank"; });
```
- [ ] F1 P1 equipa Escudo. GM-A se desconecta. GM-B pasa a Primary y reconcilia **sin otro drop**: slots y flags coherentes, receipt terminal.
- [ ] F2 Repetir con GM-B solo y sin GM-A: cerrar GM-B a mitad (mismo hook en GM-B), reabrir GM-B: al cargar, estado coherente sin tocar nada (reinicio de GM).
- [ ] F3 F5 de GM-B dos veces seguidas: recovery idempotente, sin escrituras nuevas (receipts sin cambios).
- [ ] F4 Sin ningún GM conectado, P1 intenta equipar: rechazo limpio, nada escrito.

## 7. Evidencia a devolver
Por caso: PASS/FAIL, captura de consola de las tres líneas de inspección, y para FAIL los `reasonCode` y receipts. Cierre: `DND_RUNTIME_PASS` o lista de FAIL.

## Repetición incremental F1 (R4)
Solo tras autorización de nueva versión de prueba. Baseline: los 21 PASS de `9f34567` se conservan; solo se repite F1 + smoke F2–F4.
1. Cerrar la instancia aislada (`--dataPath=C:\FoundryRuntime\MtRolR3 --port=30001`) y todas las sesiones CDP.
2. Actualizar **solo** la carpeta del sistema:
   ```
   cd C:\FoundryRuntime\MtRolR3\Data\systems\mtrol
   git fetch origin wave1/dnd01-internal
   git checkout <SHA_R4>
   git rev-parse --short HEAD   # debe imprimir <SHA_R4>
   git diff --stat 9f34567 <SHA_R4> -- . ':!docs' ':!tests'   # solo scripts/core/ready.js
   ```
   Mundo, usuarios, fixtures y módulos sin cambios.
3. Reiniciar Foundry, abrir `mtrol-dnd-runtime`, conectar GM-A, GM-B y P1 (F5 en todos para cargar el SHA).
4. F1 exacto: GM-A Primary, GM-B conectado; instalar en GM-A el mismo hook `updateActor` que navega fuera; P1 equipa Escudo; verificar estado parcial (manoIzq persistido, `equipado=false`, receipt `applying`); GM-A se desconecta. Sin ningún otro drop ni recarga, en ≤ 5 s en GM-B: manoIzq = Escudo, `equipado=true`, receipt `completed` (`result.recovered=true`), sin warnings de recovery.
5. Smoke: F2 (reinicio de GM), F3 (F5 de GM-B ×2 sin escrituras nuevas), F4 (sin GM, rechazo limpio).
6. Evidencia: SHA, capturas de flags/receipt antes y después, consola de GM-B (sin `authority change recovery failed`).

## Repetición incremental R5
Solo tras autorización. Mismo entorno y pasos 1–3 de R4 con `<SHA_R5>` (`git diff --stat <SHA_R4> <SHA_R5> -- . ':!docs' ':!tests'`: `scripts/core/ready.js` y `scripts/runtime/{recovery-coordinator,transaction-coordinator,receipt-store,runtime-repository,actor-runtime-repository}.js`).
1. En GM-A y GM-B: `game.mtrol.debug.setLevel("info")` (línea observable `RECOVERY | recovery pass started`).
2. F1–F4 como en R4 (F1: exactamente una línea `recovery pass started {reason: "primary-acquired"}` en GM-B).
3. GM-A Primary: P1 se desconecta y reconecta → ninguna línea `recovery pass started` en GM-A ni GM-B.
4. GM-B Primary (GM-A fuera): conectar un GM secundario (id mayor que GM-B) → ninguna línea en GM-B.
5. Relevo GM-A ↔ GM-B: desconectar GM-A → una línea en GM-B; reconectar GM-A → una línea en GM-A (arranque) y ninguna en GM-B.
6. Evidencia: SHA, consola de ambos GMs, receipts antes/después.
