import { runHelloCompute } from "./gpu/hello";

const el = document.getElementById("status")!;
runHelloCompute()
  .then((r) => {
    el.textContent = JSON.stringify(r, null, 2);
  })
  .catch((e) => {
    el.textContent = `Error: ${String(e)}`;
  });
