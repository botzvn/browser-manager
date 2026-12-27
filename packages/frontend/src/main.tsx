import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import "./lib/i18n";
import "./index.css";
import App from "./app/App";

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
