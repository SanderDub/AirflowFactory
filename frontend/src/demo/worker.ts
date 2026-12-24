// Runs backend/airflowfactory (validation and code generation) in Pyodide, so
// the demo produces exactly the DAGs that the server would.

let check: Promise<(pipeline: string) => string>;

async function load(base: string) {
  const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide.mjs`);
  const python = await loadPyodide({ indexURL: base });
  const { wheels } = await (await fetch(`${base}manifest.json`)).json();
  await python.loadPackage(
    wheels.map((name: string) => base + name),
    { checkIntegrity: false, messageCallback: () => {} },
  );
  const source = await (await fetch(`${base}airflowfactory.zip`)).arrayBuffer();
  python.unpackArchive(source, "zip");
  return python.runPython(`
from airflowfactory.spec import Pipeline
from airflowfactory.validation import check
lambda text: check(Pipeline.model_validate_json(text)).model_dump_json()
`);
}

self.onmessage = async ({ data }) => {
  if (data.base) {
    check = load(data.base);
    check.catch(() => {}); // reported by the first request
    return;
  }
  try {
    self.postMessage({ id: data.id, result: (await check)(data.pipeline) });
  } catch (error) {
    // The last line of a Python traceback holds the message.
    const lines = String((error as Error).message).trim().split("\n");
    self.postMessage({ id: data.id, error: lines.at(-1) });
  }
};
