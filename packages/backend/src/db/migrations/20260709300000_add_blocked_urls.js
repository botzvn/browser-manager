/**
 * Adds per-profile customizable blocked URL patterns.
 *
 * `blocked_urls` stores JSON array of string patterns used to block matching
 * requests at the network level when `media_saving_mode` is set to `block-media`.
 * If empty/null, the system falls back to default recommended patterns.
 *
 * @param { import("knex").Knex } knex
 */
export async function up(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "blocked_urls");
  if (!hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.text("blocked_urls").nullable().defaultTo(null);
    });
  }
}


/**
 * @param { import("knex").Knex } knex
 */
export async function down(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "blocked_urls");
  if (hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.dropColumn("blocked_urls");
    });
  }
}
