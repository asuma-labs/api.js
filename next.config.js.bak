/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['@napi-rs/canvas', 'better-sqlite3'],
  turbopack: {
    resolveAlias: {
      '@napi-rs/canvas': '@napi-rs/canvas',
    },
  },
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [...config.externals, '@napi-rs/canvas', 'better-sqlite3']
    }
    return config
  },
  experimental: {},

  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Credentials", value: "true" },
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET,DELETE,PATCH,POST,PUT,OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version" },
        ],
      },
    ]
  },

  async redirects() {
    return [
      {
        source: "/grup",
        destination: "https://chat.whatsapp.com/IEGSv0bv5gC2etNuXJajd0",
        permanent: false,
      },
      {
        source: "/ch",
        destination: "https://whatsapp.com/channel/0029VaN28lnGU3BROmG4Tx3j",
        permanent: false,
      },
      {
        source: "/channel",
        destination: "https://whatsapp.com/channel/0029VaN28lnGU3BROmG4Tx3j",
        permanent: false,
      },
      {
        source: "/:path*",
        has: [
          {
            type: "host",
            value: "asuma.my.id",
          },
        ],
        destination: "https://api.asuma.my.id/:path*",
        permanent: true,
      },
    ]
  },

  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'raw.githubusercontent.com',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**',
        pathname: '/**',
      },
    ],
    unoptimized: true,
  },
  poweredByHeader: false,
  reactStrictMode: true,
  compress: true,
  devIndicators: {
    appIsrStatus: true,
    buildActivity: true,
  },
  allowedDevOrigins: [
    'api.asuma.my.id',
    'localhost:3000',
    '127.0.0.1:3000',
  ],
}

export default nextConfig