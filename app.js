import { supabase } from "./supabaseClient.js";
import { signIn, signOut, signUp, getCurrentUser, onAuthChange } from "./auth.js";

document.body.dataset.systemApp = "20260712-6";

const STAT_KEYS = ["STR", "VIT", "AGI", "PER", "INT"];
const TODAY = new Date().toISOString().slice(0, 10);

const DEFAULT_QUESTS = [
  "Log today's workout", "Hit protein target", "Drink 3L water", "Walk 8,000 steps", "Sleep 7+ hours"
];
const WEEK_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DEFAULT_WEEK_PLAN = [
  { day: "Monday", split: "Chest / Push", tasks: ["Bench Press", "Incline Dumbbell Press", "Shoulder Press", "Triceps Pushdown"] },
  { day: "Tuesday", split: "Back / Pull", tasks: ["Pull Up", "Barbell Row", "Lat Pulldown", "Biceps Curl"] },
  { day: "Wednesday", split: "Legs", tasks: ["Back Squat", "Romanian Deadlift", "Leg Press", "Calf Raise"] },
  { day: "Thursday", split: "Chest / Push Variation", tasks: ["Incline Press", "Dips", "Lateral Raise", "Push Up"] },
  { day: "Friday", split: "Back / Pull Variation", tasks: ["Deadlift", "Cable Row", "Face Pull", "Preacher Curl"] },
  { day: "Saturday", split: "Legs / Core", tasks: ["Front Squat", "Walking Lunge", "Plank", "Hanging Leg Raise"] },
  { day: "Sunday", split: "Rest / Mobility", tasks: ["Walk", "Stretch", "Meal prep"] }
];

let currentUser = null;
let authMode = "signin";
let state = { profile: null, stats: null, workouts: [], sets: [], meals: [], prs: [], quests: [], completions: [], streak: null, exercises: [], error: null };

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const userScopedStores = new Set(["profile", "stats", "workouts", "workout_sets", "meals", "prs", "quests", "quest_completions", "streaks"]);
const tableNames = {
  profile: "profiles"
};
const profileStore = "profile";
const userSingletonStores = new Set(["stats", "streaks"]);

function tableFor(store) {
  return tableNames[store] || store;
}

function scopeQuery(store, query) {
  if (store === profileStore) return query.eq("id", requireUser());
  if (userScopedStores.has(store)) return query.eq("user_id", requireUser());
  return query;
}

function requireUser() {
  if (!currentUser?.id) throw new Error("Sign in required.");
  return currentUser.id;
}

function formatError(error) {
  if (!error) return "Unknown error";
  if (typeof error === "string") return error;
  const message = error.message || error.error_description || error.details || error.hint;
  if (message) return message;
  const json = JSON.stringify(error);
  return json && json !== "{}" ? json : "Request failed. Check Supabase Auth, RLS policies, and browser console.";
}

function isDuplicateError(error) {
  return error?.code === "23505" || formatError(error).toLowerCase().includes("duplicate key");
}

function defaultStats() {
  return Object.fromEntries(STAT_KEYS.map((key) => [key, { level: 1, xp: 0 }]));
}

function planKey() {
  return `the-system-week-plan-${currentUser?.id || "local"}`;
}

function checklistKey() {
  return `the-system-week-checks-${currentUser?.id || "local"}`;
}

function loadWeekPlan() {
  try {
    return JSON.parse(localStorage.getItem(planKey())) || DEFAULT_WEEK_PLAN;
  } catch {
    return DEFAULT_WEEK_PLAN;
  }
}

function saveWeekPlan(plan) {
  localStorage.setItem(planKey(), JSON.stringify(plan));
}

function loadChecklist() {
  try {
    return JSON.parse(localStorage.getItem(checklistKey())) || {};
  } catch {
    return {};
  }
}

function saveChecklist(checks) {
  localStorage.setItem(checklistKey(), JSON.stringify(checks));
}

function todayPlan() {
  const dayName = new Date().toLocaleDateString(undefined, { weekday: "long" });
  return loadWeekPlan().find((item) => item.day === dayName) || loadWeekPlan()[0];
}

function fromDb(store, row) {
  if (!row) return row;
  if (store === "profile") {
    return {
      ...row,
      name: row.name || row.hunter_name || row.display_name || "",
      weightKg: row.weight_kg ?? row.weightKg ?? null,
      heightCm: row.height_cm ?? row.heightCm ?? null,
      activityLevel: row.activity_level || row.activityLevel || "sedentary",
      split: row.split || row.training_split || "ppl",
      updatedAt: row.updated_at,
      createdAt: row.created_at
    };
  }
  if (store === "stats") {
    return {
      id: row.id,
      user_id: row.user_id,
      STR: { level: row.str_level ?? 1, xp: row.str_xp ?? 0 },
      VIT: { level: row.vit_level ?? 1, xp: row.vit_xp ?? 0 },
      AGI: { level: row.agi_level ?? 1, xp: row.agi_xp ?? 0 },
      PER: { level: row.per_level ?? 1, xp: row.per_xp ?? 0 },
      INT: { level: row.int_level ?? 1, xp: row.int_xp ?? 0 }
    };
  }
  if (store === "workouts") return { ...row, splitDay: row.split_day };
  if (store === "workout_sets") return { ...row, workoutId: row.workout_id, exerciseId: row.exercise_id, setNumber: row.set_number };
  if (store === "exercises") return { ...row, muscleGroup: row.muscle_group, stat: row.stat_mapping || row.stat || "STR" };
  if (store === "quests") return { ...row, isDefault: row.is_default };
  if (store === "quest_completions") return { ...row, questId: row.quest_id };
  if (store === "streaks") return { ...row, lastActiveDate: row.last_active_date };
  if (store === "prs") return { ...row, exerciseId: row.exercise_id };
  return row;
}

