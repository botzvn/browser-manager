/**
 * Adds per-profile timer throttling mode.
 *
 * `timer_throttling_mode` controls how the browser throttles JS timers
 * (setInterval, setTimeout, SharedWorker) via --botzvn-timer-throttling flag.
 *   - `off`       — no throttling (default)
 *   - `balanced`  — cross-origin iframes throttled to 1s, workers to 500ms
 *   - `maximum`   — cross-origin iframes throttled to 60s, workers to 1s
 *
 * @param { import("knex").Knex } knex
 */
export async function up(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "timer_throttling_mode");
  if (!hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.text("timer_throttling_mode").notNullable().defaultTo("off");
    });
  }
}


/**
 * @param { import("knex").Knex } knex
 */
export async function down(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "timer_throttling_mode");
  if (hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.dropColumn("timer_throttling_mode");
    });
  }
}
