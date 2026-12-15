import type { GlpiClient } from "./client.js";
import { NameResolver, idValues, stripHtml } from "./resolve.js";
import { SearchFieldMapper, TICKET_FIELD_ALIASES, norm } from "./searchMap.js";
import {
  AUTH_TYPE_LABELS,
  CHANGE_STATUS_LABELS,
  IMPACT_LABELS,
  LOG_LINKED_ACTION_LABELS,
  PRIORITY_LABELS,
  PROBLEM_STATUS_LABELS,
  SOLUTION_STATUS_LABELS,
  SolutionApprovalStatus,
  TASK_STATE_LABELS,
  TICKET_LINK_TYPE_LABELS,
  TICKET_STATUS_BY_NAME,
  TICKET_STATUS_LABELS,
  TICKET_TYPE_BY_NAME,
  TICKET_TYPE_LABELS,
  TicketLinkType,
  TicketUserType,
  URGENCY_LABELS,
  VALIDATION_STATUS_LABELS,
  ValidationStatus,
  type GlpiServiceOptions,
  type ItilSearchOptions,
  type LabeledCode,
  type NamedRef,
  type NormalizedAsset,
  type NormalizedAssetInfo,
  type NormalizedAssetSummary,
  type NormalizedCategorySummary,
  type NormalizedChange,
  type NormalizedComputer,
  type NormalizedContractSummary,
  type NormalizedDocument,
  type NormalizedEntitySummary,
  type NormalizedFollowup,
  type NormalizedGroup,
  type NormalizedGroupSummary,
  type NormalizedHistoryEntry,
  type NormalizedInstalledSoftware,
  type NormalizedInstanceInfo,
  type NormalizedItilSummary,
  type NormalizedKnowbaseItem,
  type NormalizedKnowbaseSummary,
  type NormalizedLocationSummary,
  type NormalizedProblem,
  type NormalizedSearchField,
  type NormalizedSolution,
  type NormalizedSupplierSummary,
  type NormalizedTask,
  type NormalizedTicket,
  type NormalizedTicketLink,
  type NormalizedTicketLinkedItem,
  type NormalizedTicketSummary,
  type NormalizedTimelineItem,
  type NormalizedUser,
  type NormalizedUserConsumables,
  type NormalizedUserSummary,
  type NormalizedValidation,
  type NormalizedWhoAmI,
  type RawSearchCriterionNode,
  type SearchCriterion,
  type SearchLink,
  type TicketSearchOptions,
  type TicketSearchPage,
} from "./types.js";

/** Formate une date ISO (ou déjà locale) en format GLPI local `YYYY-MM-DD HH:MM:SS`. */
export function formatGlpiLocalDate(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  // Déjà au format local GLPI sans fuseau : on normalise simplement le séparateur.
  if (/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/.test(trimmed)) {
    return trimmed.replace("T", " ");
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/** Convertit un statut numérique ou nominal ("new", "assigned", "resolu"...) en code GLPI 1..6. */
export function parseStatusValue(v: number | string): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v >= 1 && v <= 6 ? v : null;
  const trimmed = v.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return n >= 1 && n <= 6 ? n : null;
  }
  const key = norm(trimmed);
  for (const [name, code] of Object.entries(TICKET_STATUS_BY_NAME)) {
    if (norm(name) === key) return code;
  }
  return null;
}

/**
 * Développe les alias de groupes de statuts (`open` → 1..4, `closed` → 5..6)
 * et les valeurs unitaires (codes ou noms). Les valeurs inconnues sont ignorées.
 */
export function expandStatusAlias(v: number | string): number[] {
  if (typeof v === "string") {
    const key = norm(v.trim());
    if (["open", "ouvert", "ouverts", "ouvertes", "en_cours"].includes(key)) return [1, 2, 3, 4];
    if (["closed", "clos", "close", "cloture", "clotures", "ferme", "fermes"].includes(key)) return [5, 6];
  }
  const n = parseStatusValue(v);
  return n === null ? [] : [n];
}

/** Convertit un type numérique ou nominal ("incident", "request", "demande") en code GLPI 1..2. */
export function parseTypeValue(v: number | string): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v >= 1 && v <= 2 ? v : null;
  const trimmed = v.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return n >= 1 && n <= 2 ? n : null;
  }
  const key = norm(trimmed);
  for (const [name, code] of Object.entries(TICKET_TYPE_BY_NAME)) {
    if (norm(name) === key) return code;
  }
  return null;
}

function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function boolFlag(v: unknown): boolean {
  return v === true || v === 1 || v === "1" || v === "true";
}

function boolOrNull(v: unknown): boolean | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v;
  if (v === 1 || v === "1" || v === "true") return true;
  if (v === 0 || v === "0" || v === "false") return false;
  return null;
}

function labeled(v: unknown, map: Record<number, string>, fallback = "Inconnu"): LabeledCode | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return { id: n, label: map[n] ?? `${fallback} (${n})` };
}

function labeledRequired(v: unknown, map: Record<number, string>, def = 0): LabeledCode {
  const n = Number(v ?? def);
  const id = Number.isFinite(n) ? n : def;
  return { id, label: map[id] ?? `Code ${id}` };
}

function fullNameOf(firstname: unknown, realname: unknown): string | null {
  const full = [strOrNull(firstname), strOrNull(realname)].filter(Boolean).join(" ").trim();
  return full || null;
}

/**
 * Couche de service métier GLPI.
 *
 * Agnostique de tout protocole (MCP, HTTP, CLI). Fournit des méthodes typées
 * renvoyant des structures propres, nommées et directement compréhensibles par
 * un humain ou un LLM (aucune clé numérique brute `"1"`, `"4"`, `"5"`, `"12"`).
 */
export class GlpiService {
  readonly fields: SearchFieldMapper;
  readonly resolver: NameResolver;
  readonly options: Required<GlpiServiceOptions>;

  constructor(
    readonly client: GlpiClient,
    options: GlpiServiceOptions = {},
  ) {
    this.options = {
      nameCacheTtlSec: Math.max(0, options.nameCacheTtlSec ?? 600),
      maxNameCacheEntries: Math.max(10, options.maxNameCacheEntries ?? 5000),
      stripHtml: options.stripHtml ?? true,
      includeRaw: options.includeRaw ?? false,
      defaultLimit: Math.max(1, options.defaultLimit ?? 25),
      maxLimit: Math.max(1, options.maxLimit ?? 200),
      readOnly: options.readOnly ?? false,
    };
    this.fields = new SearchFieldMapper(client);
    this.resolver = new NameResolver(
      client,
      this.options.nameCacheTtlSec * 1000,
      this.options.maxNameCacheEntries,
    );
  }

  private serverVersionMajorCache: Promise<number | null> | null = null;

  /**
   * Version majeure du serveur GLPI (ex. 12 pour "12.0.0"), lue via la config
   * GLPI et mise en cache pour la durée du service. `client.version` n'est que
   * la valeur de configuration (et pilote apiPrefix), pas la version serveur.
   */
  private async serverVersionMajor(): Promise<number | null> {
    this.serverVersionMajorCache ??= (async () => {
      try {
        const cfg = await this.client.getGlpiConfig();
        const glpi = (cfg["cfg_glpi"] as Record<string, unknown> | undefined) ?? {};
        const v = glpi["version"];
        if (v !== undefined && v !== null) {
          const m = String(v).match(/^(\d+)/);
          if (m) return Number(m[1]);
        }
      } catch {
        /* best effort */
      }
      try {
        const rows = await this.client.getAllItems("Config");
        const row = rows.find((r) => r["name"] === "version");
        if (row) {
          const m = String(row["value"] ?? "").match(/^(\d+)/);
          if (m) return Number(m[1]);
        }
      } catch {
        /* best effort */
      }
      return null;
    })();
    return this.serverVersionMajorCache;
  }

  private clampLimit(limit?: number): number {
    const raw = limit ?? this.options.defaultLimit;
    return Math.min(this.options.maxLimit, Math.max(1, Math.trunc(raw)));
  }

  private formatContent(raw: unknown): string {
    if (raw === null || raw === undefined) return "";
    return this.options.stripHtml ? stripHtml(raw) : String(raw);
  }

  private maybeRaw<T extends object>(
    obj: T,
    raw: Record<string, unknown>,
  ): T {
    if (this.options.includeRaw) {
      return { ...obj, _raw: raw };
    }
    return obj;
  }

  /**
   * Convertit une cellule de colonne de recherche GLPI (soit un ID numérique,
   * soit déjà un nom textuel) en `NamedRef`.
   */
  private async resolveSearchRef(
    itemtype: string,
    raw: unknown,
    enrich: boolean,
  ): Promise<NamedRef | null> {
    if (raw === null || raw === undefined || raw === "") return null;
    if (typeof raw === "number" || (typeof raw === "string" && /^\d+$/.test(raw.trim()))) {
      const id = Number(raw);
      if (!Number.isInteger(id) || id < 0 || (id === 0 && itemtype !== "Entity")) return null;
      if (!enrich) return { id, name: `#${id}` };
      const name = await this.resolver.label(itemtype, id);
      return { id, name: name ?? `#${id}` };
    }
    const text = strOrNull(raw);
    return text ? { id: null, name: text } : null;
  }

