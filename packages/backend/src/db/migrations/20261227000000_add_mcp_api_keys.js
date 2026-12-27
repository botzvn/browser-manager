/** Create the local mcp_api_keys table idempotently for scoped, expiring harness API keys. */
export async function up(knex) {
  if (await knex.schema.hasTable("mcp_api_keys")) {
    return;
  }

  await knex.schema.createTable("mcp_api_keys", (table) => {
    table.text("id").primary();
    table.text("owner_user_id").notNullable();
    table.text("name").notNullable();
    table.text("key_prefix").notNullable().unique();
    table.text("key_hash").notNullable();
    table.text("allowed_permissions").notNullable().defaultTo("[]");
    table.integer("version").notNullable().defaultTo(1);
    table.text("expires_at");
    table.text("revoked_at");
    table.text("last_used_at");
    table.text("created_ip");
    table.text("created_at").notNullable().defaultTo(knex.fn.now());
    table.text("updated_at").notNullable().defaultTo(knex.fn.now());
    table.index(["owner_user_id"]);
  });
}


export async function down(knex) {
  await knex.schema.dropTableIfExists("mcp_api_keys");
}
