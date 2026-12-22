import { flatRoutes } from "@react-router/fs-routes";

// @react-router/fs-routes defaults ignoredRouteFiles to [], so list test files
// and dotfiles explicitly to avoid routing them and bundling vitest into the server.
export default flatRoutes({
  ignoredRouteFiles: [
    "**/.*",
    "**/*.test.{ts,tsx}",
    "**/*.spec.{ts,tsx}",
  ],
});
