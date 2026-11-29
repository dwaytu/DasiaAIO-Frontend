import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import 'leaflet/dist/leaflet.css'
import { ThemeProvider } from './context/ThemeProvider'
import { applyPlatformDomAttributes } from './utils/platform'
import { disableServiceWorkerInDevelopment, registerServiceWorker } from './utils/pushNotifications'
import { requestOfflineReplay } from './utils/offlineQueue'

applyPlatformDomAttributes()

async function bootstrap() {
  await disableServiceWorkerInDevelopment()

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </React.StrictMode>,
  )

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const prepareOfflineReplay = async () => {
      await registerServiceWorker()
      await requestOfflineReplay()
    }
    navigator.serviceWorker.addEventListener('controllerchange', () => void requestOfflineReplay())
    window.addEventListener('online', () => void prepareOfflineReplay())
    void prepareOfflineReplay()
  }
}

void bootstrap()
