import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { siteConfig } from "@/settings/config"

const RATE_LIMIT = siteConfig.api.rateLimit.limit
const RATE_LIMIT_RESET = siteConfig.api.rateLimit.resetTimeMs
const HEADER_PREFIX = siteConfig.api.rateLimit.headerPrefix

const rateLimitMap = new Map<string, { count: number; resetTime: number }>()
let lastCleanup = 0

const ALLOWED_IPS = [
  "36.69.153.60",
  "127.0.0.1",
]

const TERMINAL_PASSWORD = "admin123"
const ALLOWED_API_VERSIONS = ["/api/v1/", "/api/v2/", "/api/v3/"]
const ALLOWED_PATHS = ["/api/logs/stream", "/api/terminal"]

function cleanupExpiredEntries() {
  const now = Date.now()
  if (now - lastCleanup < 60000) return
  lastCleanup = now
  
  if (rateLimitMap.size > 10000) {
    for (const [key, val] of rateLimitMap) {
      if (now > val.resetTime) rateLimitMap.delete(key)
    }
  }
}

function getRateLimitResponse(ip: string) {
  cleanupExpiredEntries()

  const now = Date.now()
  const clientData = rateLimitMap.get(ip)

  if (!clientData || now > clientData.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_RESET })
    return {
      remaining: RATE_LIMIT - 1,
      headers: {
        [`${HEADER_PREFIX}-Limit`]: RATE_LIMIT.toString(),
        [`${HEADER_PREFIX}-Remaining`]: (RATE_LIMIT - 1).toString(),
        [`${HEADER_PREFIX}-Reset`]: Math.ceil((now + RATE_LIMIT_RESET) / 1000).toString(),
      },
    }
  }

  if (clientData.count >= RATE_LIMIT) {
    console.warn(`[RATE_LIMIT] IP ${ip} exceeded limit at ${new Date().toISOString()}`)
    return new NextResponse(
      JSON.stringify(
        {
          status: false,
          creator: siteConfig.api.creator,
          error: "Rate limit exceeded. Please try again later.",
          limit: RATE_LIMIT,
          window: siteConfig.api.rateLimit.window,
          resetTime: Math.ceil(clientData.resetTime / 1000),
        },
        null,
        2,
      ),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          [`${HEADER_PREFIX}-Limit`]: RATE_LIMIT.toString(),
          [`${HEADER_PREFIX}-Remaining`]: "0",
          [`${HEADER_PREFIX}-Reset`]: Math.ceil(clientData.resetTime / 1000).toString(),
        },
      },
    )
  }

  clientData.count++
  return {
    remaining: RATE_LIMIT - clientData.count,
    headers: {
      [`${HEADER_PREFIX}-Limit`]: RATE_LIMIT.toString(),
      [`${HEADER_PREFIX}-Remaining`]: (RATE_LIMIT - clientData.count).toString(),
      [`${HEADER_PREFIX}-Reset`]: Math.ceil(clientData.resetTime / 1000).toString(),
    },
  }
}

