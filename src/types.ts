/** Versions d'API REST GLPI supportées. */
export type GlpiApiVersion = "10" | "11";

/** Modes d'authentification GLPI supportés. */
export type GlpiAuthMode = "session";

/** Configuration autonome du client HTTP GLPI. */
export interface GlpiClientConfig {
  /** URL de base de l'instance GLPI (sans slash final). */
  url: string;
  /** Version GLPI : "10" (/apirest.php) ou "11" (/api.php/v1). Défaut: "10". */
  version?: GlpiApiVersion;
  /** Surcharge explicite du préfixe REST (ex. "/apirest.php" ou "/api.php/v1"). */
  apiPrefix?: string;
  /** App-Token GLPI (Configuration > Générale > API). */
  appToken?: string;
  /** User-Token GLPI (Préférences > Clé API). */
  userToken?: string;
  /** Alternative au userToken : identifiant GLPI. */
  username?: string;
  /** Alternative au userToken : mot de passe GLPI. */
  password?: string;
  /** Vérifier le certificat TLS (défaut: false pour intranet à CA privée). */
  verifyTls?: boolean;
  /** Délai d'expiration des requêtes HTTP en ms (défaut: 15000). */
  timeoutMs?: number;
  /** Durée de vie du cache de lecture en secondes (0 = désactivé, défaut: 30). */
  readCacheTtlSec?: number;
  /** Nombre maximal d'entrées dans le cache de lecture (défaut: 5000). */
  maxCacheEntries?: number;
  /** Élever automatiquement le profil actif après initSession (défaut: true). */
  autoElevateProfile?: boolean;
  /** Ordre de préférence des noms de profils lors de l'élévation (insensible à la casse). */
  profilePreference?: string[];
  /** Entité active à sélectionner après initSession (null = ne pas modifier, défaut: 0). */
  activeEntityId?: number | null;
  /** Activer la récursivité sur les sous-entités lors du changement d'entité (défaut: true). */
  activeEntityRecursive?: boolean;
}

/** Options de la couche service GLPI (normalisation & cache de libellés). */
export interface GlpiServiceOptions {
  /** TTL du cache de résolution d'identifiants -> libellés en secondes (défaut: 600). */
  nameCacheTtlSec?: number;
  /** Plafond d'entrées du cache de libellés (défaut: 5000). */
  maxNameCacheEntries?: number;
  /** Convertir le HTML GLPI (descriptions, suivis, solutions) en texte lisible (défaut: true). */
  stripHtml?: boolean;
  /** Inclure le champ `_raw` contenant l'objet GLPI brut dans les réponses normalisées (défaut: false). */
  includeRaw?: boolean;
  /** Limite par défaut des recherches (défaut: 25). */
  defaultLimit?: number;
  /** Plafond maximal de lignes renvoyées par une recherche (défaut: 200). */
  maxLimit?: number;
  /** Indique si le serveur appelant est en lecture seule (exposé dans getInstanceInfo). */
  readOnly?: boolean;
}

/** Couple identifiant + libellé humain pour toute énumération GLPI. */
export interface LabeledCode {
  id: number;
  label: string;
}

/** Référence vers une entité nommée GLPI (utilisateur, groupe, catégorie, lieu...). */
export interface NamedRef {
  id: number | null;
  name: string;
}

/** Statuts GLPI (Ticket). */
export enum TicketStatus {
  NEW = 1,
  ASSIGNED = 2,
  PROCESSING = 3,
  WAITING = 4,
  SOLVED = 5,
  CLOSED = 6,
}

export const TICKET_STATUS_LABELS: Record<number, string> = {
  1: "Nouveau",
  2: "Affecté",
  3: "En cours",
  4: "En attente",
  5: "Résolu",
  6: "Clos",
};

export const TICKET_STATUS_BY_NAME: Record<string, TicketStatus> = {
  new: TicketStatus.NEW,
  nouveau: TicketStatus.NEW,
  assigned: TicketStatus.ASSIGNED,
  affecte: TicketStatus.ASSIGNED,
  attribue: TicketStatus.ASSIGNED,
  "en cours (attribue)": TicketStatus.ASSIGNED,
  processing: TicketStatus.PROCESSING,
  planifie: TicketStatus.PROCESSING,
  planned: TicketStatus.PROCESSING,
  en_cours: TicketStatus.PROCESSING,
  "en cours (planifie)": TicketStatus.PROCESSING,
  waiting: TicketStatus.WAITING,
  pending: TicketStatus.WAITING,
  en_attente: TicketStatus.WAITING,
  solved: TicketStatus.SOLVED,
  resolu: TicketStatus.SOLVED,
  closed: TicketStatus.CLOSED,
  clos: TicketStatus.CLOSED,
  ferme: TicketStatus.CLOSED,
};

