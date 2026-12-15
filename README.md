# @pablo/glpi-api

Client TypeScript autonome et couche de service métier normalisée pour l'API REST GLPI (**GLPI 10 `/apirest.php`** et **GLPI 11 `/api.php/v1`**).

Extrait de [GLPIA](https://forgejo.home.lab/pablo/GLPIA) afin d'être réutilisable indépendamment de tout serveur MCP.

## Fonctionnalités

- **`GlpiClient`** : transport HTTP REST, gestion de session (`initSession` / `killSession`), reconnexion automatique sur 401, élévation optionnelle de profil/entité, cache de lecture TTL avec invalidation sur écriture, TLS interne (`undici`), recherche avec critères OR imbriqués, upload multipart (`Document`).
- **`SearchFieldMapper`** : résolution dynamique des options `/listSearchOptions/{itemtype}` (aucun numéro de colonne codé en dur).
- **`NameResolver` & `stripHtml`** : résolution et mise en cache des clés étrangères GLPI en libellés humains (`login (Prénom NOM)`, chemins complets d'entités/catégories) et nettoyage HTML → texte.
- **`GlpiService`** : façade métier typée renvoyant des objets normalisés, lisibles par un humain ou un LLM (aucune colonne numérique brute `"1"`, `"4"`, `"5"`, `"12"` ; tous les statuts/priorités/urgences/impacts/types/actions traduits en `{ id, label }`).
  - **Session & identité** : `whoami`, `getInstanceInfo`.
  - **Tickets** : `searchTickets` (avec filtre `mine`), `searchTicketsPage` (`{ tickets, totalcount, has_more }`, `offset`, tri par défaut `date_mod DESC`), `getTicket`, `getFollowups`, `getTasks`, `getSolutions`, `getDocuments`, `getValidations`, `getTimeline`, `getHistory`, `getTicketLinkedItems`, `getTicketLinks`, `createTicket`, `updateTicket`, `addFollowup`, `updateFollowup`, `addTask`, `updateTask`, `addSolution`, `addValidation`, `updateValidation`, `assignTicketUsers`, `assignTicketGroups`, `removeTicketUser`, `removeTicketGroup`, `linkTicketItem`, `unlinkTicketItem`, `linkTickets`, `uploadTicketDocument`, `deleteTicket`.
  - **ITIL & Base de connaissances** : `searchKnowbase`, `getKnowbaseItem`, `searchProblems`, `getProblem`, `searchChanges`, `getChange`.
  - **Parc & Référentiels** : `searchAssets`, `getAsset`, `getComputer`, `getComputerSoftware`, `getAssetInfo`, `getUserConsumables`, `searchUsers`, `getUser`, `searchGroups`, `getGroup`, `searchEntities`, `searchCategories`, `searchLocations`, `searchSuppliers`, `searchContracts`, `getSearchOptions`.

## Installation (registre npm Forgejo)

Ajouter dans `.npmrc` :

```ini
@pablo:registry=https://forgejo.home.lab/api/packages/pablo/npm/
```

Puis :

```bash
npm install @pablo/glpi-api
```

## Utilisation

```ts
import { GlpiClient, GlpiService } from "@pablo/glpi-api";

const client = new GlpiClient({
  url: "http://glpi.home.lab",
  version: "11",
  appToken: process.env.GLPI_APP_TOKEN,
  userToken: process.env.GLPI_USER_TOKEN,
  verifyTls: false,
  readCacheTtlSec: 30,
  autoElevateProfile: true,
});

const glpi = new GlpiService(client, {
  stripHtml: true,
  defaultLimit: 25,
});

const tickets = await glpi.searchTickets({ statuses: ["new", "assigned"], limit: 10 });
// Pagination avec métadonnées : tri par défaut date_mod DESC
const page = await glpi.searchTicketsPage({ limit: 10, offset: 0 });
// page = { tickets, totalcount, has_more }
const ticket = await glpi.getTicket(1);
await client.killSession();
```

## Développement

```bash
npm install
npm run typecheck
npm test
npm run build
```
