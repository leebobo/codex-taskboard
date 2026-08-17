import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.js";
import { selectTaskboardClient } from "./bootstrap.js";
import { ConnectionFailure } from "./components/ConnectionFailure.js";
import "./styles/tokens.css";

const root = createRoot(document.getElementById("root")!);
root.render(<div className="boot-state">正在连接本地任务服务...</div>);
const client = selectTaskboardClient(window);

if (import.meta.env.DEV && new URLSearchParams(location.search).has("demo")) {
  import("./dev-fixture.js").then(({ developmentApi, developmentFixture }) => {
    const fixture = developmentFixture();
    root.render(<StrictMode><App initialState={fixture} api={developmentApi(fixture)} /></StrictMode>);
  });
} else {
  Promise.resolve(client.connect?.())
    .then(() => client.snapshot())
    .then((snapshot) => root.render(<StrictMode><App initialState={snapshot} api={client} /></StrictMode>))
    .catch((error: unknown) => root.render(<StrictMode><ConnectionFailure
      message={error instanceof Error ? error.message : String(error)}
      onRetry={() => location.reload()}
    /></StrictMode>));
}
