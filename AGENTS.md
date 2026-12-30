# Gin

Librería en TypeScript que procesa imágenes JPEG, PNG y WebP dentro del navegador, con un motor libvips en WebAssembly y Web Workers. API inspirada en Sharp; proyecto independiente y no oficial. El diseño está en `docs/DESIGN.md` y el uso en `README.md`.

## Estructura

- `src`: API, pool de workers, mensajes y demo.
- `engine`: motor recortado y su enlace; van juntos y sus hashes están en `engine/README.md`.
- `e2e`: pruebas en navegadores reales. `scripts`: benchmark, motor e imágenes de prueba.
- `licenses` y `THIRD_PARTY_NOTICES.md`: licencias de terceros.

## Comandos

    npm ci
    npm run lint
    npm test
    npm run build
    npm run test:e2e

`test:e2e` prueba Chromium, Firefox y WebKit. Córrelo si cambia la API, el worker, el motor, la demo o una dependencia.

## Reglas

- Haz la tarea aprobada. Si encuentras otro problema, anótalo en `TAREAS.md`.
- Puedes agregar, cambiar o quitar dependencias si la tarea lo necesita. Explica por qué, fija la versión y actualiza licencias y avisos.
- Funciona sin servidor: las imágenes no salen del navegador.
- Una función nueva o un defecto corregido lleva su prueba.
- Afirma solo lo que comprobaste. Una mejora de rendimiento se demuestra midiendo antes y después.
- Conserva las licencias y el crédito a Sharp, libvips y wasm-vips.
- Usa imágenes sintéticas. Nunca subas fotos reales, claves ni datos personales, ni menciones proyectos ajenos a Gin.
- El código, el README y `docs` van en inglés.

## Git

- Trabaja en una rama por tarea y súbela al avanzar y antes de terminar.
- Al terminar abre un PR: qué cambió, qué pruebas pasaron y qué falta.
- Si todas las pruebas pasan, intégralo en main, borra la rama y sigue con la siguiente tarea aprobada de `TAREAS.md`.
- Si algo falla dos veces, anótalo en `TAREAS.md` y pasa a la siguiente.
- Haz solo tareas aprobadas. Si se acaban, detente y propón hasta 5.
- Nunca hagas force push a main.
- Pregunta antes de gastar dinero, publicar en npm o borrar algo irrecuperable.
