import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'astro-player/style.css';
import 'astro-player/fonts.css';
import { App } from './App';
import './App.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
