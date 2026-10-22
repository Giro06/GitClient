import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import App from './App'

import { lang } from './i18n'

document.body.classList.add(window.api.platform)
window.api.setLang(lang)
createRoot(document.getElementById('root')!).render(<App />)