/** Types de ticket. */
export enum TicketType {
  INCIDENT = 1,
  REQUEST = 2,
}

export const TICKET_TYPE_LABELS: Record<number, string> = {
  1: "Incident",
  2: "Demande",
};

export const TICKET_TYPE_BY_NAME: Record<string, TicketType> = {
  incident: TicketType.INCIDENT,
  request: TicketType.REQUEST,
  demande: TicketType.REQUEST,
};

/** Priorités / urgences / impacts (1..6), libellés standards GLPI. */
export const PRIORITY_LABELS: Record<number, string> = {
  1: "Très basse",
  2: "Basse",
  3: "Normale",
  4: "Haute",
  5: "Très haute",
  6: "Critique",
};

export const URGENCY_LABELS: Record<number, string> = {
  1: "Très basse",
  2: "Basse",
  3: "Moyenne",
  4: "Haute",
  5: "Très haute",
  6: "Critique",
};

export const IMPACT_LABELS: Record<number, string> = {
  1: "Très faible",
  2: "Faible",
  3: "Moyen",
  4: "Élevé",
  5: "Très élevé",
  6: "Majeur",
};

/** Types de membre dans Ticket_User et Group_Ticket. */
export enum TicketUserType {
  REQUESTER = 1,
  ASSIGNEE = 2,
  OBSERVER = 3,
}

export const TICKET_USER_TYPE_LABELS: Record<number, string> = {
  1: "Demandeur",
  2: "Technicien assigné",
  3: "Observateur",
};

/** Statuts d'approbation d'une ITILSolution. */
export enum SolutionApprovalStatus {
  WAITING = 2,
  APPROVED = 3,
  REFUSED = 4,
}

export const SOLUTION_STATUS_LABELS: Record<number, string> = {
  1: "Aucune",
  2: "En attente d'approbation",
  3: "Approuvée",
  4: "Refusée",
};

/** États d'une tâche TicketTask. */
export enum TaskState {
  INFO = 0,
  TODO = 1,
  DONE = 2,
}

export const TASK_STATE_LABELS: Record<number, string> = {
  0: "Information",
  1: "À faire",
  2: "Fait",
};

/** Statuts de validation (Ticket.global_validation / TicketValidation.status). */
export enum ValidationStatus {
  NONE = 1,
  WAITING = 2,
  ACCEPTED = 3,
  REFUSED = 4,
}

export const VALIDATION_STATUS_LABELS: Record<number, string> = {
  1: "Aucune",
  2: "En attente",
  3: "Accordée",
  4: "Refusée",
};

/** Types de liens entre tickets (`Ticket_Ticket.link`). */
export enum TicketLinkType {
  LINK = 1,
  DUPLICATE = 2,
  SON_OF = 3,
  PARENT_OF = 4,
}

export const TICKET_LINK_TYPE_LABELS: Record<number, string> = {
  1: "Lié à",
  2: "Doublon de",
  3: "Fils de",
  4: "Parent de",
};

/** Statuts Problème ITIL (`Problem.status`). */
export const PROBLEM_STATUS_LABELS: Record<number, string> = {
  1: "Nouveau",
  2: "Assigné",
  3: "Planifié",
  4: "En attente",
  5: "Résolu",
  6: "Clos",
  7: "Accepté",
  8: "En observation",
};

/** Statuts Changement ITIL (`Change.status`). */
export const CHANGE_STATUS_LABELS: Record<number, string> = {
  1: "Nouveau",
  4: "Évaluation",
  5: "Résolu",
  6: "Clos",
  7: "Accepté",
  8: "Refusé",
  9: "Approbation",
  10: "Qualification",
  11: "Test",
  12: "Appliqué",
  13: "Revue",
  14: "Annulé",
};

/** Modes d'authentification d'un compte GLPI (`User.authtype`). */
export const AUTH_TYPE_LABELS: Record<number, string> = {
  0: "Non défini",
  1: "Base locale GLPI",
  2: "Serveur mail",
  3: "Annuaire LDAP",
  4: "Externe",
  5: "CAS",
  6: "Certificat X509",
  7: "API",
  8: "Cookie",
};

