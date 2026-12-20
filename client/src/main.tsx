import React from "react";
import { createRoot } from "react-dom/client";

function App() {
  return (
    <main>
      <h1>BriefReady</h1>
      <p>Foundation booted. Full UI integration follows the milestone order.</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
