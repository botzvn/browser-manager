/** Add nullable per-profile concurrency policy overrides. */
export async function up(knex) {
  if (!(await knex.schema.hasColumn("profiles", "concurrency_config"))) {
    await knex.schema.alterTable("profiles", (table) => {
      table.text("concurrency_config").nullable();
    });
  }
}


export async function down(knex) {
  if (await knex.schema.hasColumn("profiles", "concurrency_config")) {
    await knex.schema.alterTable("profiles", (table) => table.dropColumn("concurrency_config"));
  }
}