  private async resolveSearchRefs(
    itemtype: string,
    raw: unknown,
    enrich: boolean,
  ): Promise<NamedRef[]> {
    if (raw === null || raw === undefined || raw === "") return [];
    const values = Array.isArray(raw) ? raw : [raw];
    const refs = await Promise.all(values.map((v) => this.resolveSearchRef(itemtype, v, enrich)));
    const seen = new Set<string>();
    const out: NamedRef[] = [];
    for (const r of refs) {
      if (!r) continue;
      const key = r.id !== null ? `id:${r.id}` : `name:${r.name}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(r);
      }
    }
    return out;
  }

  private buildMultiEqualsNode(
    fieldId: number,
    values: Array<string | number>,
    link?: SearchLink,
  ): RawSearchCriterionNode {
    if (values.length === 1) {
      return { field: fieldId, searchtype: "equals", value: String(values[0]), link };
    }
    return {
      link,
      criteria: values.map((v, idx) => ({
        field: fieldId,
        searchtype: "equals",
        value: String(v),
        link: idx > 0 ? "OR" : undefined,
      })),
    };
  }

  private col(row: Record<string, unknown>, id: number | null, fallbackKey?: string): unknown {
    if (id !== null && String(id) in row) return row[String(id)];
    if (fallbackKey && fallbackKey in row) return row[fallbackKey];
    return undefined;
  }

  // ===================== TICKETS =====================

  async getTicket(id: number): Promise<NormalizedTicket> {
    const [raw, ticketUsers, groupTickets] = await Promise.all([
      this.client.getItem("Ticket", id, {
        with_documents: 0,
        with_contracts: 0,
        with_softwares: 0,
      }),
      this.client.getSubItems("Ticket", id, "Ticket_User").catch(() => []),
      this.client.getSubItems("Ticket", id, "Group_Ticket").catch(() => []),
    ]);

    const userIdsByType = (t: TicketUserType): number[] =>
      ticketUsers
        .filter((u) => Number(u["type"]) === t && Number(u["tickets_id"] ?? id) === id)
        .flatMap((u) => idValues(u["users_id"]));
    const groupIdsByType = (t: TicketUserType): number[] =>
      groupTickets
        .filter((g) => Number(g["type"]) === t && Number(g["tickets_id"] ?? id) === id)
        .flatMap((g) => idValues(g["groups_id"]));

    const [
      category,
      entity,
      location,
      requestSource,
      recipient,
      lastUpdater,
      requesters,
      assignees,
      observers,
      requesterGroups,
      assignedGroups,
      observerGroups,
    ] = await Promise.all([
      this.resolver.resolveRef("ITILCategory", raw["itilcategories_id"]),
      this.resolver.resolveRef("Entity", raw["entities_id"]),
      this.resolver.resolveRef("Location", raw["locations_id"]),
      this.resolver.resolveRef("RequestType", raw["requesttypes_id"]),
      this.resolver.resolveRef("User", raw["users_id_recipient"]),
      this.resolver.resolveRef("User", raw["users_id_lastupdater"]),
      this.resolver.resolveRefs("User", userIdsByType(TicketUserType.REQUESTER)),
      this.resolver.resolveRefs("User", userIdsByType(TicketUserType.ASSIGNEE)),
      this.resolver.resolveRefs("User", userIdsByType(TicketUserType.OBSERVER)),
      this.resolver.resolveRefs("Group", groupIdsByType(TicketUserType.REQUESTER)),
      this.resolver.resolveRefs("Group", groupIdsByType(TicketUserType.ASSIGNEE)),
      this.resolver.resolveRefs("Group", groupIdsByType(TicketUserType.OBSERVER)),
    ]);

    return this.maybeRaw(
      {
        id: Number(raw["id"] ?? id),
        title: strOrNull(raw["name"]) ?? "",
        content: this.formatContent(raw["content"]),
        status: labeledRequired(raw["status"], TICKET_STATUS_LABELS, 1),
        type: labeledRequired(raw["type"], TICKET_TYPE_LABELS, 1),
        priority: labeledRequired(raw["priority"], PRIORITY_LABELS, 3),
        urgency: labeledRequired(raw["urgency"], URGENCY_LABELS, 3),
        impact: labeledRequired(raw["impact"], IMPACT_LABELS, 3),
        global_validation: labeledRequired(raw["global_validation"], VALIDATION_STATUS_LABELS, 1),
        category,
        entity,
        location,
        request_source: requestSource,
        recipient,
        last_updater: lastUpdater,
        requesters,
        assignees,
        observers,
        requester_groups: requesterGroups,
        assigned_groups: assignedGroups,
        observer_groups: observerGroups,
        opened_at: strOrNull(raw["date"]),
        created_at: strOrNull(raw["date_creation"]),
        updated_at: strOrNull(raw["date_mod"]),
        solved_at: strOrNull(raw["solvedate"]),
        closed_at: strOrNull(raw["closedate"]),
        time_to_resolve: strOrNull(raw["time_to_resolve"]),
        time_to_own: strOrNull(raw["time_to_own"]),
        action_time_sec: Number(raw["actiontime"] ?? 0) || 0,
        is_deleted: boolFlag(raw["is_deleted"]),
      },
      raw,
    );
  }

  async searchTickets(opts: TicketSearchOptions = {}): Promise<NormalizedTicketSummary[]> {
    return (await this.searchTicketsPage(opts)).tickets;
  }

  /**
   * Recherche de tickets avec métadonnées de pagination (`totalcount`, `has_more`).
   * Tri par défaut : `date_mod DESC` (les tickets récemment modifiés d'abord).
   * `sort`/`order` explicites restent prioritaires. `limit` est plafonné par `maxLimit`.
   */
  async searchTicketsPage(opts: TicketSearchOptions = {}): Promise<TicketSearchPage> {
    const resolveTicketField = (name: string | number): Promise<number | null> => {
      if (typeof name === "number") return Promise.resolve(name);
      const candidates = TICKET_FIELD_ALIASES[name.toLowerCase()];
      if (candidates) return this.fields.resolveFirst("Ticket", candidates);
      return this.fields.resolveFieldId("Ticket", name);
    };

    const nodes: RawSearchCriterionNode[] = [];
    const nextLink = (): SearchLink | undefined => (nodes.length > 0 ? "AND" : undefined);

    for (const c of opts.criteria ?? []) {
      const f = await resolveTicketField(c.field);
      if (f !== null) {
        nodes.push({
          field: f,
          searchtype: c.searchtype ?? "contains",
          value: String(c.value),
          link: nodes.length > 0 ? (c.link ?? "AND") : undefined,
        });
      }
    }

    if (opts.query) {
      const mode = opts.queryIn ?? "title";
      const nameField = await resolveTicketField("name");
      const descField = mode === "title" ? null : await resolveTicketField("content");
      if (mode === "title") {
        if (nameField !== null) {
          nodes.push({ field: nameField, searchtype: "contains", value: opts.query, link: nextLink() });
        }
      } else {
        const crit: RawSearchCriterionNode[] = [];
        if (nameField !== null && mode !== "description") {
          crit.push({ field: nameField, searchtype: "contains", value: opts.query });
        }
        if (descField !== null) {
          crit.push({
            field: descField,
            searchtype: "contains",
            value: opts.query,
            link: crit.length > 0 ? "OR" : undefined,
          });
        }
        const link = nextLink();
        if (crit.length === 1) nodes.push({ ...crit[0]!, link });
        else if (crit.length > 1) nodes.push({ link, criteria: crit });
      }
    }
    if (opts.statuses?.length) {
      const parsed = [...new Set(opts.statuses.flatMap((v) => expandStatusAlias(v)))];
      const f = await resolveTicketField("status");
      if (f !== null && parsed.length > 0) nodes.push(this.buildMultiEqualsNode(f, parsed, nextLink()));
    }
    if (opts.types?.length) {
      const parsed = opts.types.map(parseTypeValue).filter((n): n is number => n !== null);
      const f = await resolveTicketField("type");
      if (f !== null && parsed.length > 0) nodes.push(this.buildMultiEqualsNode(f, parsed, nextLink()));
    }
    if (opts.priorities?.length) {
      const f = await resolveTicketField("priority");
      if (f !== null) nodes.push(this.buildMultiEqualsNode(f, opts.priorities, nextLink()));
    }
    if (opts.urgencies?.length) {
      const f = await resolveTicketField("urgency");
      if (f !== null) nodes.push(this.buildMultiEqualsNode(f, opts.urgencies, nextLink()));
    }
    if (opts.impacts?.length) {
      const f = await resolveTicketField("impact");
      if (f !== null) nodes.push(this.buildMultiEqualsNode(f, opts.impacts, nextLink()));
    }
    let assignedToUserId = opts.assignedToUserId;
    let requesterUserId = opts.requesterUserId;
    let observerUserId = opts.observerUserId;

    if (opts.mine) {
      const me = await this.getCurrentUserId();
      if (me === null) {
        throw new Error("Impossible de déterminer l'utilisateur courant de la session GLPI pour le filtre mine.");
      }
      if (opts.mine === "assignee" && !assignedToUserId) assignedToUserId = me;
      else if (opts.mine === "requester" && !requesterUserId) requesterUserId = me;
      else if (opts.mine === "observer" && !observerUserId) observerUserId = me;
      else if (opts.mine === "any") {
        // Un seul appel pour « tous rôles confondus » : OR assigné / demandeur / observateur.
        const [fAssign, fRequester, fObserver] = await Promise.all([
          resolveTicketField("users_id_assign"),
          resolveTicketField("users_id_recipient"),
          resolveTicketField("users_id_observer"),
        ]);
        const crit: RawSearchCriterionNode[] = [];
        for (const f of [fAssign, fRequester, fObserver]) {
          if (f === null) continue;
          crit.push({ field: f, searchtype: "equals", value: String(me), link: crit.length > 0 ? "OR" : undefined });
        }
        if (crit.length === 1) nodes.push({ ...crit[0]!, link: nextLink() });
        else if (crit.length > 1) nodes.push({ link: nextLink(), criteria: crit });
      }
    }

    if (assignedToUserId) {
      const f = await resolveTicketField("users_id_assign");
      if (f !== null) nodes.push({ field: f, searchtype: "equals", value: String(assignedToUserId), link: nextLink() });
    }
    if (opts.assignedToGroupId) {
      const f = await resolveTicketField("groups_id_assign");
      if (f !== null) nodes.push({ field: f, searchtype: "equals", value: String(opts.assignedToGroupId), link: nextLink() });
    }
    if (requesterUserId) {
      const f = await resolveTicketField("users_id_recipient");
      if (f !== null) nodes.push({ field: f, searchtype: "equals", value: String(requesterUserId), link: nextLink() });
    }
    if (observerUserId) {
      const f = await resolveTicketField("users_id_observer");
      if (f !== null) nodes.push({ field: f, searchtype: "equals", value: String(observerUserId), link: nextLink() });
    }
    if (opts.categoryId) {
      const f = await resolveTicketField("itilcategories_id");
      if (f !== null) nodes.push({ field: f, searchtype: "under", value: String(opts.categoryId), link: nextLink() });
    }
    if (opts.entityId !== undefined) {
      const f = await resolveTicketField("entities_id");
      if (f !== null) nodes.push({ field: f, searchtype: "under", value: String(opts.entityId), link: nextLink() });
    }
    if (opts.dateFrom) {
      const f = await resolveTicketField("date");
      if (f !== null) nodes.push({ field: f, searchtype: "morethan", value: formatGlpiLocalDate(opts.dateFrom), link: nextLink() });
    }
    if (opts.dateTo) {
      const f = await resolveTicketField("date");
      if (f !== null) nodes.push({ field: f, searchtype: "lessthan", value: formatGlpiLocalDate(opts.dateTo), link: nextLink() });
    }
    if (opts.dateSince) {
      const f = await resolveTicketField("date_mod");
      if (f !== null) nodes.push({ field: f, searchtype: "morethan", value: formatGlpiLocalDate(opts.dateSince), link: nextLink() });
    }

    const [
      idCol,
      nameCol,
      statusCol,
      typeCol,
      priorityCol,
      urgencyCol,
      impactCol,
      categoryCol,
      entityCol,
      requesterCol,
      assigneeCol,
      assignGroupCol,
      dateCol,
      dateModCol,
    ] = await Promise.all([
      resolveTicketField("id"),
      resolveTicketField("name"),
      resolveTicketField("status"),
      resolveTicketField("type"),
      resolveTicketField("priority"),
      resolveTicketField("urgency"),
      resolveTicketField("impact"),
      resolveTicketField("itilcategories_id"),
      resolveTicketField("entities_id"),
      resolveTicketField("requester"),
      resolveTicketField("assignee"),
      resolveTicketField("assign_group"),
      resolveTicketField("date"),
      resolveTicketField("date_mod"),
    ]);

    const forcedisplay = [
      idCol,
      nameCol,
      statusCol,
      typeCol,
      priorityCol,
      urgencyCol,
      impactCol,
      categoryCol,
      entityCol,
      requesterCol,
      assigneeCol,
      assignGroupCol,
      dateCol,
      dateModCol,
    ].filter((n): n is number => n !== null);

    // Tri par défaut : dernière modification décroissante (GLPI trie par id ASC sinon).
    // Un champ de tri inconnu retombe sur date_mod au lieu de repasser en id ASC.
    let sortId = await resolveTicketField(opts.sort ?? "date_mod");
    const sortFallback = opts.sort !== undefined && sortId === null;
    if (sortFallback) sortId = await resolveTicketField("date_mod");
    const limit = this.clampLimit(opts.limit);
    const offset = Math.max(0, Math.trunc(opts.offset ?? 0));
    const enrich = opts.enrich !== false;

    let rows: Array<Record<string, unknown>>;
    let totalcount: number;
    try {
      const page = await this.client.searchWithMeta("Ticket", nodes, {
        forcedisplay,
        range: `${offset}-${offset + limit - 1}`,
        sort: sortId ?? undefined,
        order: opts.order ?? "DESC",
      });
      rows = page.data;
      totalcount = page.totalcount;
    } catch (err) {
      // GLPI renvoie une erreur de range quand offset dépasse le total : page vide propre.
      if (offset === 0) throw err;
      const probe = await this.client.searchWithMeta("Ticket", nodes, {
        forcedisplay: idCol !== null ? [idCol] : [],
        range: "0-0",
        sort: sortId ?? undefined,
        order: opts.order ?? "DESC",
      });
      return { tickets: [], totalcount: probe.totalcount, has_more: false };
    }

    const tickets = await Promise.all(
      rows.map(async (row) => {
        const [category, entity, requesters, assignees, assignedGroups] = await Promise.all([
          this.resolveSearchRef("ITILCategory", this.col(row, categoryCol, "itilcategories_id"), enrich),
          this.resolveSearchRef("Entity", this.col(row, entityCol, "entities_id"), enrich),
          this.resolveSearchRefs("User", this.col(row, requesterCol, "users_id_recipient"), enrich),
          this.resolveSearchRefs("User", this.col(row, assigneeCol, "users_id_assign"), enrich),
          this.resolveSearchRefs("Group", this.col(row, assignGroupCol, "groups_id_assign"), enrich),
        ]);
        const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
        return this.maybeRaw<NormalizedTicketSummary>(
          {
            id: Number.isFinite(idVal) ? idVal : 0,
            title: strOrNull(this.col(row, nameCol, "name")) ?? "",
            status: labeled(this.col(row, statusCol, "status"), TICKET_STATUS_LABELS),
            type: labeled(this.col(row, typeCol, "type"), TICKET_TYPE_LABELS),
            priority: labeled(this.col(row, priorityCol, "priority"), PRIORITY_LABELS),
            urgency: labeled(this.col(row, urgencyCol, "urgency"), URGENCY_LABELS),
            impact: labeled(this.col(row, impactCol, "impact"), IMPACT_LABELS),
            category,
            entity,
            requesters,
            assignees,
            assigned_groups: assignedGroups,
            opened_at: strOrNull(this.col(row, dateCol, "date")),
            updated_at: strOrNull(this.col(row, dateModCol, "date_mod")),
          },
          row,
        );
      }),
    );
    return { tickets, totalcount, has_more: totalcount > offset + tickets.length };
  }

  async getFollowups(ticketId: number, enrich = true): Promise<NormalizedFollowup[]> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "ITILFollowup");
    return Promise.all(
      rows.map(async (r) => {
        const isPrivate = boolFlag(r["is_private"]);
        const [author, editor, requestSource] = enrich
          ? await Promise.all([
              this.resolver.resolveRef("User", r["users_id"]),
              this.resolver.resolveRef("User", r["users_id_editor"]),
              this.resolver.resolveRef("RequestType", r["requesttypes_id"]),
            ])
          : [null, null, null];
        return this.maybeRaw<NormalizedFollowup>(
          {
            id: Number(r["id"] ?? 0),
            ticket_id: Number(r["items_id"] ?? ticketId),
            date: strOrNull(r["date"] ?? r["date_creation"]),
            updated_at: strOrNull(r["date_mod"]),
            author,
            editor,
            is_private: isPrivate,
            visibility: isPrivate ? "private" : "public",
            heading: isPrivate ? "Note privée" : "Suivi",
            request_source: requestSource,
            content: this.formatContent(r["content"]),
          },
          r,
        );
      }),
    );
  }

  async getTasks(ticketId: number, enrich = true): Promise<NormalizedTask[]> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "TicketTask");
    return Promise.all(
      rows.map(async (r) => {
        const isPrivate = boolFlag(r["is_private"]);
        const [author, editor, techAssigned, groupAssigned, category] = enrich
          ? await Promise.all([
              this.resolver.resolveRef("User", r["users_id"]),
              this.resolver.resolveRef("User", r["users_id_editor"]),
              this.resolver.resolveRef("User", r["users_id_tech"]),
              this.resolver.resolveRef("Group", r["groups_id_tech"]),
              this.resolver.resolveRef("TaskCategory", r["taskcategories_id"]),
            ])
          : [null, null, null, null, null];
        return this.maybeRaw<NormalizedTask>(
          {
            id: Number(r["id"] ?? 0),
            ticket_id: Number(r["tickets_id"] ?? ticketId),
            date: strOrNull(r["date"] ?? r["date_creation"]),
            updated_at: strOrNull(r["date_mod"]),
            author,
            editor,
            tech_assigned: techAssigned,
            group_assigned: groupAssigned,
            category,
            state: labeledRequired(r["state"], TASK_STATE_LABELS, 1),
            is_private: isPrivate,
            visibility: isPrivate ? "private" : "public",
            action_time_sec: Number(r["actiontime"] ?? 0) || 0,
            begin: strOrNull(r["begin"]),
            end: strOrNull(r["end"]),
            content: this.formatContent(r["content"]),
          },
          r,
        );
      }),
    );
  }

  async getSolutions(ticketId: number, enrich = true): Promise<NormalizedSolution[]> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "ITILSolution");
    return Promise.all(
      rows.map(async (r) => {
        const [author, approver, solutionType] = enrich
          ? await Promise.all([
              this.resolver.resolveRef("User", r["users_id"]),
              this.resolver.resolveRef("User", r["users_id_approval"]),
              this.resolver.resolveRef("SolutionType", r["solutiontypes_id"]),
            ])
          : [null, null, null];
        return this.maybeRaw<NormalizedSolution>(
          {
            id: Number(r["id"] ?? 0),
            ticket_id: Number(r["items_id"] ?? ticketId),
            date_creation: strOrNull(r["date_creation"]),
            updated_at: strOrNull(r["date_mod"]),
            author,
            approver,
            solution_type: solutionType,
            approval_status: labeledRequired(r["status"], SOLUTION_STATUS_LABELS, 2),
            content: this.formatContent(r["content"]),
          },
          r,
        );
      }),
    );
  }

  async getDocuments(ticketId: number, enrich = true): Promise<NormalizedDocument[]> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "Document_Item");
    return Promise.all(
      rows.map(async (r) => {
        const docId = Number(r["documents_id"] ?? 0);
        let doc: Record<string, unknown> = {};
        if (enrich && docId > 0) {
          doc = await this.client.getItem("Document", docId).catch(() => ({}));
        }
        const author = enrich
          ? await this.resolver.resolveRef("User", r["users_id"] ?? doc["users_id"])
          : null;
        return this.maybeRaw<NormalizedDocument>(
          {
            link_id: Number(r["id"] ?? 0),
            document_id: docId,
            name: strOrNull(doc["name"]),
            filename: strOrNull(doc["filename"]),
            mime: strOrNull(doc["mime"]),
            date_creation: strOrNull(r["date_creation"] ?? doc["date_creation"]),
            author,
          },
          r,
        );
      }),
    );
  }

  async getValidations(ticketId: number): Promise<NormalizedValidation[]> {
    // GLPI expose `TicketValidation` (pas `Ticket_Validation`, qui renvoie HTTP 400).
    const rows = await this.client.getSubItems("Ticket", ticketId, "TicketValidation");
    return Promise.all(rows.map((r) => this.normalizeValidation(r, ticketId)));
  }

  /** Fiche d'une validation unique (TicketValidation) par son id. */
  async getValidation(validationId: number): Promise<NormalizedValidation> {
    const raw = await this.client.getItem("TicketValidation", validationId);
    const row = Array.isArray(raw) ? (raw[0] as Record<string, unknown>) : (raw as Record<string, unknown>);
    return this.normalizeValidation(row, Number(row["tickets_id"] ?? 0));
  }

  private async normalizeValidation(r: Record<string, unknown>, ticketId: number): Promise<NormalizedValidation> {
    // GLPI 11 : la cible est portée par itemtype_target/items_id_target et
    // users_id_validate reste à 0 ; GLPI 10 n'a que users_id_validate.
    const validatorId =
      Number(r["users_id_validate"] ?? 0) > 0
        ? Number(r["users_id_validate"])
        : r["itemtype_target"] === "User" && Number(r["items_id_target"] ?? 0) > 0
          ? Number(r["items_id_target"])
          : null;
    const [requester, validator] = await Promise.all([
      this.resolver.resolveRef("User", r["users_id"]),
      validatorId !== null ? this.resolver.resolveRef("User", validatorId) : Promise.resolve(null),
    ]);
    return this.maybeRaw<NormalizedValidation>(
      {
        id: Number(r["id"] ?? 0),
        ticket_id: Number(r["tickets_id"] ?? ticketId),
        submission_date: strOrNull(r["submission_date"]),
        validation_date: strOrNull(r["validation_date"]),
        requester,
        validator,
        status: labeledRequired(r["status"], VALIDATION_STATUS_LABELS, 2),
        comment_submission: this.formatContent(r["comment_submission"]),
        comment_validation: this.formatContent(r["comment_validation"]),
      },
      r,
    );
  }

  async getTimeline(ticketId: number): Promise<NormalizedTimelineItem[]> {
    const [fups, tasks, sols, docs, vals] = await Promise.all([
      this.getFollowups(ticketId, true),
      this.getTasks(ticketId, true),
      this.getSolutions(ticketId, true),
      this.getDocuments(ticketId, true),
      this.getValidations(ticketId).catch(() => []),
    ]);

    const items: NormalizedTimelineItem[] = [];
    for (const f of fups) {
      items.push({
        kind: "followup",
        id: f.id,
        heading: f.heading,
        date: f.date,
        author: f.author,
        is_private: f.is_private,
        visibility: f.visibility,
        content: f.content,
      });
    }
    for (const t of tasks) {
      items.push({
        kind: "task",
        id: t.id,
        heading: t.is_private ? "Tâche privée" : "Tâche",
        date: t.date,
        author: t.author,
        is_private: t.is_private,
        visibility: t.visibility,
        content: t.content,
        metadata: {
          state: t.state,
          tech_assigned: t.tech_assigned,
          group_assigned: t.group_assigned,
          action_time_sec: t.action_time_sec,
          begin: t.begin,
          end: t.end,
        },
      });
    }
    for (const s of sols) {
      items.push({
        kind: "solution",
        id: s.id,
        heading: "Solution",
        date: s.date_creation,
        author: s.author,
        content: s.content,
        metadata: {
          approval_status: s.approval_status,
          approver: s.approver,
          solution_type: s.solution_type,
        },
      });
    }
    for (const d of docs) {
      items.push({
        kind: "document",
        id: d.document_id || d.link_id,
        heading: "Document",
        date: d.date_creation,
        author: d.author,
        metadata: {
          name: d.name,
          filename: d.filename,
          mime: d.mime,
        },
      });
    }
    for (const v of vals) {
      items.push({
        kind: "validation",
        id: v.id,
        heading: "Validation",
        date: v.submission_date,
        author: v.requester,
        content: v.comment_submission || v.comment_validation,
        metadata: {
          status: v.status,
          validator: v.validator,
          validation_date: v.validation_date,
        },
      });
    }

    items.sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
    return items;
  }

  private annotateHistoryValue(fieldName: string | null, rawVal: string | null): string | null {
    if (rawVal === null || !fieldName) return rawVal;
    const n = Number(rawVal);
    if (!Number.isInteger(n)) return rawVal;
    const f = fieldName.toLowerCase();
    const map =
      f === "status" ? TICKET_STATUS_LABELS
      : f === "priority" ? PRIORITY_LABELS
      : f === "urgency" ? URGENCY_LABELS
      : f === "impact" ? IMPACT_LABELS
      : f === "type" ? TICKET_TYPE_LABELS
      : null;
    if (map && map[n]) return `${n} (${map[n]})`;
    return rawVal;
  }

  async getHistory(ticketId: number): Promise<NormalizedHistoryEntry[]> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "Log");
    return Promise.all(
      rows.map(async (r) => {
        const actionCode = Number(r["linked_action"] ?? 0);
        const optId = Number(r["id_search_option"] ?? 0);
        const opt = optId > 0 ? await this.fields.optionById("Ticket", optId).catch(() => null) : null;
        const fieldKey = opt?.field ?? null;
        const fieldLabel = opt?.name ?? opt?.field ?? null;
        const linkedRaw = strOrNull(r["itemtype_link"]);
        const linkedItemtype = linkedRaw && linkedRaw !== "0" ? linkedRaw : null;
        return this.maybeRaw<NormalizedHistoryEntry>(
          {
            id: Number(r["id"] ?? 0),
            date: strOrNull(r["date_mod"]),
            actor: strOrNull(r["user_name"]),
            action: {
              code: actionCode,
              label: LOG_LINKED_ACTION_LABELS[actionCode] ?? `Action #${actionCode}`,
            },
            field: optId > 0 ? { option_id: optId, name: fieldLabel ?? `Option #${optId}` } : null,
            linked_itemtype: linkedItemtype,
            old_value: this.annotateHistoryValue(fieldKey, strOrNull(r["old_value"])),
            new_value: this.annotateHistoryValue(fieldKey, strOrNull(r["new_value"])),
          },
          r,
        );
      }),
    );
  }

  async getTicketLinkedItems(ticketId: number): Promise<NormalizedTicketLinkedItem[]> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "Item_Ticket");
    return Promise.all(
      rows.map(async (r) => {
        const itemtype = strOrNull(r["itemtype"]) ?? "";
        const itemsId = Number(r["items_id"] ?? 0);
        let name: string | null = null;
        let serial: string | null = null;
        let inventoryNumber: string | null = null;
        if (itemtype && Number.isInteger(itemsId) && itemsId > 0) {
          try {
            const obj = await this.client.getItem(itemtype, itemsId);
            name = strOrNull(obj["name"] ?? obj["completename"]);
            serial = strOrNull(obj["serial"]);
            inventoryNumber = strOrNull(obj["otherserial"]);
          } catch {
            name = await this.resolver.label(itemtype, itemsId);
          }
        }
        return this.maybeRaw<NormalizedTicketLinkedItem>(
          {
            link_id: Number(r["id"] ?? 0),
            ticket_id: Number(r["tickets_id"] ?? ticketId),
            itemtype,
            items_id: itemsId,
            name,
            serial,
            inventory_number: inventoryNumber,
          },
          r,
        );
      }),
    );
  }

  async getTicketLinks(ticketId: number): Promise<NormalizedTicketLink[]> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "Ticket_Ticket");
    return Promise.all(
      rows.map(async (r) => {
        const t1 = Number(r["tickets_id_1"] ?? 0);
        const t2 = Number(r["tickets_id_2"] ?? 0);
        const linkedTicketId = t1 === ticketId ? t2 : t1;
        let linkedTitle: string | null = null;
        let linkedStatus: LabeledCode | null = null;
        if (Number.isInteger(linkedTicketId) && linkedTicketId > 0) {
          try {
            const target = await this.client.getItem("Ticket", linkedTicketId);
            linkedTitle = strOrNull(target["name"]);
            linkedStatus = labeled(target["status"], TICKET_STATUS_LABELS);
          } catch {
            /* best effort */
          }
        }
        return this.maybeRaw<NormalizedTicketLink>(
          {
            link_id: Number(r["id"] ?? 0),
            ticket_id: ticketId,
            linked_ticket_id: linkedTicketId,
            link_type: labeledRequired(r["link"], TICKET_LINK_TYPE_LABELS, TicketLinkType.LINK),
            linked_ticket_title: linkedTitle,
            linked_ticket_status: linkedStatus,
          },
          r,
        );
      }),
    );
  }

  private async getCurrentUserId(): Promise<number | null> {
    const raw = await this.client.getFullSession();
    const session = (raw["session"] as Record<string, unknown> | undefined) ?? raw;
    const n = Number(session["glpiID"]);
    return Number.isInteger(n) && n > 0 ? n : null;
  }

  /** Identité de l'utilisateur GLPI authentifié par la session courante (multi-utilisateur). */
  async whoami(): Promise<NormalizedWhoAmI> {
    const raw = await this.client.getFullSession();
    const session = (raw["session"] as Record<string, unknown> | undefined) ?? raw;

    let profiles: Array<{ id: number; name: string }> = [];
    let entities: Array<{ id: number; name: string }> = [];
    try {
      const pRaw = await this.client.getMyProfiles();
      const list = (pRaw["myprofiles"] as Array<Record<string, unknown>> | undefined) ?? [];
      profiles = list.map((p) => ({ id: Number(p["id"] ?? 0), name: String(p["name"] ?? "") }));
    } catch {
      /* best effort */
    }
    try {
      const eRaw = await this.client.getMyEntities();
      const list = (eRaw["myentities"] as Array<Record<string, unknown>> | undefined) ?? [];
      entities = list.map((e) => ({ id: Number(e["id"] ?? 0), name: String(e["name"] ?? "") }));
    } catch {
      /* best effort */
    }

    const activeProfile = (session["glpiactiveprofile"] as Record<string, unknown> | undefined) ?? {};
    const entityNameMap = new Map(entities.map((e) => [e.id, e.name]));
    const defaultEntityId =
      session["glpidefault_entity"] !== undefined && session["glpidefault_entity"] !== null
        ? Number(session["glpidefault_entity"])
        : null;
    const defaultEntity: NamedRef | null =
      defaultEntityId !== null && Number.isFinite(defaultEntityId)
        ? {
            id: defaultEntityId,
            name:
              entityNameMap.get(defaultEntityId) ??
              (await this.resolver.label("Entity", defaultEntityId)) ??
              `#${defaultEntityId}`,
          }
        : null;

    const rawActiveEntities = Array.isArray(session["glpiactiveentities"])
      ? (session["glpiactiveentities"] as unknown[])
      : [];
    const activeEntities: NamedRef[] = await Promise.all(
      rawActiveEntities
        .map((e) => Number(e))
        .filter((n) => Number.isFinite(n))
        .map(async (id) => ({
          id,
          name: entityNameMap.get(id) ?? (await this.resolver.label("Entity", id)) ?? `#${id}`,
        })),
    );

    const firstname = strOrNull(session["glpifirstname"]);
    const realname = strOrNull(session["glpirealname"]);

    return {
      user_id: session["glpiID"] !== undefined && session["glpiID"] !== null ? Number(session["glpiID"]) : null,
      login: strOrNull(session["glpiname"]),
      firstname,
      realname,
      full_name: fullNameOf(firstname, realname),
      auth_type: labeled(session["glpiauthtype"], AUTH_TYPE_LABELS),
      default_entity: defaultEntity,
      active_profile: {
        id: activeProfile["id"] !== undefined && activeProfile["id"] !== null ? Number(activeProfile["id"]) : null,
        name: strOrNull(activeProfile["name"]),
        interface: strOrNull(activeProfile["interface"]),
      },
      active_entities: activeEntities,
      profiles,
      entities,
      server_time: strOrNull(session["glpi_currenttime"]),
    };
  }

  // ===================== UTILISATEURS / GROUPES / ENTITÉS / CATÉGORIES =====================

  async searchUsers(query?: string, limit?: number): Promise<NormalizedUserSummary[]> {
    const [idCol, loginCol, realnameCol, firstnameCol, emailCol, locCol, activeCol] = await Promise.all([
      this.fields.resolveFieldId("User", "id"),
      this.fields.resolveFieldId("User", "name"),
      this.fields.resolveFieldId("User", "realname"),
      this.fields.resolveFieldId("User", "firstname"),
      this.fields.resolveFieldId("User", "email"),
      this.fields.resolveFirst("User", ["locations_id", "Lieu", "Location"]),
      this.fields.resolveFieldId("User", "is_active"),
    ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query) {
      const searchFields = [loginCol, realnameCol, firstnameCol, emailCol].filter(
        (n): n is number => n !== null,
      );
      if (searchFields.length > 0) {
        nodes.push({
          criteria: searchFields.map((f, idx) => ({
            field: f,
            searchtype: "contains",
            value: query,
            link: idx > 0 ? "OR" : undefined,
          })),
        });
      }
    }

    const forcedisplay = [idCol, loginCol, realnameCol, firstnameCol, emailCol, locCol, activeCol].filter(
      (n): n is number => n !== null,
    );
    const rows = await this.client.search("User", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });

    return rows.map((row) => {
      const firstname = strOrNull(this.col(row, firstnameCol, "firstname"));
      const realname = strOrNull(this.col(row, realnameCol, "realname"));
      const emailRaw = this.col(row, emailCol, "email");
      const email = Array.isArray(emailRaw)
        ? strOrNull(emailRaw.find((e) => strOrNull(e)))
        : strOrNull(emailRaw);
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      return this.maybeRaw<NormalizedUserSummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          login: strOrNull(this.col(row, loginCol, "name")) ?? "",
          firstname,
          realname,
          full_name: fullNameOf(firstname, realname),
          email,
          location: strOrNull(this.col(row, locCol, "location")),
          is_active: boolOrNull(this.col(row, activeCol, "is_active")),
        },
        row,
      );
    });
  }

  async getUser(id: number): Promise<NormalizedUser> {
    const raw = await this.client.getItem("User", id);
    const [
      emailsInfo,
      ldapName,
      defaultProfile,
      defaultEntity,
      location,
      title,
      category,
    ] = await Promise.all([
      this.fetchUserEmails(id),
      this.fetchAuthLdapName(raw, id),
      this.resolver.resolveRef("Profile", raw["profiles_id"]),
      this.resolver.resolveRef("Entity", raw["entities_id"]),
      this.resolver.resolveRef("Location", raw["locations_id"]),
      this.resolver.resolveRef("UserTitle", raw["usertitles_id"]),
      this.resolver.resolveRef("UserCategory", raw["usercategories_id"]),
    ]);

    const authsId = Number(raw["auths_id"] ?? 0);
    const firstname = strOrNull(raw["firstname"]);
    const realname = strOrNull(raw["realname"]);

    return this.maybeRaw<NormalizedUser>(
      {
        id: Number(raw["id"] ?? id),
        login: strOrNull(raw["name"]) ?? "",
        firstname,
        realname,
        full_name: fullNameOf(firstname, realname),
        email: emailsInfo.defaultEmail,
        emails: emailsInfo.emails,
        phone: strOrNull(raw["phone"]),
        phone2: strOrNull(raw["phone2"]),
        mobile: strOrNull(raw["mobile"]),
        is_active: boolFlag(raw["is_active"]),
        is_deleted: boolFlag(raw["is_deleted"]),
        last_login: strOrNull(raw["last_login"]),
        auth_type: labeledRequired(raw["authtype"], AUTH_TYPE_LABELS, 0),
        auth_ldap:
          Number.isInteger(authsId) && authsId > 0
            ? { id: authsId, name: ldapName ?? `#${authsId}` }
            : null,
        user_dn: strOrNull(raw["user_dn"]),
        default_profile: defaultProfile,
        default_entity: defaultEntity,
        location,
        title,
        category,
        registration_number: strOrNull(raw["registration_number"]),
        comment: strOrNull(raw["comment"]),
        updated_at: strOrNull(raw["date_mod"]),
        synced_at: strOrNull(raw["date_sync"]),
      },
      raw,
    );
  }

  private async fetchUserEmails(id: number): Promise<{ emails: string[]; defaultEmail: string | null }> {
    try {
      const rows = await this.client.getSubItems("User", id, "UserEmail");
      const mine = rows.filter((r) => Number(r["users_id"] ?? id) === id);
      const emails = [
        ...new Set(
          mine
            .map((r) => (typeof r["email"] === "string" ? r["email"].trim() : ""))
            .filter((e) => e.length > 0),
        ),
      ];
      if (emails.length === 0) return { emails: [], defaultEmail: null };
      const isDefault = mine.find(
        (r) =>
          Number(r["is_default"]) === 1 &&
          typeof r["email"] === "string" &&
          r["email"].trim().length > 0,
      );
      return {
        emails,
        defaultEmail: ((isDefault?.["email"] as string | undefined) ?? emails[0] ?? "").trim() || null,
      };
    } catch {
      return { emails: [], defaultEmail: null };
    }
  }

  private async fetchAuthLdapName(user: Record<string, unknown>, id: number): Promise<string | null> {
    const authsId = Number(user["auths_id"]);
    if (!Number.isInteger(authsId) || authsId <= 0) return null;
    try {
      const ldapField = await this.fields.resolveByLabel("User", "Annuaire LDAP d'authentification");
      const idField = await this.fields.resolveFieldId("User", "id");
      if (idField === null) return null;
      const rows = await this.client.search(
        "User",
        [{ field: idField, searchtype: "equals", value: String(id) }],
        { forcedisplay: [idField, ldapField], range: "0-0" },
      );
      const row = rows[0] ?? {};
      if (Number(row[String(idField)] ?? id) !== id) return null;
      const direct = row[String(ldapField)];
      let label = typeof direct === "string" ? direct.trim() : "";
      if (!label) {
        for (const [k, v] of Object.entries(row)) {
          if (k === String(ldapField)) continue;
          const s = typeof v === "string" ? v.trim() : "";
          if (s && !/^\d+$/.test(s)) {
            label = s;
            break;
          }
        }
      }
      return label || null;
    } catch {
      return null;
    }
  }

  async getGroup(id: number): Promise<NormalizedGroup> {
    const raw = await this.client.getItem("Group", id);
    const [entity, parentGroup] = await Promise.all([
      this.resolver.resolveRef("Entity", raw["entities_id"]),
      this.resolver.resolveRef("Group", raw["groups_id"]),
    ]);
    return this.maybeRaw<NormalizedGroup>(
      {
        id: Number(raw["id"] ?? id),
        name: strOrNull(raw["name"]) ?? "",
        complete_name: strOrNull(raw["completename"]),
        entity,
        parent_group: parentGroup,
        comment: strOrNull(raw["comment"]),
        roles: {
          requester: boolFlag(raw["is_requester"]),
          assignee: boolFlag(raw["is_assign"]),
          observer: boolFlag(raw["is_watcher"]),
          supervisor: boolFlag(raw["is_manager"]),
          notify: boolFlag(raw["is_notify"]),
        },
        updated_at: strOrNull(raw["date_mod"]),
      },
      raw,
    );
  }

  async searchGroups(query?: string, limit?: number): Promise<NormalizedGroupSummary[]> {
    const [idCol, nameCol, completeCol, entityCol, reqCol, assignCol, watchCol, commentCol] =
      await Promise.all([
        this.fields.resolveFieldId("Group", "id"),
        this.fields.resolveFieldId("Group", "name"),
        this.fields.resolveFieldId("Group", "completename"),
        this.fields.resolveFirst("Group", ["Entité", "Entity", 80]),
        this.fields.resolveFieldId("Group", "is_requester"),
        this.fields.resolveFieldId("Group", "is_assign"),
        this.fields.resolveFieldId("Group", "is_watcher"),
        this.fields.resolveFieldId("Group", "comment"),
      ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query) {
      const f = completeCol ?? nameCol;
      if (f !== null) nodes.push({ field: f, searchtype: "contains", value: query });
    }
    const forcedisplay = [
      idCol,
      completeCol,
      nameCol,
      entityCol,
      reqCol,
      assignCol,
      watchCol,
      commentCol,
    ].filter((n): n is number => n !== null);

    const rows = await this.client.search("Group", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });
    return rows.map((row) => {
      const complete = strOrNull(this.col(row, completeCol, "completename"));
      const name = strOrNull(this.col(row, nameCol, "name")) ?? complete ?? "";
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      return this.maybeRaw<NormalizedGroupSummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          name,
          complete_name: complete,
          entity: strOrNull(this.col(row, entityCol, "entity")),
          is_requester: boolOrNull(this.col(row, reqCol, "is_requester")),
          is_assign: boolOrNull(this.col(row, assignCol, "is_assign")),
          is_watcher: boolOrNull(this.col(row, watchCol, "is_watcher")),
          comment: strOrNull(this.col(row, commentCol, "comment")),
        },
        row,
      );
    });
  }

  async searchEntities(query?: string, limit?: number): Promise<NormalizedEntitySummary[]> {
    const [idCol, nameCol, completeCol, commentCol, townCol, countryCol] = await Promise.all([
      this.fields.resolveFieldId("Entity", "id"),
      this.fields.resolveFieldId("Entity", "name"),
      this.fields.resolveFieldId("Entity", "completename"),
      this.fields.resolveFieldId("Entity", "comment"),
      this.fields.resolveFieldId("Entity", "town"),
      this.fields.resolveFieldId("Entity", "country"),
    ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query) {
      const f = completeCol ?? nameCol;
      if (f !== null) nodes.push({ field: f, searchtype: "contains", value: query });
    }
    const forcedisplay = [idCol, completeCol, nameCol, commentCol, townCol, countryCol].filter(
      (n): n is number => n !== null,
    );
    const rows = await this.client.search("Entity", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });

    return rows.map((row) => {
      const complete = strOrNull(this.col(row, completeCol, "completename"));
      const name = strOrNull(this.col(row, nameCol, "name")) ?? complete ?? "";
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      return this.maybeRaw<NormalizedEntitySummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          name,
          complete_name: complete,
          comment: strOrNull(this.col(row, commentCol, "comment")),
          town: strOrNull(this.col(row, townCol, "town")),
          country: strOrNull(this.col(row, countryCol, "country")),
        },
        row,
      );
    });
  }

  async searchCategories(query?: string, limit?: number): Promise<NormalizedCategorySummary[]> {
    const [idCol, nameCol, completeCol, parentCol, entityCol, commentCol] = await Promise.all([
      this.fields.resolveFieldId("ITILCategory", "id"),
      this.fields.resolveFieldId("ITILCategory", "name"),
      this.fields.resolveFieldId("ITILCategory", "completename"),
      this.fields.resolveFirst("ITILCategory", ["Père", "Parent", 13]),
      this.fields.resolveFirst("ITILCategory", ["Entité", "Entity", 80]),
      this.fields.resolveFieldId("ITILCategory", "comment"),
    ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query) {
      const f = completeCol ?? nameCol;
      if (f !== null) nodes.push({ field: f, searchtype: "contains", value: query });
    }
    const forcedisplay = [idCol, completeCol, nameCol, parentCol, entityCol, commentCol].filter(
      (n): n is number => n !== null,
    );
    const rows = await this.client.search("ITILCategory", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });

    return rows.map((row) => {
      const complete = strOrNull(this.col(row, completeCol, "completename"));
      const name = strOrNull(this.col(row, nameCol, "name")) ?? complete ?? "";
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      return this.maybeRaw<NormalizedCategorySummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          name,
          complete_name: complete,
          parent: strOrNull(this.col(row, parentCol, "parent")),
          entity: strOrNull(this.col(row, entityCol, "entity")),
          comment: strOrNull(this.col(row, commentCol, "comment")),
        },
        row,
      );
    });
  }

  // ===================== MATÉRIELS & CONSOMMABLES =====================

  async searchAssets(
    itemtype: string,
    query?: string,
    limit?: number,
  ): Promise<NormalizedAssetSummary[]> {
    const [
      idCol,
      nameCol,
      serialCol,
      otherSerialCol,
      stateCol,
      typeCol,
      mfgCol,
      modelCol,
      userCol,
      locCol,
      entityCol,
      dateModCol,
    ] = await Promise.all([
      this.fields.resolveFieldId(itemtype, "id"),
      this.fields.resolveFieldId(itemtype, "name"),
      this.fields.resolveFieldId(itemtype, "serial"),
      this.fields.resolveFieldId(itemtype, "otherserial"),
      this.fields.resolveFirst(itemtype, ["Statut", "Status", 31]),
      this.fields.resolveFirst(itemtype, ["Type", 4]),
      this.fields.resolveFirst(itemtype, ["Fabricant", "Manufacturer", 23]),
      this.fields.resolveFirst(itemtype, ["Modèle", "Model", 40]),
      this.fields.resolveFirst(itemtype, ["Utilisateur", "User", 70]),
      this.fields.resolveFirst(itemtype, ["Lieu", "Location", 3]),
      this.fields.resolveFirst(itemtype, ["Entité", "Entity", 80]),
      this.fields.resolveFieldId(itemtype, "date_mod"),
    ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query) {
      const searchFields = [nameCol, serialCol, otherSerialCol].filter(
        (n): n is number => n !== null,
      );
      if (searchFields.length > 0) {
        nodes.push({
          criteria: searchFields.map((f, idx) => ({
            field: f,
            searchtype: "contains",
            value: query,
            link: idx > 0 ? "OR" : undefined,
          })),
        });
      }
    }

    const forcedisplay = [
      idCol,
      nameCol,
      serialCol,
      otherSerialCol,
      stateCol,
      typeCol,
      mfgCol,
      modelCol,
      userCol,
      locCol,
      entityCol,
      dateModCol,
    ].filter((n): n is number => n !== null);

    const rows = await this.client.search(itemtype, nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });

    return Promise.all(
      rows.map(async (row) => {
        const userRef = await this.resolveSearchRef("User", this.col(row, userCol, "user"), true);
        const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
        return this.maybeRaw<NormalizedAssetSummary>(
          {
            id: Number.isFinite(idVal) ? idVal : 0,
            itemtype,
            name: strOrNull(this.col(row, nameCol, "name")) ?? "",
            serial: strOrNull(this.col(row, serialCol, "serial")),
            inventory_number: strOrNull(this.col(row, otherSerialCol, "otherserial")),
            status: strOrNull(this.col(row, stateCol, "status")),
            type: strOrNull(this.col(row, typeCol, "type")),
            manufacturer: strOrNull(this.col(row, mfgCol, "manufacturer")),
            model: strOrNull(this.col(row, modelCol, "model")),
            user: userRef,
            location: strOrNull(this.col(row, locCol, "location")),
            entity: strOrNull(this.col(row, entityCol, "entity")),
            updated_at: strOrNull(this.col(row, dateModCol, "date_mod")),
          },
          row,
        );
      }),
    );
  }

  async getComputer(id: number): Promise<NormalizedComputer> {
    const raw = await this.client.getItem("Computer", id);
    const [status, type, manufacturer, model, user, tech, location, entity, network] =
      await Promise.all([
        this.resolver.resolveRef("State", raw["states_id"]),
        this.resolver.resolveRef("ComputerType", raw["computertypes_id"]),
        this.resolver.resolveRef("Manufacturer", raw["manufacturers_id"]),
        this.resolver.resolveRef("ComputerModel", raw["computermodels_id"]),
        this.resolver.resolveRef("User", raw["users_id"]),
        this.resolver.resolveRef("User", raw["users_id_tech"]),
        this.resolver.resolveRef("Location", raw["locations_id"]),
        this.resolver.resolveRef("Entity", raw["entities_id"]),
        this.resolver.resolveRef("Network", raw["networks_id"]),
      ]);

    return this.maybeRaw<NormalizedComputer>(
      {
        id: Number(raw["id"] ?? id),
        name: strOrNull(raw["name"]) ?? "",
        serial: strOrNull(raw["serial"]),
        inventory_number: strOrNull(raw["otherserial"]),
        status,
        type,
        manufacturer,
        model,
        user,
        tech_in_charge: tech,
        location,
        entity,
        network,
        comment: strOrNull(raw["comment"]),
        last_boot: strOrNull(raw["last_boot"]),
        last_inventory_update: strOrNull(raw["last_inventory_update"]),
        updated_at: strOrNull(raw["date_mod"]),
      },
      raw,
    );
  }

  /** Lecture normalisée générique pour tout type d'actif GLPI (Computer, Monitor, Printer, NetworkEquipment, Phone, Peripheral, Software, Rack...). */
  async getAsset(itemtype: string, id: number): Promise<NormalizedAsset> {
    const raw = await this.client.getItem(itemtype, id);
    const lc = itemtype.toLowerCase();
    const typeField = `${lc}types_id`;
    const modelField = `${lc}models_id`;
    const typeItemtype = `${itemtype}Type`;
    const modelItemtype = `${itemtype}Model`;

    const [
      status,
      type,
      manufacturer,
      model,
      user,
      tech,
      group,
      groupTech,
      location,
      entity,
    ] = await Promise.all([
      this.resolver.resolveRef("State", raw["states_id"]),
      raw[typeField] !== undefined ? this.resolver.resolveRef(typeItemtype, raw[typeField]) : Promise.resolve(null),
      this.resolver.resolveRef("Manufacturer", raw["manufacturers_id"]),
      raw[modelField] !== undefined ? this.resolver.resolveRef(modelItemtype, raw[modelField]) : Promise.resolve(null),
      this.resolver.resolveRef("User", raw["users_id"]),
      this.resolver.resolveRef("User", raw["users_id_tech"]),
      this.resolver.resolveRef("Group", raw["groups_id"]),
      this.resolver.resolveRef("Group", raw["groups_id_tech"]),
      this.resolver.resolveRef("Location", raw["locations_id"]),
      this.resolver.resolveRef("Entity", raw["entities_id"]),
    ]);

    return this.maybeRaw<NormalizedAsset>(
      {
        id: Number(raw["id"] ?? id),
        itemtype,
        name: strOrNull(raw["name"]) ?? "",
        serial: strOrNull(raw["serial"]),
        inventory_number: strOrNull(raw["otherserial"]),
        status,
        type,
        manufacturer,
        model,
        user,
        tech_in_charge: tech,
        group,
        group_tech: groupTech,
        location,
        entity,
        comment: strOrNull(raw["comment"]),
        updated_at: strOrNull(raw["date_mod"]),
        is_deleted: boolFlag(raw["is_deleted"]),
      },
      raw,
    );
  }

  /** Liste les logiciels installés sur un poste (`Computer/{id}/Item_SoftwareVersion`). */
  async getComputerSoftware(computerId: number, limit?: number): Promise<NormalizedInstalledSoftware[]> {
    const max = this.clampLimit(limit);
    const rows = await this.client.getSubItems("Computer", computerId, "Item_SoftwareVersion", {
      range: `0-${max - 1}`,
    });
    return Promise.all(
      rows.slice(0, max).map(async (r) => {
        const versionId = Number(r["softwareversions_id"] ?? 0);
        let versionName: string | null = null;
        let softwareId: number | null = null;
        let softwareName: string | null = null;
        let manufacturer: NamedRef | null = null;

        if (Number.isInteger(versionId) && versionId > 0) {
          try {
            const ver = await this.client.getItem("SoftwareVersion", versionId);
            versionName = strOrNull(ver["name"]);
            const sid = Number(ver["softwares_id"] ?? 0);
            if (Number.isInteger(sid) && sid > 0) {
              softwareId = sid;
              const sw = await this.client.getItem("Software", sid).catch(() => null);
              if (sw) {
                softwareName = strOrNull(sw["name"]);
                manufacturer = await this.resolver.resolveRef("Manufacturer", sw["manufacturers_id"]);
              } else {
                softwareName = await this.resolver.label("Software", sid);
              }
            }
          } catch {
            /* best effort */
          }
        }

        return this.maybeRaw<NormalizedInstalledSoftware>(
          {
            link_id: Number(r["id"] ?? 0),
            software_version_id: versionId,
            version_name: versionName,
            software_id: softwareId,
            software_name: softwareName,
            manufacturer,
            date_install: strOrNull(r["date_install"]),
            is_dynamic: boolFlag(r["is_dynamic"]),
          },
          r,
        );
      }),
    );
  }

  // ===================== BASE DE CONNAISSANCES (KB) =====================

  async searchKnowbase(
    opts: { query?: string; faqOnly?: boolean; limit?: number } = {},
  ): Promise<NormalizedKnowbaseSummary[]> {
    const [idCol, subjectCol, answerCol, faqCol, viewsCol, catCol, authorCol, modCol, createCol] =
      await Promise.all([
        this.fields.resolveFieldId("KnowbaseItem", "id"),
        this.fields.resolveFirst("KnowbaseItem", ["name", "Sujet", "Subject", 1]),
        this.fields.resolveFirst("KnowbaseItem", ["answer", "Contenu", "Content", 7]),
        this.fields.resolveFirst("KnowbaseItem", ["is_faq", "Article de la FAQ", 8]),
        this.fields.resolveFirst("KnowbaseItem", ["view", "Vues", "Views", 9]),
        this.fields.resolveFirst("KnowbaseItem", ["Catégorie", "Category", 79]),
        this.fields.resolveFirst("KnowbaseItem", ["Utilisateur", "User", 70]),
        this.fields.resolveFieldId("KnowbaseItem", "date_mod"),
        this.fields.resolveFieldId("KnowbaseItem", "date_creation"),
      ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (opts.query) {
      const searchFields = [subjectCol, answerCol].filter((n): n is number => n !== null);
      if (searchFields.length > 0) {
        nodes.push({
          criteria: searchFields.map((f, idx) => ({
            field: f,
            searchtype: "contains",
            value: opts.query!,
            link: idx > 0 ? "OR" : undefined,
          })),
        });
      }
    }
    if (opts.faqOnly && faqCol !== null) {
      nodes.push({
        field: faqCol,
        searchtype: "equals",
        value: "1",
        link: nodes.length > 0 ? "AND" : undefined,
      });
    }

    const forcedisplay = [idCol, subjectCol, faqCol, viewsCol, catCol, authorCol, modCol, createCol].filter(
      (n): n is number => n !== null,
    );
    const rows = await this.client.search("KnowbaseItem", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(opts.limit) - 1}`,
      sort: modCol ?? undefined,
      order: "DESC",
    });

    return rows.map((row) => {
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      const viewsRaw = this.col(row, viewsCol, "view");
      const viewsNum = viewsRaw !== undefined && viewsRaw !== null && viewsRaw !== "" ? Number(viewsRaw) : null;
      return this.maybeRaw<NormalizedKnowbaseSummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          subject: strOrNull(this.col(row, subjectCol, "name")) ?? "",
          is_faq: boolOrNull(this.col(row, faqCol, "is_faq")),
          views: viewsNum !== null && Number.isFinite(viewsNum) ? viewsNum : null,
          category: strOrNull(this.col(row, catCol, "category")),
          author: strOrNull(this.col(row, authorCol, "user")),
          updated_at: strOrNull(this.col(row, modCol, "date_mod")),
          created_at: strOrNull(this.col(row, createCol, "date_creation")),
        },
        row,
      );
    });
  }

  async getKnowbaseItem(id: number): Promise<NormalizedKnowbaseItem> {
    const raw = await this.client.getItem("KnowbaseItem", id);
    const author = await this.resolver.resolveRef("User", raw["users_id"]);
    return this.maybeRaw<NormalizedKnowbaseItem>(
      {
        id: Number(raw["id"] ?? id),
        subject: strOrNull(raw["name"]) ?? "",
        answer: this.formatContent(raw["answer"]),
        is_faq: boolFlag(raw["is_faq"]),
        views: Number(raw["view"] ?? 0) || 0,
        author,
        begin_date: strOrNull(raw["begin_date"]),
        end_date: strOrNull(raw["end_date"]),
        created_at: strOrNull(raw["date_creation"]),
        updated_at: strOrNull(raw["date_mod"]),
      },
      raw,
    );
  }

  // ===================== PROBLÈMES & CHANGEMENTS ITIL =====================

  private async searchItil(
    itemtype: "Problem" | "Change",
    statusLabels: Record<number, string>,
    opts: ItilSearchOptions = {},
  ): Promise<NormalizedItilSummary[]> {
    const [idCol, nameCol, statusCol, priorityCol, urgencyCol, impactCol, catCol, entityCol, dateCol, modCol] =
      await Promise.all([
        this.fields.resolveFirst(itemtype, ["id", 2]),
        this.fields.resolveFirst(itemtype, ["name", "Titre", "Title", 1]),
        this.fields.resolveFirst(itemtype, ["status", "Statut", "Status", 12]),
        this.fields.resolveFirst(itemtype, ["priority", "Priorité", "Priority", 3]),
        this.fields.resolveFirst(itemtype, ["urgency", "Urgence", "Urgency", 10]),
        this.fields.resolveFirst(itemtype, ["impact", "Impact", 11]),
        this.fields.resolveFirst(itemtype, ["Catégorie", "Category", "itilcategories_id", 7]),
        this.fields.resolveFirst(itemtype, ["Entité", "Entity", "entities_id", 80]),
        this.fields.resolveFirst(itemtype, ["date", "Date d'ouverture", "Opening date", 15]),
        this.fields.resolveFirst(itemtype, ["date_mod", "Dernière modification", "Last update", 19]),
      ]);

    const nodes: RawSearchCriterionNode[] = [];
    const nextLink = (): SearchLink | undefined => (nodes.length > 0 ? "AND" : undefined);

    if (opts.query && nameCol !== null) {
      nodes.push({ field: nameCol, searchtype: "contains", value: opts.query, link: nextLink() });
    }
    if (opts.statuses?.length && statusCol !== null) {
      const codes = opts.statuses
        .map((s) => (typeof s === "number" ? s : /^\d+$/.test(s.trim()) ? Number(s.trim()) : parseStatusValue(s)))
        .filter((n): n is number => n !== null && Number.isInteger(n));
      if (codes.length > 0) nodes.push(this.buildMultiEqualsNode(statusCol, codes, nextLink()));
    }
    if (opts.priorities?.length && priorityCol !== null) {
      nodes.push(this.buildMultiEqualsNode(priorityCol, opts.priorities, nextLink()));
    }
    if (opts.urgencies?.length && urgencyCol !== null) {
      nodes.push(this.buildMultiEqualsNode(urgencyCol, opts.urgencies, nextLink()));
    }
    if (opts.impacts?.length && impactCol !== null) {
      nodes.push(this.buildMultiEqualsNode(impactCol, opts.impacts, nextLink()));
    }
    if (opts.entityId !== undefined && entityCol !== null) {
      nodes.push({ field: entityCol, searchtype: "under", value: String(opts.entityId), link: nextLink() });
    }
    if (opts.dateFrom && dateCol !== null) {
      nodes.push({ field: dateCol, searchtype: "morethan", value: formatGlpiLocalDate(opts.dateFrom), link: nextLink() });
    }
    if (opts.dateTo && dateCol !== null) {
      nodes.push({ field: dateCol, searchtype: "lessthan", value: formatGlpiLocalDate(opts.dateTo), link: nextLink() });
    }

    const forcedisplay = [
      idCol,
      nameCol,
      statusCol,
      priorityCol,
      urgencyCol,
      impactCol,
      catCol,
      entityCol,
      dateCol,
      modCol,
    ].filter((n): n is number => n !== null);
    const sortId = opts.sort ? await this.fields.resolveFieldId(itemtype, opts.sort) : modCol;
    const rows = await this.client.search(itemtype, nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(opts.limit) - 1}`,
      sort: sortId ?? undefined,
      order: opts.order ?? "DESC",
    });

    const enrich = opts.enrich !== false;
    return Promise.all(
      rows.map(async (row) => {
        const [category, entity] = await Promise.all([
          this.resolveSearchRef("ITILCategory", this.col(row, catCol, "itilcategories_id"), enrich),
          this.resolveSearchRef("Entity", this.col(row, entityCol, "entities_id"), enrich),
        ]);
        const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
        return this.maybeRaw<NormalizedItilSummary>(
          {
            id: Number.isFinite(idVal) ? idVal : 0,
            itemtype,
            title: strOrNull(this.col(row, nameCol, "name")) ?? "",
            status: labeled(this.col(row, statusCol, "status"), statusLabels),
            priority: labeled(this.col(row, priorityCol, "priority"), PRIORITY_LABELS),
            urgency: labeled(this.col(row, urgencyCol, "urgency"), URGENCY_LABELS),
            impact: labeled(this.col(row, impactCol, "impact"), IMPACT_LABELS),
            category,
            entity,
            opened_at: strOrNull(this.col(row, dateCol, "date")),
            updated_at: strOrNull(this.col(row, modCol, "date_mod")),
          },
          row,
        );
      }),
    );
  }

  searchProblems(opts: ItilSearchOptions = {}): Promise<NormalizedItilSummary[]> {
    return this.searchItil("Problem", PROBLEM_STATUS_LABELS, opts);
  }

  async getProblem(id: number): Promise<NormalizedProblem> {
    const raw = await this.client.getItem("Problem", id);
    const [category, entity, recipient, lastUpdater] = await Promise.all([
      this.resolver.resolveRef("ITILCategory", raw["itilcategories_id"]),
      this.resolver.resolveRef("Entity", raw["entities_id"]),
      this.resolver.resolveRef("User", raw["users_id_recipient"]),
      this.resolver.resolveRef("User", raw["users_id_lastupdater"]),
    ]);
    return this.maybeRaw<NormalizedProblem>(
      {
        id: Number(raw["id"] ?? id),
        title: strOrNull(raw["name"]) ?? "",
        content: this.formatContent(raw["content"]),
        status: labeledRequired(raw["status"], PROBLEM_STATUS_LABELS, 1),
        priority: labeledRequired(raw["priority"], PRIORITY_LABELS, 3),
        urgency: labeledRequired(raw["urgency"], URGENCY_LABELS, 3),
        impact: labeledRequired(raw["impact"], IMPACT_LABELS, 3),
        impact_content: this.formatContent(raw["impactcontent"]),
        cause_content: this.formatContent(raw["causecontent"]),
        symptom_content: this.formatContent(raw["symptomcontent"]),
        category,
        entity,
        recipient,
        last_updater: lastUpdater,
        opened_at: strOrNull(raw["date"]),
        solved_at: strOrNull(raw["solvedate"]),
        closed_at: strOrNull(raw["closedate"]),
        updated_at: strOrNull(raw["date_mod"]),
        is_deleted: boolFlag(raw["is_deleted"]),
      },
      raw,
    );
  }

  searchChanges(opts: ItilSearchOptions = {}): Promise<NormalizedItilSummary[]> {
    return this.searchItil("Change", CHANGE_STATUS_LABELS, opts);
  }

  async getChange(id: number): Promise<NormalizedChange> {
    const raw = await this.client.getItem("Change", id);
    const [category, entity, recipient, lastUpdater] = await Promise.all([
      this.resolver.resolveRef("ITILCategory", raw["itilcategories_id"]),
      this.resolver.resolveRef("Entity", raw["entities_id"]),
      this.resolver.resolveRef("User", raw["users_id_recipient"]),
      this.resolver.resolveRef("User", raw["users_id_lastupdater"]),
    ]);
    return this.maybeRaw<NormalizedChange>(
      {
        id: Number(raw["id"] ?? id),
        title: strOrNull(raw["name"]) ?? "",
        content: this.formatContent(raw["content"]),
        status: labeledRequired(raw["status"], CHANGE_STATUS_LABELS, 1),
        priority: labeledRequired(raw["priority"], PRIORITY_LABELS, 3),
        urgency: labeledRequired(raw["urgency"], URGENCY_LABELS, 3),
        impact: labeledRequired(raw["impact"], IMPACT_LABELS, 3),
        global_validation: labeledRequired(raw["global_validation"], VALIDATION_STATUS_LABELS, 1),
        impact_content: this.formatContent(raw["impactcontent"]),
        control_list_content: this.formatContent(raw["controlistcontent"]),
        rollout_plan_content: this.formatContent(raw["rolloutplancontent"]),
        backout_plan_content: this.formatContent(raw["backoutplancontent"]),
        checklist_content: this.formatContent(raw["checklistcontent"]),
        category,
        entity,
        recipient,
        last_updater: lastUpdater,
        opened_at: strOrNull(raw["date"]),
        solved_at: strOrNull(raw["solvedate"]),
        closed_at: strOrNull(raw["closedate"]),
        updated_at: strOrNull(raw["date_mod"]),
        is_deleted: boolFlag(raw["is_deleted"]),
      },
      raw,
    );
  }

  // ===================== RÉFÉRENTIELS COMPLÉMENTAIRES =====================

  async searchLocations(query?: string, limit?: number): Promise<NormalizedLocationSummary[]> {
    const [idCol, nameCol, completeCol, parentCol, entityCol, buildingCol, roomCol, townCol, postcodeCol, commentCol] =
      await Promise.all([
        this.fields.resolveFieldId("Location", "id"),
        this.fields.resolveFieldId("Location", "name"),
        this.fields.resolveFieldId("Location", "completename"),
        this.fields.resolveFirst("Location", ["Père", "Parent", 13]),
        this.fields.resolveFirst("Location", ["Entité", "Entity", 80]),
        this.fields.resolveFieldId("Location", "building"),
        this.fields.resolveFieldId("Location", "room"),
        this.fields.resolveFieldId("Location", "town"),
        this.fields.resolveFieldId("Location", "postcode"),
        this.fields.resolveFieldId("Location", "comment"),
      ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query) {
      const f = completeCol ?? nameCol;
      if (f !== null) nodes.push({ field: f, searchtype: "contains", value: query });
    }
    const forcedisplay = [
      idCol,
      completeCol,
      nameCol,
      parentCol,
      entityCol,
      buildingCol,
      roomCol,
      townCol,
      postcodeCol,
      commentCol,
    ].filter((n): n is number => n !== null);
    const rows = await this.client.search("Location", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });

    return rows.map((row) => {
      const complete = strOrNull(this.col(row, completeCol, "completename"));
      const name = strOrNull(this.col(row, nameCol, "name")) ?? complete ?? "";
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      return this.maybeRaw<NormalizedLocationSummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          name,
          complete_name: complete,
          parent: strOrNull(this.col(row, parentCol, "parent")),
          entity: strOrNull(this.col(row, entityCol, "entity")),
          building: strOrNull(this.col(row, buildingCol, "building")),
          room: strOrNull(this.col(row, roomCol, "room")),
          town: strOrNull(this.col(row, townCol, "town")),
          postcode: strOrNull(this.col(row, postcodeCol, "postcode")),
          comment: strOrNull(this.col(row, commentCol, "comment")),
        },
        row,
      );
    });
  }

  async searchSuppliers(query?: string, limit?: number): Promise<NormalizedSupplierSummary[]> {
    const [idCol, nameCol, typeCol, emailCol, phoneCol, webCol, townCol, countryCol] = await Promise.all([
      this.fields.resolveFieldId("Supplier", "id"),
      this.fields.resolveFieldId("Supplier", "name"),
      this.fields.resolveFirst("Supplier", ["Type de tiers", "Third party type", "Supplier type", 9]),
      this.fields.resolveFieldId("Supplier", "email"),
      this.fields.resolveFieldId("Supplier", "phonenumber"),
      this.fields.resolveFieldId("Supplier", "website"),
      this.fields.resolveFieldId("Supplier", "town"),
      this.fields.resolveFieldId("Supplier", "country"),
    ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query && nameCol !== null) {
      nodes.push({ field: nameCol, searchtype: "contains", value: query });
    }
    const forcedisplay = [idCol, nameCol, typeCol, emailCol, phoneCol, webCol, townCol, countryCol].filter(
      (n): n is number => n !== null,
    );
    const rows = await this.client.search("Supplier", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });

    return rows.map((row) => {
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      return this.maybeRaw<NormalizedSupplierSummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          name: strOrNull(this.col(row, nameCol, "name")) ?? "",
          supplier_type: strOrNull(this.col(row, typeCol, "supplier_type")),
          email: strOrNull(this.col(row, emailCol, "email")),
          phone: strOrNull(this.col(row, phoneCol, "phonenumber")),
          website: strOrNull(this.col(row, webCol, "website")),
          town: strOrNull(this.col(row, townCol, "town")),
          country: strOrNull(this.col(row, countryCol, "country")),
        },
        row,
      );
    });
  }

  async searchContracts(query?: string, limit?: number): Promise<NormalizedContractSummary[]> {
    const [idCol, nameCol, numCol, typeCol, beginCol, durationCol, entityCol, commentCol] = await Promise.all([
      this.fields.resolveFieldId("Contract", "id"),
      this.fields.resolveFieldId("Contract", "name"),
      this.fields.resolveFieldId("Contract", "num"),
      this.fields.resolveFirst("Contract", ["Type de contrat", "Contract type", 4]),
      this.fields.resolveFieldId("Contract", "begin_date"),
      this.fields.resolveFieldId("Contract", "duration"),
      this.fields.resolveFirst("Contract", ["Entité", "Entity", 80]),
      this.fields.resolveFieldId("Contract", "comment"),
    ]);

    const nodes: RawSearchCriterionNode[] = [];
    if (query) {
      const searchFields = [nameCol, numCol].filter((n): n is number => n !== null);
      if (searchFields.length > 0) {
        nodes.push({
          criteria: searchFields.map((f, idx) => ({
            field: f,
            searchtype: "contains",
            value: query,
            link: idx > 0 ? "OR" : undefined,
          })),
        });
      }
    }
    const forcedisplay = [idCol, nameCol, numCol, typeCol, beginCol, durationCol, entityCol, commentCol].filter(
      (n): n is number => n !== null,
    );
    const rows = await this.client.search("Contract", nodes, {
      forcedisplay,
      range: `0-${this.clampLimit(limit) - 1}`,
    });

    return rows.map((row) => {
      const idVal = Number(this.col(row, idCol, "id") ?? row["2"] ?? 0);
      const durRaw = this.col(row, durationCol, "duration");
      const durNum = durRaw !== undefined && durRaw !== null && durRaw !== "" ? Number(durRaw) : null;
      return this.maybeRaw<NormalizedContractSummary>(
        {
          id: Number.isFinite(idVal) ? idVal : 0,
          name: strOrNull(this.col(row, nameCol, "name")) ?? "",
          num: strOrNull(this.col(row, numCol, "num")),
          contract_type: strOrNull(this.col(row, typeCol, "contract_type")),
          begin_date: strOrNull(this.col(row, beginCol, "begin_date")),
          duration_months: durNum !== null && Number.isFinite(durNum) ? durNum : null,
          entity: strOrNull(this.col(row, entityCol, "entity")),
          comment: strOrNull(this.col(row, commentCol, "comment")),
        },
        row,
      );
    });
  }

  /** Liste les options/champs de recherche disponibles sur n'importe quel itemtype GLPI. */
  async getSearchOptions(
    itemtype: string,
    query?: string,
    limit?: number,
  ): Promise<NormalizedSearchField[]> {
    const all = await this.fields.listOptions(itemtype);
    const needle = query ? norm(query) : "";
    const filtered = all
      .filter((o) => {
        if (!needle) return true;
        return (
          (o.name && norm(o.name).includes(needle)) ||
          (o.field && norm(o.field).includes(needle)) ||
          (o.uid && norm(o.uid).includes(needle)) ||
          String(o.id) === query?.trim()
        );
      })
      .sort((a, b) => a.id - b.id);
    const max = limit !== undefined ? this.clampLimit(limit) : Math.min(filtered.length, 100);
    return filtered.slice(0, max).map((o) => ({
      id: o.id,
      name: o.name ?? o.field ?? `#${o.id}`,
      field: o.field ?? null,
      uid: o.uid ?? null,
      table: o.table ?? null,
      datatype: o.datatype ?? null,
    }));
  }

  async getAssetInfo(query: string): Promise<NormalizedAssetInfo> {
    const q = query.trim();
    if (!q) throw new Error("Valeur de recherche vide.");

    // Résolution dynamique des champs identifiants de Computer (serial, otherserial, name).
    const [idCol, serialCol, otherSerialCol, nameCol] = await Promise.all([
      this.fields.resolveFieldId("Computer", "id"),
      this.fields.resolveFieldId("Computer", "serial"),
      this.fields.resolveFieldId("Computer", "otherserial"),
      this.fields.resolveFieldId("Computer", "name"),
    ]);

    let computerId: number | null = null;
    let matchedField: string | null = null;

    const searchOrder: Array<{ label: string; col: number | null }> = [
      { label: "serial", col: serialCol },
      { label: "otherserial", col: otherSerialCol },
      { label: "name", col: nameCol },
    ];
    for (const candidate of searchOrder) {
      if (candidate.col === null) continue;
      try {
        const rows = await this.client.search(
          "Computer",
          [{ field: candidate.col, searchtype: "contains", value: q }],
          { forcedisplay: idCol !== null ? [idCol] : [2], range: "0-4" },
        );
        const first = rows[0];
        if (first) {
          const cid = Number(this.col(first, idCol, "id") ?? first["2"]);
          if (Number.isInteger(cid) && cid > 0) {
            computerId = cid;
            matchedField = candidate.label;
            break;
          }
        }
      } catch {
        /* champ absent selon la version */
      }
    }

    if (computerId === null) {
      return { found: false, query: q };
    }

    const computer = await this.getComputer(computerId);
    const uid = computer.user?.id ?? null;

    // Utilisateur complet
    let user: NormalizedUser | null = null;
    if (uid && uid > 0) {
      user = await this.getUser(uid).catch(() => null);
    }

    // Périphériques liés via Computer_Item
    const linked: NonNullable<NormalizedAssetInfo["linked"]> = {
      monitors: [],
      peripherals: [],
      printers: [],
    };
    try {
      const links = await this.client.getSubItems("Computer", computerId, "Computer_Item");
      const active = links.filter(
        (l) => Number(l["computers_id"]) === computerId && Number(l["is_deleted"] ?? 0) === 0,
      );
      await Promise.all(
        active.map(async (l) => {
          const itemType = String(l["itemtype"] ?? "");
          const itemId = Number(l["items_id"]);
          if (!itemType || !Number.isFinite(itemId)) return;
          const bucket =
            itemType === "Monitor" ? "monitors"
            : itemType === "Printer" ? "printers"
            : itemType === "Peripheral" ? "peripherals"
            : null;
          if (!bucket) return;
          try {
            const obj = await this.client.getItem(itemType, itemId);
            const manufacturer = await this.resolver.resolveRef("Manufacturer", obj["manufacturers_id"]);
            linked[bucket].push({
              id: itemId,
              name: strOrNull(obj["name"]),
              serial: strOrNull(obj["serial"]),
              manufacturer,
            });
          } catch {
            /* best effort */
          }
        }),
      );
    } catch {
      /* Computer_Item inaccessible */
    }

    // Consommables : attribution native + mention du serial en commentaire d'un lot
    const consumables: Array<Record<string, unknown>> = [];
    const seen = new Set<number>();
    const givenField = await this.fields.resolveFieldId("Consumable", "items_id").catch(() => null);
    if (givenField !== null) {
      const collectNative = async (targetId: number, expectedType: "Computer" | "User", via: "computer" | "user") => {
        try {
          const rows = await this.client.search(
            "Consumable",
            [{ field: givenField, searchtype: "equals", value: String(targetId) }],
            { forcedisplay: [2], range: "0-49" },
          );
          for (const r of rows) {
            const unit = await this.describeConsumableUnit(r, via === "computer" ? "device" : "user");
            if (unit.itemtype && unit.itemtype !== expectedType) continue;
            if (!seen.has(unit.id)) {
              seen.add(unit.id);
              consumables.push({ ...unit, via });
            }
          }
        } catch {
          /* best effort */
        }
      };
      await collectNative(computerId, "Computer", "computer");
      if (uid && uid > 0) await collectNative(uid, "User", "user");
    }

    // Mention du serial dans les commentaires d'un lot ConsumableItem
    try {
      const commentField = await this.fields.resolveFieldId("ConsumableItem", "comment");
      const lotIdCol = await this.fields.resolveFieldId("ConsumableItem", "id");
      if (commentField !== null) {
        const rows = await this.client.search(
          "ConsumableItem",
          [{ field: commentField, searchtype: "contains", value: q }],
          { forcedisplay: lotIdCol !== null ? [lotIdCol, 1] : [2, 1], range: "0-49" },
        );
        for (const r of rows) {
          const lotId = Number(this.col(r, lotIdCol, "id") ?? r["2"] ?? 0);
          if (!Number.isInteger(lotId) || lotId <= 0) continue;
          const lot = await this.client.getItem("ConsumableItem", lotId).catch(() => ({} as Record<string, unknown>));
          const [manufacturer, type] = await Promise.all([
            this.resolver.resolveRef("Manufacturer", lot["manufacturers_id"]),
            this.resolver.resolveRef("ConsumableItemType", lot["consumableitemtypes_id"]),
          ]);
          consumables.push({
            via: "comment",
            lot_id: lotId,
            lot_name: strOrNull(lot["name"] ?? r["1"]),
            ref: strOrNull(lot["ref"]),
            manufacturer,
            type,
            comment_excerpt: strOrNull(lot["comment"] ?? r["122"]),
          });
        }
      }
    } catch {
      /* best effort */
    }

    return {
      found: true,
      query: q,
      matched_field: matchedField,
      computer,
      user: user
        ? {
            id: user.id,
            login: user.login,
            full_name: user.full_name,
            email: user.email,
            location: user.location,
          }
        : null,
      linked,
      consumables,
    };
  }

  async getUserConsumables(
    userId: number,
    opts: { includeDevices?: boolean } = {},
  ): Promise<NormalizedUserConsumables> {
    const uid = Number(userId);
    if (!Number.isInteger(uid) || uid <= 0) {
      throw new Error("Identifiant utilisateur GLPI invalide.");
    }

    const user = await this.getUser(uid);
    const givenField = await this.fields.resolveFieldId("Consumable", "items_id");
    if (givenField === null) {
      throw new Error("Champ « Donné à » (items_id) introuvable sur Consumable.");
    }

    const units: NormalizedUserConsumables["consumables"] = [];

    const directRows = await this.client.search(
      "Consumable",
      [{ field: givenField, searchtype: "equals", value: String(uid) }],
      { range: "0-199" },
    );
    for (const row of directRows) {
      const unit = await this.describeConsumableUnit(row, "user");
      if (unit.itemtype === undefined || unit.itemtype === "User") units.push(unit);
    }

    const devices: NormalizedUserConsumables["devices"] = [];
    if (opts.includeDevices !== false) {
      try {
        const userField = await this.fields.resolveByLabel("Computer", "Utilisateur");
        const computers = await this.client.search(
          "Computer",
          [{ field: userField, searchtype: "equals", value: String(uid) }],
          { forcedisplay: [2, 1], range: "0-49" },
        );
        for (const c of computers) {
          const cid = Number(c["2"] ?? c["id"]);
          if (!Number.isInteger(cid) || cid <= 0) continue;
          let device = {
            id: cid,
            name: strOrNull(c["1"] ?? c["name"]),
            serial: null as string | null,
            inventory_number: null as string | null,
          };
          try {
            const full = await this.client.getItem("Computer", cid);
            device = {
              id: cid,
              name: strOrNull(full["name"]) ?? device.name,
              serial: strOrNull(full["serial"]),
              inventory_number: strOrNull(full["otherserial"]),
            };
          } catch {
            /* best effort */
          }
          devices.push(device);
          const rows = await this.client.search(
            "Consumable",
            [{ field: givenField, searchtype: "equals", value: String(cid) }],
            { range: "0-199" },
          );
          for (const row of rows) {
            const unit = await this.describeConsumableUnit(row, "device", device);
            if (unit.itemtype === undefined || unit.itemtype === "Computer") units.push(unit);
          }
        }
      } catch {
        /* champ Utilisateur absent */
      }
    }

    const seen = new Set<number>();
    const consumables = units.filter((u) => {
      if (!Number.isInteger(u.id) || seen.has(u.id)) return false;
      seen.add(u.id);
      return true;
    });

    return {
      found: consumables.length > 0,
      user: {
        id: uid,
        login: user.login,
        firstname: user.firstname,
        realname: user.realname,
        full_name: user.full_name,
        email: user.email,
      },
      devices,
      total: consumables.length,
      direct_count: consumables.filter((u) => u.via === "user").length,
      device_count: consumables.filter((u) => u.via === "device").length,
      consumables,
    };
  }

  private async describeConsumableUnit(
    row: Record<string, unknown>,
    via: "user" | "device",
    device?: { id: number; name: string | null; serial: string | null; inventory_number: string | null },
  ): Promise<NormalizedUserConsumables["consumables"][number]> {
    const id = Number(row["2"] ?? row["id"]);
    const out: NormalizedUserConsumables["consumables"][number] = { id, via };
    if (device) out.device = device;
    if (!Number.isInteger(id) || id <= 0) return out;

    try {
      const full = await this.client.getItem("Consumable", id);
      const itemType = strOrNull(full["itemtype"]);
      out.itemtype = itemType;
      if (itemType && full["items_id"] !== undefined) {
        out.given_to = await this.resolver.resolveRef(itemType, full["items_id"]);
      }
      out.given_at = strOrNull(full["date_out"]);
      out.stock_in_at = strOrNull(full["date_in"]);
      const modelId = Number(full["consumableitems_id"]);
      if (Number.isInteger(modelId) && modelId > 0) {
        try {
          const model = await this.client.getItem("ConsumableItem", modelId);
          const [type, manufacturer] = await Promise.all([
            this.resolver.resolveRef("ConsumableItemType", model["consumableitemtypes_id"]),
            this.resolver.resolveRef("Manufacturer", model["manufacturers_id"]),
          ]);
          out.model = {
            id: modelId,
            name: strOrNull(model["name"]),
            ref: strOrNull(model["ref"]),
            type,
            manufacturer,
          };
        } catch {
          out.model = { id: modelId, name: null, ref: null, type: null, manufacturer: null };
        }
      }
    } catch {
      /* best effort */
    }
    if (out.model === undefined && row["8"] !== undefined) {
      out.model_name = String(row["8"]);
    }
    return out;
  }

  // ===================== INSTANCE INFO =====================

  async getInstanceInfo(): Promise<NormalizedInstanceInfo> {
    let session: Record<string, unknown> = {};
    let sessionError: string | null = null;
    try {
      const raw = await this.client.getFullSession();
      session = (raw["session"] as Record<string, unknown> | undefined) ?? raw;
    } catch (e) {
      sessionError = e instanceof Error ? e.message : String(e);
    }

    let profiles: Array<{ id: number; name: string }> = [];
    let entities: Array<{ id: number; name: string }> = [];
    let glpiVersion: string | null = null;
    let appName: string | null = null;
    let tickets: number | null = null;
    let users: number | null = null;
    let computers: number | null = null;
    let entityCount: number | null = null;

    if (!sessionError) {
      try {
        const raw = await this.client.getMyProfiles();
        const list = (raw["myprofiles"] as Array<Record<string, unknown>> | undefined) ?? [];
        profiles = list.map((p) => ({ id: Number(p["id"] ?? 0), name: String(p["name"] ?? "") }));
      } catch {
        /* best effort */
      }
      try {
        const raw = await this.client.getMyEntities();
        const list = (raw["myentities"] as Array<Record<string, unknown>> | undefined) ?? [];
        entities = list.map((e) => ({ id: Number(e["id"] ?? 0), name: String(e["name"] ?? "") }));
      } catch {
        /* best effort */
      }
      try {
        const cfg = await this.client.getGlpiConfig();
        const glpi = (cfg["cfg_glpi"] as Record<string, unknown> | undefined) ?? {};
        appName = strOrNull(glpi["app_name"]);
        if (glpi["version"] !== undefined && glpi["version"] !== null) {
          glpiVersion = String(glpi["version"]);
        }
      } catch {
        /* best effort */
      }
      if (glpiVersion === null) {
        try {
          const rows = await this.client.getAllItems("Config");
          const v = rows.find((r) => r["name"] === "version");
          glpiVersion = v ? String(v["value"]) : null;
        } catch {
          /* best effort */
        }
      }

      [tickets, users, computers, entityCount] = await Promise.all([
        this.client.countItems("Ticket"),
        this.client.countItems("User"),
        this.client.countItems("Computer"),
        this.client.countItems("Entity"),
      ]);
    }

    const activeProfile = (session["glpiactiveprofile"] as Record<string, unknown> | undefined) ?? {};
    const sessionActive =
      sessionError === null &&
      session["glpiID"] !== undefined &&
      session["glpiID"] !== null;

    const entityNameMap = new Map(entities.map((e) => [e.id, e.name]));
    const defaultEntityId =
      session["glpidefault_entity"] !== undefined && session["glpidefault_entity"] !== null
        ? Number(session["glpidefault_entity"])
        : null;
    const defaultEntity: NamedRef | null =
      defaultEntityId !== null && Number.isFinite(defaultEntityId)
        ? {
            id: defaultEntityId,
            name:
              entityNameMap.get(defaultEntityId) ??
              (sessionActive ? ((await this.resolver.label("Entity", defaultEntityId)) ?? `#${defaultEntityId}`) : `#${defaultEntityId}`),
          }
        : null;

    const rawActiveEntities = Array.isArray(session["glpiactiveentities"])
      ? (session["glpiactiveentities"] as unknown[])
      : [];
    const activeEntities: NamedRef[] = await Promise.all(
      rawActiveEntities
        .map((e) => Number(e))
        .filter((n) => Number.isFinite(n))
        .map(async (id) => ({
          id,
          name:
            entityNameMap.get(id) ??
            (sessionActive ? ((await this.resolver.label("Entity", id)) ?? `#${id}`) : `#${id}`),
        })),
    );

    const firstname = strOrNull(session["glpifirstname"]);
    const realname = strOrNull(session["glpirealname"]);

    return {
      instance: {
        url: this.client.url,
        api_prefix: this.client.apiPrefix,
        api_version: this.client.version,
        auth_mode: this.client.authMode,
        verify_tls: this.client.verifyTls,
        read_only: this.options.readOnly,
        configured: this.client.configured,
        has_app_token: this.client.hasAppToken,
        has_user_token: this.client.hasUserToken,
        glpi_version: glpiVersion,
        app_name: appName,
      },
      session: {
        active: sessionActive,
        error: sessionError,
        user_id: session["glpiID"] !== undefined && session["glpiID"] !== null ? Number(session["glpiID"]) : null,
        login: strOrNull(session["glpiname"]),
        realname,
        firstname,
        full_name: fullNameOf(firstname, realname),
        auth_type: labeled(session["glpiauthtype"], AUTH_TYPE_LABELS),
        default_entity: defaultEntity,
        active_profile: {
          id: activeProfile["id"] !== undefined && activeProfile["id"] !== null ? Number(activeProfile["id"]) : null,
          name: strOrNull(activeProfile["name"]),
          interface: strOrNull(activeProfile["interface"]),
        },
        active_entities: activeEntities,
        server_time: strOrNull(session["glpi_currenttime"]),
        profiles,
        entities,
      },
      fingerprint: {
        tickets,
        users,
        computers,
        entities: entityCount,
      },
    };
  }

  // ===================== ÉCRITURE =====================

  createTicket(fields: Record<string, unknown>): Promise<Array<{ id: number; message?: string }>> {
    const payload: Record<string, unknown> = { ...fields };
    // GLPI POST /Ticket utilise `_users_id_requester` et `_users_id_assign` pour alimenter Ticket_User.
    if (payload["users_id_requester"] !== undefined && payload["_users_id_requester"] === undefined) {
      payload["_users_id_requester"] = payload["users_id_requester"];
      delete payload["users_id_requester"];
    }
    if (payload["users_id_assign"] !== undefined && payload["_users_id_assign"] === undefined) {
      payload["_users_id_assign"] = payload["users_id_assign"];
      delete payload["users_id_assign"];
    }
    if (payload["groups_id_assign"] !== undefined && payload["_groups_id_assign"] === undefined) {
      payload["_groups_id_assign"] = payload["groups_id_assign"];
      delete payload["groups_id_assign"];
    }
    return this.client.addItem("Ticket", [payload]);
  }

  updateTicket(id: number, fields: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.client.updateItem("Ticket", id, fields);
  }

  addFollowup(
    ticketId: number,
    content: string,
    isPrivate = false,
  ): Promise<Array<{ id: number; message?: string }>> {
    const payload = { content, is_private: isPrivate, items_id: ticketId, itemtype: "Ticket" };
    return this.client.addItem("ITILFollowup", [payload]);
  }

  addTask(
    ticketId: number,
    fields: Record<string, unknown>,
  ): Promise<Array<{ id: number; message?: string }>> {
    return this.client.addItem("TicketTask", [{ ...fields, tickets_id: ticketId }]);
  }

  /**
   * Ajoute une solution (`ITILSolution`).
   * En GLPI, `ITILSolution.status` est le statut d'approbation (2=En attente, 3=Approuvée, 4=Refusée),
   * et la création passe automatiquement le ticket en statut 5 (Résolu).
   * Si `closeTicket` (ou `targetStatus = 6`) est demandé, le ticket est ensuite clos.
   */
  async addSolution(
    ticketId: number,
    content: string,
    opts: number | { approvalStatus?: SolutionApprovalStatus; solutionTypeId?: number; closeTicket?: boolean } = {},
  ): Promise<Array<{ id: number; message?: string }>> {
    let approvalStatus = SolutionApprovalStatus.WAITING;
    let solutionTypeId: number | undefined;
    let closeTicket = false;
    if (typeof opts === "number") {
      // Compatibilité historique : 5 (solved) -> 2 (waiting), 6 (closed) -> 3 + close, 2/3/4 -> tel quel.
      if (opts === 2 || opts === 3 || opts === 4) approvalStatus = opts;
      else if (opts === 6) {
        approvalStatus = SolutionApprovalStatus.APPROVED;
        closeTicket = true;
      }
    } else {
      approvalStatus = opts.approvalStatus ?? SolutionApprovalStatus.WAITING;
      solutionTypeId = opts.solutionTypeId;
      closeTicket = opts.closeTicket ?? false;
    }

    const payload: Record<string, unknown> = {
      content,
      items_id: ticketId,
      itemtype: "Ticket",
      status: approvalStatus,
    };
    if (solutionTypeId !== undefined) payload["solutiontypes_id"] = solutionTypeId;
    const res = await this.client.addItem("ITILSolution", [payload]);
    if (closeTicket) {
      await this.client.updateItem("Ticket", ticketId, { status: 6 });
    }
    return res;
  }

  assignTicketUsers(
    ticketId: number,
    userIds: number[],
    type: TicketUserType,
  ): Promise<Array<{ id: number; message?: string }>> {
    const items = userIds.map((users_id) => ({
      tickets_id: ticketId,
      users_id,
      type,
      use_notification: 1,
    }));
    return this.client.addItem("Ticket_User", items);
  }

  assignTicketGroups(
    ticketId: number,
    groupIds: number[],
    type: TicketUserType,
  ): Promise<Array<{ id: number; message?: string }>> {
    const items = groupIds.map((groups_id) => ({
      tickets_id: ticketId,
      groups_id,
      type,
      use_notification: 1,
    }));
    return this.client.addItem("Group_Ticket", items);
  }

  updateFollowup(
    followupId: number,
    fields: { content?: string; is_private?: boolean },
  ): Promise<Record<string, unknown>> {
    const payload: Record<string, unknown> = {};
    if (fields.content !== undefined) payload["content"] = fields.content;
    if (fields.is_private !== undefined) payload["is_private"] = fields.is_private ? 1 : 0;
    return this.client.updateItem("ITILFollowup", followupId, payload);
  }

  updateTask(
    taskId: number,
    fields: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.client.updateItem("TicketTask", taskId, fields);
  }

  async addValidation(
    ticketId: number,
    validatorUserId: number,
    commentSubmission = "",
  ): Promise<Array<{ id: number; message?: string }>> {
    const item: Record<string, unknown> = {
      tickets_id: ticketId,
      users_id_validate: validatorUserId,
      comment_submission: commentSubmission,
    };
    // GLPI >= 11 (dont 12) attend la cible générique ; la version serveur prime
    // sur la valeur de configuration GLPI_VERSION (qui pilote apiPrefix).
    const major = await this.serverVersionMajor();
    const configMajor = Number(String(this.client.version ?? "10").match(/^(\d+)/)?.[1] ?? 10);
    if ((major ?? configMajor) >= 11) {
      item["itemtype_target"] = "User";
      item["items_id_target"] = validatorUserId;
    }
    return this.client.addItem("TicketValidation", [item]);
  }

  updateValidation(
    validationId: number,
    status: ValidationStatus,
    commentValidation = "",
  ): Promise<Record<string, unknown>> {
    return this.client.updateItem("TicketValidation", validationId, {
      status,
      comment_validation: commentValidation,
    });
  }

  linkTicketItem(
    ticketId: number,
    itemtype: string,
    itemsId: number,
  ): Promise<Array<{ id: number; message?: string }>> {
    return this.client.addItem("Item_Ticket", [
      {
        tickets_id: ticketId,
        itemtype,
        items_id: itemsId,
      },
    ]);
  }

  unlinkTicketItem(linkId: number): Promise<unknown> {
    return this.client.deleteItem("Item_Ticket", linkId, true);
  }

  linkTickets(
    ticketId1: number,
    ticketId2: number,
    linkType: TicketLinkType = TicketLinkType.LINK,
  ): Promise<Array<{ id: number; message?: string }>> {
    return this.client.addItem("Ticket_Ticket", [
      {
        tickets_id_1: ticketId1,
        tickets_id_2: ticketId2,
        link: linkType,
      },
    ]);
  }

  async uploadTicketDocument(
    ticketId: number,
    opts: { filename: string; contentBase64: string; name?: string; mimeType?: string },
  ): Promise<{ document_id: number; link_id: number | null; filename: string }> {
    const content = Buffer.from(opts.contentBase64, "base64");
    const docName = (opts.name ?? opts.filename).trim() || opts.filename;
    const uploaded = await this.client.uploadDocument(
      docName,
      opts.filename,
      content,
      opts.mimeType ?? "application/octet-stream",
    );
    let linkId: number | null = null;
    if (uploaded.id > 0) {
      const linked = await this.client.addItem("Document_Item", [
        {
          documents_id: uploaded.id,
          itemtype: "Ticket",
          items_id: ticketId,
        },
      ]);
      const firstId = Number(linked[0]?.id ?? 0);
      linkId = Number.isInteger(firstId) && firstId > 0 ? firstId : null;
    }
    return {
      document_id: uploaded.id,
      link_id: linkId,
      filename: opts.filename,
    };
  }

  async removeTicketUser(
    ticketId: number,
    userId: number,
    type?: TicketUserType,
  ): Promise<{ deleted_ids: number[] }> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "Ticket_User", undefined, {
      cache: false,
    });
    const matches = rows.filter(
      (r) =>
        Number(r["users_id"]) === userId &&
        Number(r["tickets_id"] ?? ticketId) === ticketId &&
        (type === undefined || Number(r["type"]) === type),
    );
    const deletedIds: number[] = [];
    for (const m of matches) {
      const linkId = Number(m["id"] ?? 0);
      if (Number.isInteger(linkId) && linkId > 0) {
        await this.client.deleteItem("Ticket_User", linkId, true);
        deletedIds.push(linkId);
      }
    }
    return { deleted_ids: deletedIds };
  }

  async removeTicketGroup(
    ticketId: number,
    groupId: number,
    type?: TicketUserType,
  ): Promise<{ deleted_ids: number[] }> {
    const rows = await this.client.getSubItems("Ticket", ticketId, "Group_Ticket", undefined, {
      cache: false,
    });
    const matches = rows.filter(
      (r) =>
        Number(r["groups_id"]) === groupId &&
        Number(r["tickets_id"] ?? ticketId) === ticketId &&
        (type === undefined || Number(r["type"]) === type),
    );
    const deletedIds: number[] = [];
    for (const m of matches) {
      const linkId = Number(m["id"] ?? 0);
      if (Number.isInteger(linkId) && linkId > 0) {
        await this.client.deleteItem("Group_Ticket", linkId, true);
        deletedIds.push(linkId);
      }
    }
    return { deleted_ids: deletedIds };
  }

  deleteTicket(ticketId: number, purge = false): Promise<unknown> {
    return this.client.deleteItem("Ticket", ticketId, purge);
  }

  // ===================== HELPEURS DE LIBELLÉS =====================

  statusLabel(v: unknown): string {
    return TICKET_STATUS_LABELS[Number(v)] ?? String(v ?? "—");
  }
  priorityLabel(v: unknown): string {
    return PRIORITY_LABELS[Number(v)] ?? String(v ?? "—");
  }
  urgencyLabel(v: unknown): string {
    return URGENCY_LABELS[Number(v)] ?? String(v ?? "—");
  }
  impactLabel(v: unknown): string {
    return IMPACT_LABELS[Number(v)] ?? String(v ?? "—");
  }
  typeLabel(v: unknown): string {
    return TICKET_TYPE_LABELS[Number(v)] ?? String(v ?? "—");
  }
  solutionStatusLabel(v: unknown): string {
    return SOLUTION_STATUS_LABELS[Number(v)] ?? String(v ?? "—");
  }
  taskStateLabel(v: unknown): string {
    return TASK_STATE_LABELS[Number(v)] ?? String(v ?? "—");
  }
  validationStatusLabel(v: unknown): string {
    return VALIDATION_STATUS_LABELS[Number(v)] ?? String(v ?? "—");
  }
  ticketLinkTypeLabel(v: unknown): string {
    return TICKET_LINK_TYPE_LABELS[Number(v)] ?? String(v ?? "—");
  }
}
