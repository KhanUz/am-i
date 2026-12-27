import { createRoot } from "react-dom/client";
import App from "./App";
import ShaderFilter from "./ShaderFilter";
// the table's voice: display serif for human headlines (house mono untouched)
import "@fontsource/playfair-display/700.css";
import "@fontsource/playfair-display/900.css";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <ShaderFilter>
    <App />
  </ShaderFilter>,
);
