# Tareas

Solo se hacen las tareas de **Aprobadas**. Las **Propuestas** esperan decisión del propietario.

## Aprobadas

1. **WebP animado:** preservar todos los frames al procesar o exportar animaciones; si el motor no lo permite, rechazarlas o documentar explícitamente la salida de un solo frame.
2. **Recorte inteligente `entropy`/`attention`:** investigar `smartcrop` del motor y añadirlo solo con paridad verificable contra Sharp; si no es posible, documentar el límite exacto.

## Propuestas

1. **CI en GitHub Actions:** correr lint, pruebas unitarias, build, `lint:package` y E2E en Chromium, Firefox y WebKit en cada PR.
