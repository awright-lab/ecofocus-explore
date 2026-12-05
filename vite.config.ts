import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // A globally set browser flag must not enable hosted study UI in production.
  // Local rehearsals are unchanged, and only PR #25 may opt in on Netlify.
  define: process.env.NETLIFY === "true" && !(
    process.env.SITE_NAME === "ecofocus-explore" && process.env.CONTEXT === "deploy-preview" &&
    process.env.PULL_REQUEST === "true" && process.env.REVIEW_ID === "25" &&
    process.env.HEAD === "codex/explore-study-library-integration" &&
    process.env.VITE_EXPLORE_OWNED_STUDIES_ENABLED === "1"
  ) ? { "import.meta.env.VITE_SUPABASE_STUDY_LIBRARY": JSON.stringify("0") } : undefined,
  plugins: [react()],
  server: {
    port: 5173
  }
});
