import test from "node:test";
import assert from "node:assert/strict";
import {
  NameResolver,
  SearchFieldMapper,
  decodeHtmlEntities,
  enrichInPlace,
  fieldToItemtype,
  formatLabel,
  stripHtml,
  type GlpiClient,
} from "../src/index.js";

test("stripHtml and decodeHtmlEntities clean GLPI rich text into plain LLM-readable text", () => {
  const html = "&lt;p&gt;Bonjour &amp; bienvenue&lt;br/&gt;Ligne 2&nbsp;avec&nbsp;espace&lt;/p&gt;";
  assert.equal(decodeHtmlEntities(html), "<p>Bonjour & bienvenue<br/>Ligne 2 avec espace</p>");
  assert.equal(stripHtml(html), "Bonjour & bienvenue\nLigne 2 avec espace");
});

test("fieldToItemtype resolves GLPI foreign keys including suffixed variants", () => {
  assert.equal(fieldToItemtype("users_id_recipient"), "User");
  assert.equal(fieldToItemtype("users_id_tech"), "User");
  assert.equal(fieldToItemtype("groups_id_assign"), "Group");
  assert.equal(fieldToItemtype("itilcategories_id"), "ITILCategory");
  assert.equal(fieldToItemtype("computermodels_id"), "ComputerModel");
  assert.equal(fieldToItemtype("entities_id"), "Entity");
  assert.equal(fieldToItemtype("unknown_field"), null);
});

test("formatLabel builds human-readable labels for User and standard items", () => {
  assert.equal(
    formatLabel("User", { id: 5, name: "jdupont", firstname: "Jean", realname: "Dupont" }, 5),
    "jdupont (Jean Dupont)",
  );
  assert.equal(formatLabel("User", { id: 6, name: "admin" }, 6), "admin");
  assert.equal(
    formatLabel("Entity", { id: 0, name: "Root", completename: "Entité racine" }, 0),
    "Entité racine",
  );
});

test("NameResolver resolves Entity 0, caches hits, and enrichInPlace adds *_name", async () => {
  const calls: string[] = [];
  const fakeClient = {
    async getItem(itemtype: string, id: number) {
      calls.push(`${itemtype}/${id}`);
      if (itemtype === "Entity" && id === 0) return { id: 0, completename: "Entité racine" };
      if (itemtype === "User" && id === 14) {
        return { id: 14, name: "rsavouret", firstname: "Robin", realname: "SAVOURET" };
      }
      throw new Error("not found");
    },
  } as unknown as GlpiClient;

  const resolver = new NameResolver(fakeClient);
  const root = await resolver.resolveRef("Entity", 0);
  assert.deepEqual(root, { id: 0, name: "Entité racine" });

  // Cached hit
  const root2 = await resolver.resolveRef("Entity", 0);
  assert.deepEqual(root2, { id: 0, name: "Entité racine" });
  assert.equal(calls.length, 1);

  const rec: Record<string, unknown> = { users_id_recipient: 14, entities_id: 0 };
  await enrichInPlace(resolver, rec);
  assert.equal(rec["users_id_recipient_name"], "rsavouret (Robin SAVOURET)");
  assert.equal(rec["entities_id_name"], "Entité racine");
});

test("SearchFieldMapper resolves aliases, linkfields, optionById and resolveFirst", async () => {
  const fakeClient = {
    async listSearchOptions() {
      return {
        "1": { name: "Titre", field: "name", table: "glpi_tickets" },
        "2": { name: "ID", field: "id", table: "glpi_tickets" },
        "5": { name: "Attribué à - Technicien", field: "name", linkfield: "users_id", table: "glpi_users" },
        "12": { name: "Statut", field: "status", table: "glpi_tickets" },
        "80": { name: "Entité", field: "completename", table: "glpi_entities" },
      };
    },
  } as unknown as GlpiClient;

  const mapper = new SearchFieldMapper(fakeClient);
  assert.equal(await mapper.resolveFieldId("Ticket", "status"), 12);
  assert.equal(await mapper.resolveFieldId("Ticket", "Attribué à - Technicien"), 5);
  assert.equal(await mapper.resolveFieldId("Ticket", "users_id"), 5);
  assert.equal(await mapper.resolveFirst("Ticket", ["Inexistant", "Entité", 80]), 80);

  const opt = await mapper.optionById("Ticket", 12);
  assert.equal(opt?.field, "status");
  assert.equal(opt?.name, "Statut");
});