function toDb(store, value) {
  const row = { ...value };
  if (store === profileStore) row.id = value.id || requireUser();
  else if (userScopedStores.has(store)) row.user_id = requireUser();
  delete row.userId;

  if (store === "profile") {
    row.weight_kg = Number(value.weightKg);
    row.height_cm = Number(value.heightCm);
    row.activity_level = value.activityLevel;
    row.updated_at = value.updatedAt || new Date().toISOString();
    if (value.createdAt) row.created_at = value.createdAt;
    delete row.weightKg;
    delete row.heightCm;
    delete row.activityLevel;
    delete row.updatedAt;
    delete row.createdAt;
  }
  if (store === "stats") {
    for (const key of STAT_KEYS) {
      row[`${key.toLowerCase()}_level`] = value[key]?.level ?? 1;
      row[`${key.toLowerCase()}_xp`] = value[key]?.xp ?? 0;
      delete row[key];
    }
  }
  if (store === "workouts") {
    row.split_day = value.splitDay;
    delete row.splitDay;
  }
  if (store === "workout_sets") {
    row.workout_id = value.workoutId;
    row.exercise_id = value.exerciseId;
    row.set_number = value.setNumber;
    delete row.workoutId;
    delete row.exerciseId;
    delete row.setNumber;
  }
  if (store === "quests") {
    row.is_default = value.isDefault;
    delete row.isDefault;
  }
  if (store === "quest_completions") {
    row.quest_id = value.questId;
    delete row.questId;
  }
  if (store === "streaks") {
    row.last_active_date = value.lastActiveDate;
    delete row.lastActiveDate;
  }
  if (store === "prs") {
    row.exercise_id = value.exerciseId;
    delete row.exerciseId;
  }
  return row;
}

async function all(store) {
  let query = supabase.from(tableFor(store)).select("*");
  query = scopeQuery(store, query);
  if (store === "exercises") query = query.order("name", { ascending: true });
  if (["workouts", "meals", "prs", "quest_completions"].includes(store)) query = query.order("date", { ascending: true });
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((row) => fromDb(store, row));
}

async function safeAll(store, errors) {
  try {
    return await all(store);
  } catch (error) {
    errors.push(`${tableFor(store)}: ${formatError(error)}`);
    return [];
  }
}

async function add(store, value) {
  if (store === profileStore) return put(store, value);
  if (userSingletonStores.has(store)) return put(store, value);
  const { data, error } = await supabase.from(tableFor(store)).insert(toDb(store, value)).select("*").single();
  if (error) throw error;
  return fromDb(store, data);
}

async function put(store, value) {
  const row = toDb(store, value);
  let query;
  if (store === profileStore) {
    query = supabase.from(tableFor(store)).upsert(row, { onConflict: "id" });
  } else if (userSingletonStores.has(store)) {
    query = supabase.from(tableFor(store)).upsert(row, { onConflict: "user_id" });
  } else if (value.id) {
    query = supabase.from(tableFor(store)).update(row).eq("id", value.id);
    if (store !== profileStore) query = scopeQuery(store, query);
  } else {
    query = supabase.from(tableFor(store)).insert(row);
  }
  const { data, error } = await query.select("*").single();
  if (error) throw error;
  return fromDb(store, data);
}

async function del(store, id) {
  let query = supabase.from(tableFor(store)).delete().eq("id", id);
  if (store !== profileStore) query = scopeQuery(store, query);
  const { error } = await query;
  if (error) throw error;
}

async function ensureUserDefaults() {
  if (!currentUser) return;
  const errors = [];
  if (hasCompleteProfile(state.profile) && !state.stats) {
    try {
      await add("stats", defaultStats());
    } catch (error) {
      if (!isDuplicateError(error)) errors.push(`stats: ${formatError(error)}`);
    }
  }
  if (hasCompleteProfile(state.profile) && !state.streak?.id) {
    try {
      await add("streaks", { current: 0, longest: 0, lastActiveDate: null });
    } catch (error) {
      if (!isDuplicateError(error)) errors.push(`streaks: ${formatError(error)}`);
    }
  }
  if (hasCompleteProfile(state.profile) && state.quests.length === 0) {
    for (const text of DEFAULT_QUESTS) {
      try {
        await add("quests", { text, active: true, isDefault: true });
      } catch (error) {
        if (!isDuplicateError(error)) errors.push(`quests: ${formatError(error)}`);
        break;
      }
    }
  }
  if (errors.length) {
    state.error = errors.join(" | ");
  }
}

async function loadState() {
  if (!currentUser) {
    state = { profile: null, stats: null, workouts: [], sets: [], meals: [], prs: [], quests: [], completions: [], streak: null, exercises: [], error: null };
    return;
  }
  const errors = [];
  const [profiles, stats, workouts, sets, meals, prs, quests, completions, streaks, exercises] = await Promise.all([
    safeAll("profile", errors),
    safeAll("stats", errors),
    safeAll("workouts", errors),
    safeAll("workout_sets", errors),
    safeAll("meals", errors),
    safeAll("prs", errors),
    safeAll("quests", errors),
    safeAll("quest_completions", errors),
    safeAll("streaks", errors),
    safeAll("exercises", errors)
  ]);
  state = {
    profile: profiles[0] || null,
    stats: stats[0] || (hasCompleteProfile(profiles[0]) ? defaultStats() : null),
    workouts, sets, meals, prs, quests, completions,
    streak: streaks[0] || { current: 0, longest: 0, lastActiveDate: null },
    exercises,
    error: errors.length ? errors.join(" | ") : null
  };
}

