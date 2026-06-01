import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import "./index.css";
import App from "./App.tsx";
import { RoundsIndex } from "./components/RoundsIndex";
import { OperatorConsole } from "./components/OperatorConsole";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Default: a directory of all rounds as cards. */}
        <Route path="/" element={<RoundsIndex />} />
        {/* V0 factory operator console. */}
        <Route path="/operator" element={<OperatorConsole />} />
        {/* One route per round → the flow for that round's phase. */}
        <Route path="/:round" element={<App />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
