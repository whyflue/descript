import './styles.css';
import { DescriptApp } from './app';
import { createVsCodeTransport } from './transport';

function start(): void {
  const root = document.getElementById('app');
  if (!root) {
    document.body.textContent = 'Descript could not find its application root.';
    return;
  }
  const transport = createVsCodeTransport();
  if (!transport) {
    document.body.classList.add('descript-browser');
    const boot = document.getElementById('boot');
    if (boot) {
      boot.innerHTML =
        '<div class="boot-text"><strong>Descript</strong><span>This canvas must run inside VS Code. Open the demo harness to explore the interface.</span></div>';
    }
    return;
  }
  new DescriptApp(root, transport);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