function tdee(profile) {
  const bmr = profile.sex === "female"
    ? 10 * profile.weightKg + 6.25 * profile.heightCm - 5 * profile.age - 161
    : 10 * profile.weightKg + 6.25 * profile.heightCm - 5 * profile.age + 5;
  const multipliers = { sedentary: 1.2, light: 1.375, moderate: 1.55, very: 1.725 };
  const base = bmr * multipliers[profile.activityLevel];
  const calories = profile.goal === "cut" ? base - 500 : profile.goal === "bulk" ? base + 400 : base;
  const protein = profile.weightKg * 2;
  const fat = calories * 0.25 / 9;
  const carbs = (calories - protein * 4 - fat * 9) / 4;
  return { calories: Math.round(calories), protein: Math.round(protein), fat: Math.round(fat), carbs: Math.round(carbs), bmr: Math.round(bmr) };
}

function xpToLevel(xp) { return Math.floor(xp / 100) + 1; }
function xpProgress(xp) { return xp % 100; }
function totalLevel() { return STAT_KEYS.reduce((sum, key) => sum + state.stats[key].level, 0); }
function rank() {
  const power = totalLevel();
  if (power >= 60) return "S";
  if (power >= 45) return "A";
  if (power >= 34) return "B";
  if (power >= 24) return "C";
  if (power >= 15) return "D";
  return "E";
}

function splitDays() {
  if (state.profile?.split === "upperlower") return ["Upper", "Lower"];
  if (state.profile?.split === "fullbody") return ["Full Body"];
  return ["Push", "Pull", "Legs"];
}

function todaySplit() {
  return todayPlan().split;
}

function dayMeals() { return state.meals.filter((meal) => meal.date === TODAY); }
function daySets() {
  const workoutIds = state.workouts.filter((workout) => workout.date === TODAY).map((workout) => workout.id);
  return state.sets.filter((set) => workoutIds.includes(set.workoutId));
}
function sumMeals() {
  return dayMeals().reduce((sum, meal) => ({
    calories: sum.calories + Number(meal.calories || 0),
    protein: sum.protein + Number(meal.protein || 0),
    carbs: sum.carbs + Number(meal.carbs || 0),
    fat: sum.fat + Number(meal.fat || 0)
  }), { calories: 0, protein: 0, carbs: 0, fat: 0 });
}

function progress(value, target) {
  return Math.min(100, Math.round((Number(value || 0) / Math.max(Number(target || 1), 1)) * 100));
}

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function showLevelModal(message) {
  $("#level-title").textContent = message;
  $("#level-modal").classList.remove("hidden");
}

function hasCompleteProfile(profile) {
  return Boolean(
    profile?.name &&
    Number(profile.weightKg) > 0 &&
    Number(profile.heightCm) > 0 &&
    Number(profile.age) > 0 &&
    profile.sex &&
    profile.activityLevel &&
    profile.goal &&
    profile.split
  );
}

function showRenderError(error) {
  $("#dashboard").innerHTML = `
    <div class="panel">
      <h3>System Sync Error</h3>
      <p class="muted">${formatError(error) || "Something went wrong while loading your hunter data."}</p>
      <button class="secondary" id="retry-load">Retry</button>
    </div>
  `;
  $("#retry-load")?.addEventListener("click", () => refresh("Retrying sync"));
}

function render() {
  $("#today-chip").textContent = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const isAuthed = Boolean(currentUser);
  const hasProfile = isAuthed && hasCompleteProfile(state.profile) && Boolean(state.stats);
  $("#auth-gate").classList.toggle("hidden", isAuthed);
  $("#onboarding").classList.toggle("hidden", hasProfile);
  if (isAuthed && !hasProfile) $("#onboarding").classList.remove("hidden");
  if (!isAuthed) $("#onboarding").classList.add("hidden");
  $$(".view").forEach((view) => view.classList.toggle("hidden", !hasProfile));
  $(".sidebar").classList.toggle("hidden", !isAuthed);
  $(".app-shell").classList.toggle("auth-mode", !isAuthed);
  $(".topbar").classList.toggle("hidden", !isAuthed);
  if (isAuthed && state.error) {
    $("#onboarding").classList.add("hidden");
    $$(".view").forEach((view) => view.classList.toggle("hidden", view.id !== "dashboard"));
    switchView("dashboard");
    showRenderError(state.error);
    return;
  }
  if (!hasProfile) return;
  try {
    renderDashboard();
    renderTrainingTodo();
    renderDiet();
    renderPRs();
    renderQuests();
    renderSettings();
  } catch (error) {
    console.error(error);
    showRenderError(error);
  }
}

function statRows() {
  return STAT_KEYS.map((key) => `
    <div class="stat-row">
      <strong>${key}</strong>
      <div class="bar" style="--value:${xpProgress(state.stats[key].xp)}%"><span></span></div>
      <span class="mono">Lv.${state.stats[key].level}</span>
    </div>
  `).join("");
}

