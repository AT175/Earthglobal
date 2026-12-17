require('dotenv').config();

const isNeon = /neon\.tech/i.test(process.env.DATABASE_URL || '');

let pool;
if (isNeon) {
  // Neon serverless driver — connects over WebSockets/HTTPS (port 443),
  // required on hosts that block outbound Postgres ports (e.g. cPanel).
  const { Pool } = require('@neondatabase/serverless');
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
} else {
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' || process.env.NODE_ENV === 'production'
      ? { rejectUnauthorized: false }
      : undefined,
  });

  pool.on('error', (err) => {
    console.error('Unexpected error on idle database client', err);
    process.exit(1);
  });

  // Set search_path on each connection (Supabase pooler doesn't support
  // the `options` parameter in the connection string)
  pool.on('connect', (client) => {
    client.query("SET search_path TO earthglobal, public, extensions");
  });
}

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
