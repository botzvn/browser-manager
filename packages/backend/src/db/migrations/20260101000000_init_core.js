/**
 * Core schema: single source of truth for shared tables.
 * Extended editions or plugins may add their own tables on top.
 *
 * Includes all common columns (e.g., team_id, cloud_synced, is_deleted)
 * to ensure database compatibility across different deployments.
 *
 * @param { import("knex").Knex } knex
 */
export async function up(knex) {
  /* Use Postgres CURRENT_TIMESTAMP or SQLite strftime */
  const isPostgres = knex.client.config.client === "pg" || knex.client.config.client === "postgresql";
  const defaultNow = isPostgres ? knex.fn.now() : knex.raw("(strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))");

  await knex.schema
    .createTableIfNotExists("profiles", (t) => {
      t.uuid("id").primary();
      t.text("name").notNullable();
      t.text("os").notNullable().defaultTo("linux");
      t.text("browser_type").notNullable().defaultTo("botzvn");
      t.text("proxy_type");
      t.text("proxy_host");
      t.integer("proxy_port");
      t.text("proxy_username");
      t.text("proxy_password");
      t.text("proxy_reset_url");
      t.text("platform_url");
      t.text("platform_tabs");
      t.text("platform_username");
      t.text("platform_password");
      t.text("platform_2fa");
      t.text("fingerprint").notNullable().defaultTo("{}");
      t.text("cookies").notNullable().defaultTo("[]");
      t.text("startup_args").notNullable().defaultTo("[]");
      t.text("notes").defaultTo("");
      t.text("tags").defaultTo("");
      t.text("status").notNullable().defaultTo("stopped");
      t.text("user_agent");
      t.integer("is_deleted").defaultTo(0);
      t.text("group_id");
      t.text("user_data_dir");
      t.text("botzvn_config_path");
      t.text("botzvn_token");
      t.text("resource_saving_mode").notNullable().defaultTo("off");
      t.text("rendering_mode").notNullable().defaultTo("inherit");
      t.text("rendering_strategy").notNullable().defaultTo("adaptive");
      t.text("memory_mode").notNullable().defaultTo("off");
      t.text("runtime_scale_mode").notNullable().defaultTo("off");
      t.float("runtime_scale").notNullable().defaultTo(0.5);
      t.text("profile_scope").notNullable().defaultTo("guest");
      t.text("owner_user_id").nullable().defaultTo(null);
      t.integer("cloud_synced").defaultTo(0);
      t.text("created_at").notNullable().defaultTo(defaultNow);
      t.text("updated_at").notNullable().defaultTo(defaultNow);

      t.index("name", "idx_profiles_name");
      t.index("status", "idx_profiles_status");
      t.index("is_deleted", "idx_profiles_deleted");
      t.index("group_id", "idx_profiles_group");
      t.index(["profile_scope", "owner_user_id", "is_deleted"], "idx_profiles_scope_owner");
      t.check("(profile_scope = 'guest' AND owner_user_id IS NULL) OR (profile_scope = 'workspace' AND owner_user_id IS NOT NULL)");
    })
    .createTableIfNotExists("groups", (t) => {
      t.uuid("id").primary();
      t.text("name").notNullable();
      t.text("description");
      t.text("color").defaultTo("#64748b");
      t.integer("is_deleted").defaultTo(0);
      t.integer("cloud_synced").defaultTo(0);
      t.text("created_at").notNullable().defaultTo(defaultNow);
      t.text("updated_at").notNullable().defaultTo(defaultNow);
    })
    .createTableIfNotExists("profile_extensions", (t) => {
      t.text("profile_id").notNullable();
      t.text("extension_id").notNullable();
      t.text("created_at").notNullable().defaultTo(defaultNow);
      t.primary(["profile_id", "extension_id"]);
    })
    .createTableIfNotExists("proxies", (t) => {
      t.uuid("id").primary();
      t.text("name");
      t.text("type").notNullable().defaultTo("http");
      t.text("host").notNullable();
      t.integer("port").notNullable();
      t.text("username");
      t.text("password");
      t.text("status").notNullable().defaultTo("ACTIVE");
      t.text("country_code");
      t.integer("latency");
      t.integer("is_deleted").defaultTo(0);
      t.integer("cloud_synced").defaultTo(0);
      t.text("created_at").notNullable().defaultTo(defaultNow);
      t.text("updated_at").notNullable().defaultTo(defaultNow);
    })
    .createTableIfNotExists("settings", (t) => {
      t.text("key").primary();
      t.text("value").notNullable();
      t.text("created_at").notNullable().defaultTo(defaultNow);
      t.text("updated_at").notNullable().defaultTo(defaultNow);
    });
}


/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export async function down(knex) {
  await knex.schema.dropTableIfExists("settings");
  await knex.schema.dropTableIfExists("proxies");
  await knex.schema.dropTableIfExists("profile_extensions");
  await knex.schema.dropTableIfExists("groups");
  await knex.schema.dropTableIfExists("profiles");
}