/** Codes `linked_action` de la table `glpi_logs` (classe Log GLPI). */
export const LOG_LINKED_ACTION_LABELS: Record<number, string> = {
  0: "Modification de champ",
  1: "Installation d'un composant",
  2: "Modification d'un composant",
  3: "Suppression d'un composant",
  4: "Installation d'un logiciel",
  5: "Désinstallation d'un logiciel",
  6: "Déconnexion d'un périphérique",
  7: "Connexion d'un périphérique",
  8: "Importation",
  9: "Suppression (corbeille)",
  10: "Restauration",
  11: "Verrouillage",
  12: "Déverrouillage",
  13: "Suppression d'un lien",
  14: "Mise à jour d'un lien",
  15: "Ajout d'un lien",
  16: "Suppression d'un sous-élément",
  17: "Ajout d'un sous-élément",
  18: "Modification d'un sous-élément",
  19: "Suppression d'un sous-élément",
  20: "Création",
  21: "Restauration depuis la corbeille",
  22: "Mise à la corbeille",
  23: "Purge définitive",
  24: "Ajout d'une relation",
  25: "Mise à jour d'une relation",
  26: "Suppression d'une relation",
};

export type SearchLink = "AND" | "OR" | "AND NOT" | "OR NOT";

/** Critère de recherche élémentaire envoyé à `/search/<Itemtype>`. */
export interface RawSearchCriterion {
  field: number;
  searchtype: string;
  value: string;
  link?: SearchLink;
}

/** Groupe de critères imbriqués (nécessaire pour les filtres OR multi-valeurs). */
export interface RawSearchCriterionGroup {
  link?: SearchLink;
  criteria: RawSearchCriterionNode[];
}

export type RawSearchCriterionNode = RawSearchCriterion | RawSearchCriterionGroup;

export interface SearchMetaResponse {
  data: Array<Record<string, unknown>>;
  totalcount: number;
  count: number;
}

export interface SearchCriterion {
  /** Nom de champ lisible, id numérique, ou libellé. */
  field: string | number;
  searchtype?:
    | "contains"
    | "equals"
    | "notequals"
    | "is"
    | "isnot"
    | "under"
    | "notunder"
    | "morethan"
    | "lessthan";
  value: string | number;
  link?: SearchLink;
}

export interface TicketSearchOptions {
  query?: string;
  /** Portée de `query` : titre seul (défaut), description seule, ou les deux (OR). */
  queryIn?: "title" | "description" | "both";
  /** Raccourci multi-utilisateur : filtre automatiquement sur le user_id de la session courante. */
  mine?: "requester" | "assignee" | "observer" | "any";
  statuses?: Array<number | string>;
  types?: Array<number | string>;
  priorities?: number[];
  urgencies?: number[];
  impacts?: number[];
  assignedToUserId?: number;
  assignedToGroupId?: number;
  requesterUserId?: number;
  observerUserId?: number;
  categoryId?: number;
  entityId?: number;
  dateFrom?: string;
  dateTo?: string;
  dateSince?: string;
  limit?: number;
  /** Décalage de pagination (nombre de tickets à ignorer avant `limit`). */
  offset?: number;
  sort?: string;
  order?: "ASC" | "DESC";
  criteria?: SearchCriterion[];
  /**
   * Résolution des identifiants en libellés via NameResolver.
   * Actif par défaut — le collecteur d'événements le désactive pour limiter les appels.
   */
  enrich?: boolean;
}

export interface ItilSearchOptions {
  query?: string;
  statuses?: Array<number | string>;
  priorities?: number[];
  urgencies?: number[];
  impacts?: number[];
  entityId?: number;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  sort?: string;
  order?: "ASC" | "DESC";
  enrich?: boolean;
}

/** Réponse normalisée d'une ligne de recherche de ticket. */
export interface NormalizedTicketSummary {
  id: number;
  title: string;
  status: LabeledCode | null;
  type: LabeledCode | null;
  priority: LabeledCode | null;
  urgency: LabeledCode | null;
  impact: LabeledCode | null;
  category: NamedRef | null;
  entity: NamedRef | null;
  requesters: NamedRef[];
  assignees: NamedRef[];
  assigned_groups: NamedRef[];
  opened_at: string | null;
  updated_at: string | null;
  _raw?: Record<string, unknown>;
}

