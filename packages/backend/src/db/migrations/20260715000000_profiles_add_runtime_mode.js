/**
 * Add runtime_mode column to profiles table.
 *
 * Values:
 *   native_context    — (default) share a RuntimeHost, get a native BrowserContext.
 *   dedicated_process — legacy per-process path; one Chromium process per profile.
 *
 * Existing rows without the column backfill to 'native_context' once the feature
 * reaches production-ready.  For now, a NULL row is treated as 'native_context'
 * in the repository layer (see profiles.repository.js mapRow).
 *
 * @param { import("knex").Knex } knex
 */
export async function up(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "runtime_mode");
  if (!hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.text("runtime_mode").notNullable().defaultTo("native_context");
    });
  }
}


export async function down(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "runtime_mode");
  if (hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.dropColumn("runtime_mode");
    });
  }
}
