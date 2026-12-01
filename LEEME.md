# served-seo-check

Una comprobación gratis de lo básico de SEO en las páginas que tu servidor envía de verdad. Sin
truco y sin nada que comprar. Si te da un resultado equivocado, abre una incidencia en este
repositorio y lo arreglo para todos.

Casi todas las comprobaciones de SEO leen tu código, los ajustes de tu CMS o una página cada vez.
Los buscadores no leen nada de eso: leen el HTML que devuelve tu servidor. Ese HTML puede no ser
el que crees que publicaste (un plugin, una caché, una redirección, un paso de compilación), y
nadie te avisa.

Por eso este script empieza por tu sitemap publicado, descarga cada página como lo haría un
rastreador y comprueba lo que llegó de verdad. Versión en inglés: [README.md](README.md).

## Cómo se usa

Necesitas [Node.js](https://nodejs.org) 18 o más nuevo. Nada más que instalar.

Descarga `served-seo-check.mjs` (o el repositorio entero en ZIP) y, en una terminal en esa carpeta:

```
node served-seo-check.mjs https://tu-web.com
```

Termina con una línea: `SERVED_SEO_CHECK=PASS` o `SERVED_SEO_CHECK=FAIL`, y código de salida 0
(sin fallos), 1 (hay fallos) o 2 (no ha podido ejecutarse). Así que también lo puedes poner
después de cada despliegue.

Opciones: `--max 200` (páginas del sitemap), `--max-links 300` (otras direcciones que descarga),
`--concurrency 4` (peticiones a la vez), `--googlebot` (abajo). Úsalo con tus propias webs.

**¿Google recibe la misma página que tú?** Con `--googlebot` pide cada página del sitemap dos veces,
como un navegador normal y como Googlebot, y compara estado, noindex, canonical, título y hreflang.
Las reglas antibots de una CDN, las redirecciones por país o los muros de cookies pueden servirle a
un rastreador una página distinta de la que ves tú. Un límite honesto: no puede demostrar que es
Google, y muchos hosts bloquean a quien solo *dice* ser Google. Así que un 403 solo para Googlebot es
un WARN que te dice que mires esa URL en la Inspección de URLs de Search Console, no la prueba de que
el Google de verdad esté bloqueado. (Idea de Samuel Ting.)

**¿Estás enlazando a páginas que Google nunca enseña?** (Idea y método de Max Aulne.) Un enlace
interno a una página que Google no sirve gasta señal en una página que no puede responder a ninguna
búsqueda. Con `--index-check` le pide al Programmable Search Engine de Google `site:<url>` para cada
página del sitemap que funciona. Una página que no devuelve nada es un WARN, y también lo son las
páginas del sitemap que la enlazan, para que sepas qué enlaces mover o qué página mejorar primero.
Se prepara una vez:

1. Crea un buscador en [programmablesearchengine.google.com](https://programmablesearchengine.google.com)
   con tu web como fuente y copia su ID (el `cx`).
2. En Google Cloud, activa la Custom Search API y crea una clave de API.
3. Pon las dos en variables de entorno, nunca en la línea de comandos, y ejecútalo:

```
GOOGLE_CSE_KEY=tu-clave GOOGLE_CSE_CX=tu-cx node served-seo-check.mjs https://tu-web.com --index-check
```

(En PowerShell, antes: `$env:GOOGLE_CSE_KEY="tu-clave"; $env:GOOGLE_CSE_CX="tu-cx"`.)

El plan gratis da 100 consultas al día. Las respuestas se guardan en `served-seo-index-cache.json`
(se cambia con `--index-cache fichero`) y valen 7 días, así que una web grande se revisa en varios
días: lo vuelves a lanzar mañana y sigue donde se quedó. `--index-limit 100` pone el tope por pasada.
Límites honestos: Google no publica qué páginas están en un índice secundario, así que «no devuelve
nada» es una señal fuerte, no una prueba; confírmalo en Search Console antes de reescribir una
página. Un error de cuota o de clave nunca marca una página como fuera: la pasada se para y dice por
qué. Y según el post de Max, Google retira la opción de «buscar en toda la web» el 1 de enero de
2027; esto usa la de añadir tu web como fuente.

**Quién puede usarlo todavía:** Google ha cerrado la Custom Search JSON API a clientes nuevos y la apaga el 1 de enero de 2027. Un proyecto creado ahora recibe `403: This project does not have the access to Custom Search JSON API`, y este check lo dice y se para (me pasó con mi propia clave nueva, así que está probado). Si tu proyecto de Google Cloud ya tenía acceso, funciona hasta esa fecha. Google recomienda Vertex AI Search a los nuevos; esta herramienta todavía no lo soporta.

## Qué comprueba

| Nivel | Qué |
|---|---|
| FAIL | una página del sitemap que no responde 200, o que redirige (con la cadena entera, salto a salto) |
| FAIL | redirecciones que hacen un bucle, acaban en error o pasan de 10 saltos |
| FAIL | con `--googlebot`: Googlebot recibe otro estado, noindex, canonical, título o hreflang que un navegador |
| FAIL | una página del sitemap marcada `noindex` (etiqueta meta o cabecera `X-Robots-Tag`) |
| FAIL | sin `<title>`, o con más de uno |
| FAIL | más de una meta description |
| FAIL | más de un canonical, o un canonical que apunta a otra página |
| FAIL | hreflang: un código de idioma no válido, un conjunto que no incluye a la propia página, el mismo idioma apuntando a dos páginas, o una traducción que no apunta de vuelta |
| FAIL | un bloque JSON-LD que no se puede leer |
| FAIL | un enlace interno que responde 4xx o 5xx |
| WARN | sin meta description, sin canonical, sin `<h1>` o con más de uno |
| WARN | dos páginas con el mismo título o la misma descripción |
| WARN | un enlace interno que redirige (con su cadena entera), y 2 o más redirecciones seguidas (idea de Erwin Verbeek) |
| WARN | con `--googlebot`: un navegador recibe la página y un user agent de Googlebot recibe 401, 403 o 429 |
| WARN | páginas enlazadas que funcionan pero no están en el sitemap |
| WARN | con `--index-check`: una página del sitemap para la que la búsqueda de Google no devuelve nada, y las páginas que la enlazan (idea de Max Aulne) |

Una web en un solo idioma no necesita hreflang, así que una página sin él está bien. Solo los
errores claros son FAIL; lo discutible es WARN, y un PASS con avisos es un estado razonable.

## Por qué te puedes fiar de un PASS

Antes de mirar tu web, el script se pasa a sí mismo por páginas rotas a propósito: 37 fallos
sembrados que tiene que encontrar y 3 páginas limpias que tienen que seguir limpias. Una de las
limpias está escrita como escriben las etiquetas WordPress y el HTML hecho a mano (otro orden,
otras mayúsculas, otras comillas), porque una comprobación que solo entiende un CMS da errores que
no existen. Si alguno de esos controles falla, se para y te lo dice en vez de darte un resultado.

Probado antes de publicarlo en cuatro webs reales: dos hechas con Next.js, una WordPress en 15
idiomas, y una WordPress cuyo hosting bloquea las herramientas automáticas (mira abajo).

## Qué no hace

- No ejecuta JavaScript. Si tu contenido solo aparece después de que corran los scripts, te
  enseña lo que recibe un rastreador antes de eso, que es justo la idea, pero no verá la página
  terminada.
- No mide velocidad, Core Web Vitals, posiciones ni la calidad del contenido.
- No demuestra que Google te indexe. Eso lo hace Google Search Console.

**Si tu hosting tiene protección contra bots**, puede contestar a este script (y a otras
herramientas) con una página de verificación en vez de tu sitemap. El script te lo dice tal cual
en vez de hacer como que no tienes sitemap. No tiene por qué ser un problema con Google, pero
merece la pena preguntarle a tu hosting y comprobar una página en la Inspección de URLs de Search
Console.

## Si algo no va bien

Si dice FAIL de algo que está bien, o PASS de algo que está roto, abre una incidencia en este
repositorio con la dirección y lo que salió, o escríbeme. Lo arreglo para todos.

Un abrazo, Jacobo López-Cortijo ([jacobolopezcortijo.com](https://jacobolopezcortijo.com))

## Licencia

Apache-2.0, mira [LICENSE](LICENSE).
