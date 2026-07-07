import crypto from "node:crypto";

export class ProxiesRepository {
  constructor(databaseManager) {
    this._databaseManager = databaseManager;
  }

  get db() {
    return this._databaseManager.db;
  }

  async list(options = {}) {
    const query = this.db("proxies").where({ is_deleted: 0 }).orderBy("created_at", "desc");
    const rows = await query;
    return rows.map((row) => this.mapRow(row));
  }

  async get(id) {
    const query = this.db("proxies").where({ id, is_deleted: 0 });
    const row = await query.first();
    return row ? this.mapRow(row) : null;
  }

  async getByIds(ids) {
    if (!ids || ids.length === 0) return [];
    const query = this.db("proxies").whereIn("id", ids).where({ is_deleted: 0 });
    const rows = await query;
    return rows.map((row) => this.mapRow(row));
  }

  async createMany(proxies) {
    const now = new Date().toISOString();
    const inserted = [];

    for (const p of proxies) {
      const id = p.id || crypto.randomUUID();
      const row = {
        id,
        name: p.name || `${p.host}:${p.port}`,
        type: p.type || "http",
        host: p.host,
        port: Number(p.port),
        username: p.username || null,
        password: p.password || null,
        status: p.status || "ACTIVE",
        country_code: p.countryCode || null,
        latency: p.latency !== undefined ? p.latency : null,
        is_deleted: 0,
        cloud_synced: 0,
        created_at: now,
        updated_at: now,
      };
      await this.db("proxies").insert(row);
      inserted.push(
        this.mapRow({
          ...p,
          id,
          name: row.name,
          type: row.type,
          port: row.port,
          status: row.status,
          countryCode: p.countryCode || null,
          createdAt: now,
        }),
      );
    }

    return inserted;
  }

  async update(id, patch) {
    const update = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.type !== undefined) update.type = patch.type;
    if (patch.host !== undefined) update.host = patch.host;
    if (patch.port !== undefined) update.port = Number(patch.port);
    if (patch.username !== undefined) update.username = patch.username || null;
    if (patch.password !== undefined) update.password = patch.password || null;
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.countryCode !== undefined) update.country_code = patch.countryCode || null;
    if (patch.latency !== undefined) update.latency = patch.latency !== null ? Number(patch.latency) : null;

    const query = this.db("proxies").where({ id, is_deleted: 0 });
    const changes = await query.update(update);
    return changes > 0;
  }

  async delete(id) {
    const query = this.db("proxies").where({ id, is_deleted: 0 });
    const changes = await query.update({ is_deleted: 1, updated_at: new Date().toISOString() });
    return changes > 0;
  }

  mapRow(row) {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      host: row.host,
      port: Number(row.port),
      username: row.username || undefined,
      password: row.password || undefined,
      status: row.status,
      countryCode: row.countryCode || undefined,
      latency: row.latency !== null && row.latency !== undefined ? Number(row.latency) : undefined,
      createdAt: row.createdAt,
    };
  }
}
