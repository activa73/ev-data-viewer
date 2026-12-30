import './styles.css';
import { createApp } from './ui/app';

const root = document.getElementById('app');
if (root) createApp(root);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
