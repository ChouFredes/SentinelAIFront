# SentinelAI — Frontend (panel de administración)

Panel web de SentinelAI: IDS con autoencoder que detecta flujos anómalos, aplica cuarentenas con iptables y registra todo para auditoría. Este repo es **solo el front**. El backend (FastAPI) vive en otro repo y lo mantiene Facundo: **no se modifica desde acá**. Lo que falte del backend se mockea y se anota en `docs/backend-pendiente.md`.

Autores del front: Augusto (y Claude). Proyecto final de ingeniería (PFI); la entrega se defiende mostrando el panel desplegado con un link.

## Stack

- Next.js (App Router) + TypeScript estricto
- Tailwind + shadcn/ui (reutilizar lo visual del prototipo de v0 si sirve; no mezclar con otra librería de componentes)
- TanStack Query para datos del servidor, Zod para validar respuestas
- Deploy: Vercel

## Arquitectura

- **BFF**: el navegador nunca habla con FastAPI. Route handlers de Next (`app/api/...`) hacen de proxy y agregan `Authorization: Bearer ${SENTINEL_ADMIN_TOKEN}` del lado servidor. Así no hace falta CORS en el backend y el token no llega al browser.
- **Login**: el backend no tiene usuarios. Login simple con contraseña de panel (`PANEL_PASSWORD`) → cookie httpOnly firmada (`SESSION_SECRET`). Middleware protege `/(dashboard)` y `/api`.
- **Mocks**: `SENTINEL_USE_MOCKS=true` hace que el BFF devuelva datos tipados de `lib/api/mocks/` en vez de llamar al backend. Cada endpoint que todavía no existe en el backend usa mock siempre hasta que Facundo lo implemente.
- **Esquemas**: `lib/api/schemas.ts` replica los modelos Pydantic de abajo. Si el backend cambia, se actualiza acá primero.

Variables de entorno (`.env.local`, y en Vercel):

```
SENTINEL_API_URL=https://...        # URL pública del FastAPI
SENTINEL_ADMIN_TOKEN=...            # token admin en claro (el backend guarda su SHA-256 en SENTINEL_ADMIN_TOKEN_SHA256); 32–512 chars
PANEL_PASSWORD=...
SESSION_SECRET=...
SENTINEL_USE_MOCKS=true
SENTINEL_QUARANTINE_SECONDS=60       # opcional; igual al del backend, solo para mostrar la duración
```

Nota de deploy: si el front está en Vercel, el FastAPI tiene que ser alcanzable desde internet (VPS, o un túnel tipo Cloudflare Tunnel desde la máquina donde corre). Coordinar con Facundo.

## API existente (backend, rama 100)

Auth: Bearer. El token admin puede leer todo y es el único que puede escribir. Un token de sensor solo lee su propio sitio.

| Método | Ruta | Notas |
|---|---|---|
| GET | `/health` | `HealthResponse`, sin auth |
| GET | `/alerts` | query: `site_id`, `sensor_id`, `source_ip` (IP completa, si no 422), `severity`, `since` (inclusivo), `until` (exclusivo; since < until, si no 422; sin offset = UTC), `unrecognized_device`, `before_id` (solo ids menores, para paginar hacia atrás), `limit` (1–1000, def. 100). Orden: más reciente primero. → `AlertView[]` |
| GET | `/alerts/{alert_id}` | 404 si no existe → `AlertView` |
| GET | `/sites` | → `SiteView[]` (id, slug, name, is_active, config) |
| GET | `/sites/{site_id}/sensors` | 404 si el sitio no existe → `SiteSensorView[]` (telemetría + `name`) |
| GET | `/mitigation-events` | query: `site_id`, `source_ip` (IP completa), `limit` (1–1000, def. 100). Más reciente primero, sin paginación → `MitigationEvent[]` |
| GET | `/quarantines` | query: `site_id`. Cuarentenas vivas (versión admin de `/dashboard/state`) → `AdminQuarantineView[]` |
| GET | `/sensors/{sensor_id}/telemetry` | → `SensorTelemetryView` |
| GET | `/sensors/{sensor_id}/recent-flows` | query: `limit` (1–100, def. 20). Últimos flujos del log de tráfico local, más reciente primero; 404 si el sensor no existe, 503 si no se puede leer el log → `RecentFlowsView` (RF-06) |
| GET | `/sites/{site_id}/config` | → `SiteConfigView` |
| PUT | `/sites/{site_id}/config` | admin. Body parcial `SiteConfigUpdate`. 422 si body vacío o si un bool/lista viene `null` |
| POST | `/quarantines/{source_ip}/revert?site_id=` | admin. 404 sin cuarentena activa; 409 si la IP está en varios sitios (pasar `site_id`) o el estado cambió; 503 firewall/DB → `ManualReversionResponse` |
| GET | `/dashboard/state` | **solo token de sensor** (no sirve con admin) → `DashboardState` |
| POST | `/ingest`, `/sensors/{id}/heartbeat` | los usa el sensor, no el panel |

Modelos (replicar en Zod; fechas ISO 8601 UTC):

