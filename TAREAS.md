# Tareas

Solo se hacen las tareas de **Aprobadas**. Las **Propuestas** esperan decisión del propietario.

## Aprobadas

1. **Documentar los kernels de `resize`:** compresión y halos de cada opción, resultado idéntico entre navegadores y cuándo la reducción al decodificar evita el paso final. En README, `docs/DESIGN.md` y JSDoc.
2. **`rotate(grados)`:** rotación de 90, 180 y 270 grados, además de la automática por EXIF.
3. **`fit: 'cover'` con recorte:** segunda forma de ajustar, con posición configurable.
4. **Empaquetado como librería:** tipos `.d.ts` y punto de entrada listo para usar. Publicar en npm necesita permiso aparte.

## Propuestas

1. **CI en GitHub Actions:** correr lint, pruebas unitarias, build, `lint:package` y E2E en Chromium, Firefox y WebKit en cada PR.
2. **Recorte inteligente `entropy`/`attention`:** investigar `smartcrop` del motor y añadirlo solo con paridad verificable contra Sharp; si no es posible, documentar el límite exacto.
3. **Completar `fit` geométrico:** evaluar e implementar `contain`, `fill` y `outside`, con posición/fondo cuando aplique y pruebas byte-exactas.
4. **WebP animado:** preservar todos los frames al procesar o exportar animaciones; si el motor no lo permite, rechazarlas o documentar explícitamente la salida de un solo frame.
5. **Auditoría medida de peso y arranque:** medir WASM, compresión, caché, preheat y primer uso; proponer mejoras solo con antes/después en los tres navegadores.
