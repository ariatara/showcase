import { useEffect, useState } from "react";
import Axios from "axios";
import { ServerLocation } from "./Locations";

export async function googleRequest(path, data, csrf, signal) {
  const response = await Axios.request({
    url: ServerLocation(path), method: data ? "POST" : "GET", data, signal, timeout: 15000,
    withCredentials: true, headers: csrf ? { "X-Google-CSRF": csrf } : {},
  });
  return response.data;
}

export function useGoogleEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    googleRequest("/user/google/config", undefined, undefined, controller.signal)
      .then(data => setEnabled(data.enabled === true))
      .catch(() => { if (!controller.signal.aborted) setEnabled(false); });
    return () => controller.abort();
  }, []);
  return enabled;
}

let loading;
export function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(fail, 12000);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      loading = undefined;
      reject(new Error("Google sign-in is unavailable."));
    }
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      if (!window.google?.accounts?.id) return fail();
      window.clearTimeout(timer);
      resolve(window.google.accounts.id);
    };
    document.head.append(script);
  });
  return loading;
}