export async function proxy(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0] 
    ?? request.headers.get("x-real-ip") 
    ?? "unknown"
  const path = request.nextUrl.pathname
  const method = request.method
  const startTime = Date.now()

  if (path === "/adm/terminal") {
    if (!ALLOWED_IPS.includes(ip)) {
      return new NextResponse("Access Denied: IP not allowed", { status: 403 })
    }
    
    const authHeader = request.headers.get("authorization")
    if (!authHeader || !authHeader.startsWith("Basic ")) {
      return new NextResponse("Unauthorized", {
        status: 401,
        headers: { "WWW-Authenticate": "Basic realm='Terminal Access'" }
      })
    }
    
    const base64 = authHeader.split(" ")[1]
    const [username, password] = Buffer.from(base64, "base64").toString().split(":")
    
    if (password !== TERMINAL_PASSWORD) {
      return new NextResponse("Unauthorized", {
        status: 401,
        headers: { "WWW-Authenticate": "Basic realm='Terminal Access'" }
      })
    }
  }

  if (request.method === "OPTIONS") {
    return new NextResponse(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    })
  }

  console.log(`[${new Date().toISOString()}] → ${method} ${path} | IP: ${ip}`)

  if (siteConfig.maintenance.enabled) {
    console.warn(`[MAINTENANCE] Blocked: ${path}`)
    if (path.startsWith("/api/")) {
      return new NextResponse(
        JSON.stringify({
          status: siteConfig.maintenance.apiResponse.status,
          creator: siteConfig.api.creator,
          message: siteConfig.maintenance.apiResponse.message,
        }, null, 2),
        {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        },
      )
    }

    if (path !== "/maintenance") {
      const url = request.nextUrl.clone()
      url.pathname = "/maintenance"
      return NextResponse.rewrite(url)
    }
  }

  if (path.startsWith("/api/")) {
    if (!ALLOWED_API_VERSIONS.some(v => path.startsWith(v)) && !ALLOWED_PATHS.includes(path)) {
      console.warn(`[ERROR] Invalid API version: ${path}`)
      return new NextResponse(
        JSON.stringify({
          status: false,
          creator: siteConfig.api.creator,
          error: `API version is required. Please use ${ALLOWED_API_VERSIONS.join(", ")}`,
        }, null, 2),
        {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        },
      )
    }

    if (!ALLOWED_PATHS.includes(path)) {
      const rateLimitResult = getRateLimitResponse(ip)

      if (rateLimitResult instanceof NextResponse) {
        const duration = Date.now() - startTime
        console.warn(`[RATE_LIMIT] ${method} ${path} | IP: ${ip} | Duration: ${duration}ms`)
        return rateLimitResult
      }

      const response = NextResponse.next()

      response.headers.set("Access-Control-Allow-Origin", "*")
      response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
      response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization")

      Object.entries(rateLimitResult.headers).forEach(([key, value]) => {
        response.headers.set(key, value)
      })

      const duration = Date.now() - startTime
      console.log(`[${new Date().toISOString()}] ✓ ${method} ${path} | IP: ${ip} | Remaining: ${rateLimitResult.remaining} | ${duration}ms`)

      return response
    }
  }

  const duration = Date.now() - startTime
  console.log(`[${new Date().toISOString()}] ✓ ${method} ${path} | ${duration}ms`)

  return NextResponse.next()
}