/** Page de résultats de recherche de tickets avec métadonnées de pagination. */
export interface TicketSearchPage {
  tickets: NormalizedTicketSummary[];
  /** Nombre total de tickets correspondant aux critères (indépendant de `limit`). */
  totalcount: number;
  /** Vrai s'il reste des tickets au-delà de la page courante. */
  has_more: boolean;
}

/** Réponse normalisée d'un ticket complet (`getTicket`). */
export interface NormalizedTicket {
  id: number;
  title: string;
  content: string;
  status: LabeledCode;
  type: LabeledCode;
  priority: LabeledCode;
  urgency: LabeledCode;
  impact: LabeledCode;
  global_validation: LabeledCode;
  category: NamedRef | null;
  entity: NamedRef | null;
  location: NamedRef | null;
  request_source: NamedRef | null;
  recipient: NamedRef | null;
  last_updater: NamedRef | null;
  requesters: NamedRef[];
  assignees: NamedRef[];
  observers: NamedRef[];
  requester_groups: NamedRef[];
  assigned_groups: NamedRef[];
  observer_groups: NamedRef[];
  opened_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  solved_at: string | null;
  closed_at: string | null;
  time_to_resolve: string | null;
  time_to_own: string | null;
  action_time_sec: number;
  is_deleted: boolean;
  _raw?: Record<string, unknown>;
}

export interface NormalizedFollowup {
  id: number;
  ticket_id: number;
  date: string | null;
  updated_at: string | null;
  author: NamedRef | null;
  editor: NamedRef | null;
  is_private: boolean;
  visibility: "private" | "public";
  heading: "Note privée" | "Suivi";
  request_source: NamedRef | null;
  content: string;
  _raw?: Record<string, unknown>;
}

export interface NormalizedTask {
  id: number;
  ticket_id: number;
  date: string | null;
  updated_at: string | null;
  author: NamedRef | null;
  editor: NamedRef | null;
  tech_assigned: NamedRef | null;
  group_assigned: NamedRef | null;
  category: NamedRef | null;
  state: LabeledCode;
  is_private: boolean;
  visibility: "private" | "public";
  action_time_sec: number;
  begin: string | null;
  end: string | null;
  content: string;
  _raw?: Record<string, unknown>;
}

export interface NormalizedSolution {
  id: number;
  ticket_id: number;
  date_creation: string | null;
  updated_at: string | null;
  author: NamedRef | null;
  approver: NamedRef | null;
  solution_type: NamedRef | null;
  approval_status: LabeledCode;
  content: string;
  _raw?: Record<string, unknown>;
}

