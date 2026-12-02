import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/globals.css'
import { AtlasCatalog } from './AtlasCatalog'

// Inter e Instrument Serif vêm de globals.css (arquivos locais), como no app.

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AtlasCatalog />
  </StrictMode>,
)
