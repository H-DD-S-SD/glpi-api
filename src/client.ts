import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici";
import { GlpiError, GlpiNotConfiguredError, httpErrorFrom } from "./errors.js";
import type {
  GlpiApiVersion,
  GlpiAuthMode,
  GlpiClientConfig,
  RawSearchCriterionNode,
  SearchMetaResponse,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_TTL_SEC = 30;
const DEFAULT_MAX_CACHE_ENTRIES = 5_000;
const DEFAULT_PROFILE_PREFERENCE = ["super-admin", "admin"];

/**
 * Sérialise récursivement des critères GLPI (y compris les groupes OR imbriqués)
 * dans un `URLSearchParams` compatible `/search/<Itemtype>`.
 */
export function appendSearchCriteria(
  params: URLSearchParams,
  nodes: RawSearchCriterionNode[],
  prefix = "criteria",
): void {
  nodes.forEach((node, index) => {
    const base = `${prefix}[${index}]`;
    if (node.link && index > 0) {
      params.set(`${base}[link]`, node.link);
    }
    if ("criteria" in node) {
      appendSearchCriteria(params, node.criteria, `${base}[criteria]`);
    } else {
      params.set(`${base}[field]`, String(node.field));
      params.set(`${base}[searchtype]`, node.searchtype);
      params.set(`${base}[value]`, node.value);
    }
  });
}

/**
 * Client REST GLPI générique (GLPI 10 `/apirest.php` et GLPI 11 `/api.php/v1`).
 *
 * Couche de transport autonome : gère la session (`initSession` / `killSession`),
 * l'élévation optionnelle de profil/entité, la reconnexion sur 401, le cache de
 * lecture avec invalidation automatique sur écriture, et TLS interne (`undici`).
 */
export class GlpiClient {
  readonly url: string;
  readonly version: GlpiApiVersion;
  readonly apiPrefix: string;
  readonly verifyTls: boolean;
  readonly authMode: GlpiAuthMode = "session";

  private readonly appToken: string;
  private readonly userToken: string;
  private readonly username: string;
  private readonly password: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly autoElevateProfile: boolean;
  private readonly profilePreference: string[];
  private readonly activeEntityId: number | null;
  private readonly activeEntityRecursive: boolean;

  private sessionToken: string | null = null;
  private profileElevated = false;
  private readCache = new Map<string, { at: number; value: unknown }>();
  private readonly insecureDispatcher?: Agent;

  constructor(config: GlpiClientConfig) {
    this.url = config.url.replace(/\/+$/, "");
    this.version = config.version ?? "10";
    this.apiPrefix =
      config.apiPrefix !== undefined && config.apiPrefix.trim() !== ""
        ? (config.apiPrefix.startsWith("/") ? config.apiPrefix : `/${config.apiPrefix}`).replace(/\/+$/, "")
        : this.version === "11"
          ? "/api.php/v1"
          : "/apirest.php";
    this.verifyTls = config.verifyTls ?? false;
    this.appToken = (config.appToken ?? "").trim();
    this.userToken = (config.userToken ?? "").trim();
    this.username = (config.username ?? "").trim();
    this.password = config.password ?? "";
    this.timeoutMs = Math.max(1000, config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.cacheTtlMs = Math.max(0, config.readCacheTtlSec ?? DEFAULT_CACHE_TTL_SEC) * 1000;
    this.maxCacheEntries = Math.max(10, config.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
    this.autoElevateProfile = config.autoElevateProfile ?? true;
    this.profilePreference =
      config.profilePreference && config.profilePreference.length > 0
        ? config.profilePreference
        : DEFAULT_PROFILE_PREFERENCE;
    this.activeEntityId = config.activeEntityId === undefined ? 0 : config.activeEntityId;
    this.activeEntityRecursive = config.activeEntityRecursive ?? true;

    if (!this.verifyTls && this.url.startsWith("https://")) {
      this.insecureDispatcher = new Agent({ connect: { rejectUnauthorized: false } });
    }
  }

  get configured(): boolean {
    return Boolean(this.appToken && (this.userToken || (this.username && this.password)));
  }

  get hasAppToken(): boolean {
    return Boolean(this.appToken);
  }

  get hasUserToken(): boolean {
    return Boolean(this.userToken);
  }

  get readCacheSize(): number {
    return this.readCache.size;
  }

  clearReadCache(): void {
    this.readCache.clear();
  }

  private endpoint(path: string): string {
    return `${this.url}${this.apiPrefix}/${path.replace(/^\/+/, "")}`;
  }

  private async ensureAuth(): Promise<void> {
    if (!this.sessionToken) {
      await this.initSession();
    }
  }

  private async initSession(): Promise<void> {
    if (!this.userToken && !(this.username && this.password)) {
      throw new GlpiNotConfiguredError(
        "Aucun identifiant utilisateur GLPI fourni (définir GLPI_USER_TOKEN, GLPI_USERNAME/GLPI_PASSWORD, ou transmettre la clé user_token via l'en-tête HTTP LibreChat).",
      );
    }

    const authHeader =
      this.userToken.length > 0
        ? `user_token ${this.userToken}`
        : `Basic ${Buffer.from(`${this.username}:${this.password}`).toString("base64")}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: authHeader,
    };
    if (this.appToken) headers["App-Token"] = this.appToken;

    const res = await this.raw("POST", "initSession", { headers });
    const data = await safeBody(res);
    if (!res.ok) {
      throw httpErrorFrom(res.status, data);
    }
    const token =
      data && typeof data === "object" && !Array.isArray(data)
        ? (data as { session_token?: string }).session_token
        : undefined;
    if (!token) {
      throw new GlpiError(
        "GLPI_AUTH_FAILED",
        "GLPI n'a pas retourné de session_token",
        res.status,
        data,
      );
    }
    this.sessionToken = token;
    this.profileElevated = false;
  }

  /**
   * Active le profil le plus privilégié selon `profilePreference` et, si configuré,
   * l'entité active (`activeEntityId` / `activeEntityRecursive`).
   */
  async elevateProfile(): Promise<void> {
    if (this.profileElevated || !this.sessionToken) return;
    if (!this.autoElevateProfile && this.activeEntityId === null) {
      this.profileElevated = true;
      return;
    }
    try {
      if (this.autoElevateProfile) {
        const profiles = await this.request<{ myprofiles?: Array<{ id: number; name: string }> }>(
          "GET",
          "getMyProfiles",
          { skipAuth: true },
        );
        const list = Array.isArray(profiles?.myprofiles) ? profiles.myprofiles : [];
        let pick: { id: number; name: string } | undefined;
        for (const pref of this.profilePreference) {
          const needle = pref.trim().toLowerCase();
          if (!needle) continue;
          pick = list.find((p) => p.name.toLowerCase().includes(needle));
          if (pick) break;
        }
        if (!pick && list.length > 0) {
          pick = list[list.length - 1];
        }
        if (pick) {
          await this.request("POST", "changeActiveProfile", {
            skipAuth: true,
            body: { profiles_id: pick.id },
          }).catch(() => undefined);
        }
      }
      if (this.activeEntityId !== null) {
        await this.request("POST", "changeActiveEntities", {
          skipAuth: true,
          body: {
            entities_id: this.activeEntityId,
            is_recursive: this.activeEntityRecursive,
          },
        }).catch(() => undefined);
      }
      this.profileElevated = true;
    } catch {
      /* best effort : la session reste telle quelle */
    }
  }

  private async raw(
    method: string,
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const url = path.startsWith("http://") || path.startsWith("https://") ? path : this.endpoint(path);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      if (this.insecureDispatcher && url.startsWith("https://")) {
        return (await undiciFetch(url, {
          ...(init as UndiciRequestInit),
          method,
          signal: ctrl.signal,
          dispatcher: this.insecureDispatcher,
        })) as unknown as Response;
      }
      return await fetch(url, { method, ...init, signal: ctrl.signal });
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw new GlpiError(
          "GLPI_TIMEOUT",
          `Délai dépassé (${this.timeoutMs}ms) pour ${method} ${path}`,
        );
      }
      throw new GlpiError("GLPI_NETWORK", `Erreur réseau GLPI : ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private buildSessionHeaders(hasJsonBody: boolean): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.sessionToken) headers["Session-Token"] = this.sessionToken;
    if (this.appToken) headers["App-Token"] = this.appToken;
    if (hasJsonBody) headers["Content-Type"] = "application/json";
    return headers;
  }

  /** Requête authentifiée avec reconnexion automatique sur 401. */
  async request<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    opts: { params?: URLSearchParams; body?: unknown; skipAuth?: boolean } = {},
  ): Promise<T> {
    if (!opts.skipAuth) {
      await this.ensureAuth();
      await this.elevateProfile();
    }

    const hasBody = opts.body !== undefined;
    const body = hasBody ? JSON.stringify(opts.body) : undefined;
    const qs = opts.params && opts.params.toString() ? `?${opts.params.toString()}` : "";

    let res = await this.raw(method, `${path}${qs}`, {
      headers: this.buildSessionHeaders(hasBody),
      body,
    });

    // Une 401 peut venir d'une session expirée : on réinitialise et on retente une fois.
    if (res.status === 401 && !opts.skipAuth && this.sessionToken) {
      this.sessionToken = null;
      this.profileElevated = false;
      await this.ensureAuth();
      await this.elevateProfile();
      res = await this.raw(method, `${path}${qs}`, {
        headers: this.buildSessionHeaders(hasBody),
        body,
      });
    }

    if (!res.ok) {
      throw httpErrorFrom(res.status, await safeBody(res));
    }
    if (res.status === 204) return undefined as unknown as T;
    const parsed = await safeBody(res);
    return parsed as T;
  }

  // ===== Endpoints GLPI =====

  getFullSession(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "getFullSession");
  }

  getMyProfiles(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "getMyProfiles");
  }

  getMyEntities(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "getMyEntities");
  }

  getGlpiConfig(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "getGlpiConfig");
  }

  getAllItems(itemtype: string, params?: Record<string, string | number>): Promise<Array<Record<string, unknown>>> {
    const p = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) p.set(k, String(v));
    return this.request<Array<Record<string, unknown>>>("GET", itemtype, { params: p });
  }

  async countItems(itemtype: string): Promise<number | null> {
    try {
      const r = await this.request<{ totalcount?: number }>("GET", `search/${itemtype}`, {
        params: new URLSearchParams({ range: "0-0" }),
      });
      const n = Number(r?.totalcount);
      return Number.isFinite(n) ? n : null;
    } catch {
      return null;
    }
  }

  private cacheGet<T>(key: string): T | undefined {
    if (this.cacheTtlMs <= 0) return undefined;
    const hit = this.readCache.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at >= this.cacheTtlMs) {
      this.readCache.delete(key);
      return undefined;
    }
    return structuredClone(hit.value) as T;
  }

  private cacheSet(key: string, value: unknown): void {
    if (this.cacheTtlMs <= 0) return;
    if (this.readCache.size >= this.maxCacheEntries) this.readCache.clear();
    this.readCache.set(key, { at: Date.now(), value: structuredClone(value) });
  }

  private invalidateReadCache(): void {
    this.readCache.clear();
  }

  async getItem(
    itemtype: string,
    id: number,
    params?: Record<string, string | number>,
    opts: { cache?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    const p = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) p.set(k, String(v));
    const useCache = opts.cache !== false;
    const key = `GET ${itemtype}/${id}?${p.toString()}`;
    const cached = useCache ? this.cacheGet<Record<string, unknown>>(key) : undefined;
    if (cached !== undefined) return cached;
    const value = await this.request<Record<string, unknown>>("GET", `${itemtype}/${id}`, { params: p });
    if (useCache) this.cacheSet(key, value);
    return value;
  }

  async getSubItems(
    itemtype: string,
    id: number,
    subitemtype: string,
    params?: Record<string, string | number>,
    opts: { cache?: boolean } = {},
  ): Promise<Array<Record<string, unknown>>> {
    const p = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) p.set(k, String(v));
    const useCache = opts.cache !== false;
    const key = `GET ${itemtype}/${id}/${subitemtype}?${p.toString()}`;
    const cached = useCache ? this.cacheGet<Array<Record<string, unknown>>>(key) : undefined;
    if (cached !== undefined) return cached;
    const r = await this.request<Array<Record<string, unknown>> | Record<string, unknown> | undefined>(
      "GET",
      `${itemtype}/${id}/${subitemtype}`,
      { params: p },
    );
    const rows = Array.isArray(r) ? r : r ? [r] : [];
    if (useCache) this.cacheSet(key, rows);
    return rows;
  }

  async listSearchOptions(
    itemtype: string,
  ): Promise<Record<string, { id?: number; name?: string; field?: string; uid?: string; linkfield?: string; table?: string; datatype?: string }>> {
    const key = `GET listSearchOptions/${itemtype}`;
    const cached = this.cacheGet<
      Record<string, { id?: number; name?: string; field?: string; uid?: string; linkfield?: string; table?: string; datatype?: string }>
    >(key);
    if (cached !== undefined) return cached;
    const r = await this.request<
      Record<string, { id?: number; name?: string; field?: string; uid?: string; linkfield?: string; table?: string; datatype?: string }>
    >("GET", `listSearchOptions/${itemtype}`, { params: new URLSearchParams({ raw: "1" }) });
    const value = r || {};
    this.cacheSet(key, value);
    return value;
  }

  async searchWithMeta(
    itemtype: string,
    criteria: RawSearchCriterionNode[],
    opts: {
      forcedisplay?: number[];
      range?: string;
      sort?: number;
      order?: "ASC" | "DESC";
      metacriteria?: unknown[];
    } = {},
  ): Promise<SearchMetaResponse> {
    const p = new URLSearchParams();
    appendSearchCriteria(p, criteria);
    (opts.forcedisplay ?? []).forEach((f, i) => p.set(`forcedisplay[${i}]`, String(f)));
    if (opts.range) p.set("range", opts.range);
    if (opts.sort !== undefined) p.set("sort", String(opts.sort));
    if (opts.order) p.set("order", opts.order);
    if (opts.metacriteria?.length) {
      opts.metacriteria.forEach((mc, i) => p.set(`metacriteria[${i}]`, JSON.stringify(mc)));
    }
    const r = await this.request<{
      data?: Array<Record<string, unknown>>;
      totalcount?: number;
      count?: number;
    }>("GET", `search/${itemtype}`, { params: p });
    const data = Array.isArray(r) ? r : r?.data ?? [];
    const totalcount = Number.isFinite(Number(r?.totalcount)) ? Number(r.totalcount) : data.length;
    const count = Number.isFinite(Number(r?.count)) ? Number(r.count) : data.length;
    return { data, totalcount, count };
  }

  async search(
    itemtype: string,
    criteria: RawSearchCriterionNode[],
    opts: {
      forcedisplay?: number[];
      range?: string;
      sort?: number;
      order?: "ASC" | "DESC";
      metacriteria?: unknown[];
    } = {},
  ): Promise<Array<Record<string, unknown>>> {
    const r = await this.searchWithMeta(itemtype, criteria, opts);
    return r.data;
  }

  async addItem(
    itemtype: string,
    items: Array<Record<string, unknown>>,
  ): Promise<Array<{ id: number; message?: string }>> {
    const r = await this.request<Array<{ id: number; message?: string }> | { id: number; message?: string }>(
      "POST",
      itemtype,
      { body: { input: items } },
    );
    this.invalidateReadCache();
    return Array.isArray(r) ? r : [r];
  }

  async updateItem(
    itemtype: string,
    id: number,
    fields: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const r = await this.request<Record<string, unknown>>("PUT", `${itemtype}/${id}`, {
      body: { input: fields },
    });
    this.invalidateReadCache();
    return r;
  }

  async deleteItem(itemtype: string, id: number, purge = false): Promise<unknown> {
    const p = new URLSearchParams({ force_purge: purge ? "1" : "0" });
    const r = await this.request("DELETE", `${itemtype}/${id}`, { params: p });
    this.invalidateReadCache();
    return r;
  }

  /** Téléverse un document vers GLPI (`POST /Document` multipart). */
  async uploadDocument(
    name: string,
    filename: string,
    content: Uint8Array | Buffer,
    mimeType = "application/octet-stream",
  ): Promise<{ id: number }> {
    await this.ensureAuth();
    await this.elevateProfile();

    const form = new FormData();
    const manifest = { input: { name, _filename: [filename] } };
    form.append("uploadManifest", JSON.stringify(manifest));
    const bytes = new Uint8Array(content);
    form.append("filename[0]", new Blob([bytes], { type: mimeType }), filename);

    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.sessionToken) headers["Session-Token"] = this.sessionToken;
    if (this.appToken) headers["App-Token"] = this.appToken;

    const res = await this.raw("POST", "Document", { body: form, headers });
    const data = await safeBody(res);
    if (!res.ok) throw httpErrorFrom(res.status, data);
    this.invalidateReadCache();
    const obj = Array.isArray(data) ? data[0] : data;
    const id = obj && typeof obj === "object" ? Number((obj as { id?: number }).id ?? 0) : 0;
    return { id };
  }

  /** Invalide la session GLPI courante et libère le pool HTTP. */
  async killSession(): Promise<void> {
    if (this.sessionToken) {
      try {
        await this.request("GET", "killSession", { skipAuth: true });
      } catch {
        /* best effort */
      }
      this.sessionToken = null;
      this.profileElevated = false;
    }
    if (this.insecureDispatcher) {
      await this.insecureDispatcher.close().catch(() => undefined);
    }
  }
}

async function safeBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
