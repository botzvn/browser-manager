import { useEffect } from "react";


/**
 * Receives id_token from Google implicit flow via hash fragment.
 * Extracts the token and sends it to the opener via postMessage.
 * The opener (LoginModal) handles API exchange — this page does NO API calls.
 */
export function GoogleAuthCallbackPage() {
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash || !hash.includes("id_token=")) return;

    const params = new URLSearchParams(hash.substring(1));
    const idToken = params.get("id_token");
    const state = params.get("state") || "";

    if (!idToken || state !== "popup") return;

    window.history.replaceState(null, "", window.location.pathname);

    if (window.opener) {
      window.opener.postMessage({ type: "GOOGLE_AUTH_TOKEN", idToken }, window.location.origin);
      window.close();
    }
  }, []);

  return (
    <div
      style={{
        display: "flex",
        height: "100vh",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "system-ui, sans-serif",
        fontSize: 14,
        color: "#64748b",
      }}
    >
      Authenticating...
    </div>
  );
}
