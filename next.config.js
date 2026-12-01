const withNextra = require('nextra')({
  theme: 'nextra-theme-docs',
  themeConfig: './theme.config.tsx',
})

module.exports = withNextra({
  webpack(config, { dev }) {
    // Nextra 2 compiles the navigation (pages/_meta.json) into every page, but a
    // cached production build only recompiles pages whose own files changed, so
    // a navigation change would reach only those pages. Build pages from scratch.
    if (!dev) config.cache = false
    return config
  },
})
