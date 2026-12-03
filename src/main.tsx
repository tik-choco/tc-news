import { render } from "preact";
import "./index.css";
import { LocaleProvider } from "./lib/i18n";
import { App } from "./app.tsx";
import { writeAppManifest } from "@tik-choco/mistseed/manifest";
import { BUS_VERSION } from "@tik-choco/mistseed/bus";

render(
  <LocaleProvider>
    <App />
  </LocaleProvider>,
  document.getElementById("app")!,
);

writeAppManifest({
  app: "tc-news",
  busVersion: BUS_VERSION,
  publishes: ["note-article"],
  consumes: [],
  reads: [],
});
