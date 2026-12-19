import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { consumeLaunchToken } from './api/token'
import { App } from './App'
import { installMobileViewport } from './mobileViewport'
import { applyTheme, resolveInitialTheme } from './theme'
import './styles/theme.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/auth.css'
import './styles/paipan.css'
import './styles/settings.css'
import './styles/avatar.css'
import './styles/update.css'
import './styles/api-service.css'
import './styles/license.css'

// Consume #token=... before React mounts so the address bar is cleaned immediately.
const launchToken = consumeLaunchToken()
applyTheme(resolveInitialTheme(), false)
installMobileViewport()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App token={launchToken} />
  </StrictMode>,
)
