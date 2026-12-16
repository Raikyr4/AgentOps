import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// Os botões da janela (Windows/Linux) ficam sobre a barra de título: o CSS reserva o espaço deles.
const ua = navigator.userAgent;
document.documentElement.classList.add(ua.includes('Mac') ? 'os-mac' : ua.includes('Windows') ? 'os-win' : 'os-linux');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
