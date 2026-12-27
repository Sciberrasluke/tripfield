import './styles/tokens.css';
import './styles/base.css';
import './styles/seo.css';
import './styles/ui.css';
import { startApp } from './app/actions';

// Trigger every face we use later (receipt 500 in canvas, sheets) during load so the artwork
// never starts a font request after the page is running.
if (typeof document !== 'undefined' && document.fonts && typeof document.fonts.load === 'function') {
  for (const face of ['400 10px "JetBrains Mono"', '500 30px "JetBrains Mono"', '400 16px "Archivo Variable"', '800 20px "Archivo Variable"', 'italic 400 30px "Instrument Serif"']) {
    document.fonts.load(face).catch(() => {});
  }
}

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('TRIPFIELD: #app root is missing');
// Remove the static SEO/no-JS fallback before the interactive boot mounts.
app.replaceChildren();
startApp(app);
// The boot screen is a <main> while uploading; once the piece owns the screen it becomes the
// page's main landmark (hidden until then, so the two never overlap in the accessibility tree).
document.querySelector<HTMLElement>('#piece')?.setAttribute('role', 'main');
