import test from "node:test";
import assert from "node:assert/strict";
import {
  GlpiService,
  SolutionApprovalStatus,
  TicketLinkType,
  TicketUserType,
  ValidationStatus,
  formatGlpiLocalDate,
  parseStatusValue,
  parseTypeValue,
  type GlpiClient,
  type RawSearchCriterionNode,
} from "../src/index.js";

test("parseStatusValue, parseTypeValue and formatGlpiLocalDate handle names, codes and ISO dates", () => {
  assert.equal(parseStatusValue("new"), 1);
  assert.equal(parseStatusValue("En cours (attribué)"), 2);
  assert.equal(parseStatusValue("resolu"), 5);
  assert.equal(parseStatusValue(4), 4);
  assert.equal(parseStatusValue("99"), null);

  assert.equal(parseTypeValue("incident"), 1);
  assert.equal(parseTypeValue("demande"), 2);
  assert.equal(parseTypeValue(2), 2);
  assert.equal(parseTypeValue("other"), null);

  assert.equal(formatGlpiLocalDate("2026-04-01 10:20:30"), "2026-04-01 10:20:30");
  assert.equal(formatGlpiLocalDate("2026-04-01T10:20:30"), "2026-04-01 10:20:30");
  assert.match(formatGlpiLocalDate("2026-04-01T10:20:30Z"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

test("GlpiService normalizes tickets, searchTickets multi-status OR, validations, history and writes", async () => {
  const capturedSearches: Array<{ itemtype: string; criteria: RawSearchCriterionNode[]; forcedisplay?: number[] }> = [];
  const capturedAdds: Array<{ itemtype: string; items: Array<Record<string, unknown>> }> = [];
  const capturedUpdates: Array<{ itemtype: string; id: number; fields: Record<string, unknown> }> = [];

  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/api.php/v1",
    version: "11",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async listSearchOptions(itemtype: string) {
      if (itemtype === "Ticket") {
        return {
          "1": { name: "Titre", field: "name" },
          "2": { name: "ID", field: "id" },
          "3": { name: "Priorité", field: "priority" },
          "4": { name: "Demandeur", field: "users_id_recipient" },
          "5": { name: "Attribué à - Technicien", field: "users_id_assign" },
          "7": { name: "Catégorie", field: "itilcategories_id" },
          "8": { name: "Attribué à - Groupe", field: "groups_id_assign" },
          "10": { name: "Urgence", field: "urgency" },
          "11": { name: "Impact", field: "impact" },
          "12": { name: "Statut", field: "status" },
          "14": { name: "Type", field: "type" },
          "15": { name: "Date d'ouverture", field: "date" },
          "19": { name: "Dernière modification", field: "date_mod" },
          "80": { name: "Entité", field: "entities_id" },
        };
      }
      if (itemtype === "User") {
        return {
          "1": { name: "Identifiant", field: "name" },
          "2": { name: "ID", field: "id" },
          "5": { name: "Adresses de messagerie", field: "email" },
          "8": { name: "Actif", field: "is_active" },
          "9": { name: "Nom de famille", field: "realname" },
          "34": { name: "Prénom", field: "firstname" },
          "3": { name: "Lieu", field: "locations_id" },
        };
      }
      return {
        "1": { name: "Nom", field: "name" },
        "2": { name: "ID", field: "id" },
      };
    },
    async search(
      itemtype: string,
      criteria: RawSearchCriterionNode[],
      opts?: { forcedisplay?: number[] },
    ) {
      capturedSearches.push({ itemtype, criteria, forcedisplay: opts?.forcedisplay });
      if (itemtype === "Ticket") {
        return [
          {
            "2": 101,
            "1": "VPN en panne",
            "12": 2,
            "14": 1,
            "3": 4,
            "10": 4,
            "11": 3,
            "7": "Réseau > VPN",
            "80": "Entité racine",
            "4": 14,
            "5": [14],
            "8": "Support N2",
            "15": "2026-04-01 09:00:00",
            "19": "2026-04-01 09:30:00",
          },
        ];
      }
      if (itemtype === "User") {
        return [
          {
            "2": 14,
            "1": "rsavouret",
            "34": "Robin",
            "9": "SAVOURET",
            "5": ["robin@example.com"],
            "3": "Lyon",
            "8": 1,
          },
        ];
      }
      return [];
    },
    async getItem(itemtype: string, id: number) {
      if (itemtype === "Ticket" && id === 101) {
        return {
          id: 101,
          name: "VPN en panne",
          content: "&lt;p&gt;Impossible de se connecter.&lt;/p&gt;",
          status: 2,
          type: 1,
          priority: 4,
          urgency: 4,
          impact: 3,
          global_validation: 1,
          itilcategories_id: 9,
          entities_id: 0,
          locations_id: 0,
          requesttypes_id: 1,
          users_id_recipient: 14,
          users_id_lastupdater: 14,
          date: "2026-04-01 09:00:00",
          date_creation: "2026-04-01 09:00:00",
          date_mod: "2026-04-01 09:30:00",
          actiontime: 120,
          is_deleted: 0,
        };
      }
      if (itemtype === "User" && id === 14) {
        return { id: 14, name: "rsavouret", firstname: "Robin", realname: "SAVOURET", is_active: 1, authtype: 1 };
      }
      if (itemtype === "Group" && id === 3) {
        return { id: 3, name: "Support N2", completename: "IT > Support N2" };
      }
      if (itemtype === "ITILCategory" && id === 9) {
        return { id: 9, name: "VPN", completename: "Réseau > VPN" };
      }
      if (itemtype === "Entity" && id === 0) {
        return { id: 0, name: "Root", completename: "Entité racine" };
      }
      if (itemtype === "RequestType" && id === 1) {
        return { id: 1, name: "Helpdesk" };
      }
      throw new Error(`Unexpected getItem ${itemtype}/${id}`);
    },
    async getSubItems(itemtype: string, id: number, subitemtype: string) {
      if (itemtype === "Ticket" && id === 101 && subitemtype === "Ticket_User") {
        return [
          { tickets_id: 101, users_id: 14, type: 1 },
          { tickets_id: 101, users_id: 14, type: 2 },
        ];
      }
      if (itemtype === "Ticket" && id === 101 && subitemtype === "Group_Ticket") {
        return [{ tickets_id: 101, groups_id: 3, type: 2 }];
      }
      if (itemtype === "Ticket" && id === 101 && subitemtype === "TicketValidation") {
        return [
          {
            id: 50,
            tickets_id: 101,
            users_id: 14,
            users_id_validate: 14,
            status: 2,
            submission_date: "2026-04-01 09:10:00",
            comment_submission: "<p>Merci de valider</p>",
          },
        ];
      }
      if (itemtype === "Ticket" && id === 101 && subitemtype === "Log") {
        return [
          {
            id: 800,
            date_mod: "2026-04-01 09:15:00",
            user_name: "rsavouret (14)",
            linked_action: 0,
            id_search_option: 12,
            old_value: "1",
            new_value: "2",
          },
        ];
      }
      return [];
    },
    async addItem(itemtype: string, items: Array<Record<string, unknown>>) {
      capturedAdds.push({ itemtype, items });
      return [{ id: 555 }];
    },
    async updateItem(itemtype: string, id: number, fields: Record<string, unknown>) {
      capturedUpdates.push({ itemtype, id, fields });
      return { id, updated: true };
    },
  } as unknown as GlpiClient;
  const fakeSearch = (fakeClient as unknown as { search: (...a: unknown[]) => Promise<unknown[]> }).search;
  (fakeClient as unknown as Record<string, unknown>).searchWithMeta = async (
    itemtype: string,
    criteria: RawSearchCriterionNode[],
    opts?: { forcedisplay?: number[] },
  ) => {
    const data = await fakeSearch(itemtype, criteria, opts);
    return { data, totalcount: data.length, count: data.length };
  };

  const svc = new GlpiService(fakeClient);

  // 1. urgencyLabel fix
  assert.equal(svc.urgencyLabel(4), "Haute");
  assert.equal(svc.priorityLabel(4), "Haute");

  // 2. searchTickets uses nested OR for multi-statuses and returns named LLM-friendly keys
  const tickets = await svc.searchTickets({ statuses: ["assigned", "waiting"], limit: 10 });
  assert.equal(tickets.length, 1);
  const t0 = tickets[0]!;
  assert.equal(t0.id, 101);
  assert.equal(t0.title, "VPN en panne");
  assert.deepEqual(t0.status, { id: 2, label: "Affecté" });
  assert.deepEqual(t0.type, { id: 1, label: "Incident" });
  assert.equal(t0.requesters[0]?.name, "rsavouret (Robin SAVOURET)");
  assert.equal(t0.assignees[0]?.id, 14);
  assert.equal(t0.assigned_groups[0]?.name, "Support N2");
  // Verify NO numeric keys leaked
  assert.equal("12" in (t0 as unknown as Record<string, unknown>), false);
  // Verify nested OR group was passed
  const statusCriterion = capturedSearches[0]?.criteria[0];
  assert.ok(statusCriterion && "criteria" in statusCriterion);
  assert.equal(statusCriterion.criteria.length, 2);
  assert.equal(statusCriterion.criteria[1]?.link, "OR");

  // 3. getTicket strips HTML and populates requesters/assignees/assigned_groups
  const ticket = await svc.getTicket(101);
  assert.equal(ticket.content, "Impossible de se connecter.");
  assert.equal(ticket.entity?.name, "Entité racine");
  assert.equal(ticket.category?.name, "Réseau > VPN");
  assert.equal(ticket.requesters[0]?.name, "rsavouret (Robin SAVOURET)");
  assert.equal(ticket.assignees[0]?.name, "rsavouret (Robin SAVOURET)");
  assert.equal(ticket.assigned_groups[0]?.name, "IT > Support N2");

  // 4. getValidations uses TicketValidation and strips HTML
  const validations = await svc.getValidations(101);
  assert.equal(validations.length, 1);
  const v0 = validations[0]!;
  assert.deepEqual(v0.status, { id: 2, label: "En attente" });
  assert.equal(v0.comment_submission, "Merci de valider");

  // 5. getHistory decodes linked_action, field option, and enum old/new values
  const history = await svc.getHistory(101);
  assert.equal(history.length, 1);
  const h0 = history[0]!;
  assert.equal(h0.action.label, "Modification de champ");
  assert.equal(h0.field?.name, "Statut");
  assert.equal(h0.old_value, "1 (Nouveau)");
  assert.equal(h0.new_value, "2 (Affecté)");

  // 6. searchUsers includes email in OR criteria and returns clean structure
  const users = await svc.searchUsers("robin@example.com");
  const u0 = users[0]!;
  assert.equal(u0.email, "robin@example.com");
  assert.equal(u0.full_name, "Robin SAVOURET");
  const userCrit = capturedSearches[1]?.criteria[0];
  assert.ok(userCrit && "criteria" in userCrit);
  assert.equal(
    userCrit.criteria.some((c) => !("criteria" in c) && c.field === 5),
    true,
  );

  // 7. createTicket maps users_id_requester/users_id_assign -> _users_id_*
  await svc.createTicket({ name: "Test", content: "Body", users_id_requester: 14, users_id_assign: 14 });
  const add0 = capturedAdds[0]!;
  const addItem0 = add0.items[0]!;
  assert.equal(add0.itemtype, "Ticket");
  assert.equal(addItem0["_users_id_requester"], 14);
  assert.equal(addItem0["_users_id_assign"], 14);
  assert.equal("users_id_requester" in addItem0, false);

  // 8. addSolution passes approval status 2/3 and optionally closes ticket
  await svc.addSolution(101, "Fix OK", { approvalStatus: SolutionApprovalStatus.APPROVED, closeTicket: true });
  const add1 = capturedAdds[1]!;
  const upd0 = capturedUpdates[0]!;
  assert.equal(add1.itemtype, "ITILSolution");
  assert.equal(add1.items[0]?.["status"], 3);
  assert.equal(upd0.itemtype, "Ticket");
  assert.equal(upd0.fields["status"], 6);
});

test("GlpiService v0.2.0: whoami, mine filter, ticket links/items, KB, Problem, Change, Asset, Software, referentials & writes", async () => {
  const calls: Array<{ op: string; itemtype?: string; id?: number; payload?: unknown }> = [];

  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/api.php/v1",
    version: "11",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async getFullSession() {
      return {
        session: {
          glpiID: 14,
          glpiname: "rsavouret",
          glpifirstname: "Robin",
          glpirealname: "SAVOURET",
          glpiauthtype: 1,
          glpidefault_entity: 0,
          glpiactiveentities: [0],
          glpiactiveprofile: { id: 4, name: "Super-Admin", interface: "central" },
          glpi_currenttime: "2026-04-02 10:00:00",
        },
      };
    },
    async getMyProfiles() {
      return { myprofiles: [{ id: 4, name: "Super-Admin" }] };
    },
    async getMyEntities() {
      return { myentities: [{ id: 0, name: "Entité racine" }] };
    },
    async listSearchOptions(itemtype: string) {
      if (itemtype === "Ticket") {
        return {
          "1": { name: "Titre", field: "name" },
          "2": { name: "ID", field: "id" },
          "4": { name: "Demandeur", field: "users_id_recipient" },
          "5": { name: "Technicien", field: "users_id_assign" },
          "66": { name: "Observateur", field: "users_id_observer" },
          "12": { name: "Statut", field: "status" },
        };
      }
      if (itemtype === "KnowbaseItem") {
        return {
          "1": { name: "Sujet", field: "name" },
          "2": { name: "ID", field: "id" },
          "7": { name: "Contenu", field: "answer" },
          "8": { name: "Article de la FAQ", field: "is_faq" },
          "9": { name: "Vues", field: "view" },
          "19": { name: "Dernière modification", field: "date_mod" },
          "70": { name: "Utilisateur", field: "name" },
          "79": { name: "Catégorie", field: "completename" },
          "121": { name: "Date de création", field: "date_creation" },
        };
      }
      return {
        "1": { name: "Nom", field: "name" },
        "2": { name: "ID", field: "id" },
        "12": { name: "Statut", field: "status" },
        "19": { name: "Dernière modification", field: "date_mod" },
        "80": { name: "Entité", field: "entities_id" },
      };
    },
    async search(itemtype: string, criteria: RawSearchCriterionNode[]) {
      calls.push({ op: "search", itemtype, payload: criteria });
      if (itemtype === "KnowbaseItem") {
        return [{ "2": 5, "1": "Procédure VPN", "8": 1, "9": 42, "79": "Réseau", "70": "rsavouret", "19": "2026-04-01" }];
      }
      if (itemtype === "Problem") {
        return [{ "2": 7, "1": "Instabilité Switch", "12": 2, "80": "Entité racine" }];
      }
      if (itemtype === "Change") {
        return [{ "2": 9, "1": "Migration GLPI 11", "12": 9, "80": "Entité racine" }];
      }
      if (itemtype === "Location") {
        return [{ "2": 3, "1": "Lyon", "80": "Entité racine" }];
      }
      if (itemtype === "Supplier") {
        return [{ "2": 4, "1": "ACME Corp" }];
      }
      if (itemtype === "Contract") {
        return [{ "2": 6, "1": "Maintenance NBD" }];
      }
      return [];
    },
    async getItem(itemtype: string, id: number) {
      if (itemtype === "Printer") {
        return {
          id,
          name: "HP-LaserJet-01",
          serial: "PRT-999",
          otherserial: "INV-22",
          states_id: 1,
          printertypes_id: 2,
          manufacturers_id: 3,
          printermodels_id: 4,
          users_id: 14,
          entities_id: 0,
          is_deleted: 0,
        };
      }
      if (itemtype === "State") return { id, name: "En production" };
      if (itemtype === "PrinterType") return { id, name: "Laser" };
      if (itemtype === "Manufacturer") return { id, name: "HP" };
      if (itemtype === "PrinterModel") return { id, name: "M404dn" };
      if (itemtype === "User") return { id, name: "rsavouret", firstname: "Robin", realname: "SAVOURET" };
      if (itemtype === "Entity") return { id, name: "Entité racine" };
      if (itemtype === "Ticket") return { id, name: `Ticket #${id}`, status: 2 };
      if (itemtype === "SoftwareVersion") return { id, name: "130.0", softwares_id: 50 };
      if (itemtype === "Software") return { id, name: "Firefox", manufacturers_id: 3 };
      if (itemtype === "KnowbaseItem") {
        return { id, name: "Procédure VPN", answer: "<p>Ouvrir <b>WireGuard</b></p>", is_faq: 1, view: 42, users_id: 14 };
      }
      if (itemtype === "Problem") {
        return { id, name: "Instabilité Switch", content: "<p>Pertes paquets</p>", status: 2, priority: 4, urgency: 3, impact: 4, causecontent: "<p>Firmware</p>", entities_id: 0 };
      }
      if (itemtype === "Change") {
        return { id, name: "Migration GLPI 11", content: "<p>Upgrade</p>", status: 9, priority: 4, urgency: 3, impact: 4, global_validation: 2, rolloutplancontent: "<p>Backup puis upgrade</p>", entities_id: 0 };
      }
      return { id, name: `${itemtype}#${id}` };
    },
    async getSubItems(itemtype: string, id: number, subitemtype: string) {
      if (itemtype === "Ticket" && subitemtype === "Item_Ticket") {
        return [{ id: 81, tickets_id: id, itemtype: "Printer", items_id: 12 }];
      }
      if (itemtype === "Ticket" && subitemtype === "Ticket_Ticket") {
        return [{ id: 91, tickets_id_1: id, tickets_id_2: 202, link: TicketLinkType.DUPLICATE }];
      }
      if (itemtype === "Computer" && subitemtype === "Item_SoftwareVersion") {
        return [{ id: 701, softwareversions_id: 60, date_install: "2026-01-10", is_dynamic: 1 }];
      }
      if (itemtype === "Ticket" && subitemtype === "Ticket_User") {
        return [{ id: 501, tickets_id: id, users_id: 14, type: TicketUserType.ASSIGNEE }];
      }
      if (itemtype === "Ticket" && subitemtype === "Group_Ticket") {
        return [{ id: 601, tickets_id: id, groups_id: 8, type: TicketUserType.ASSIGNEE }];
      }
      return [];
    },
    async addItem(itemtype: string, items: Array<Record<string, unknown>>) {
      calls.push({ op: "add", itemtype, payload: items });
      return [{ id: 777 }];
    },
    async updateItem(itemtype: string, id: number, fields: Record<string, unknown>) {
      calls.push({ op: "update", itemtype, id, payload: fields });
      return { id, ok: true };
    },
    async deleteItem(itemtype: string, id: number, purge: boolean) {
      calls.push({ op: "delete", itemtype, id, payload: { purge } });
      return { id, purged: purge };
    },
    async uploadDocument(name: string, filename: string, content: Uint8Array, mimeType: string) {
      calls.push({ op: "upload", payload: { name, filename, size: content.length, mimeType } });
      return { id: 888 };
    },
  } as unknown as GlpiClient;
  const fakeSearch2 = (fakeClient as unknown as { search: (...a: unknown[]) => Promise<unknown[]> }).search;
  (fakeClient as unknown as Record<string, unknown>).searchWithMeta = async (
    itemtype: string,
    criteria: RawSearchCriterionNode[],
  ) => {
    const data = await fakeSearch2(itemtype, criteria);
    return { data, totalcount: data.length, count: data.length };
  };

  const svc = new GlpiService(fakeClient);

  // whoami
  const me = await svc.whoami();
  assert.equal(me.user_id, 14);
  assert.equal(me.full_name, "Robin SAVOURET");
  assert.equal(me.active_profile.name, "Super-Admin");

  // searchTickets with mine: "assignee"
  await svc.searchTickets({ mine: "assignee" });
  const mineSearch = calls.find((c) => c.op === "search" && c.itemtype === "Ticket");
  assert.ok(mineSearch);
  assert.deepEqual(mineSearch.payload, [{ field: 5, searchtype: "equals", value: "14", link: undefined }]);

  // linked items & linked tickets
  const linkedItems = await svc.getTicketLinkedItems(101);
  assert.equal(linkedItems[0]?.name, "HP-LaserJet-01");
  assert.equal(linkedItems[0]?.serial, "PRT-999");

  const linkedTickets = await svc.getTicketLinks(101);
  assert.equal(linkedTickets[0]?.linked_ticket_id, 202);
  assert.deepEqual(linkedTickets[0]?.link_type, { id: 2, label: "Doublon de" });

  // KB
  const kbList = await svc.searchKnowbase({ query: "VPN", faqOnly: true });
  assert.equal(kbList[0]?.subject, "Procédure VPN");
  assert.equal(kbList[0]?.is_faq, true);
  const kbItem = await svc.getKnowbaseItem(5);
  assert.equal(kbItem.answer, "Ouvrir WireGuard");

  // Problem & Change
  const probs = await svc.searchProblems({ query: "Switch" });
  assert.equal(probs[0]?.status?.label, "Assigné");
  const prob = await svc.getProblem(7);
  assert.equal(prob.cause_content, "Firmware");

  const chgs = await svc.searchChanges({ query: "GLPI" });
  assert.equal(chgs[0]?.status?.label, "Approbation");
  const chg = await svc.getChange(9);
  assert.equal(chg.rollout_plan_content, "Backup puis upgrade");

  // Generic getAsset & getComputerSoftware
  const printer = await svc.getAsset("Printer", 12);
  assert.equal(printer.itemtype, "Printer");
  assert.equal(printer.manufacturer?.name, "HP");
  assert.equal(printer.model?.name, "M404dn");
  const sw = await svc.getComputerSoftware(1);
  assert.equal(sw[0]?.software_name, "Firefox");
  assert.equal(sw[0]?.version_name, "130.0");

  // Referentials & search options
  assert.equal((await svc.searchLocations("Lyon"))[0]?.name, "Lyon");
  assert.equal((await svc.searchSuppliers("ACME"))[0]?.name, "ACME Corp");
  assert.equal((await svc.searchContracts("NBD"))[0]?.name, "Maintenance NBD");
  const fields = await svc.getSearchOptions("Ticket", "statut");
  assert.equal(fields[0]?.id, 12);

  // New write methods
  await svc.updateFollowup(10, { content: "Corrigé", is_private: true });
  await svc.updateTask(20, { state: 2 });
  await svc.addValidation(101, 14, "Valider svp");
  await svc.updateValidation(30, ValidationStatus.ACCEPTED, "OK");
  await svc.linkTicketItem(101, "Printer", 12);
  await svc.unlinkTicketItem(81);
  await svc.linkTickets(101, 202, TicketLinkType.DUPLICATE);
  const docRes = await svc.uploadTicketDocument(101, {
    filename: "log.txt",
    contentBase64: Buffer.from("hello").toString("base64"),
    mimeType: "text/plain",
  });
  assert.equal(docRes.document_id, 888);
  assert.equal(docRes.link_id, 777);

  const remUser = await svc.removeTicketUser(101, 14, TicketUserType.ASSIGNEE);
  assert.deepEqual(remUser.deleted_ids, [501]);
  const remGroup = await svc.removeTicketGroup(101, 8, TicketUserType.ASSIGNEE);
  assert.deepEqual(remGroup.deleted_ids, [601]);
  await svc.deleteTicket(101, true);

  assert.ok(calls.some((c) => c.op === "delete" && c.itemtype === "Ticket" && c.id === 101));
});

test("GlpiService.searchTicketsPage: default sort date_mod DESC, totals, offset and explicit sort override", async () => {
  const searches: Array<{ range?: string; sort?: number; order?: string }> = [];
  let total = 61;
  let failOnRange = false;

  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/api.php/v1",
    version: "11",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async listSearchOptions() {
      return {
        "1": { name: "Titre", field: "name" },
        "2": { name: "ID", field: "id" },
        "3": { name: "Priorité", field: "priority" },
        "4": { name: "Demandeur", field: "users_id_recipient" },
        "5": { name: "Attribué à - Technicien", field: "users_id_assign" },
        "7": { name: "Catégorie", field: "itilcategories_id" },
        "8": { name: "Attribué à - Groupe", field: "groups_id_assign" },
        "10": { name: "Urgence", field: "urgency" },
        "11": { name: "Impact", field: "impact" },
        "12": { name: "Statut", field: "status" },
        "14": { name: "Type", field: "type" },
        "15": { name: "Date d'ouverture", field: "date" },
        "19": { name: "Dernière modification", field: "date_mod" },
        "80": { name: "Entité", field: "entities_id" },
      };
    },
    async searchWithMeta(
      _itemtype: string,
      _criteria: RawSearchCriterionNode[],
      opts?: { range?: string; sort?: number; order?: string },
    ) {
      searches.push({ range: opts?.range, sort: opts?.sort, order: opts?.order });
      if (failOnRange && !String(opts?.range ?? "").startsWith("0-")) {
        throw new Error("400: range out of bounds");
      }
      const [from, to] = String(opts?.range ?? "0-4").split("-").map(Number) as [number, number];
      const startId = from + 1;
      const rows = [];
      for (let id = startId; id <= startId + (to - from); id++) {
        rows.push({ "2": id, "1": `Ticket ${id}`, "12": 2, "14": 1, "19": "2026-12-14 10:00:00" });
      }
      return { data: rows, totalcount: total, count: rows.length };
    },
  } as unknown as GlpiClient;

  const svc = new GlpiService(fakeClient);

  // Tri par défaut : date_mod (19), DESC — pas id ASC.
  const page = await svc.searchTicketsPage({ limit: 5 });
  assert.equal(page.tickets.length, 5);
  assert.equal(page.totalcount, 61);
  assert.equal(page.has_more, true);
  assert.equal(searches.at(-1)?.sort, 19);
  assert.equal(searches.at(-1)?.order, "DESC");
  assert.equal(searches.at(-1)?.range, "0-4");

  // has_more false quand tout tient dans la page.
  total = 3;
  const shortPage = await svc.searchTicketsPage({ limit: 5 });
  assert.equal(shortPage.totalcount, 3);
  assert.equal(shortPage.has_more, false);

  // Surcharge explicite : sort: "id" reste respecté, order explicite prioritaire.
  total = 61;
  await svc.searchTicketsPage({ limit: 5, sort: "id", order: "ASC" });
  assert.equal(searches.at(-1)?.sort, 2);
  assert.equal(searches.at(-1)?.order, "ASC");

  // Offset : range décalé et has_more calculé depuis offset + taille.
  const offPage = await svc.searchTicketsPage({ limit: 5, offset: 60 });
  assert.equal(searches.at(-1)?.range, "60-64");
  assert.equal(offPage.tickets.length, 5);
  assert.equal(offPage.has_more, false);

  // offset >= totalcount : GLPI renvoie une erreur de range → page vide propre.
  failOnRange = true;
  const emptyPage = await svc.searchTicketsPage({ limit: 5, offset: 999 });
  assert.deepEqual(emptyPage.tickets, []);
  assert.equal(emptyPage.totalcount, 61);
  assert.equal(emptyPage.has_more, false);

  // Un champ de tri inconnu retombe sur date_mod DESC (pas de retour à id ASC).
  await svc.searchTicketsPage({ limit: 5, sort: "nimportequoi" });
  assert.equal(searches.at(-1)?.sort, 19);
  assert.equal(searches.at(-1)?.order, "DESC");

  // searchTickets() reste un tableau, via le même chemin.
  failOnRange = false;
  const arr = await svc.searchTickets({ limit: 5 });
  assert.ok(Array.isArray(arr));
  assert.equal(arr.length, 5);
});

test("GlpiService.searchTicketsPage : queryIn both cherche dans le titre OU la description", async () => {
  const captured: RawSearchCriterionNode[][] = [];
  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/api.php/v1",
    version: "11",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async listSearchOptions(itemtype: string) {
      if (itemtype === "Ticket") {
        return {
          "1": { name: "Titre", field: "name" },
          "2": { name: "ID", field: "id" },
          "21": { name: "Description", field: "content" },
          "19": { name: "Dernière modification", field: "date_mod" },
        };
      }
      return { "1": { name: "Nom", field: "name" }, "2": { name: "ID", field: "id" } };
    },
    async searchWithMeta(_it: string, criteria: RawSearchCriterionNode[]) {
      captured.push(criteria);
      return { data: [], totalcount: 0, count: 0 };
    },
  } as unknown as GlpiClient;
  const svc = new GlpiService(fakeClient);
  await svc.searchTicketsPage({ query: "vpn-seul", queryIn: "both", limit: 5 });
  const tree = captured.at(-1)!;
  const group = tree[0] as { criteria?: RawSearchCriterionNode[] };
  assert.ok(group.criteria && group.criteria.length === 2, "groupe OR titre + description attendu");
  assert.equal((group.criteria![0] as { field: number }).field, 1);
  assert.equal((group.criteria![1] as { field: number }).field, 21);
  assert.equal((group.criteria![1] as { link?: string }).link, "OR");

  // queryIn description seule : pas de critère titre
  await svc.searchTicketsPage({ query: "vpn-seul", queryIn: "description", limit: 5 });
  const tree2 = captured.at(-1)!;
  assert.equal(tree2.length, 1);
  assert.equal((tree2[0] as { field: number }).field, 21);
});