function macroMetric(label, value, target) {
  return `
    <div class="panel metric">
      <strong>${Math.round(value)}<small> / ${Math.round(target)}</small></strong>
      <div class="bar" style="--value:${progress(value, target)}%"><span></span></div>
      <span>${label}</span>
    </div>
  `;
}

function renderDashboard() {
  const target = tdee(state.profile);
  const meals = sumMeals();
  const completed = state.completions.filter((q) => q.date === TODAY && q.done).length;
  const plan = todayPlan();
  $("#dashboard").innerHTML = `
    <div class="grid main-grid">
      <div class="grid">
        <div class="panel hunter-card">
          <div class="avatar">${state.profile.name.slice(0, 1).toUpperCase()}</div>
          <div>
            <p class="eyebrow">Hunter profile</p>
            <h3>${state.profile.name}</h3>
            <div class="button-row"><span class="rank">Rank ${rank()}</span><span class="chip">Power ${totalLevel()}</span><span class="chip">Streak ${state.streak.current || 0}d</span></div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-title"><h3>Stat Matrix</h3><p class="muted">XP fills every 100 points</p></div>
          <div class="stat-list">${statRows()}</div>
        </div>
        <div class="grid cols-3">
          ${macroMetric("Calories", meals.calories, target.calories)}
          ${macroMetric("Protein", meals.protein, target.protein)}
          ${macroMetric("Carbs", meals.carbs, target.carbs)}
        </div>
      </div>
      <div class="grid">
        <div class="panel">
          <div class="panel-title"><h3>Today's Quest</h3><span class="chip">${completed}/${state.quests.filter((q) => q.active).length}</span></div>
          ${state.quests.filter((q) => q.active).slice(0, 5).map((quest) => questLine(quest)).join("")}
        </div>
        <div class="panel">
          <div class="panel-title"><h3>Today's Workout</h3><span class="chip">${plan.split}</span></div>
          <p class="muted">${plan.tasks.join(" · ")}</p>
          <button class="primary" data-go="training">Open Training</button>
        </div>
        <div class="panel">
          <h3>Daily Readout</h3>
          <table class="table">
            <tr><th>BMR</th><td class="mono">${target.bmr}</td></tr>
            <tr><th>Target</th><td class="mono">${target.calories} kcal</td></tr>
            <tr><th>Sets logged</th><td class="mono">${daySets().length}</td></tr>
            <tr><th>Meals logged</th><td class="mono">${dayMeals().length}</td></tr>
          </table>
        </div>
      </div>
    </div>
  `;
}

function renderTraining() {
  const options = state.exercises.map((exercise) => `<option value="${exercise.id}">${exercise.name} · ${exercise.muscleGroup}</option>`).join("");
  const recent = state.workouts.slice(-6).reverse().map((workout) => {
    const sets = state.sets.filter((set) => set.workoutId === workout.id);
    return `<tr><td>${workout.date}</td><td>${workout.splitDay}</td><td>${sets.length} sets</td><td>${workout.notes || ""}</td></tr>`;
  }).join("");
  $("#training").innerHTML = `
    <div class="grid main-grid">
      <form class="panel form-grid" id="workout-form">
        <div class="panel-title span-2"><h3>Log Workout</h3><span class="chip">Suggested: ${todaySplit()}</span></div>
        <label>Split day<select name="splitDay">${splitDays().map((day) => `<option ${day === todaySplit() ? "selected" : ""}>${day}</option>`).join("")}</select></label>
        <label>Exercise<select name="exerciseId">${options}</select></label>
        <label>Sets<input name="setCount" type="number" min="1" max="12" value="3" /></label>
        <label>Reps<input name="reps" type="number" min="1" max="100" value="8" /></label>
        <label>Weight / intensity<input name="weight" type="number" min="0" step="0.5" value="20" /></label>
        <label>Date<input name="date" type="date" value="${TODAY}" /></label>
        <label class="span-2">Notes<textarea name="notes" placeholder="Top set, tempo, soreness, form cues"></textarea></label>
        <button class="primary span-2" type="submit">Add Workout Sets</button>
      </form>
      <div class="grid">
        <div class="panel">
          <div class="panel-title"><h3>Exercise Library</h3><span class="chip">${state.exercises.length} seeded</span></div>
          <input id="exercise-search" placeholder="Search movements or muscle groups" />
          <div id="exercise-list" class="feed" style="margin-top:12px">${exerciseList("")}</div>
        </div>
        <div class="panel">
          <h3>Recent Sessions</h3>
          <table class="table"><thead><tr><th>Date</th><th>Split</th><th>Volume</th><th>Notes</th></tr></thead><tbody>${recent || `<tr><td colspan="4">No workouts logged yet.</td></tr>`}</tbody></table>
        </div>
      </div>
    </div>
  `;
}

function exerciseList(filter) {
  return state.exercises.filter((exercise) => `${exercise.name} ${exercise.muscleGroup} ${exercise.stat}`.toLowerCase().includes(filter.toLowerCase()))
    .slice(0, 18)
    .map((exercise) => `<div class="feed-item"><strong>${exercise.name}</strong><br><span class="muted">${exercise.muscleGroup} · ${exercise.stat} XP</span></div>`).join("");
}

