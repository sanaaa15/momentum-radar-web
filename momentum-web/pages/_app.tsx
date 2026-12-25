import type { AppProps } from "next/app";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/ibm-plex-mono/700.css";
import "./theme.css";
export default function App({ Component, pageProps }: AppProps) {
  return <Component {...pageProps} />;
}
