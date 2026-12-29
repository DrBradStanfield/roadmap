import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("US-64 AC54: the app asks each store only for the rights its code uses", () => {
  it.each(["shopify.app.toml", "shopify.app.edu.toml"])("%s", (file) => {
    const toml = readFileSync(join(__dirname, "..", file), "utf8");
    expect(toml.match(/^scopes = "(.*)"$/m)?.[1].split(",")).toEqual([
      "write_app_proxy", "read_customers", "read_orders", "read_all_orders", "read_reports",
    ]);
  });
});
