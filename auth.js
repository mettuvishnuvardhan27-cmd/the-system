// auth.js
// Auth helpers for THE SYSTEM. Import these wherever you need to sign a hunter in/out.

import { supabase } from "./supabaseClient.js";

// Create an account. Supabase sends a confirmation email by default —
// you can turn that off in Dashboard → Authentication → Providers → Email → "Confirm email" toggle,
// which is worth doing during early testing so signup is instant.
export async function signUp(email, password) {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  return data;
}

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

// Returns the current logged-in user, or null if nobody's logged in.
export async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user;
}

// Fires a callback whenever auth state changes (login, logout, token refresh).
// Use this to redirect between the login screen and the app shell.
export function onAuthChange(callback) {
  return supabase.auth.onAuthStateChange((_event, session) => {
    callback(session?.user || null);
  });
}