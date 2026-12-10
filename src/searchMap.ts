import type { GlpiClient } from "./client.js";
import { fieldToItemtype } from "./resolve.js";

export interface SearchOption {
  id?: number;
  name?: string;
  field?: string;
  uid?: string;
  linkfield?: string;
  table?: string;
  datatype?: string;
}

/** Normalise : minuscules + sans accents ni espaces/soulignés/tirets. */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\s-]/g, "");
}

interface OptionIndex {
  byId: Map<number, SearchOption & { id: number }>;
  byField: Map<string, number>;
  byLabel: Map<string, number>;
  options: Array<SearchOption & { id: number }>;
}

/**
 * Résout les noms de champs et libellés vers les identifiants numériques de
 * `/listSearchOptions/{itemtype}` (et l'inverse pour décoder les résultats).
 */
export class SearchFieldMapper {
  private cache = new Map<string, Promise<OptionIndex>>();

  constructor(private client: GlpiClient) {}

  private loadIndex(itemtype: string): Promise<OptionIndex> {
    return this.client.listSearchOptions(itemtype).then((raw) => {
      const byId = new Map<number, SearchOption & { id: number }>();
      const byField = new Map<string, number>();
      const byLabel = new Map<string, number>();
      const options: Array<SearchOption & { id: number }> = [];
      for (const [idStr, opt] of Object.entries(raw)) {
        if (!opt || typeof opt !== "object") continue;
        const id = opt.id ?? Number(idStr);
        if (!Number.isFinite(id)) continue;
        const entry = { ...opt, id };
        options.push(entry);
        if (!byId.has(id)) byId.set(id, entry);

        const addField = (key: string): void => {
          const k = norm(key);
          if (k && !byField.has(k)) byField.set(k, id);
        };
        if (opt.field) addField(opt.field);
        if (opt.uid) addField(opt.uid);
        if (opt.linkfield) addField(opt.linkfield);
        addField(idStr);
        if (opt.name) {
          const k = norm(opt.name);
          if (k && !byLabel.has(k)) byLabel.set(k, id);
        }
      }
      return { byId, byField, byLabel, options };
    });
  }

  private loader(itemtype: string): Promise<OptionIndex> {
    if (!this.cache.has(itemtype)) {
      this.cache.set(
        itemtype,
        this.loadIndex(itemtype).catch((e) => {
          this.cache.delete(itemtype);
          throw e;
        }),
      );
    }
    return this.cache.get(itemtype)!;
  }

  async resolveFieldId(itemtype: string, name: string | number): Promise<number | null> {
    if (typeof name === "number") return name;
    const trimmed = String(name).trim();
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    const idx = await this.loader(itemtype);
    const key = norm(trimmed);
    return idx.byField.get(key) ?? idx.byLabel.get(key) ?? null;
  }

  /** Essaie plusieurs alias dans l'ordre et renvoie le premier id trouvé. */
  async resolveFirst(itemtype: string, candidates: Array<string | number>): Promise<number | null> {
    for (const c of candidates) {
      const id = await this.resolveFieldId(itemtype, c);
      if (id !== null) return id;
    }
    return null;
  }

  async resolveByLabel(itemtype: string, label: string): Promise<number> {
    const idx = await this.loader(itemtype);
    const key = norm(label);
    const v = idx.byLabel.get(key) ?? idx.byField.get(key);
    if (v === undefined) {
      throw new Error(`Aucune option de recherche "${label}" pour ${itemtype}.`);
    }
    return v;
  }

  async resolveForcedDisplay(itemtype: string, fields: Array<string | number>): Promise<number[]> {
    const out: number[] = [];
    const seen = new Set<number>();
    for (const f of fields) {
      const id = await this.resolveFieldId(itemtype, f);
      if (id !== null && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }

  /** Retourne l'option complète GLPI d'un id numérique de recherche. */
  async optionById(itemtype: string, id: number): Promise<(SearchOption & { id: number }) | null> {
    const idx = await this.loader(itemtype);
    return idx.byId.get(id) ?? null;
  }

  /**
   * Nom de champ GLPI portant l'identifiant d'une option de recherche, ou null.
   * Préfère `linkfield` lorsqu'il correspond à une clé étrangère connue.
   */
  async fieldNameById(itemtype: string, id: number): Promise<string | null> {
    const opt = await this.optionById(itemtype, id);
    if (!opt) return null;
    for (const cand of [opt.linkfield, opt.uid, opt.field]) {
      if (cand && fieldToItemtype(cand)) return cand;
    }
    return opt.field ?? opt.uid ?? opt.name ?? null;
  }

  /** Retourne toutes les options de recherche disponibles pour un itemtype GLPI. */
  async listOptions(itemtype: string): Promise<Array<SearchOption & { id: number }>> {
    const idx = await this.loader(itemtype);
    return idx.options;
  }

  invalidate(itemtype?: string): void {
    if (itemtype) this.cache.delete(itemtype);
    else this.cache.clear();
  }
}

/** Alias sémantiques Tickets (champs exacts ou libellés FR/EN + id fallback GLPI). */
export const TICKET_FIELD_ALIASES: Record<string, Array<string | number>> = {
  id: ["id", 2],
  name: ["name", "Titre", "Title", 1],
  title: ["name", "Titre", "Title", 1],
  status: ["status", "Statut", "Status", 12],
  state: ["status", "Statut", "Status", 12],
  priority: ["priority", "Priorité", "Priority", 3],
  urgency: ["urgency", "Urgence", "Urgency", 10],
  impact: ["impact", "Impact", 11],
  type: ["type", "Type", 14],
  date: ["date", "Date d'ouverture", "Opening date", 15],
  date_mod: ["date_mod", "Dernière modification", "Last update", 19],
  content: ["content", "Description", 21],
  category: ["Catégorie", "Category", "itilcategories_id", 7],
  itilcategories_id: ["Catégorie", "Category", "itilcategories_id", 7],
  requester: ["Demandeur", "Requester", "users_id_recipient", 4],
  requesters: ["Demandeur", "Requester", "users_id_recipient", 4],
  users_id_recipient: ["Demandeur", "Requester", "users_id_recipient", 4],
  observer: ["Observateur", "Observer", "users_id_observer", 66],
  observers: ["Observateur", "Observer", "users_id_observer", 66],
  users_id_observer: ["Observateur", "Observer", "users_id_observer", 66],
  assignee: ["Technicien", "Attribué à - Technicien", "Assigned to - Technician", "users_id_assign", 5],
  assignees: ["Technicien", "Attribué à - Technicien", "Assigned to - Technician", "users_id_assign", 5],
  technician: ["Technicien", "Attribué à - Technicien", "Assigned to - Technician", "users_id_assign", 5],
  users_id_assign: ["Technicien", "Attribué à - Technicien", "Assigned to - Technician", "users_id_assign", 5],
  assign_group: ["Groupe de techniciens", "Attribué à - Groupe", "Assigned to - Technician group", "groups_id_assign", 8],
  technician_group: ["Groupe de techniciens", "Attribué à - Groupe", "Assigned to - Technician group", "groups_id_assign", 8],
  groups_id_assign: ["Groupe de techniciens", "Attribué à - Groupe", "Assigned to - Technician group", "groups_id_assign", 8],
  entity: ["Entité", "Entity", "entities_id", 80],
  entities_id: ["Entité", "Entity", "entities_id", 80],
};
