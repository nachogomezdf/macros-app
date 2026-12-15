# Macros — comidas y peso

App web personal (PWA instalable) para registrar comidas con kcal y macros, y llevar el peso.
Corre entera en Cloudflare: Worker (API + archivos), base D1 (SQLite) y un cron para el recordatorio.

> **English:** Macros is a personal, installable web app (PWA) for logging meals, macros and body weight. It runs entirely on Cloudflare (Worker + D1). The interface is available in Spanish and English; this README is in Spanish.

**[Ver la presentación del proyecto →](https://macrosapp.site)**

¿No querés instalar nada? Hay una versión hosteada, con pago único, en **[macrosapp.site](https://macrosapp.site)**.

<p>
  <img src="public/landing/img/comidas-oscuro.jpg" width="230" alt="Pantalla de comidas en modo oscuro">
  <img src="public/landing/img/resumen.jpg" width="230" alt="Pantalla de resumen con calorías y macros">
  <img src="public/landing/img/peso.jpg" width="230" alt="Pantalla de peso con tendencia y mantenimiento estimado">
</p>

**Estado:** es un proyecto personal. Se publica tal cual, sin soporte ni garantía de mantenimiento. Está diseñada para iPhone; en otros tamaños de pantalla puede verse distinto.

- **Comidas**: alimentos propios por 100 g o por porción, cantidad en g o porciones, agregar en un toque con la última cantidad, comidas guardadas, copiar de otro día, carga rápida.
- **Base de alimentos**: al buscar aparecen ~320 alimentos genéricos (zanahoria, pollo, arroz…) con valores del USDA, que vienen con la app y andan sin conexión. Para productos con marca, un botón busca por nombre en Open Food Facts. Lo que elegís queda guardado como alimento tuyo.
- **Código de barras**: cámara → Open Food Facts → si no está, foto de la etiqueta o a mano. Queda guardado con su código.
- **Foto de la etiqueta**: la IA (Claude, en el servidor) lee kcal y macros; vos confirmás o corregís antes de guardar.
- **Describir la comida**: escribís o dictás "100 g de avena, 1 manzana, 2 huevos" y Claude calcula kcal y macros de cada alimento. Revisás la lista (podés quitar ítems) y se carga toda junta a la comida elegida. Si nombrás un alimento que ya tenés guardado, usa tus valores. Comparte cupo con las lecturas de etiquetas y solo funciona con Claude (no con una key de OpenAI).
- **Resumen**: anillo de kcal, barras de macros y cumplimiento de la semana.
- **Peso**: modo libre o diario (con recordatorio y días que faltaste), media semanal contra la anterior, gráfico y estimación del mantenimiento real.
- **Ajustes**: perfiles de objetivo por % o por gramos (Mantenimiento 2.500 y Definición 2.200 vienen cargados) e idioma (español o inglés, se guarda en la cuenta).

## Desarrollo local

Requisitos: Node 22+.

```bash
npm install
cp wrangler.example.jsonc wrangler.jsonc   # tu config de Cloudflare (no se sube a git)
cp .dev.vars.example .dev.vars             # completá SIGNUP_CODE; ANTHROPIC_API_KEY es opcional
npm run db:migrate:local
npm run dev                                 # http://localhost:5173
```

Creá la cuenta desde la app con el `SIGNUP_CODE` de `.dev.vars`. Si querés arrancar con un pesaje ya cargado:

```bash
npm run seed:owner -- --email tu@mail.com --date 2026-01-01 --kg 80.5
```

Chequeos: `npm run check` (tipos + tests) y `npm run build`.

## Publicar en Cloudflare (una sola vez)

1. Iniciá sesión: `npx wrangler login`
2. Creá la base y copiá el `database_id` que devuelve en `wrangler.jsonc` (reemplaza el de ceros):
   ```bash
   npx wrangler d1 create macros-db
   ```
3. Aplicá las migraciones: `npm run db:migrate:remote`
4. Generá las claves del recordatorio: `npm run vapid`. Pegá `VAPID_PUBLIC_KEY` en `wrangler.jsonc` (vars) y guardá la privada como secreto (paso 5).
5. Cargá los secretos (te los pide por consola; no quedan en el código):
   ```bash
   npx wrangler secret put SIGNUP_CODE         # código para crear cuentas
   npx wrangler secret put ANTHROPIC_API_KEY   # para leer etiquetas y describir comidas (opcional)
   npx wrangler secret put VAPID_PRIVATE_KEY
   ```
6. Publicá: `npm run deploy`. Te da una URL `https://macros-app.<tu-subdominio>.workers.dev`.
7. Poné esa URL (o un `mailto:`) en `VAPID_SUBJECT` dentro de `wrangler.jsonc` y volvé a publicar.
8. Entrá desde el teléfono y creá tu cuenta. Para cargar un pesaje inicial en la base remota, sumale `--remote` al comando `seed:owner`.

Para instalarla: en iPhone, Safari → Compartir → **Agregar a inicio**; en Android, Chrome → **Instalar app**.
En iPhone las notificaciones solo funcionan con la app instalada; activalas desde Ajustes → Peso.

## Notas

- **IA de etiquetas**: la API key vive solo en el Worker (`ANTHROPIC_API_KEY`); el teléfono nunca la ve. Usa el modelo `claude-sonnet-5-5` (cambiable con la var `ANTHROPIC_MODEL`) con *server-side fallbacks* activados: si ese modelo está saturado, la API responde con otro modelo de respaldo en vez de fallar. La foto se achica a ≤1.568 px antes de subirla. Con la key del servidor cada usuario tiene `AI_MONTHLY_FREE` lecturas por mes (15); los emails de `AI_UNLIMITED_EMAILS` no tienen tope mensual, y `AI_DAILY_LIMIT` (40) es un tope diario de seguridad. Cada usuario puede cargar en Ajustes su propia API key de Claude u OpenAI (modelo `OPENAI_MODEL`) para leer sin tope: se guarda solo en su dispositivo, viaja con cada lectura y el servidor no la almacena. Sin ninguna key, todo lo demás funciona y los botones de etiqueta y de describir aparecen apagados. "Describir" cuenta contra el mismo cupo y se usa con `POST /api/meal/describe`.
- **Datos**: se sincronizan por la cuenta (D1). El teléfono guarda una copia para abrir rápido y mirar sin conexión; para cargar hace falta conexión. Ajustes → Exportar baja todo en JSON.
- **Compra única (opcional)**: con un Payment Link de Stripe que redirija a `https://tu-app/?checkout={CHECKOUT_SESSION_ID}`, la pantalla de entrada ofrece comprar el acceso y, al volver, el Worker confirma el pago contra Stripe antes de dejar crear la cuenta (una cuenta por compra). Se configura con `STRIPE_PAYMENT_LINK_URL`, `STRIPE_PAYMENT_LINK_ID` y el secreto `STRIPE_SECRET_KEY`. Las cuentas compradas tienen `AI_MONTHLY_FREE` lecturas con IA por mes; las creadas con el código de alta, `AI_MONTHLY_FREE_UNPAID` (0). Sin esas variables, la compra queda apagada y solo se entra con el código.
- **Varios usuarios**: el código ya separa todo por usuario; el alta está cerrada con `SIGNUP_CODE`.
- **Idiomas**: los textos viven junto al código con `tr("Guardar", "Save")` (`src/lib/i18n.ts`). La app manda el idioma en el header `x-lang` y el Worker responde los errores en ese idioma.
- **Recordatorio**: un cron cada 15 minutos manda el aviso a la hora elegida (en tu zona horaria) solo si ese día no te pesaste, en modo diario.

## Alimentos genéricos

La lista curada está en `scripts/generic-foods/list.mjs` (nombre en castellano e inglés, entrada del USDA, porción casera). Para agregar alimentos, sumalos a la lista, bajá el CSV de [SR Legacy](https://fdc.nal.usda.gov/download-datasets) y regenerá la tabla:

```bash
npm run foods:build -- /ruta/a/FoodData_Central_sr_legacy_food_csv_2018-04
```

Si una descripción no coincide, el script sugiere las más parecidas.

## Estructura

```
shared/    lógica pura compartida (macros, objetivos, semanas de peso, mantenimiento) + contrato de la API
worker/    API (Hono + Drizzle sobre D1), auth, IA, Open Food Facts, push y cron
src/       app (React + Tailwind): pantallas, gráficos, escáner, service worker
migrations/ SQL de D1
public/landing/  página de presentación (se muestra en "/" con LANDING=1)
```

## Créditos y licencia

- Productos con marca y códigos de barras: [Open Food Facts](https://world.openfoodfacts.org), bajo licencia [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
- Alimentos genéricos: [USDA FoodData Central](https://fdc.nal.usda.gov) (SR Legacy), dominio público.
- Código bajo licencia [MIT](LICENSE).

No es una herramienta médica: los valores son orientativos y no reemplazan el consejo de un profesional.
