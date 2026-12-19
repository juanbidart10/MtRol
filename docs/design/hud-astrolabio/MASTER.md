# MTROL System 1.5 · Astrolabio aprobado

Claude Code, actuá como MASTER del sistema Foundry VTT de MTROL. Integrá la maqueta aprobada respetando el contrato adjunto. El proyecto MT Web queda fuera del alcance.

1. Leé CONTRATO.md, geometria.json y las instrucciones vigentes del repositorio. Abrí referencia/MT-HUD-Interactivo.html en un navegador y contrastá las nueve capturas. Verificá el inventario SHA256SUMS. Usá arte/ como única fuente de piezas definitivas.
2. Informá rama, base, HEAD, worktree, versión de Foundry y estado real del frente HUD-01 y API-01. Localizá el trabajo existente, incluido el PR #15 si sigue vigente. Revisá el último QA de Wave 3 relevante. Evitá duplicar implementaciones y preservá los cambios ajenos. Si hay diferencias entre ramas, documentá cuál integrás y por qué.
3. Identificá por archivo y función cómo la ficha resuelve personaje, familia, acciones, disponibilidad, oposición, costes, tiradas y resultados. Implementá por separado presentación, configuración y adaptación al flujo vigente. Si falta un contrato, aislá la dependencia y avanzá con las partes independientes. No inventes reglas para cubrir huecos.
4. Ejecutá las pruebas de CONTRATO.md, registrá resultados y evidencias por SHA. Dejá el cambio listo para QA independiente de Codex. Entregá resumen de archivos, decisiones, desviaciones, pruebas, limitaciones, instrucciones de reproducción y reversión. Distinguí pruebas automatizadas de runtime real. No certifiques un entorno que no ejecutaste.
5. Esta entrega cubre implementación y pruebas en desarrollo. Dejá merge y publicación para una decisión posterior de Bauti.
