import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./app.jsx";
import "./effects.css";

const Interactions = lazy(() => import("./components/Interactions.jsx"));

createRoot(document.getElementById("root")).render(
    <StrictMode>
        <App />
        <Suspense fallback={null}><Interactions /></Suspense>
    </StrictMode>,
);
