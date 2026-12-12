import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { UpdateBanner } from "./components/UpdateBanner";
import { AppProvider } from "./state/app";
import "@fontsource-variable/inter";
import "./index.css";
import "./theme.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: "always" } } });

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AppProvider>
        <App />
        <UpdateBanner />
      </AppProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
