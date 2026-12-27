/** Persist whether a native runtime host was launched by a user or automation. */
export async function up(knex) {
  if (!(await knex.schema.hasColumn("runtime_hosts", "launch_origin"))) {
    await knex.schema.alterTable("runtime_hosts", (table) => {
      table.text("launch_origin").nullable();
    });
  }
}


export async function down(knex) {
  if (await knex.schema.hasColumn("runtime_hosts", "launch_origin")) {
    await knex.schema.alterTable("runtime_hosts", (table) => table.dropColumn("launch_origin"));
  }
}
