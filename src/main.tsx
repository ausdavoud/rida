import { ThemeProvider } from 'next-themes'
import { createRoot } from 'react-dom/client'
import { App, Moved } from '@/app'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import '@/index.css'

createRoot(document.getElementById('root')!).render(
  <ThemeProvider attribute="class" defaultTheme="system" disableTransitionOnChange>
    <TooltipProvider>
      {location.search === '?moved' ? <Moved /> : <App />}
      <Toaster position="top-center" />
    </TooltipProvider>
  </ThemeProvider>,
)
