// Bảo mật theo dòng (RLS): Supabase mở schema public qua Data API cho khóa anon/authenticated.
// Mọi bảng trong public phải bật RLS để người ngoài không đọc/sửa được; app kết nối bằng chủ bảng nên vẫn đọc ghi bình thường.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
});

describe("Row Level Security", () => {
  it("mọi bảng trong schema public đều bật RLS (bảng mới phải thêm ENABLE ROW LEVEL SECURITY trong migration)", async () => {
    const { rows } = await pg.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity ORDER BY 1`,
    );
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("role kiểu anon của Supabase không đọc, không ghi được; chủ bảng (app) vẫn đọc ghi bình thường", async () => {
    await pg.exec(`INSERT INTO users (id, name, role, password_hash) VALUES ('u1', 'Admin', 'ADMIN', 'x')`);
    await pg.exec(`CREATE ROLE anon NOLOGIN; GRANT USAGE ON SCHEMA public TO anon; GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;`);
    await pg.exec(`SET ROLE anon`);
    try {
      expect((await pg.query(`SELECT * FROM users`)).rows).toEqual([]);
      await expect(pg.exec(`INSERT INTO users (id, name, role, password_hash) VALUES ('x', 'x', 'ADMIN', 'x')`)).rejects.toThrow(/row-level security/);
      expect((await pg.query(`UPDATE users SET name = 'hack' RETURNING id`)).rows).toEqual([]);
      expect((await pg.query(`DELETE FROM users RETURNING id`)).rows).toEqual([]);
    } finally {
      await pg.exec(`RESET ROLE`);
    }
    expect((await pg.query<{ name: string }>(`SELECT name FROM users`)).rows).toEqual([{ name: "Admin" }]);
  });
});
