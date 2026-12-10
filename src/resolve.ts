import type { GlpiClient } from "./client.js";
import type { NamedRef } from "./types.js";

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 5000;
const MAX_DEPTH = 8;

const HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  laquo: "«",
  raquo: "»",
  euro: "€",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  eacute: "é",
  egrave: "è",
  ecirc: "ê",
  agrave: "à",
  acirc: "â",
  ccedil: "ç",
  ocirc: "ô",
  ugrave: "ù",
  ucirc: "û",
  icirc: "î",
  iuml: "ï",
};

/** Décode les entités HTML (nommées et numériques) sans dépendance externe. */
export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, ent: string) => {
    if (ent.startsWith("#x") || ent.startsWith("#X")) {
      const cp = Number.parseInt(ent.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    if (ent.startsWith("#")) {
      const cp = Number.parseInt(ent.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    return HTML_ENTITIES[ent.toLowerCase()] ?? match;
  });
}

/**
 * Convertit un contenu HTML GLPI (souvent doublement encodé en `&lt;p&gt;...`)
 * en texte brut lisible par un LLM, en préservant les sauts de ligne et listes.
 */
export function stripHtml(input: unknown): string {
  if (input === null || input === undefined) return "";
  let s = String(input);
  if (!s.trim()) return "";
  // GLPI encode souvent les balises dans le JSON (`&lt;p&gt;...&lt;/p&gt;`)
  if (/&lt;[a-z!/]/i.test(s)) {
    s = decodeHtmlEntities(s);
  }
  s = s
    .replace(/\r\n?/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|tr|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/li>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, "");
  s = decodeHtmlEntities(s);
  return s
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Table « champ porteur d'un *_id » → itemtype GLPI.
 * Volontairement absents : `items_id`, `documents_id`, `tickets_id` (polymorphes ou contextuels).
 */
const ID_FIELD_ITEMTYPE: Array<{ re: RegExp; itemtype: string }> = [
  { re: /^users?_id/, itemtype: "User" },
  { re: /^(author|editor|requester|observer|technician|validator|assign)_id$/, itemtype: "User" },
  { re: /^recipient$/, itemtype: "User" },
  { re: /^profiles_id$/, itemtype: "Profile" },
  { re: /^usertitles_id$/, itemtype: "UserTitle" },
  { re: /^usercategories_id$/, itemtype: "UserCategory" },
  { re: /^groups?_id/, itemtype: "Group" },
  { re: /^entities_id$/, itemtype: "Entity" },
  { re: /^itilcategories_id$/, itemtype: "ITILCategory" },
  { re: /^requesttypes_id$/, itemtype: "RequestType" },
  { re: /^solutiontypes_id$/, itemtype: "SolutionType" },
  { re: /^taskcategories_id$/, itemtype: "TaskCategory" },
  { re: /^locations_id$/, itemtype: "Location" },
  { re: /^states_id$/, itemtype: "State" },
  { re: /^manufacturers_id$/, itemtype: "Manufacturer" },
  { re: /^networks_id$/, itemtype: "Network" },
  { re: /^domains_id$/, itemtype: "Domain" },
  { re: /^suppliers_id$/, itemtype: "Supplier" },
  { re: /^projects_id$/, itemtype: "Project" },
  { re: /^computertypes_id$/, itemtype: "ComputerType" },
  { re: /^computermodels_id$/, itemtype: "ComputerModel" },
  { re: /^monitortypes_id$/, itemtype: "MonitorType" },
  { re: /^monitormodels_id$/, itemtype: "MonitorModel" },
  { re: /^peripheraltypes_id$/, itemtype: "PeripheralType" },
  { re: /^peripheralmodels_id$/, itemtype: "PeripheralModel" },
  { re: /^printertypes_id$/, itemtype: "PrinterType" },
  { re: /^printermodels_id$/, itemtype: "PrinterModel" },
  { re: /^networkequipmenttypes_id$/, itemtype: "NetworkEquipmentType" },
  { re: /^networkequipmentmodels_id$/, itemtype: "NetworkEquipmentModel" },
  { re: /^phonetypes_id$/, itemtype: "PhoneType" },
  { re: /^phonemodels_id$/, itemtype: "PhoneModel" },
  { re: /^consumableitemtypes_id$/, itemtype: "ConsumableItemType" },
  { re: /^consumableitems_id$/, itemtype: "ConsumableItem" },
];

export function fieldToItemtype(field: string): string | null {
  const bare = field.replace(/`/g, "").trim().split(".").pop() ?? "";
  if (!bare) return null;
  for (const { re, itemtype } of ID_FIELD_ITEMTYPE) {
    if (re.test(bare)) return itemtype;
  }
  return null;
}

/** Construit le libellé lisible d'un objet GLPI résolu. */
export function formatLabel(itemtype: string, item: Record<string, unknown>, id: number): string {
  const s = (v: unknown): string => (v === undefined || v === null ? "" : String(v).trim());
  if (itemtype === "User") {
    const login = s(item["name"]);
    const full = [s(item["firstname"]), s(item["realname"])].filter(Boolean).join(" ");
    if (login && full) return `${login} (${full})`;
    return login || full || `#${id}`;
  }
  const name = s(item["completename"]) || s(item["name"]);
  return name || `#${id}`;
}

/** Extrait les identifiants numériques positifs d'une valeur scalaire, chaîne ou liste. */
export function idValues(v: unknown): number[] {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 ? [v] : [];
  if (typeof v === "string" && /^\d+$/.test(v.trim())) {
    const n = Number(v.trim());
    return n > 0 ? [n] : [];
  }
  if (Array.isArray(v)) return v.flatMap(idValues);
  return [];
}

/** Résout et met en cache les libellés d'objets GLPI. */
export class NameResolver {
  private cache = new Map<string, { at: number; p: Promise<string | null> }>();

  constructor(
    private readonly client: GlpiClient,
    private readonly ttlMs = DEFAULT_TTL_MS,
    private readonly maxEntries = DEFAULT_MAX_ENTRIES,
  ) {}

  /** Libellé d'un élément, ou null si introuvable/inaccessible (best effort). */
  label(itemtype: string, id: number): Promise<string | null> {
    if (!Number.isInteger(id)) return Promise.resolve(null);
    // Entité racine = id 0 est valide dans GLPI !
    if (id < 0 || (id === 0 && itemtype !== "Entity")) return Promise.resolve(null);
    const key = `${itemtype}:${id}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.p;
    if (this.cache.size >= this.maxEntries) this.cache.clear();
    const p = this.client
      .getItem(itemtype, id)
      .then((item) => formatLabel(itemtype, item, id))
      .catch(() => null);
    this.cache.set(key, { at: Date.now(), p });
    return p;
  }

  labels(itemtype: string, ids: number[]): Promise<Array<string | null>> {
    return Promise.all(ids.map((id) => this.label(itemtype, id)));
  }

  /** Retourne `{ id, name }` si l'identifiant est renseigné (0 ignoré hors Entity). */
  async resolveRef(itemtype: string, rawId: unknown): Promise<NamedRef | null> {
    if (rawId === null || rawId === undefined || rawId === "") return null;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id < 0 || (id === 0 && itemtype !== "Entity")) return null;
    const name = await this.label(itemtype, id);
    return { id, name: name ?? `#${id}` };
  }

  /** Résout une liste d'identifiants en `NamedRef[]` dédupliqués. */
  async resolveRefs(itemtype: string, rawIds: unknown): Promise<NamedRef[]> {
    const ids = [...new Set(idValues(rawIds))];
    if (ids.length === 0) return [];
    const labels = await this.labels(itemtype, ids);
    return ids.map((id, i) => ({ id, name: labels[i] ?? `#${id}` }));
  }

  clear(): void {
    this.cache.clear();
  }
}

interface Job {
  obj: Record<string, unknown>;
  key: string;
  itemtype: string;
  ids: number[];
}

function collect(
  node: unknown,
  fieldNameOf: ((key: string) => string | null) | null,
  depth: number,
  jobs: Job[],
): void {
  if (depth > MAX_DEPTH || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const el of node) collect(el, fieldNameOf, depth + 1, jobs);
    return;
  }
  const obj = node as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (k.endsWith("_name")) continue;
    const v = obj[k];
    const field = fieldNameOf ? (fieldNameOf(k) ?? k) : k;
    const itemtype = fieldToItemtype(field);
    if (itemtype) {
      const ids = idValues(v);
      if (ids.length === 0 && itemtype === "Entity" && (v === 0 || v === "0")) {
        ids.push(0);
      }
      if (ids.length > 0) {
        jobs.push({ obj, key: k, itemtype, ids });
        continue;
      }
    }
    if (v !== null && typeof v === "object") collect(v, fieldNameOf, depth + 1, jobs);
  }
}

/**
 * Enrichit EN PLACE un objet brut GLPI en ajoutant `<champ>_name` à côté des IDs résolubles.
 */
export async function enrichInPlace(
  resolver: NameResolver,
  root: unknown,
  fieldNameOf: ((key: string) => string | null) | null = null,
): Promise<void> {
  const jobs: Job[] = [];
  collect(root, fieldNameOf, 0, jobs);
  if (jobs.length === 0) return;
  const resolved = await Promise.all(
    jobs.map(async (j) => {
      const labels = await resolver.labels(j.itemtype, j.ids);
      const parts = j.ids.map((id, i) => labels[i] ?? `#${id}`);
      if (parts.every((p) => p.startsWith("#"))) return null;
      return parts.join(" ; ");
    }),
  );
  jobs.forEach((j, i) => {
    const value = resolved[i];
    if (value && j.obj[`${j.key}_name`] === undefined) j.obj[`${j.key}_name`] = value;
  });
}
