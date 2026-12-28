import { useCallback, useEffect, useState } from "react";
import { fetchState } from "./api";
import HomePage from "./HomePage";
import Workbench from "./Workbench";
import type { AppStatePayload, TargetId } from "./types";

interface RouteState {
  path: "/" | "/workbench";
  openCreator: boolean;
  target?: TargetId;
}

function readRouteFromLocation(): RouteState {
  if (typeof window === "undefined") {
    return { path: "/", openCreator: false };
  }
  const pathname = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const isWorkbench = pathname === "/workbench" || pathname.startsWith("/workbench/");
  return {
    path: isWorkbench ? "/workbench" : "/",
    openCreator: params.get("add") === "1",
    target: params.get("target") || undefined,
  };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(() => readRouteFromLocation());
  const [state, setState] = useState<AppStatePayload | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshState = useCallback(async () => {
    try {
      const payload = await fetchState();
      setState(payload);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load Mender state.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchState()
      .then((payload) => {
        if (cancelled) return;
        setState(payload);
        setErrorMsg(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : "Could not load Mender state.");
      })
      .finally(() => {
        if (!cancelled) setLoadingInitial(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(readRouteFromLocation());
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const openWorkbench = useCallback((opts?: { target?: string; openCreator?: boolean }) => {
    const params = new URLSearchParams();
    if (opts?.target) params.set("target", opts.target);
    if (opts?.openCreator) params.set("add", "1");
    const query = params.toString();
    const nextUrl = query ? `/workbench?${query}` : "/workbench";
    window.history.pushState({}, "", nextUrl);
    setRoute({
      path: "/workbench",
      openCreator: Boolean(opts?.openCreator),
      target: opts?.target,
    });
    window.scrollTo({ top: 0 });
  }, []);

  const navigateHome = useCallback(() => {
    window.history.pushState({}, "", "/");
    setRoute({ path: "/", openCreator: false });
    window.scrollTo({ top: 0 });
  }, []);

  if (route.path === "/workbench") {
    return (
      <Workbench
        state={state}
        loadingInitial={loadingInitial}
        errorMsg={errorMsg}
        onRefreshState={refreshState}
        onNavigateHome={navigateHome}
        initialOpenCreator={route.openCreator}
        initialTarget={route.target}
      />
    );
  }

  return (
    <HomePage
      state={state}
      loadingInitial={loadingInitial}
      onOpenWorkbench={openWorkbench}
    />
  );
}
