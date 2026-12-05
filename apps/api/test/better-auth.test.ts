import { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import { pgConnectionString } from "../src/better-auth";

describe("database address given to pg (#273)", () => {
  it("writes out the SSL mode pg already applies, and leaves the rest of the address alone", () => {
    expect(pgConnectionString("postgres://u:p%40ss@db.example.com/app?sslmode=require")).toBe("postgres://u:p%40ss@db.example.com/app?sslmode=verify-full");
    expect(pgConnectionString("postgres://u:p@db.example.com/app?channel_binding=require&sslmode=require")).toBe("postgres://u:p@db.example.com/app?channel_binding=require&sslmode=verify-full");
    expect(pgConnectionString("postgres://u:p@db.example.com/app?sslmode=verify-ca&application_name=x")).toBe("postgres://u:p@db.example.com/app?sslmode=verify-full&application_name=x");
  });

  it("does not touch an address without SSL mode, already explicit, or asking for libpq semantics", () => {
    for (const url of [
      "postgres://postgres:postgres@localhost:5432/dexlane_test",
      "postgres://u:p@db.example.com/app?sslmode=verify-full",
      "postgres://u:p@db.example.com/app?sslmode=disable",
      "postgres://u:p@db.example.com/app?uselibpqcompat=true&sslmode=require",
    ]) expect(pgConnectionString(url)).toBe(url);
  });

  it("keeps full certificate verification and no longer makes pg warn", () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    // Un client construit sans se connecter : ce que pg retient de l'adresse.
    const ssl = (url: string) => (new Client({ connectionString: url }) as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl;
    // `ssl: {}` : TLS avec la vérification par défaut de Node (certificat et nom d'hôte).
    expect(ssl(pgConnectionString("postgres://u:p@db.example.com/app?sslmode=require"))).toEqual({});
    expect(warn).not.toHaveBeenCalled();
    // Témoin : la même adresse, telle quelle, donne la même vérification mais fait prévenir pg.
    expect(ssl("postgres://u:p@db.example.com/app?sslmode=require")).toEqual({});
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
