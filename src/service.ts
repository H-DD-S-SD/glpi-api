import type { GlpiClient } from "./client.js";
import { NameResolver, idValues, stripHtml } from "./resolve.js";
import { SearchFieldMapper, TICKET_FIELD_ALIASES, norm } from "./searchMap.js";
import {
  AUTH_TYPE_LABELS,
  IMPACT_LABELS,
  LOG_LINKED_ACTION_LABELS,
  PRIORITY_LABELS,
  SOLUTION_STATUS_LABELS,
  SolutionApprovalStatus,
  TASK_STATE_LABELS,
  TICKET_STATUS_BY_NAME,
  TICKET_STATUS_LABELS,
  TICKET_TYPE_BY_NAME,
  TICKET_TYPE_LABELS,
  TicketUserType,
  URGENCY_LABELS,
  VALIDATION_STATUS_LABELS,
  type GlpiServiceOptions,
  type LabeledCode,
  type NamedRef,
  type NormalizedAssetInfo,
  type NormalizedAssetSummary,
  type NormalizedCategorySummary,
  type NormalizedComputer,
  type NormalizedDocument,
  type NormalizedEntitySummary,
  type NormalizedFollowup,
  type NormalizedGroup,
  type NormalizedGroupSummary,
  type NormalizedHistoryEntry,
  type NormalizedInstanceInfo,
  type NormalizedSolution,
  type NormalizedTask,
  type NormalizedTicket,
  type NormalizedTicketSummary,
  type NormalizedTimelineItem,
  type NormalizedUser,
  type NormalizedUserConsumables,
  type NormalizedUserSummary,
  type NormalizedValidation,
  type RawSearchCriterionNode,
  type SearchCriterion,
  type SearchLink,
  type TicketSearchOptions,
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
      const f = await resolveTicketField("name");
      if (f !== null) nodes.push({ field: f, searchtype: "contains", value: opts.query, link: nextLink() });
    }
    if (opts.statuses?.length) {
      const parsed = opts.statuses.map(parseStatusValue).filter((n): n is number => n !== null);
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
    if (opts.assignedToUserId) {
      const f = await resolveTicketField("users_id_assign");
      if (f !== null) nodes.push({ field: f, searchtype: "equals", value: String(opts.assignedToUserId), link: nextLink() });
    }
    if (opts.assignedToGroupId) {
      const f = await resolveTicketField("groups_id_assign");
      if (f !== null) nodes.push({ field: f, searchtype: "equals", value: String(opts.assignedToGroupId), link: nextLink() });
    }
    if (opts.requesterUserId) {
      const f = await resolveTicketField("users_id_recipient");
      if (f !== null) nodes.push({ field: f, searchtype: "equals", value: String(opts.requesterUserId), link: nextLink() });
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

    const sortId = opts.sort ? await resolveTicketField(opts.sort) : undefined;
    const limit = this.clampLimit(opts.limit);
    const rows = await this.client.search("Ticket", nodes, {
      forcedisplay,
      range: `0-${limit - 1}`,
      sort: sortId ?? undefined,
      order: opts.order ?? "DESC",
    });

    const enrich = opts.enrich !== false;
    return Promise.all(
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
    return Promise.all(
      rows.map(async (r) => {
        const [requester, validator] = await Promise.all([
          this.resolver.resolveRef("User", r["users_id"]),
          this.resolver.resolveRef("User", r["users_id_validate"]),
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
      }),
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
}
