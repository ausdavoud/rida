import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { handle } from './server.js'

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'rida-api', // `npm run dev` answers the same calls as `npm start`
    configureServer: ({ middlewares }) => {
      middlewares.use((req, res, next) => (/^\/(api|vendor)\//.test(req.url ?? '') ? handle(req, res) : next()))
    },
  }],
  resolve: { alias: { '@': `${import.meta.dirname}/src` } },
})
