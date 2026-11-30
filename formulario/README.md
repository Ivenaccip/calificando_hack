# Formulario de Google + correo

Los participantes llenan un formulario (liga, nombre y correo) y en unos minutos reciben por correo su calificación con el PDF adjunto. No necesitan cuenta de GitHub.

## Cómo funciona

```text
Participante ── llena el formulario de Google
                    │
                    ▼
      Script de Google (Codigo.gs, vive en tu cuenta)
        1. revisa los límites (3 por correo, 50 al día)
        2. le pide a GitHub que califique la liga  ──►  flujo "Calificar sitio" (el mismo de siempre:
                                                         mide, cinco especialistas, reporte y PDF)
        3. cada minuto pregunta si ya terminó      ◄──  resultado + PDF
        4. manda el correo desde tu Gmail, con el PDF adjunto
        5. anota todo en la hoja "Registro"
```

- **El correo de la persona nunca llega a GitHub.** Se queda en tu hoja de Google. A GitHub solo viajan la liga, el nombre y un identificador.
- Los correos salen de **tu cuenta de Gmail** (la cuenta donde instales el script). No hay que contratar ningún servicio de correo.
- El script crea solo el formulario y la hoja de registro. Tú no tienes que armarlos a mano.

## Instalación (unos 10 minutos, una sola vez)

### Paso 1. Crea una llave de GitHub

La llave le permite al script lanzar el flujo y descargar el resultado. Solo sirve para este repositorio.

1. En GitHub: tu foto → **Settings** → **Developer settings** (hasta abajo) → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. **Token name:** `Formulario califica tu sitio`. **Expiration:** el máximo que te deje (anota la fecha: ese día hay que renovarla).
3. **Repository access:** *Only select repositories* → `calificando_hack`.
4. **Permissions** → *Repository permissions* → **Actions: Read and write**. Nada más.
5. **Generate token** y copia la llave (empieza con `github_pat_`). Solo se muestra una vez.

### Paso 2. Pega el script en Google

1. Entra a <https://script.google.com> con la cuenta de Gmail desde la que quieres que salgan los correos → **Nuevo proyecto**. Ponle nombre, por ejemplo `Califica tu sitio`.
2. Borra lo que trae el editor y pega todo el contenido de [`Codigo.gs`](Codigo.gs) (en GitHub, abre el archivo y usa el botón *Copy raw file*). Guarda con el ícono del disquete.
3. A la izquierda, entra al engrane **Configuración del proyecto** → baja a **Propiedades de la secuencia de comandos** → **Agregar propiedad**:
   - Propiedad: `TOKEN_GITHUB`
   - Valor: la llave que copiaste en el paso 1
   
   Guarda.

### Paso 3. Instala

1. Regresa al **Editor**: en la columna de íconos de la izquierda (la misma donde está el engrane), es el ícono **`< >`**. Vuelves a ver el código que pegaste.
2. Justo arriba del código hay una barra de botones, más o menos así:

   ```text
   ↶  ↷  💾   ▷ Ejecutar   ⟳ Depurar   instalar ▾   Registro de ejecución
   ```

   El recuadro con la flechita **▾** es una lista con las funciones del script. Ábrela y elige **`instalar`** (puede que ya esté elegida). Luego da clic en **▷ Ejecutar**.

   Si en la lista no aparece `instalar`, el código no se guardó: pégalo de nuevo y guarda con el disquete 💾 (o Ctrl + S).
3. Google pedirá permisos: **Revisar permisos** → elige tu cuenta → saldrá "Google no verificó esta app" (es normal: el script es tuyo) → **Configuración avanzada** → **Ir a Califica tu sitio (no seguro)** → **Permitir**.
4. Al terminar, abajo del código se abre el **Registro de ejecución**. Ahí aparece la liga del formulario para compartir, la liga para editarlo y la de la hoja de registro.

### Paso 4. Prueba

Llena el formulario con un sitio y tu propio correo. En unos 3 a 5 minutos debe llegarte el correo con el PDF. En la hoja **Calificaciones del formulario**, pestaña **Registro**, la fila pasa de "en proceso" a "calificado" con sus puntos.

Si no llega: en script.google.com, panel izquierdo → **Ejecuciones**. Ahí se ve qué función falló y por qué.

## Lo que conviene saber

- **Límites:** 3 calificaciones por correo y 50 al día entre todos. Se cambian arriba del script (`CONFIG`) y vuelves a correr `instalar`. Las ligas inválidas, los sitios que no abren y los errores no gastan el cupo de la persona.
- **Costo:** cada calificación gasta unos $0.10 USD de la API key. Con 50 al día, el máximo son unos $5 USD diarios.
- **Correos por día:** una cuenta gratuita de Gmail deja mandar alrededor de 100 correos al día desde un script. Si se acaba la cuota, las solicitudes esperan y se mandan cuando Google la renueva.
- **La llave vence.** Cuando eso pase, quienes llenen el formulario recibirán "Tuvimos un problema" y en el Registro dirá `error al lanzar (401)`. Crea otra llave (paso 1) y cámbiala en la propiedad `TOKEN_GITHUB`.
- **Pausar:** en el formulario, pestaña **Respuestas**, apaga "Se aceptan respuestas".
- **El correo no se verifica:** alguien podría escribir el correo de otra persona, que recibiría un reporte que no pidió. Si quieres evitarlo, en la configuración del formulario activa la recopilación de correos **verificados** (pide iniciar sesión con Google).
- **Privacidad:** el repositorio es público. La liga, el nombre y el PDF de cada calificación quedan en la pestaña *Actions* del repo, donde cualquier persona con cuenta de GitHub puede descargarlos durante unos días. El correo no. Si eso no te sirve, haz privado el repositorio.
- **Probado con simulación:** la lógica del script se probó con los servicios de Google simulados y con resultados reales de GitHub. Lo propio de Google (permisos, disparadores, envío por Gmail) se estrena en tu primera prueba del paso 4.
