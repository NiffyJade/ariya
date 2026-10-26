// Embeds n8n/src/build-messages.js into the Code node of ariya-events.workflow.json.
// Usage: npm run build:n8n
import { readFileSync, writeFileSync } from "node:fs";

const workflowUrl = new URL("./ariya-events.workflow.json", import.meta.url);
// Git on Windows may check the file out with CRLF; always embed LF so the workflow JSON is stable
const code = readFileSync(new URL("./src/build-messages.js", import.meta.url), "utf8").split("\r\n").join("\n");
const workflow = JSON.parse(readFileSync(workflowUrl, "utf8"));

const node = workflow.nodes.find((n) => n.name === "Verify & build messages");
if (!node) throw new Error('Code node "Verify & build messages" not found');
node.parameters.jsCode = code;

writeFileSync(workflowUrl, JSON.stringify(workflow, null, 2) + "\n");
console.log(`Embedded ${code.length} chars into ${node.name}`);
