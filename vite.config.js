import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// Resolved at runtime so Vite doesn't inline the handlers into the config bundle.
const API_HANDLERS = ['flight-lookup', 'route-flights', 'aurora'].map((name) => [name, new URL(`./api/${name}.js`, import.meta.url).href])

export default defineConfig(({ mode }) => {
  // Expose .env* values to the API handler, which reads process.env like it does on Vercel.
  // Existing process.env values win.
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), ''))) {
    if (!(key in process.env)) process.env[key] = value
  }

  return {
    build: {
      // Vite 7's defaults. Vite 8's leave out iOS before 16.4, where the phone
      // layout would break (it writes media queries as `width <= 600px`).
      target: ['chrome107', 'edge107', 'firefox104', 'safari16'],
    },
    plugins: [
      react(),
      {
        name: 'api-dev',
        configureServer(server) {
          for (const [name, url] of API_HANDLERS) {
            server.middlewares.use(`/api/${name}`, async (req, res) => {
              // Imported lazily so process.env is populated before the module initialises.
              // Restart the dev server after editing anything in api/.
              const { default: handler } = await import(url)

              // Minimal adapter from Node's IncomingMessage/ServerResponse to the
              // Vercel-style req/res surface the handlers use.
              req.query = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams)
              res.status = (code) => { res.statusCode = code; return res }
              res.json = (body) => {
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify(body))
                return res
              }

              try {
                await handler(req, res)
              } catch (err) {
                server.config.logger.error(`[${name}] ${err.stack ?? err}`)
                if (!res.headersSent) res.status(500).json({ error: 'request_failed' })
                else res.end()
              }
            })
          }
        },
      },
    ],
  }
})