test("GlpiService.getValidations : GLPI 11 lit le valideur dans itemtype_target/items_id_target", async () => {
  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/api.php/v1",
    version: "11",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async listSearchOptions() {
      return { "1": { name: "Identifiant", field: "name" }, "2": { name: "ID", field: "id" } };
    },
    async getItem(itemtype: string, id: number) {
      return { id, name: itemtype === "User" ? "k.leroy" : "x", firstname: "Kevin", realname: "LEROY" };
    },
    async getSubItems() {
      return [
        {
          id: 3,
          tickets_id: 52,
          users_id: 15,
          users_id_validate: 0,
          itemtype_target: "User",
          items_id_target: 12,
          status: 2,
        },
      ];
    },
  } as unknown as GlpiClient;
  const svc = new GlpiService(fakeClient);
  const v = (await svc.getValidations(52))[0]!;
  assert.equal(v.validator?.id, 12);
});

test("GlpiService.getValidation : fiche unique d'une validation (GLPI 11, itemtype_target)", async () => {
  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/api.php/v1",
    version: "11",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async listSearchOptions() {
      return { "1": { name: "Identifiant", field: "name" }, "2": { name: "ID", field: "id" } };
    },
    async getItem(itemtype: string, id: number) {
      if (itemtype === "TicketValidation") {
        return {
          id,
          tickets_id: 52,
          users_id: 15,
          users_id_validate: 0,
          itemtype_target: "User",
          items_id_target: 12,
          status: 2,
        };
      }
      return { id, name: "k.leroy", firstname: "Kevin", realname: "LEROY" };
    },
  } as unknown as GlpiClient;
  const svc = new GlpiService(fakeClient);
  const v = await svc.getValidation(3);
  assert.equal(v.id, 3);
  assert.equal(v.ticket_id, 52);
  assert.equal(v.validator?.id, 12);
});