function renderTrainingTodo() {
  const plan = loadWeekPlan();
  const checks = loadChecklist();
  const todayName = new Date().toLocaleDateString(undefined, { weekday: "long" });
  const completedCount = plan.reduce((sum, day) => sum + day.tasks.filter((_, index) => checks[`${day.day}-${index}`]).length, 0);
  const totalCount = plan.reduce((sum, day) => sum + day.tasks.length, 0);
  const recent = state.workouts.slice(-6).reverse().map((workout) => {
    const sets = state.sets.filter((set) => set.workoutId === workout.id);
    return `<tr><td>${workout.date}</td><td>${workout.splitDay}</td><td>${sets.length} sets</td><td>${workout.notes || ""}</td></tr>`;
  }).join("");

  $("#training").innerHTML = `
    <div class="grid main-grid">
      <div class="panel">
        <div class="panel-title"><h3>Weekly Training Checklist</h3><span class="chip">${completedCount}/${totalCount} done</span></div>
        <div class="week-plan">
          ${plan.map((day) => `
            <section class="day-plan ${day.day === todayName ? "today" : ""}">
              <div class="day-head">
                <div>
                  <p class="eyebrow">${day.day}</p>
                  <h4>${day.split}</h4>
                </div>
                ${day.day === todayName ? `<span class="chip">Today</span>` : ""}
              </div>
              <div class="task-list">
                ${day.tasks.map((task, index) => `
                  <label class="task-check">
                    <input type="checkbox" data-task="${day.day}-${index}" ${checks[`${day.day}-${index}`] ? "checked" : ""} />
                    <span>${task}</span>
                  </label>
                `).join("")}
              </div>
            </section>
          `).join("")}
        </div>
        <div class="button-row training-actions">
          <button class="primary" id="log-checked-workout">Log Today's Checked Workout</button>
          <button class="secondary" id="clear-week-checks">Clear Ticks</button>
        </div>
      </div>
      <div class="grid">
        <div class="panel">
          <div class="panel-title"><h3>Edit Split</h3><span class="chip">Custom week</span></div>
          <form id="week-plan-form" class="split-editor">
            ${plan.map((day, index) => `
              <div class="split-row">
                <label>${day.day}<input name="split-${index}" value="${day.split}" /></label>
                <label>Workout list<textarea name="tasks-${index}" placeholder="One exercise per line">${day.tasks.join("\n")}</textarea></label>
              </div>
            `).join("")}
            <div class="button-row">
              <button class="primary" type="submit">Save Split</button>
              <button class="secondary" type="button" id="reset-week-plan">Reset</button>
            </div>
          </form>
        </div>
        <div class="panel">
          <h3>Recent Sessions</h3>
          <table class="table"><thead><tr><th>Date</th><th>Split</th><th>Volume</th><th>Notes</th></tr></thead><tbody>${recent || `<tr><td colspan="4">No workouts logged yet.</td></tr>`}</tbody></table>
        </div>
      </div>
    </div>
  `;
}

function renderDiet() {
  const target = tdee(state.profile);
  const meals = sumMeals();
  const rows = dayMeals().map((meal) => `<tr><td>${meal.name}</td><td>${meal.calories}</td><td>${meal.protein}g</td><td>${meal.carbs}g</td><td>${meal.fat}g</td></tr>`).join("");
  $("#diet").innerHTML = `
    <div class="grid main-grid">
      <div class="grid">
        <div class="grid cols-2">
          ${macroMetric("Calories", meals.calories, target.calories)}
          ${macroMetric("Protein", meals.protein, target.protein)}
          ${macroMetric("Carbs", meals.carbs, target.carbs)}
          ${macroMetric("Fat", meals.fat, target.fat)}
        </div>
        <form class="panel form-grid" id="meal-form">
          <h3 class="span-2">Log Meal</h3>
          <label class="span-2">Food name<input name="name" required placeholder="Chicken rice bowl" /></label>
          <label>Calories<input name="calories" required type="number" min="0" value="500" /></label>
          <label>Protein (g)<input name="protein" required type="number" min="0" value="35" /></label>
          <label>Carbs (g)<input name="carbs" required type="number" min="0" value="55" /></label>
          <label>Fat (g)<input name="fat" required type="number" min="0" value="15" /></label>
          <button class="primary span-2" type="submit">Add Meal</button>
        </form>
      </div>
      <div class="grid">
        <div class="panel">
          <h3>Diet Plan</h3>
          <p class="muted">General guidance only, not medical advice.</p>
          <table class="table">
            <tr><th>Goal</th><td>${state.profile.goal}</td></tr>
            <tr><th>Meals</th><td>4 meals/day</td></tr>
            <tr><th>Per meal</th><td>${Math.round(target.calories / 4)} kcal · ${Math.round(target.protein / 4)}g protein · ${Math.round(target.carbs / 4)}g carbs · ${Math.round(target.fat / 4)}g fat</td></tr>
          </table>
        </div>
        <div class="panel">
          <h3>Today's Meals</h3>
          <table class="table"><thead><tr><th>Name</th><th>Kcal</th><th>Pro</th><th>Carb</th><th>Fat</th></tr></thead><tbody>${rows || `<tr><td colspan="5">No meals logged today.</td></tr>`}</tbody></table>
        </div>
      </div>
    </div>
  `;
}

