import pg from "pg";
import { createPostgresOptions } from "./config/connections.js";

const { Pool } = pg;

const pool = new Pool(createPostgresOptions());

export default pool;