test("GlpiService.addValidation : GLPI 12 avec GLPI_VERSION=10 envoie itemtype_target (version serveur)", async () => {
  const added: Array<Record<string, unknown>> = [];
  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/apirest.php",
    version: "10",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async getGlpiConfig() {
      return { cfg_glpi: { version: "12.0.0" } };
    },
    async getAllItems() {
      return [];
    },
    async addItem(_itemtype: string, items: Array<Record<string, unknown>>) {
      added.push(...items);
      return [{ id: 1 }];
    },
  } as unknown as GlpiClient;
  const svc = new GlpiService(fakeClient);
  await svc.addValidation(6574, 587, "[TEST]");
  const sent = added.at(-1)!;
  assert.equal(sent["itemtype_target"], "User");
  assert.equal(sent["items_id_target"], 587);

  // GLPI 10 réel : pas de champs génériques
  const added10: Array<Record<string, unknown>> = [];
  const fake10 = {
    ...fakeClient,
    async getGlpiConfig() {
      return { cfg_glpi: { version: "10.0.17" } };
    },
    async addItem(_itemtype: string, items: Array<Record<string, unknown>>) {
      added10.push(...items);
      return [{ id: 2 }];
    },
  } as unknown as GlpiClient;
  const svc10 = new GlpiService(fake10);
  await svc10.addValidation(1, 2);
  assert.equal(added10.at(-1)!["itemtype_target"], undefined);
});

