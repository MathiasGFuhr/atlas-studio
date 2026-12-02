import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/globals.css'
import { AtlasCatalog } from './AtlasCatalog'

// Mesma fonte sans do app (até a Inter ser empacotada localmente).
const inter = document.createElement('link')
inter.rel = 'stylesheet'
inter.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap'
document.head.appendChild(inter)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AtlasCatalog />
  </StrictMode>,
)
