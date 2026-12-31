import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { scope, scopeOf, workshopPath } from "./lib/workspace";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    rewrite: {
      input: ({ url }) => {
        const match = scopeOf(url.pathname);
        if (match) url.pathname = match.path;
        return url;
      },
      output: ({ url }) => {
        if (scope && workshopPath.test(url.pathname)) url.pathname = scope.prefix + url.pathname;
        return url;
      },
    },
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  return router;
};
