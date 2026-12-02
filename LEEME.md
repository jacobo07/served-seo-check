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
búsqueda. La forma de Max no necesita clave ni API:

1. Crea un buscador en [programmablesearchengine.google.com](https://programmablesearchengine.google.com/controlpanel/create)
   y copia su ID (el `cx`). Tiene una página pública de búsqueda: `https://cse.google.com/cse?cx=tu-cx`.
2. Ejecútalo con `--index-links`:

```
node served-seo-check.mjs https://tu-web.com --index-links --cx tu-cx
```

Escribe `served-seo-index-links.html` (o el nombre que pongas detrás de `--index-links`): un enlace
por cada página del sitemap que funciona, que abre tu buscador ya buscando `site:` esa página, con
cuántas páginas de tu web la enlazan. Las más enlazadas van primero, porque una página a la que nadie
enlaza no te cuesta señal. Si la dirección exacta no sale en los resultados, Google seguramente no la
sirve desde su índice principal: mejora esa página o lleva sus enlaces a una que sí salga. `site:`
también encuentra las páginas que cuelgan de una dirección (la portada del blog encuentra sus
artículos), así que busca la dirección exacta. Arriba hay además un enlace a `site:` toda tu web,
para comparar el número con las páginas de tu sitemap. El script no le pregunta nada a Google: las
búsquedas las abres tú.

Probado en mi web: `site:` de la web entera da unos 63 resultados para 72 páginas en el sitemap, un
artículo concreto sale con su dirección exacta, y una dirección inventada da «ningún resultado».
Límites honestos: Google no publica qué páginas están en un índice secundario, así que «no sale» es
una señal fuerte, no una prueba; confírmalo en Search Console antes de reescribir una página. Y según
el post de Max, Google retira la opción de «buscar en toda la web» el 1 de enero de 2027; esto
funciona igual con tu web como fuente.

**Si tu proyecto de Google Cloud ya tenía acceso a la Custom Search JSON API**, `--index-check` hace
lo mismo solo, sin abrir nada: pregunta `site:<url>` por la API para cada página, marca como WARN las
que no devuelven nada y las páginas que las enlazan, y guarda las respuestas 7 días en
`served-seo-index-cache.json` (`--index-cache fichero`) para que las 100 consultas gratis al día
cubran una web grande en varias pasadas (`--index-limit 100` es el tope por pasada). La clave y el
`cx` van en variables de entorno, nunca en la línea de comandos:

```
GOOGLE_CSE_KEY=tu-clave GOOGLE_CSE_CX=tu-cx node served-seo-check.mjs https://tu-web.com --index-check
```

(En PowerShell, antes: `$env:GOOGLE_CSE_KEY="tu-clave"; $env:GOOGLE_CSE_CX="tu-cx"`.) Google ha
cerrado esa API a clientes nuevos y la apaga el 1 de enero de 2027: un proyecto creado ahora recibe
`403: This project does not have the access to Custom Search JSON API`, y este check lo dice y se para
(me pasó con mi propia clave nueva). Un error de cuota o de clave nunca marca una página como fuera.
Para casi todo el mundo, `--index-links` es el camino.

## Qué comprueba

| Nivel | Qué |
|---|---|
| FAIL | una página del sitemap que no responde 200, o que redirige (con la cadena entera, salto a salto) |
| FAIL | redirecciones que hacen un bucle, acaban en error o pasan de 10 saltos |
| FAIL | con `--googlebot`: Googlebot recibe otro estado, noindex, canonical, título o hreflang que un navegador |
| FAIL | una página del sitemap marcada `noindex` (etiqueta meta o cabecera `X-Robots-Tag`) |
| FAIL | sin `<title>`, o con más de uno |
| FAIL | más de una meta description |
| FAIL | más de un canonical, o un canonical que apunta a otra página; entonces sigue esa página y dice si redirige, te devuelve a esta, entra en bucle o da error (idea de claude-seo; lo pidió Erwin Verbeek) |
| FAIL | hreflang: un código de idioma no válido, un conjunto que no incluye a la propia página, el mismo idioma apuntando a dos páginas, o una traducción que no apunta de vuelta |
| FAIL | un bloque JSON-LD que no se puede leer |
| FAIL | un enlace interno que responde 4xx o 5xx |
| FAIL | una página del sitemap que robots.txt bloquea a Googlebot, así que Google nunca lee su canonical ni su noindex (Aaron Agius) |
| FAIL | con `--old-urls`: una URL antigua que ya no llega a una página viva (Sanel Delic) |
| WARN | sin meta description, sin canonical, sin `<h1>` o con más de uno |
| WARN | dos páginas con el mismo título o la misma descripción |
| WARN | un enlace interno que redirige (con su cadena entera), y 2 o más redirecciones seguidas (idea de Erwin Verbeek) |
| WARN | con `--googlebot`: un navegador recibe la página y un user agent de Googlebot recibe 401, 403 o 429 |
| WARN | páginas enlazadas que funcionan pero no están en el sitemap |
| WARN | sin `lang` en `<html>`, sin meta viewport, sin juego de caracteres (meta o cabecera), un meta refresh, un `og:url` distinto del canonical (de claude-seo) |
| WARN | imágenes sin `alt` (`alt=""`, `aria-hidden` y `role="presentation"` cuentan como decorativas), recursos `http://` en una página https, una página `nofollow`, texto de relleno de plantilla (de claude-seo) |
| WARN | robots.txt bloquea un rastreador de búsqueda con IA (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot...) en tu portada; un bot con su propio grupo ignora las reglas de `*`, como hacen los rastreadores (Mark Woodcock, Horia Basca). Bloquear rastreadores de entrenamiento como GPTBot es decisión tuya y no se avisa |
| WARN | `lastmod` del sitemap en el futuro, o igual en todas las páginas (Erwin Verbeek) |
| WARN | casi nada de texto antes de que se ejecute JavaScript (un contenedor vacío o un noscript que pide JavaScript): los rastreadores de IA no lo ejecutan (Aaron Agius, Erwin Verbeek) |
| WARN | preguntas FAQ del schema que la página no enseña (Martin Andrew) |
| WARN | un enlace `sameAs` que responde 404 o 410 (Andy Nelson) |
| WARN | conjuntos de hreflang sin `x-default`, una vez para toda la web (Charles Floate) |
| WARN | con `--ai-bots`: un navegador recibe la página y un rastreador de IA recibe un rechazo o una página de desafío; revisa los ajustes de bots de tu CDN o firewall (Edvin Berggren) |
| WARN | con `--old-urls`: una URL antigua que da 2 o más redirecciones, o responde 410 |
| WARN | `http://` que no redirige a `https://`, o lo hace con un 302/307 temporal; el dominio con www y sin www sirviendo los dos la web (de claude-seo) |
| extra | con `--index-links`: una página HTML con una búsqueda `site:` por página del sitemap, para mirarla tú (idea de Max Aulne) |
| WARN | con `--index-check`: una página del sitemap para la que la búsqueda de Google no devuelve nada, y las páginas que la enlazan (idea de Max Aulne) |

Una web en un solo idioma no necesita hreflang, así que una página sin él está bien. Solo los
errores claros son FAIL; lo discutible es WARN, y un PASS con avisos es un estado razonable.

## Por qué te puedes fiar de un PASS

Antes de mirar tu web, el script se pasa a sí mismo por páginas rotas a propósito: 97 fallos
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

## Ideas de la comunidad

La versión 1.6 sale de leer todos los posts de la comunidad AI SEO Rainmakers en Skool y quedarme solo con los
consejos que un script puede comprobar en una web publicada. Cada fila de la tabla dice de quién es: Aaron
Agius, Andy Nelson, Charles Floate, Edvin Berggren, Erwin Verbeek, Horia Basca, Mark Woodcock, Martin Andrew y
Sanel Delic. Antes: Erwin Verbeek (cadenas de redirecciones, el canonical que se sigue), Samuel Ting
(`--googlebot`), Max Aulne (índice). Si tienes una idea, abre un issue y entra con tu nombre.

Opciones nuevas: `--ai-bots` (pide las 20 primeras páginas también como OAI-SearchBot, PerplexityBot y
ClaudeBot) y `--old-urls antiguas.txt` o `--old-urls https://web-antigua/sitemap.xml` (tras una migración, cada
URL antigua tiene que seguir llegando a una página viva; `--max-old 500`).

## Para la auditoría completa: claude-seo

Este script es la alarma rápida después de un despliegue. Para todo lo que no hace (E-E-A-T, generar schema, GEO y
búsqueda con IA, enlaces entrantes, SEO local, Core Web Vitals, informes), usa
[claude-seo](https://github.com/AgriciDaniel/claude-seo) de Daniel Agrici, una skill gratuita de Claude Code con 29
sub-skills. Las comprobaciones de página y de dominio marcadas «de claude-seo» en la tabla son ideas suyas, reescritas
aquí en JavaScript sin dependencias y con sus propios controles plantados. claude-seo tiene licencia MIT,
Copyright (c) 2026 agricidaniel.

## Si algo no va bien

Si dice FAIL de algo que está bien, o PASS de algo que está roto, abre una incidencia en este
repositorio con la dirección y lo que salió, o escríbeme. Lo arreglo para todos.

Un abrazo, Jacobo López-Cortijo ([jacobolopezcortijo.com](https://jacobolopezcortijo.com))

## Licencia

Apache-2.0, mira [LICENSE](LICENSE).
