# Protección de ramas: handoff para Juan

Estado: **no aplicada**. No hay evidencia remota de protección en `main` ni `develop` (API: "Branch not protected", 2026-12-06). Este documento es el paso a paso para configurarla desde GitHub.

## Check requerido (verificado)
- Workflow: `CI` (`.github/workflows/ci.yml`), job `test`.
- Nombre real del check en GitHub: **`npm test`** (app `github-actions`), visto en `develop@474f135`, run 47684342479, conclusión success.

## Pasos en GitHub
Settings → Branches → Add branch ruleset (o "Add classic branch protection rule"). Repetir para `main` y `develop`.

| Opción | `main` | `develop` |
| --- | --- | --- |
| Require a pull request before merging | Sí | Sí |
| Required approvals | **0** (repo unipersonal: no podés aprobar tus propios PRs) | **0** |
| Require status checks to pass | Sí: `npm test` | Sí: `npm test` |
| Require branches to be up to date | Sí | No (evita rebases constantes entre ramas de ola) |
| Require conversation resolution | Sí | Sí |
| Allow force pushes | No | No |
| Allow deletions | No | No |
| Do not allow bypassing / Include administrators | **No** (dejá el bypass de admin para emergencias) | **No** |
| Restrict who can push | No (un solo usuario) | No |

Qué evita: commits directos accidentales y merges con CI rojo. Qué no impide: que vos, como admin, fuerces un merge en una emergencia.

## Verificación después de aplicar
```
gh api repos/juanbidart10/MtRol/branches/main/protection --jq '{checks: .required_status_checks.contexts, force: .allow_force_pushes.enabled}'
gh api repos/juanbidart10/MtRol/branches/develop/protection --jq '{checks: .required_status_checks.contexts, force: .allow_force_pushes.enabled}'
```
Esperado: `checks: ["npm test"]`, `force: false`. Con un ruleset en vez de regla clásica, verificar con `gh api repos/juanbidart10/MtRol/rulesets`.

Nota: el repositorio es público.
