import type { NextConfig } from "next";

/** Rutas que nunca deben indexarse. Se rastrean (no están bloqueadas en robots.txt) para que lean el noindex. */
export const NOINDEX_PATHS = ["/c/:path*", "/l/:path*", "/p/:path*", "/q/:path*", "/t/:path*", "/pet/:path*", "/activar-chapita", "/login", "/activar-cuenta", "/olvide-mi-contrasena", "/restablecer-contrasena"];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  compress: true,
  // Keep the original Flight request visible to the panel session guard.
  skipProxyUrlNormalize: true,
  // En desarrollo Next registra los argumentos de cada acción de servidor: incluiría códigos privados de activación
  // y contraseñas. Se desactiva (producción no los registra).
  logging: { serverFunctions: false },
  experimental: {
    serverActions: {
      bodySizeLimit: "2mb",
    },
  },
  async redirects() {
    return [{
      source: "/:path*",
      has: [{ type: "host", value: "smartnfc-8ndu.vercel.app" }],
      destination: "https://www.smartnfc.cl/:path*",
      permanent: true,
    }];
  },
  async headers() {
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss:",
      "media-src 'self' data: blob: https:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self' https://wa.me",
      "frame-ancestors 'none'",
      "upgrade-insecure-requests",
    ].join("; ");
    // Geolocalización: bloqueada en todo el sitio salvo la ficha pública /pet/*, donde quien encuentra a la mascota
    // puede compartirla voluntariamente (solo viaja en su mensaje de WhatsApp).
    const permissions = (geolocation: string) => `camera=(), microphone=(), geolocation=${geolocation}, payment=(), usb=()`;
    const securityHeaders = [
      { key: "Content-Security-Policy", value: csp },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: permissions("()") },
      { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Resource-Policy", value: "same-site" },
      { key: "Origin-Agent-Cluster", value: "?1" },
      { key: "X-DNS-Prefetch-Control", value: "off" },
    ];
    return [
      { source: "/:path*", headers: securityHeaders },
      ...["/pet/:path*", "/activar-chapita"].map(source => ({ source, headers: [
        { key: "Cache-Control", value: "private, no-store, max-age=0" },
        { key: "Referrer-Policy", value: "no-referrer" },
        ...(source === "/pet/:path*" ? [{ key: "Permissions-Policy", value: permissions("(self)") }] : []),
      ] })),
      { source: "/s/:path*", headers: [
        { key: "Cache-Control", value: "private, no-store, max-age=0" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ] },
      { source: "/s/:token", headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=(), usb=()" }] },
      // Estación de programación NFC (solo Superadmin): única página del panel que necesita la cámara para leer el QR
      // físico de la unidad. El resto del sitio mantiene camera=(). Se llega a ella con carga completa del documento.
      { source: "/superadmin/produccion/estacion/:batchId", headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" }] },
      // Conciliación P3c (solo Superadmin): lee con la cámara el QR de la chapita y el de la tarjeta de activación.
      { source: "/superadmin/produccion/estacion/:batchId/conciliacion", headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" }] },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      ...["/dashboard/:path*", "/superadmin/:path*"].map(source => ({
        source,
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      })),
      // Fuera de buscadores: perfiles de clientes, enlaces NFC/QR y autenticación (23-10-2026).
      ...NOINDEX_PATHS.map(source => ({ source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] })),
    ];
  },
};

export default nextConfig;
