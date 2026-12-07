import { afterEach, describe, expect, it } from "vitest"
import { TOKEN, reply, restoreEnvironment, useMockMode, useRealBackend } from "./helpers/real-backend"

afterEach(restoreEnvironment)

describe("flowsPending", () => {
  it("con SENTINEL_USE_MOCKS=true no hay nada pendiente: todo el panel es simulado", async () => {
    const { flowsPending } = await import("@/lib/server/backend-support")
    expect(flowsPending(true)).toBe(false)
  })

  it("el backend (rama 100) expone los flujos: en modo real ya no quedan pendientes", async () => {
    const { flowsPending, BACKEND_SUPPORT } = await import("@/lib/server/backend-support")
    expect(BACKEND_SUPPORT.flows).toBe(true)
    expect(flowsPending(false)).toBe(false)
  })

  it("solo quedarían pendientes con un backend que no los exponga", async () => {
    const { flowsPending } = await import("@/lib/server/backend-support")
    expect(flowsPending(false, { flows: false })).toBe(true)
    expect(flowsPending(true, { flows: false })).toBe(false)
  })
})

describe("layout del dashboard", () => {
  async function runtimeValue() {
    const { default: DashboardLayout } = await import("@/app/(dashboard)/layout")
    const element = DashboardLayout({ children: null }) as unknown as { props: { value: { mocks: boolean; flowsPending: boolean; quarantineSeconds: number } } }
    return element.props.value
  }

  it("con mocks: todo simulado, sin aviso de flujos pendientes", async () => {
    useMockMode()
    expect(await runtimeValue()).toEqual({ mocks: true, flowsPending: false, quarantineSeconds: 60 })
  })

  it("en modo real: los flujos vienen del backend, sin aviso de pendiente", async () => {
    await useRealBackend({})
    expect(await runtimeValue()).toEqual({ mocks: false, flowsPending: false, quarantineSeconds: 60 })
  })

  it("muestra la duración de cuarentena configurada (SENTINEL_QUARANTINE_SECONDS)", async () => {
    await useRealBackend({})
    process.env.SENTINEL_QUARANTINE_SECONDS = "300"
    expect((await runtimeValue()).quarantineSeconds).toBe(300)
  })
})

/** Un registro como lo devuelve RecentFlowView (fechas naive, features con nombre). */
const backendFlow = (over: Record<string, unknown> = {}) => ({
  timestamp: "2026-12-06T12:00:01.123456",
  source_ip: "192.168.1.14",
  destination_ip: "1.1.1.1",
  destination_port: 443,
  mse_score: 0.0000213,
  anomaly: false,
  critical: false,
  severity: "normal",
  features: { "Flow Duration": 1200, "Total Fwd Packets": 4, Protocol: "TCP", "Flow Bytes/s": null },
  ...over,
})

describe("GET /api/sensors/{id}/flows", () => {
  const ctx = (sensorId: string) => ({ params: Promise.resolve({ sensorId }) }) as never
  async function flows(sensorId: string, qs = "") {
    const { NextRequest } = await import("next/server")
    const { GET } = await import("@/app/api/sensors/[sensorId]/flows/route")
    return GET(new NextRequest(`http://x/api/sensors/${sensorId}/flows${qs}`), ctx(sensorId))
  }

  it("modo real: llama a /sensors/{id}/recent-flows con el limit y el Bearer del servidor", async () => {
    const { calls } = await useRealBackend({
      "/sensors/7/recent-flows": () => ({ sensor_id: 7, site_id: 1, count: 2, flows: [backendFlow(), backendFlow({ source_ip: null, destination_port: null })] }),
    })
    const res = await flows("7", "?limit=2")
    expect(res.status).toBe(200)
    expect(calls).toHaveLength(1)
    expect(calls[0].query).toEqual({ limit: "2" })
    expect(calls[0].auth).toBe(`Bearer ${TOKEN}`)
    const body = await res.json()
    expect(body).toHaveLength(2)
    expect(body[0]).toMatchObject({
      timestamp: "2026-12-06T12:00:01.123456Z",
      source_ip: "192.168.1.14",
      destination_ip: "1.1.1.1",
      destination_port: 443,
      mse_score: 0.0000213,
      severity: "normal",
    })
    // Solo las características numéricas: un texto o un nulo no llegan al panel.
    expect(body[0].features).toEqual({ "Flow Duration": 1200, "Total Fwd Packets": 4 })
    expect(body[1].source_ip).toBeNull()
    expect(body[1].destination_port).toBeNull()
  })

  it("modo real: el 404 del backend (sensor inexistente) pasa tal cual", async () => {
    await useRealBackend({ "/sensors/99/recent-flows": () => reply(404, { detail: "Sensor not found" }) })
    const res = await flows("99")
    expect(res.status).toBe(404)
    expect((await res.json()).detail).toBe("Sensor not found")
  })

  it("modo real: sin registros responde una lista vacía", async () => {
    await useRealBackend({ "/sensors/7/recent-flows": () => ({ sensor_id: 7, site_id: 1, count: 0, flows: [] }) })
    const res = await flows("7")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
  })

  it("con mocks, un sensor que no está en los datos simulados es 404", async () => {
    const { fetchMock } = useMockMode()
    expect((await flows("999")).status).toBe(404)
    const res = await flows("7", "?limit=3")
    expect(res.status).toBe(200)
    expect(await res.json()).toHaveLength(3)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("un limit fuera de rango es 422 en los dos modos", async () => {
    await useRealBackend({})
    expect((await flows("7", "?limit=0")).status).toBe(422)
    expect((await flows("7", "?limit=101")).status).toBe(422)
    restoreEnvironment()
    useMockMode()
    expect((await flows("7", "?limit=0")).status).toBe(422)
  })
})
