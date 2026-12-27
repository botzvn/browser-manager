/** Add stopped state and name column to runtime_contexts for persistent session lifecycle. */
export async function up(knex) {
  if (!(await knex.schema.hasColumn("runtime_contexts", "stopped_at"))) {
    await knex.schema.alterTable("runtime_contexts", (table) => {
      table.text("stopped_at").nullable();
    });
  }
  if (!(await knex.schema.hasColumn("runtime_contexts", "name"))) {
    await knex.schema.alterTable("runtime_contexts", (table) => {
      table.text("name").nullable();
    });
  }
}


export async function down(knex) {
  if (await knex.schema.hasColumn("runtime_contexts", "name")) {
    await knex.schema.alterTable("runtime_contexts", (table) => table.dropColumn("name"));
  }
  if (await knex.schema.hasColumn("runtime_contexts", "stopped_at")) {
    await knex.schema.alterTable("runtime_contexts", (table) => table.dropColumn("stopped_at"));
  }
}
