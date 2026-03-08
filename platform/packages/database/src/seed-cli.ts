import { seedSandbox } from "./seed.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");
await seedSandbox(connectionString);
console.log(JSON.stringify({ service: "blockslips-seed", status: "complete", fictional: true }));
