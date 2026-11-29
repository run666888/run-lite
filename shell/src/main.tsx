import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./v2.css";
import "./runlite.css";
import "katex/dist/katex.min.css";
import "./motion.css";

createRoot(document.getElementById("root")!).render(<App />);
