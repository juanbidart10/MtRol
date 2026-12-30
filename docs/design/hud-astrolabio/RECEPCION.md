# HUD Astrolabio — Acta de recepción del paquete

Fecha: 2026-12-19 · Rama: `wave3/hud-astrolabio` (apilada sobre `wave3/hud-visual` `4fbdd77`, PR #23) · Estado: **recibido y verificado, sin integración runtime**.

## Paquete original

| Campo | Valor |
| --- | --- |
| Nombre | `MT-HUD-MASTER.zip` (Dirección lo cita también como `MT-HUD.MASTER.ZIP`; es el mismo paquete aprobado) |
| Ubicación | carpeta del proyecto `hud-astrolabio/MT-HUD-MASTER.zip` (fuera del repo, se conserva intacto; no se copia el ZIP al repo) |
| Tamaño | 8 858 372 bytes (9 286 163 bytes descomprimido) |
| SHA-256 | `4afb7e9c54d38fcb524ed6a7f08d3471963cef9c221034a29e31453f68369017` |
| Entradas | 53 = 2 directorios (`arte/`, `referencia/`) + 51 archivos (50 inventariados en `SHA256SUMS` + el propio `SHA256SUMS`) |
| Integridad ZIP | `unzip -t`: sin errores |
| SHA256SUMS | **50/50 OK**, tanto en la extracción temporal como en esta copia del repo (`sha256sum -c SHA256SUMS` desde este directorio). SHA-256 de `SHA256SUMS`: `1bf994ee1523eeca061c2c7fe3a3877c19d96d6c05b1ce716fa3c3064fddedd0` |

Verificación reproducible:

```sh
cd docs/design/hud-astrolabio && sha256sum -c SHA256SUMS   # 50 líneas ": OK"
```

## Contenido y separación

| Ruta | Archivos | Rol |
| --- | --- | --- |
| `MASTER.md`, `CONTRATO.md`, `geometria.json` | 3 | Contrato visual/funcional aprobado y geometría base (1280 × 400, medida en tema violeta). Normativos. |
| `arte/` | 37 (24 WebP + 13 SVG) | **Fuente única de piezas definitivas.** Solo en la fase de implementación se copiarán byte a byte a una ruta runtime (propuesta: `assets/ui/hud/astrolabio/`), con test que compare sus SHA-256 contra `SHA256SUMS`. Este directorio no se carga en runtime. |
| `referencia/` | 10 (9 PNG 1280 × 400 + `MT-HUD-Interactivo.html`) | **Solo referencia.** Maqueta y capturas para comparación visual. Nunca se empaquetan ni se cargan como interfaz del sistema; sus datos (catálogo, retratos, costes, cooldowns, atajos de prueba) son simulados. |

Inspección de seguridad (solo lectura): los 13 SVG de `arte/` no contienen `<script>`, manejadores `on*`, `@import` ni referencias externas. El HTML de referencia contiene un script de simulación local (localStorage, sin red); se leyó como texto y no se ejecutó dentro del repo.

## Observaciones de recepción

- Ningún archivo existente del repo fue sobrescrito: `docs/design/` no existía en la base.
- El empaquetado de releases (`mtrol.zip`) es manual. Antes de cualquier release, `docs/design/hud-astrolabio/referencia/` (y, en general, `docs/`) debe excluirse del ZIP del sistema para cumplir «no empaquetar el HTML ni las capturas». Pendiente de Dirección (ver `PLAN-INTEGRACION.md`, D-12).
- Este directorio es inmutable: cualquier cambio de arte o contrato requiere un paquete nuevo aprobado por Dirección.
