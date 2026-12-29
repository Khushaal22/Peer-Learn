const { createClient } = require("@supabase/supabase-js");

const url = process.env.SUPABASE_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;

if (!url || !publishableKey) {
  throw new Error("Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in backend/.env.local");
}

function createUserClient(token) {
  return createClient(url, publishableKey, {
    global: {
      headers: { Authorization: `Bearer ${token}` },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

// For the few things a guest may read. It carries no user, so it is shared.
let anonClient;
function createAnonClient() {
  anonClient ??= createClient(url, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return anonClient;
}

module.exports = { createUserClient, createAnonClient };