function renderPRs() {
  const rows = state.prs.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12).map((pr) => {
    const exercise = state.exercises.find((x) => x.id === pr.exerciseId);
    return `<tr><td>${exercise?.name || "Custom"}</td><td>${pr.weight}</td><td>${pr.date}</td></tr>`;
  }).join("");
  const selectedId = Number(state.prs[0]?.exerciseId || state.exercises[0]?.id || 1);
  const chart = prChart(selectedId);
  $("#prs").innerHTML = `
    <div class="grid main-grid">
      <form class="panel form-grid" id="pr-form">
        <h3 class="span-2">Log Personal Record</h3>
        <label class="span-2">Lift<select name="exerciseId">${state.exercises.map((exercise) => `<option value="${exercise.id}">${exercise.name}</option>`).join("")}</select></label>
        <label>Weight<input name="weight" type="number" min="0" step="0.5" value="100" /></label>
        <label>Date<input name="date" type="date" value="${TODAY}" /></label>
        <button class="primary span-2" type="submit">Record PR</button>
      </form>
      <div class="grid">
        <div class="panel">
          <div class="panel-title"><h3>PR Progress</h3><select id="chart-exercise">${state.exercises.map((exercise) => `<option value="${exercise.id}" ${exercise.id === selectedId ? "selected" : ""}>${exercise.name}</option>`).join("")}</select></div>
          <div id="chart-wrap">${chart}</div>
        </div>
        <div class="panel">
          <h3>History Feed</h3>
          <table class="table"><thead><tr><th>Lift</th><th>Weight</th><th>Date</th></tr></thead><tbody>${rows || `<tr><td colspan="3">No PRs yet.</td></tr>`}</tbody></table>
        </div>
      </div>
    </div>
  `;
}

function prChart(exerciseId) {
  const prs = state.prs.filter((pr) => pr.exerciseId === exerciseId).sort((a, b) => a.date.localeCompare(b.date));
  if (!prs.length) return `<p class="muted">Pick a lift with history to see progress.</p>`;
  const max = Math.max(...prs.map((pr) => pr.weight));
  return `<div class="progress-chart">${prs.map((pr) => `<div class="chart-bar" style="height:${Math.max(8, (pr.weight / max) * 100)}%"><span>${pr.weight}</span></div>`).join("")}</div>`;
}

function questLine(quest) {
  const completion = state.completions.find((row) => row.questId === quest.id && row.date === TODAY);
  const done = completion?.done;
  return `<div class="quest ${done ? "done" : ""}"><span>${quest.text}</span><button class="secondary check" data-quest="${quest.id}">${done ? "✓" : "+"}</button></div>`;
}

