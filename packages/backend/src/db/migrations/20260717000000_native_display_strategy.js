/** Add per-profile Native Display Strategy and persist the effective host backend. */
export async function up(knex) {
  if (!(await knex.schema.hasColumn("profiles", "native_display_strategy"))) {
    await knex.schema.alterTable("profiles", (table) => {
      table.text("native_display_strategy").notNullable().defaultTo("isolated_slots");
    });
  }
  if (!(await knex.schema.hasColumn("runtime_hosts", "display_strategy"))) {
    await knex.schema.alterTable("runtime_hosts", (table) => {
      table.text("display_strategy").notNullable().defaultTo("isolated_slots");
    });
  }
}


export async function down(knex) {
  if (await knex.schema.hasColumn("runtime_hosts", "display_strategy")) {
    await knex.schema.alterTable("runtime_hosts", (table) => table.dropColumn("display_strategy"));
  }
  if (await knex.schema.hasColumn("profiles", "native_display_strategy")) {
    await knex.schema.alterTable("profiles", (table) => table.dropColumn("native_display_strategy"));
  }
}
