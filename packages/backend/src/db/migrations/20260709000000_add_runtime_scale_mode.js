/**
 * Adds per-profile runtime display scaling.
 *
 * `runtime_scale_mode` controls whether Xvfb/Chrome render at a smaller
 * physical size while the fingerprint config keeps the logical screen size.
 *
 * @param { import("knex").Knex } knex
 */
export async function up(knex) {
  const hasMode = await knex.schema.hasColumn("profiles", "runtime_scale_mode");
  const hasScale = await knex.schema.hasColumn("profiles", "runtime_scale");

  if (!hasMode) {
    await knex.schema.alterTable("profiles", (t) => {
      t.text("runtime_scale_mode").notNullable().defaultTo("off");
    });
  }

  if (!hasScale) {
    await knex.schema.alterTable("profiles", (t) => {
      t.float("runtime_scale").notNullable().defaultTo(0.5);
    });
  }
}


/**
 * @param { import("knex").Knex } knex
 */
export async function down(knex) {
  const hasMode = await knex.schema.hasColumn("profiles", "runtime_scale_mode");
  const hasScale = await knex.schema.hasColumn("profiles", "runtime_scale");

  if (hasScale) {
    await knex.schema.alterTable("profiles", (t) => {
      t.dropColumn("runtime_scale");
    });
  }

  if (hasMode) {
    await knex.schema.alterTable("profiles", (t) => {
      t.dropColumn("runtime_scale_mode");
    });
  }
}
