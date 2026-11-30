import express from 'express'
import handler from './dist/server.js'

const app = express()

app.get('/', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'Future Kid Academy API',
    endpoints: {
      health: '/api/health/live',
      site: '/api/public/site',
    },
  })
})

app.use((req, res) => {
  return handler(req, res)
})

export default app
