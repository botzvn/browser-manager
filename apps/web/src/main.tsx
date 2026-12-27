import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';


async function loadApp() {
  await import('@botzvn/frontend/lib/i18n');

  const [{ default: App }] = await Promise.all([import('@botzvn/frontend/app/App'), import('@botzvn/frontend/index.css')]);

  return App;
}

loadApp().then((App) => {
  createRoot(document.getElementById('root')!).render(
    <BrowserRouter>
      <App />
    </BrowserRouter>
  );
});