function renderQuests() {
  $("#quests").innerHTML = `
    <div class="grid main-grid">
      <div class="panel">
        <div class="panel-title"><h3>Daily Quests</h3><span class="chip">Streak ${state.streak.current || 0}d</span></div>
        ${state.quests.filter((q) => q.active).map((quest) => questLine(quest)).join("")}
      </div>
      <div class="grid">
        <form class="panel form-grid" id="quest-form">
          <h3 class="span-2">Add Quest</h3>
          <label class="span-2">Quest text<input name="text" required placeholder="Mobility for 10 minutes" /></label>
          <button class="primary span-2" type="submit">Add Quest</button>
        </form>
        <div class="panel">
          <h3>Weekly Objectives</h3>
          <div class="feed">
            <div class="feed-item">Log 4 workouts this week</div>
            <div class="feed-item">Hit protein target 5 days</div>
            <div class="feed-item">Complete 20 daily quests</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderSettings() {
  $("#settings").innerHTML = `
    <div class="grid main-grid">
      <form class="panel form-grid" id="settings-form">
        <h3 class="span-2">Profile Settings</h3>
        <label>Hunter name<input name="name" value="${state.profile.name}" /></label>
        <label>Weight (kg)<input name="weightKg" type="number" step="0.1" value="${state.profile.weightKg}" /></label>
        <label>Height (cm)<input name="heightCm" type="number" value="${state.profile.heightCm}" /></label>
        <label>Age<input name="age" type="number" value="${state.profile.age}" /></label>
        <label>Sex<select name="sex"><option value="male" ${state.profile.sex === "male" ? "selected" : ""}>Male</option><option value="female" ${state.profile.sex === "female" ? "selected" : ""}>Female</option></select></label>
        <label>Activity<select name="activityLevel"><option value="sedentary" ${state.profile.activityLevel === "sedentary" ? "selected" : ""}>Sedentary</option><option value="light" ${state.profile.activityLevel === "light" ? "selected" : ""}>Light</option><option value="moderate" ${state.profile.activityLevel === "moderate" ? "selected" : ""}>Moderate</option><option value="very" ${state.profile.activityLevel === "very" ? "selected" : ""}>Very active</option></select></label>
        <label>Goal<select name="goal"><option value="cut" ${state.profile.goal === "cut" ? "selected" : ""}>Cut</option><option value="maintain" ${state.profile.goal === "maintain" ? "selected" : ""}>Maintain</option><option value="bulk" ${state.profile.goal === "bulk" ? "selected" : ""}>Bulk</option></select></label>
        <label>Split<select name="split"><option value="ppl" ${state.profile.split === "ppl" ? "selected" : ""}>Push / Pull / Legs</option><option value="upperlower" ${state.profile.split === "upperlower" ? "selected" : ""}>Upper / Lower</option><option value="fullbody" ${state.profile.split === "fullbody" ? "selected" : ""}>Full body</option></select></label>
        <button class="primary span-2" type="submit">Save Profile</button>
      </form>
      <div class="grid">
        <div class="panel">
          <h3>Data Portability</h3>
          <p class="muted">Your hunter data syncs through Supabase. Export JSON when you want a portable backup.</p>
          <div class="button-row">
            <button class="secondary" id="export-data">Export JSON</button>
            <label class="secondary" style="display:inline-flex;align-items:center;min-height:42px">Import JSON<input id="import-data" type="file" accept="application/json" hidden /></label>
            <button class="danger" id="signout-btn">Sign Out</button>
          </div>
        </div>
        <div class="panel">
          <h3>Current Targets</h3>
          <table class="table">
            ${Object.entries(tdee(state.profile)).map(([key, value]) => `<tr><th>${key}</th><td class="mono">${value}</td></tr>`).join("")}
          </table>
        </div>
      </div>
    </div>
  `;
}

async function awardXp(stat, amount) {
  const before = state.stats[stat].level;
  state.stats[stat].xp += amount;
  state.stats[stat].level = xpToLevel(state.stats[stat].xp);
  await put("stats", state.stats);
  if (state.stats[stat].level > before) showLevelModal(`${stat} reached level ${state.stats[stat].level}`);
}

async function updateStreak() {
  if (state.streak.lastActiveDate === TODAY) return;
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const current = state.streak.lastActiveDate === yesterday ? (state.streak.current || 0) + 1 : 1;
  state.streak = { ...state.streak, current, longest: Math.max(current, state.streak.longest || 0), lastActiveDate: TODAY };
  await put("streaks", state.streak);
}

async function autoPr(exerciseId, weight, date) {
  const max = Math.max(0, ...state.prs.filter((pr) => pr.exerciseId === exerciseId).map((pr) => Number(pr.weight)));
  if (Number(weight) > max) {
    await add("prs", { exerciseId: Number(exerciseId), weight: Number(weight), date, source: "workout" });
    toast("New PR auto-detected");
  }
}

async function refresh(message) {
  await loadState();
  render();
  bindDynamicEvents();
  if (message) toast(message);
}

function bindDynamicEvents() {
  $$("[data-go]").forEach((button) => button.onclick = () => switchView(button.dataset.go));
  $$("#exercise-search").forEach((input) => input.oninput = () => $("#exercise-list").innerHTML = exerciseList(input.value));
  $$("#chart-exercise").forEach((select) => select.onchange = () => $("#chart-wrap").innerHTML = prChart(Number(select.value)));
  $$(".check[data-quest]").forEach((button) => button.onclick = async () => {
    const questId = Number(button.dataset.quest);
    const existing = state.completions.find((row) => row.questId === questId && row.date === TODAY);
    if (existing) await put("quest_completions", { ...existing, done: !existing.done });
    else await add("quest_completions", { questId, date: TODAY, done: true });
    await updateStreak();
    await refresh("Quest status updated");
  });
  $("#workout-form")?.addEventListener("submit", handleWorkout);
  $("#meal-form")?.addEventListener("submit", handleMeal);
  $("#pr-form")?.addEventListener("submit", handlePr);
  $("#quest-form")?.addEventListener("submit", handleQuest);
  $("#settings-form")?.addEventListener("submit", handleSettings);
  $("#export-data")?.addEventListener("click", exportData);
  $("#import-data")?.addEventListener("change", importData);
  $$(".task-check input[data-task]").forEach((input) => input.onchange = handleTaskCheck);
  $("#week-plan-form")?.addEventListener("submit", handleWeekPlan);
  $("#reset-week-plan")?.addEventListener("click", () => {
    saveWeekPlan(DEFAULT_WEEK_PLAN);
    saveChecklist({});
    renderTrainingTodo();
    bindDynamicEvents();
    toast("Split reset");
  });
  $("#clear-week-checks")?.addEventListener("click", () => {
    saveChecklist({});
    renderTrainingTodo();
    bindDynamicEvents();
    toast("Ticks cleared");
  });
  $("#log-checked-workout")?.addEventListener("click", logCheckedWorkout);
  $("#signout-btn")?.addEventListener("click", async () => {
    await signOut();
    toast("Signed out");
  });
}

function handleTaskCheck(event) {
  const checks = loadChecklist();
  checks[event.target.dataset.task] = event.target.checked;
  saveChecklist(checks);
  renderTrainingTodo();
  bindDynamicEvents();
}

function handleWeekPlan(event) {
  event.preventDefault();
  const data = new FormData(event.target);
  const plan = WEEK_DAYS.map((day, index) => ({
    day,
    split: String(data.get(`split-${index}`) || day).trim(),
    tasks: String(data.get(`tasks-${index}`) || "")
      .split(/\r?\n/)
      .map((task) => task.trim())
      .filter(Boolean)
  }));
  saveWeekPlan(plan);
  saveChecklist({});
  renderTrainingTodo();
  bindDynamicEvents();
  toast("Split saved");
}

async function logCheckedWorkout() {
  const plan = todayPlan();
  const checks = loadChecklist();
  const doneTasks = plan.tasks.filter((_, index) => checks[`${plan.day}-${index}`]);
  if (!doneTasks.length) {
    toast("Tick today's exercises first");
    return;
  }
  await add("workouts", { date: TODAY, splitDay: plan.split, notes: `Completed: ${doneTasks.join(", ")}` });
  await awardXp("VIT", Math.max(10, doneTasks.length * 6));
  await updateStreak();
  await refresh("Workout logged");
}

async function handleWorkout(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  const exercise = state.exercises.find((x) => x.id === Number(data.exerciseId));
  if (!exercise) {
    toast("Exercise library is still loading");
    return;
  }
  const workout = await add("workouts", { date: data.date, splitDay: data.splitDay, notes: data.notes || "" });
  for (let i = 1; i <= Number(data.setCount); i++) {
    await add("workout_sets", { workoutId: workout.id, exerciseId: Number(data.exerciseId), weight: Number(data.weight), reps: Number(data.reps), setNumber: i });
  }
  await awardXp(exercise.stat, Number(data.setCount) * Math.max(5, Math.round(Number(data.reps) / 2)));
  await autoPr(Number(data.exerciseId), Number(data.weight), data.date);
  await updateStreak();
  await refresh("Workout logged");
}

async function handleMeal(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  await add("meals", { ...data, date: TODAY, calories: Number(data.calories), protein: Number(data.protein), carbs: Number(data.carbs), fat: Number(data.fat) });
  await awardXp("VIT", 8);
  await updateStreak();
  await refresh("Meal logged");
}

async function handlePr(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  await add("prs", { exerciseId: Number(data.exerciseId), weight: Number(data.weight), date: data.date, source: "manual" });
  await awardXp("STR", 12);
  await refresh("PR recorded");
}

async function handleQuest(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  await add("quests", { text: data.text, active: true, isDefault: false });
  await refresh("Quest added");
}

async function handleSettings(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  state.profile = { ...state.profile, ...castProfile(data), updatedAt: new Date().toISOString() };
  await put("profile", state.profile);
  await refresh("Profile updated");
}

function castProfile(data) {
  return {
    name: data.name.trim(),
    weightKg: Number(data.weightKg),
    heightCm: Number(data.heightCm),
    age: Number(data.age),
    sex: data.sex,
    activityLevel: data.activityLevel,
    goal: data.goal,
    split: data.split
  };
}

async function exportData() {
  const payload = {};
  for (const store of ["profile", "stats", "workouts", "workout_sets", "meals", "prs", "quests", "quest_completions", "streaks"]) payload[store] = await all(store);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `the-system-backup-${TODAY}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function importData(event) {
  const file = event.target.files[0];
  if (!file) return;
  const payload = JSON.parse(await file.text());
  for (const [store, rows] of Object.entries(payload)) {
    if (!userScopedStores.has(store)) continue;
    await clearStore(store);
    for (const row of rows) {
      const cleanRow = store === profileStore ? { ...row, id: currentUser.id } : { ...row, user_id: currentUser.id };
      await add(store, cleanRow);
    }
  }
  await refresh("Backup imported");
}

function clearStore(store) {
  const query = store === profileStore
    ? supabase.from(tableFor(store)).delete().eq("id", requireUser())
    : supabase.from(tableFor(store)).delete().eq("user_id", requireUser());
  return query.then(({ error }) => {
    if (error) throw error;
  });
}

function switchView(viewName) {
  $$(".view").forEach((view) => view.classList.toggle("active", view.id === viewName));
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === viewName));
  $("#view-title").textContent = viewName === "prs" ? "Personal Records" : viewName[0].toUpperCase() + viewName.slice(1);
}

