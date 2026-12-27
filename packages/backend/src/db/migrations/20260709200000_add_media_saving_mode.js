/**
 * Adds per-profile media saving mode.
 *
 * `media_saving_mode` controls how the browser handles media autoplay and
 * video CDN requests:
 *   - `off`          — no intervention (default)
 *   - `autoplay`     — blocks autoplay via --autoplay-policy=user-gesture-required
 *   - `block-media`  — blocks video CDN URLs via CDP Network.setBlockedURLs
 *
 * @param { import("knex").Knex } knex
 */
export async function up(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "media_saving_mode");
  if (!hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.text("media_saving_mode").notNullable().defaultTo("off");
    });
  }
}


/**
 * @param { import("knex").Knex } knex
 */
export async function down(knex) {
  const hasCol = await knex.schema.hasColumn("profiles", "media_saving_mode");
  if (hasCol) {
    await knex.schema.alterTable("profiles", (t) => {
      t.dropColumn("media_saving_mode");
    });
  }
}
