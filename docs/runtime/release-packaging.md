# Empaquetado de `mtrol.zip` (D-12 / AST-08)

Herramienta: `tools/release/build-package.mjs` (Node 22, sin dependencias). Arma el paquete **desde un commit fijado** (`git ls-tree` + `git cat-file`), nunca desde el working tree. **No publica, no sube y no crea tags ni releases**: la publicación sigue reservada a la autorización humana (D-11).

## Política
- Allowlist y exigencias: `tools/release/package-manifest.json` (`system.json`, `template.json`, `scripts/`, `models/`, `templates/`, `styles/`, `lang/`, `assets/`, `packs/`).
- Exclusiones fijas en código (`FORBIDDEN_PACKAGE_PATTERNS`), que se aplican aunque el manifiesto incluya la ruta: `docs/`, `tests/`, `tools/`, `.github/`, cualquier `.zip`, `referencia/`, `MT-HUD-Interactivo.html`, `SHA256SUMS`, `RECEPCION.md`, `PLAN-INTEGRACION.md`, `BRIEF-*.md`.
- El filtro de HTML es por ruta: las plantillas `templates/**/*.html` son runtime y son obligatorias.
- Obligatorios: los 37 assets de `assets/ui/hud/astrolabio/` (todo lo que haya en el árbol bajo ese prefijo), todas las plantillas y todo lo que referencia `system.json` (esmodules, styles, languages, media).
- Symlinks y submódulos dentro de raíces incluidas: rechazo (`PACKAGE_UNSUPPORTED_ENTRY`).
- ZIP determinista (fecha fija 1980-01-01, orden alfabético, nombres UTF-8). El mismo commit produce el mismo SHA-256. Sin ZIP64: si se excede, falla cerrado.

## Uso
```
node tools/release/build-package.mjs list   --sha <commit>
node tools/release/build-package.mjs build  --sha <commit> --out <dir fuera del repo>
node tools/release/build-package.mjs verify --sha <commit> --zip <ruta/mtrol.zip>
```
`build` escribe `mtrol.zip`, `mtrol.zip.inventory.json` (commit, versión, SHA-256 y tamaño por archivo y del ZIP) y `mtrol.zip.sha256`. Nunca sobrescribe (`PACKAGE_OUTPUT_EXISTS`). Después de escribir, relee el ZIP y lo verifica contra el commit.

`verify` sirve también para un ZIP armado a mano. Detecta `EXTRA_ENTRY`, `MISSING_ENTRY`, `CONTENT_MISMATCH`, `NESTED_ARCHIVE`, `DUPLICATE_ENTRY` y `UNSAFE_PATH`.

Salida: exit 0 = PASS, 1 = FAIL de verificación, 2 = error de uso o de entrada.

## Comprobación independiente del artefacto
```
unzip -tq mtrol.zip
unzip -Z1 mtrol.zip | grep -E '^(docs/|tests/|tools/)|\.zip$|MT-HUD-Interactivo\.html|referencia/'   # debe estar vacío
sha256sum mtrol.zip   # debe coincidir con mtrol.zip.sha256 y con el inventario
```
Registrar el commit, el SHA-256 y el tamaño en el handoff de release.

Referencia (no es un candidato de release): `develop@17d0f18` → 484 archivos, 287 532 291 bytes, SHA-256 `8f8525fb2dcbfc883596bf023b18b0616d4b64d2100979d4b79c62759c4698f4`, verify PASS, `unzip -t` sin errores.

## Pruebas
`tests/release-package-contents.test.mjs` (D12-01..12) corre en CI con `npm test`. Valida la política sobre el árbol real de `HEAD` y cubre, con repositorios temporales: archivo sobrante, recurso ausente, ZIP anidado, duplicado, contenido divergente, ruta insegura, cambios del working tree ignorados, reproducibilidad, no sobrescritura, falla cerrada sin ZIP y symlink.