function bindStaticEvents() {
  $$(".nav-item").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));
  $("#close-modal").addEventListener("click", () => $("#level-modal").classList.add("hidden"));
  $("#signup-btn").addEventListener("click", () => {
    authMode = "signup";
    $("#auth-form").requestSubmit();
  });
  $("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const errorEl = $("#auth-error");
    errorEl.style.display = "none";
    try {
      if (authMode === "signup") {
        const data = await signUp(form.email.value.trim(), form.password.value);
        if (!data.session) {
          errorEl.textContent = "Account created. Confirm your email, or turn off email confirmation in Supabase for instant testing.";
          errorEl.style.color = "#8fa4cc";
          errorEl.style.display = "block";
        }
      } else {
        await signIn(form.email.value.trim(), form.password.value);
      }
    } catch (error) {
      errorEl.style.color = "#ff6370";
      errorEl.textContent = error.message || "Something went wrong. Try again.";
      errorEl.style.display = "block";
    } finally {
      authMode = "signin";
    }
  });
  $("#profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button[type='submit']");
    button.disabled = true;
    button.textContent = "Initializing...";
    const profile = {
      ...(state.profile || {}),
      ...castProfile(Object.fromEntries(new FormData(event.target))),
      createdAt: state.profile?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    try {
      await add("profile", profile);
      try {
        await add("stats", defaultStats());
      } catch (error) {
        if (!isDuplicateError(error)) throw error;
      }
      try {
        await add("streaks", { current: 0, longest: 0, lastActiveDate: null });
      } catch (error) {
        if (!isDuplicateError(error)) throw error;
      }
      for (const text of DEFAULT_QUESTS) {
        try {
          await add("quests", { text, active: true, isDefault: true });
        } catch (error) {
          if (!isDuplicateError(error)) throw error;
          break;
        }
      }
      await refresh("Hunter initialized");
    } catch (error) {
      state.error = `Initialize Hunter failed: ${formatError(error)}`;
      render();
      toast(formatError(error));
    } finally {
      button.disabled = false;
      button.textContent = "Initialize Hunter";
    }
  });
}

async function setUser(user) {
  currentUser = user;
  if (currentUser) {
    await loadState();
    if (!state.error) {
      await ensureUserDefaults();
      if (!state.error) await loadState();
    }
  } else {
    await loadState();
  }
  render();
  bindDynamicEvents();
}

(async function init() {
  bindStaticEvents();
  try {
    await setUser(await getCurrentUser());
  } catch (error) {
    currentUser = await getCurrentUser();
    state.error = formatError(error);
    render();
  }
  onAuthChange((user) => {
    setUser(user).catch((error) => {
      console.error(formatError(error), error);
      currentUser = user;
      state.error = formatError(error);
      render();
      toast(formatError(error));
    });
  });
})();