test("GlpiService.searchTicketsPage : mine='any' (OR des 3 rôles) et statuses 'open'/'closed'", async () => {
  const captured: RawSearchCriterionNode[][] = [];
  const fakeClient = {
    url: "https://glpi.test",
    apiPrefix: "/apirest.php",
    version: "10",
    authMode: "session",
    verifyTls: true,
    configured: true,
    hasAppToken: true,
    hasUserToken: true,
    async listSearchOptions(itemtype: string) {
      if (itemtype === "Ticket") {
        return {
          "1": { name: "Titre", field: "name" },
          "2": { name: "ID", field: "id" },
          "4": { name: "Demandeur", field: "users_id_recipient" },
          "5": { name: "Assigné", field: "users_id_assign" },
          "6": { name: "Observateur", field: "users_id_observer" },
          "12": { name: "Statut", field: "status" },
          "19": { name: "Dernière modification", field: "date_mod" },
        };
      }
      return {
        "1": { name: "Identifiant", field: "name" },
        "2": { name: "ID", field: "id" },
        "9": { name: "Nom de famille", field: "realname" },
        "34": { name: "Prénom", field: "firstname" },
      };
    },
    async getItem() {
      return { id: 15, name: "pablo", realname: "Agent", firstname: "Pablo" };
    },
    async getFullSession() {
      return { session: { glpiID: 15 } };
    },
    async searchWithMeta(_it: string, criteria: RawSearchCriterionNode[]) {
      captured.push(criteria);
      return { data: [], totalcount: 0, count: 0 };
    },
  } as unknown as GlpiClient;
  const svc = new GlpiService(fakeClient);
  await svc.searchTicketsPage({ mine: "any", limit: 5 });
  const tree = captured.at(-1)!;
  const group = tree[0] as { criteria?: Array<{ field: number; link?: string; value: string }> };
  assert.ok(group.criteria && group.criteria.length === 3);
  assert.deepEqual(group.criteria!.map((c) => c.field), [5, 4, 6]);
  assert.equal(group.criteria![1]!.link, "OR");
  assert.equal(group.criteria![0]!.value, "15");

  await svc.searchTicketsPage({ statuses: ["open"], limit: 5 });
  const stat = captured.at(-1)!;
  const sGroup = stat[0] as { criteria?: Array<{ value: string }> };
  assert.deepEqual(sGroup.criteria!.map((c) => c.value).sort(), ["1", "2", "3", "4"]);

  await svc.searchTicketsPage({ statuses: ["closed"], limit: 5 });
  const sClosed = captured.at(-1)!;
  const cGroup = sClosed[0] as { criteria?: Array<{ value: string }> };
  assert.deepEqual(cGroup.criteria!.map((c) => c.value).sort(), ["5", "6"]);
});
