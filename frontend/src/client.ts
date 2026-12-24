import { type Client, serverClient } from "./api";
import { demoClient } from "./demo/client";

export const DEMO = import.meta.env.MODE === "demo";
export const client: Client = DEMO ? demoClient : serverClient;