export interface NormalizedDocument {
  link_id: number;
  document_id: number;
  name: string | null;
  filename: string | null;
  mime: string | null;
  date_creation: string | null;
  author: NamedRef | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedValidation {
  id: number;
  ticket_id: number;
  submission_date: string | null;
  validation_date: string | null;
  requester: NamedRef | null;
  validator: NamedRef | null;
  status: LabeledCode;
  comment_submission: string;
  comment_validation: string;
  _raw?: Record<string, unknown>;
}

export interface NormalizedTimelineItem {
  kind: "followup" | "task" | "solution" | "document" | "validation";
  id: number;
  heading: string;
  date: string | null;
  author: NamedRef | null;
  is_private?: boolean;
  visibility?: "private" | "public";
  content?: string;
  metadata?: Record<string, unknown>;
}

export interface NormalizedHistoryEntry {
  id: number;
  date: string | null;
  actor: string | null;
  action: { code: number; label: string };
  field: { option_id: number; name: string } | null;
  linked_itemtype: string | null;
  old_value: string | null;
  new_value: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedUserSummary {
  id: number;
  login: string;
  firstname: string | null;
  realname: string | null;
  full_name: string | null;
  email: string | null;
  location: string | null;
  is_active: boolean | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedUser {
  id: number;
  login: string;
  firstname: string | null;
  realname: string | null;
  full_name: string | null;
  email: string | null;
  emails: string[];
  phone: string | null;
  phone2: string | null;
  mobile: string | null;
  is_active: boolean;
  is_deleted: boolean;
  last_login: string | null;
  auth_type: LabeledCode;
  auth_ldap: NamedRef | null;
  user_dn: string | null;
  default_profile: NamedRef | null;
  default_entity: NamedRef | null;
  location: NamedRef | null;
  title: NamedRef | null;
  category: NamedRef | null;
  registration_number: string | null;
  comment: string | null;
  updated_at: string | null;
  synced_at: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedGroupSummary {
  id: number;
  name: string;
  complete_name: string | null;
  entity: string | null;
  is_requester: boolean | null;
  is_assign: boolean | null;
  is_watcher: boolean | null;
  comment: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedGroup {
  id: number;
  name: string;
  complete_name: string | null;
  entity: NamedRef | null;
  parent_group: NamedRef | null;
  comment: string | null;
  roles: {
    requester: boolean;
    assignee: boolean;
    observer: boolean;
    supervisor: boolean;
    notify: boolean;
  };
  updated_at: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedEntitySummary {
  id: number;
  name: string;
  complete_name: string | null;
  comment: string | null;
  town: string | null;
  country: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedCategorySummary {
  id: number;
  name: string;
  complete_name: string | null;
  parent: string | null;
  entity: string | null;
  comment: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedAssetSummary {
  id: number;
  itemtype: string;
  name: string;
  serial: string | null;
  inventory_number: string | null;
  status: string | null;
  type: string | null;
  manufacturer: string | null;
  model: string | null;
  user: NamedRef | null;
  location: string | null;
  entity: string | null;
  updated_at: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedComputer {
  id: number;
  name: string;
  serial: string | null;
  inventory_number: string | null;
  status: NamedRef | null;
  type: NamedRef | null;
  manufacturer: NamedRef | null;
  model: NamedRef | null;
  user: NamedRef | null;
  tech_in_charge: NamedRef | null;
  location: NamedRef | null;
  entity: NamedRef | null;
  network: NamedRef | null;
  comment: string | null;
  last_boot: string | null;
  last_inventory_update: string | null;
  updated_at: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedAssetInfo {
  found: boolean;
  query: string;
  matched_field?: string | null;
  computer?: NormalizedComputer;
  user?: {
    id: number;
    login: string;
    full_name: string | null;
    email: string | null;
    location: NamedRef | null;
  } | null;
  linked?: {
    monitors: Array<{ id: number; name: string | null; serial: string | null; manufacturer: NamedRef | null }>;
    peripherals: Array<{ id: number; name: string | null; serial: string | null; manufacturer: NamedRef | null }>;
    printers: Array<{ id: number; name: string | null; serial: string | null; manufacturer: NamedRef | null }>;
  };
  consumables?: Array<Record<string, unknown>>;
}

export interface NormalizedUserConsumables {
  found: boolean;
  user: {
    id: number;
    login: string;
    firstname: string | null;
    realname: string | null;
    full_name: string | null;
    email: string | null;
  };
  devices: Array<{
    id: number;
    name: string | null;
    serial: string | null;
    inventory_number: string | null;
  }>;
  total: number;
  direct_count: number;
  device_count: number;
  consumables: Array<{
    id: number;
    via: "user" | "device";
    itemtype?: string | null;
    given_to?: NamedRef | null;
    given_at?: string | null;
    stock_in_at?: string | null;
    device?: {
      id: number;
      name: string | null;
      serial: string | null;
      inventory_number: string | null;
    };
    model?: {
      id: number;
      name: string | null;
      ref: string | null;
      type: NamedRef | null;
      manufacturer: NamedRef | null;
    };
    model_name?: string;
  }>;
}

export interface NormalizedInstanceInfo {
  instance: {
    url: string;
    api_prefix: string;
    api_version: GlpiApiVersion;
    auth_mode: GlpiAuthMode;
    verify_tls: boolean;
    read_only: boolean;
    configured: boolean;
    has_app_token: boolean;
    has_user_token: boolean;
    glpi_version: string | null;
    app_name: string | null;
  };
  session: {
    active: boolean;
    error: string | null;
    user_id: number | null;
    login: string | null;
    realname: string | null;
    firstname: string | null;
    full_name: string | null;
    auth_type: LabeledCode | null;
    default_entity: NamedRef | null;
    active_profile: {
      id: number | null;
      name: string | null;
      interface: string | null;
    };
    active_entities: NamedRef[];
    server_time: string | null;
    profiles: Array<{ id: number; name: string }>;
    entities: Array<{ id: number; name: string }>;
  };
  fingerprint: {
    tickets: number | null;
    users: number | null;
    computers: number | null;
    entities: number | null;
  };
}

export interface NormalizedWhoAmI {
  user_id: number | null;
  login: string | null;
  firstname: string | null;
  realname: string | null;
  full_name: string | null;
  auth_type: LabeledCode | null;
  default_entity: NamedRef | null;
  active_profile: {
    id: number | null;
    name: string | null;
    interface: string | null;
  };
  active_entities: NamedRef[];
  profiles: Array<{ id: number; name: string }>;
  entities: Array<{ id: number; name: string }>;
  server_time: string | null;
}

export interface NormalizedTicketLinkedItem {
  link_id: number;
  ticket_id: number;
  itemtype: string;
  items_id: number;
  name: string | null;
  serial: string | null;
  inventory_number: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedTicketLink {
  link_id: number;
  ticket_id: number;
  linked_ticket_id: number;
  link_type: LabeledCode;
  linked_ticket_title: string | null;
  linked_ticket_status: LabeledCode | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedKnowbaseSummary {
  id: number;
  subject: string;
  is_faq: boolean | null;
  views: number | null;
  category: string | null;
  author: string | null;
  updated_at: string | null;
  created_at: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedKnowbaseItem {
  id: number;
  subject: string;
  answer: string;
  is_faq: boolean;
  views: number;
  author: NamedRef | null;
  begin_date: string | null;
  end_date: string | null;
  created_at: string | null;
  updated_at: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedItilSummary {
  id: number;
  itemtype: "Problem" | "Change";
  title: string;
  status: LabeledCode | null;
  priority: LabeledCode | null;
  urgency: LabeledCode | null;
  impact: LabeledCode | null;
  category: NamedRef | null;
  entity: NamedRef | null;
  opened_at: string | null;
  updated_at: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedProblem {
  id: number;
  title: string;
  content: string;
  status: LabeledCode;
  priority: LabeledCode;
  urgency: LabeledCode;
  impact: LabeledCode;
  impact_content: string;
  cause_content: string;
  symptom_content: string;
  category: NamedRef | null;
  entity: NamedRef | null;
  recipient: NamedRef | null;
  last_updater: NamedRef | null;
  opened_at: string | null;
  solved_at: string | null;
  closed_at: string | null;
  updated_at: string | null;
  is_deleted: boolean;
  _raw?: Record<string, unknown>;
}

export interface NormalizedChange {
  id: number;
  title: string;
  content: string;
  status: LabeledCode;
  priority: LabeledCode;
  urgency: LabeledCode;
  impact: LabeledCode;
  global_validation: LabeledCode;
  impact_content: string;
  control_list_content: string;
  rollout_plan_content: string;
  backout_plan_content: string;
  checklist_content: string;
  category: NamedRef | null;
  entity: NamedRef | null;
  recipient: NamedRef | null;
  last_updater: NamedRef | null;
  opened_at: string | null;
  solved_at: string | null;
  closed_at: string | null;
  updated_at: string | null;
  is_deleted: boolean;
  _raw?: Record<string, unknown>;
}

export interface NormalizedAsset {
  id: number;
  itemtype: string;
  name: string;
  serial: string | null;
  inventory_number: string | null;
  status: NamedRef | null;
  type: NamedRef | null;
  manufacturer: NamedRef | null;
  model: NamedRef | null;
  user: NamedRef | null;
  tech_in_charge: NamedRef | null;
  group: NamedRef | null;
  group_tech: NamedRef | null;
  location: NamedRef | null;
  entity: NamedRef | null;
  comment: string | null;
  updated_at: string | null;
  is_deleted: boolean;
  _raw?: Record<string, unknown>;
}

export interface NormalizedInstalledSoftware {
  link_id: number;
  software_version_id: number;
  version_name: string | null;
  software_id: number | null;
  software_name: string | null;
  manufacturer: NamedRef | null;
  date_install: string | null;
  is_dynamic: boolean;
  _raw?: Record<string, unknown>;
}

export interface NormalizedLocationSummary {
  id: number;
  name: string;
  complete_name: string | null;
  parent: string | null;
  entity: string | null;
  building: string | null;
  room: string | null;
  town: string | null;
  postcode: string | null;
  comment: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedSupplierSummary {
  id: number;
  name: string;
  supplier_type: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  town: string | null;
  country: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedContractSummary {
  id: number;
  name: string;
  num: string | null;
  contract_type: string | null;
  begin_date: string | null;
  duration_months: number | null;
  entity: string | null;
  comment: string | null;
  _raw?: Record<string, unknown>;
}

export interface NormalizedSearchField {
  id: number;
  name: string;
  field: string | null;
  uid: string | null;
  table: string | null;
  datatype: string | null;
}
