import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./app.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import "./effects.css";

const Interactions = lazy(() => import("./components/Interactions.jsx"));

createRoot(document.getElementById("root")).render(
    <StrictMode>
        <ErrorBoundary><App /></ErrorBoundary>
        <Suspense fallback={null}><Interactions /></Suspense>
    </StrictMode>,
);
