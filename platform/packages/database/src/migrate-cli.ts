import { migrateDatabase } from "./migrations.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");
await migrateDatabase(connectionString);
console.log(JSON.stringify({ service: "blockslips-migrate", status: "complete" }));