```
AlertView { id, site_id, sensor_id: int; source_ip, destination_ip: str; destination_port: int;
  mse_score: float; severity: "warning"|"high"|"critical"; anomaly, unrecognized_device,
  link_degraded, informative_only_mode, mitigation_applied: bool; occurred_at: datetime }
SensorTelemetryView { sensor_id, site_id: int; is_active: bool; last_heartbeat_at, last_ingest_at: datetime|null;
  flow_count: int; last_link_degraded: bool; last_link_report_at: datetime|null }
SiteConfigView { site_id: int; custom_mse_threshold: float|null; active_response_enabled: bool;
  informative_only_mode: bool; known_devices: string[] }   # known_devices = CIDRs, máx 512
SiteConfigUpdate { custom_mse_threshold?: float>0|null; active_response_enabled?: bool;
  informative_only_mode?: bool; known_devices?: string[] }
ManualReversionResponse { site_id: int; source_ip: str; reverted: bool; rule_was_present: bool }
QuarantineView { source_ip, destination_ip: str; destination_port: int; mse_score: float; quarantined_at, expires_at: datetime }
CriticalAlertView { source_ip, destination_ip: str; destination_port: int; mse_score: float; first_seen, last_seen, expires_at: datetime }
DashboardState { active_quarantines: QuarantineView[]; critical_alerts: CriticalAlertView[] }
HealthResponse { status: str; ml_ready, database_ready_at_startup, logging_ready: bool }
SiteView { id: int; slug, name: str; is_active: bool; config: SiteConfigView }
SiteSensorView = SensorTelemetryView + { name: str }
AdminQuarantineView = QuarantineView + { site_id: int }
RecentFlowView { timestamp: datetime|null; source_ip, destination_ip: str|null; destination_port: int|null;
  mse_score: float|null; anomaly, critical: bool|null; severity: "normal"|"warning"|"high"|"critical"|null;
  features: dict[str, Any] }   # solo características del flujo, nunca la carga útil
RecentFlowsView { sensor_id, site_id, count: int; flows: RecentFlowView[] }
MitigationEvent { id, site_id: int; sensor_id: int|null;
  event_type: "APPLY"|"REVERSION"|"MANUAL_REVERSION"; original_event_id: int|null;
  source_ip: str; destination_ip: str|null; destination_port: int|null; mse_score: float|null;   # nulos en reglas importadas
  reason: str|null;   # texto libre; conocidos: quarantine_timer_elapsed, administrator_manual_reversion, legacy_quarantine_import
  occurred_at }
```

Dominio útil para la UI (doble umbral, rama 90 en adelante): τa (umbral de alerta global) = P90 del error benigno = 4.122895188629627e-05; τb (umbral de bloqueo) = P99,9 = 0.0014348300639540836. Anomalía = MSE > umbral del sitio (o τa); severidad critical cuando MSE ≥ max(τb, 3 × umbral del sitio), high si es anomalía y warning si no (alerta solo por dispositivo no reconocido o enlace degradado). **Solo una crítica dispara la cuarentena** (con respuesta activa, sin modo informativo ni enlace degradado); cuarentena por defecto 60 s; `mitigation_events` es append-only (cada REVERSION apunta a su APPLY por `original_event_id`). Modo informativo = detecta pero no bloquea.

## Faltante en backend (mockear; lista para Facundo)

Solo queda una cosa (detalle en `docs/backend-pendiente.md`):
1. `GET /sites/{site_id}/summary?hours=24` → totales, alertas por hora, por severidad, top orígenes. No bloquea nada: el BFF lo calcula desde `/alerts` (con `since` y paginación por `before_id`) y los sensores del sitio.

Los flujos recientes (RF-06) ya los expone el backend (`/sensors/{sensor_id}/recent-flows`, rama 100). Avisos por correo (rama `100-email` del backend): `SiteConfigView`/`SiteConfigUpdate` suman `email_alerts_enabled: bool` y `alert_email_recipients: string[]` (máx. 20). Son opcionales en el esquema: si el backend no los trae, Configuración oculta la sección. Detalle en `docs/backend-pendiente.md`.

## Pantallas (wireframes en `docs/wireframes/`)

Sidebar: Resumen, Alertas, Sitios, Dispositivos, Datos transmitidos, Auditoría, Configuración. Selector de sitio global.

Prioridad:
1. **Alertas** (`wf1`): tabla con filtros (sitio, severidad, IP, rango), badge de severidad, flags (dispositivo no reconocido, enlace degradado, modo informativo, mitigado) y botón **Revertir** si hay cuarentena activa. Confirmar antes de revertir; manejar 404/409/503 con mensajes claros.
2. **Detalle de alerta** (`wf2`): datos del flujo + historial de mitigación APPLY → REVERSION/MANUAL_REVERSION.
3. **Configuración del sitio** (`wf3`): modo informativo, respuesta activa, umbral de alerta (vacío = τa global; el de bloqueo es max(τb, 3 × ese umbral)), duración de cuarentena (solo lectura, 60 s), inventario CIDR con validación.
4. **Resumen**: KPIs del sitio, cuarentenas activas con cuenta regresiva, alertas críticas, estado de sensores y `/health`.
5. **Datos transmitidos** (`wf4`, RF-06): qué features envía el sensor (muestra JSON de los últimos flujos reales).
6. **Dispositivos no reconocidos** (`wf5`, RF-08 de la tesis final; era RF-09): alertas con `unrecognized_device=true` agrupadas por IP, con acción "agregar al inventario" (PUT config).

## Convenciones

- Interfaz en español rioplatense; código e identificadores en inglés.
- Fechas mostradas en America/Argentina/Buenos_Aires.
- Todo fetch pasa por `lib/api/client.ts` y se valida con Zod.
- No commitear `.env*`. No tocar el repo del backend.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
