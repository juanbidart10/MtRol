# Protección de ramas (preparada, pendiente de aplicar)

Juan tiene permisos de admin. Aplicar en GitHub → Settings → Branches (o por API) después de mergear `wave0/ci`, para que exista el check `npm test`.

| Regla | `main` | `develop` |
| --- | --- | --- |
| Requerir PR | Sí (0 aprobaciones: proyecto unipersonal) | Sí |
| Check requerido | `npm test` (strict) | `npm test` |
| Conversaciones resueltas | Sí | Sí |
| Force-push | Bloqueado | Bloqueado |
| Borrado | Bloqueado | Bloqueado |
| Aplica a admins | No (emergencias) | No |

API equivalente (por rama):
```
gh api -X PUT repos/juanbidart10/MtRol/branches/<rama>/protection --input proteccion.json
```
```json
{"required_status_checks":{"strict":true,"contexts":["npm test"]},
 "enforce_admins":false,
 "required_pull_request_reviews":{"required_approving_review_count":0},
 "restrictions":null,"allow_force_pushes":false,"allow_deletions":false,
 "required_conversation_resolution":true}
```
Nota: el repositorio es público.
