import { config } from "dotenv";

config({ path: ".env.test" });
config({ path: ".env.local" });
process.env.TZ = "UTC";