export const config = {
  matcher: ["/api/:path*", "/adm/:path*", "/((?!_next/static|_next/image|favicon.ico).*)"],
}
/*import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { siteConfig } from "@/settings/config"
import { supabaseAdmin } from "@/lib/supabase-admin"

const RATE_LIMIT = siteConfig.api.rateLimit.limit
const RATE_LIMIT_RESET = siteConfig.api.rateLimit.resetTimeMs
const HEADER_PREFIX = siteConfig.api.rateLimit.headerPrefix

const rateLimitMap = new Map<string, { count: number; resetTime: number }>()
let lastCleanup = 0

function cleanupExpiredEntries() {
  const now = Date.now()
  if (now - lastCleanup < 60000) return
  lastCleanup = now
  
  if (rateLimitMap.size > 10000) {
    for (const [key, val] of rateLimitMap) {
      if (now > val.resetTime) rateLimitMap.delete(key)
    }
  }
}

function getRateLimitResponse(ip: string) {
  cleanupExpiredEntries()

  const now = Date.now()
  const clientData = rateLimitMap.get(ip)

  if (!clientData || now > clientData.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_RESET })
    return {
      remaining: RATE_LIMIT - 1,
      headers: {
        [`${HEADER_PREFIX}-Limit`]: RATE_LIMIT.toString(),
        [`${HEADER_PREFIX}-Remaining`]: (RATE_LIMIT - 1).toString(),
        [`${HEADER_PREFIX}-Reset`]: Math.ceil((now + RATE_LIMIT_RESET) / 1000).toString(),
      },
    }
  }

  if (clientData.count >= RATE_LIMIT) {
    console.warn(`[RATE_LIMIT] IP ${ip} exceeded limit at ${new Date().toISOString()}`)
    return new NextResponse(
      JSON.stringify(
        {
          status: false,
          creator: siteConfig.api.creator,
          error: "Rate limit exceeded. Please try again later.",
          limit: RATE_LIMIT,
          window: siteConfig.api.rateLimit.window,
          resetTime: Math.ceil(clientData.resetTime / 1000),
        },
        null,
        2,
      ),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          [`${HEADER_PREFIX}-Limit`]: RATE_LIMIT.toString(),
          [`${HEADER_PREFIX}-Remaining`]: "0",
          [`${HEADER_PREFIX}-Reset`]: Math.ceil(clientData.resetTime / 1000).toString(),
        },
      },
    )
  }

  clientData.count++
  return {
    remaining: RATE_LIMIT - clientData.count,
    headers: {
      [`${HEADER_PREFIX}-Limit`]: RATE_LIMIT.toString(),
      [`${HEADER_PREFIX}-Remaining`]: (RATE_LIMIT - clientData.count).toString(),
      [`${HEADER_PREFIX}-Reset`]: Math.ceil(clientData.resetTime / 1000).toString(),
    },
  }
}

async function logApiMetrics(
  endpoint: string,
  method: string,
  statusCode: number,
  responseTime: number,
  ip: string,
  userAgent: string | null,
  error?: string
) {
  try {
    await supabaseAdmin.rpc('increment_request_stats', {
      p_endpoint: endpoint,
      p_method: method,
      p_status_code: statusCode,
      p_response_time_ms: responseTime,
      p_ip_address: ip,
      p_user_agent: userAgent || null,
      p_error_message: error || null,
    })
  } catch (err) {
    console.error('Failed to log metrics:', err)
  }
}

export async function proxy(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0] 
    ?? request.headers.get("x-real-ip") 
    ?? "unknown"
  const path = request.nextUrl.pathname
  const method = request.method
  const startTime = Date.now()
  const userAgent = request.headers.get("user-agent")

  if (request.method === "OPTIONS") {
    return new NextResponse(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    })
  }

  console.log(`[${new Date().toISOString()}] → ${method} ${path} | IP: ${ip}`)

  if (siteConfig.maintenance.enabled) {
    console.warn(`[MAINTENANCE] Blocked: ${path}`)
    if (path.startsWith("/api/")) {
      await logApiMetrics(path, method, 503, Date.now() - startTime, ip, userAgent, "Maintenance mode")
      return new NextResponse(
        JSON.stringify({
          status: siteConfig.maintenance.apiResponse.status,
          creator: siteConfig.api.creator,
          message: siteConfig.maintenance.apiResponse.message,
        }, null, 2),
        {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        },
      )
    }

    if (path !== "/maintenance") {
      const url = request.nextUrl.clone()
      url.pathname = "/maintenance"
      return NextResponse.rewrite(url)
    }
  }

  if (path.startsWith("/api/")) {
    if (!path.startsWith("/api/v1/") && !path.startsWith("/api/v2/")) {
      console.warn(`[ERROR] Invalid API version: ${path}`)
      await logApiMetrics(path, method, 400, Date.now() - startTime, ip, userAgent, "Invalid API version")
      return new NextResponse(
        JSON.stringify({
          status: false,
          creator: siteConfig.api.creator,
          error: "API version is required. Please use /api/v1/ or /api/v2/",
        }, null, 2),
        {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        },
      )
    }

    const rateLimitResult = getRateLimitResponse(ip)

    if (rateLimitResult instanceof NextResponse) {
      const duration = Date.now() - startTime
      console.warn(`[RATE_LIMIT] ${method} ${path} | IP: ${ip} | Duration: ${duration}ms`)
      await logApiMetrics(path, method, 429, duration, ip, userAgent, "Rate limit exceeded")
      return rateLimitResult
    }

    const response = NextResponse.next()

    response.headers.set("Access-Control-Allow-Origin", "*")
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
    response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization")

    Object.entries(rateLimitResult.headers).forEach(([key, value]) => {
      response.headers.set(key, value)
    })

    const duration = Date.now() - startTime
    console.log(`[${new Date().toISOString()}] ✓ ${method} ${path} | IP: ${ip} | Remaining: ${rateLimitResult.remaining} | ${duration}ms`)
    
    await logApiMetrics(path, method, 200, duration, ip, userAgent)

    return response
  }

  const duration = Date.now() - startTime
  console.log(`[${new Date().toISOString()}] ✓ ${method} ${path} | ${duration}ms`)

  return NextResponse.next()
}

export const config = {
  matcher: ["/api/:path*", "/((?!_next/static|_next/image|favicon.ico).*)"],
}*/