## R2 — correcciones de la QA de Codex sobre d2c2476

**D12-F01, dependencias runtime.** La validación ya no depende del árbol del propio commit. Antes de escribir el ZIP, el paquete se valida por contenido:
- `tools/release/required-runtime-files.json` es el inventario nominal independiente: los 37 assets del Astrolabio con su ruta y su SHA-256, tomados de develop@17d0f18. Un asset ausente da `REQUIRED_NOMINAL_MISSING` y uno sustituido da `REQUIRED_NOMINAL_MISMATCH`. Un cambio aprobado de esos assets tiene que actualizar este archivo en el mismo PR.
- Grafo de módulos ES desde `system.json.esmodules`: cubre imports estáticos, `export … from` e `import("…")` literales. Un destino local ausente da `MODULE_REFERENCE_MISSING`.
- Cadena de `@import` CSS desde `system.json.styles`. Un destino ausente da `STYLE_REFERENCE_MISSING`.
- Referencias a `systems/<id>/…` en JS y CSS, sean literales o con el id interpolado (`systems/${game.system.id}/templates/…`). En las plantillas se revisan `src`, `href`, `data-src`, `poster`, los parciales `{{> "…"}}` y `url()`. Un destino ausente da `RUNTIME_REFERENCE_MISSING`. Un `placeholder` o un texto de ejemplo no cuenta como dependencia.
- Límite declarado: las rutas armadas en tiempo de ejecución con más de una interpolación no se pueden ver estáticamente.
- Por esta validación entra en el paquete `mt emblem signature.png`, de la raíz. `templates/actors/personaje-sheet.html` lo carga por `src` y antes faltaba en el ZIP.

**D12-F02, coherencia estructural del ZIP.** `readZip` comprueba:
- EOCD sin bytes sobrantes y directorio central contiguo dentro de sus límites (`cdOffset + cdSize == EOCD`).
- Que la cabecera local coincida con el directorio central en nombre, flags, método, CRC y tamaños.
- Que no haya data descriptors, ZIP64, cifrado, solapamientos ni bytes sin cuenta.

Cualquier divergencia da un error de integridad explícito: `ZIP_UNREADABLE` con el detalle (`ZIP_LOCAL_CENTRAL_MISMATCH`, `ZIP_CENTRAL_DIRECTORY_BOUNDS`, `ZIP_TRAILING_BYTES` o `ZIP_UNACCOUNTED_BYTES`).

**D12-F03, SHA inmutable.** La CLI trabaja por defecto en `--mode release`. En ese modo, `--sha` exige un SHA completo de 40 caracteres hex en minúsculas que resuelva a sí mismo; si no, falla con `PACKAGE_REF_NOT_IMMUTABLE` y exit 2. `--mode dev` acepta refs móviles, pero el inventario queda con `certifiable: false`. El inventario registra `requestedRef` y el `commit` resuelto.

**D12-F04, builder fijado.** El inventario (schema 2) registra:
- `builder.commit` y `builder.toolsTree` (el árbol de `tools/release`).
- `builder.clean`.
- `builder.node`.
- `builder.policy`, con el SHA-256 del manifiesto y del inventario nominal, y `builder.policySha256`.

El modo release rechaza un builder con cambios o archivos sin seguimiento en `tools/release` (`PACKAGE_BUILDER_DIRTY`) y rechaza `--manifest` (`PACKAGE_MANIFEST_OVERRIDE`). `compare --a inv1.json --b inv2.json` declara dos builds equivalentes solo si coinciden el commit, la política, el árbol del builder, la versión de Node y el digest del ZIP.

**D12-F05.** El symlink se crea como entrada `120000` en el índice de git, sin symlink del sistema operativo, así que la prueba corre en cualquier plataforma (R2-14). D12-12 queda como estaba.

Pruebas: `tests/release-package-r2.test.mjs` (R2-01 a R2-14, 30 casos).
