import { GoogleGenAI } from "@google/genai";
import { config } from "../src/config.js";

async function main() {
  if (!config.GEMINI_API_KEY) {
    console.log("GEMINI_API_KEY not set");
    process.exit(0);
  }
  const client = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY, apiVersion: "v1beta" });
  const pager = await client.models.list();
  for (const model of pager.page) {
    const id = (model.name ?? "").replace(/^models\//, "");
    const actions = (model.supportedActions ?? []).join(",");
    console.log(`${id} :: ${actions}`);
  }
}

main().catch((error) => {
  console.log("LIST_FAILED", error instanceof Error ? error.message.slice(0, 200) : "unknown");
  process.exit(1);
});
