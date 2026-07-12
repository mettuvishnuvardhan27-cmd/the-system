// supabaseClient.js
// Loads the Supabase JS SDK from CDN and exports a single shared client.
// Fill in SUPABASE_URL and SUPABASE_ANON_KEY from:
// Supabase Dashboard → Project Settings → API

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://llxhnznazaplrqfkuzgo.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_oT7FLEbQk1B_2UXNkZ42Vg_4WoupzCa";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
