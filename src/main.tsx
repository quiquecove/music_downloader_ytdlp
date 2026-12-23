import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { MiniPlayer } from "./components/MiniPlayer";
import { isMiniWindow } from "./miniPlayer";
import { applyTheme, loadTheme } from "./theme";

// Antes del primer render, para evitar un parpadeo en claro.
applyTheme(loadTheme());
if (isMiniWindow()) document.documentElement.classList.add("mini-window");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isMiniWindow() ? <MiniPlayer /> : <App />}
  </React.StrictMode>,
);
