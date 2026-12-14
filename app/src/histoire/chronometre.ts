/*
 * LE CHRONOMÈTRE DU CHARGEMENT de l'arbre : où passent les secondes d'un F5.
 *
 * À 3 000 personnes, l'arbre mettait 7 s à paraître. Ce relevé découpe ce temps :
 * le serveur (son en-tête `Server-Timing`, étape par étape), le réseau (attente,
 * téléchargement, poids), la disposition refaite ici (filtres, puis lignées), le
 * premier rendu Vue, puis la première image peinte. Il ne change rien au calcul : il
 * l'entoure, et l'écrit une fois dans la console, à copier tel quel.
 *
 * Aussi lisible depuis la console : `window.__chargementArbre`.
 */

/** Une durée mesurée ici, en millisecondes. */
export interface EtapeMesuree {
  etape: string
  ms: number
}

/** Ce que le navigateur sait de la requête du graphe (Resource Timing). */
export interface ReseauDuGraphe {
  attente: number
  telechargement: number
  transfertKo: number
  decodeKo: number
  serveur: { etape: string; ms: number; note: string }[]
}

export interface ReleveDuChargement {
  /** Depuis la navigation : n'a de sens qu'après un F5, pas après un clic dans l'app. */
  depuisLaNavigation: number | null
  /**
   * Les jalons du démarrage, **depuis le F5** ({@link jalonsDuDemarrage}) : ce qui se
   * passe avant que l'arbre ne commence à se charger. Vide hors d'un F5.
   */
  jalons?: EtapeMesuree[]
  etapes: EtapeMesuree[]
  reseau: ReseauDuGraphe | null
  personnes: number
  noeuds: number
}

export interface Chronometre {
  mesure<T>(etape: string, calcul: () => T): T
  mesureAsync<T>(etape: string, calcul: () => Promise<T>): Promise<T>
  etapes(): EtapeMesuree[]
}

export function creerChronometre(maintenant: () => number = () => performance.now()): Chronometre {
  const liste: EtapeMesuree[] = []
  const noter = (etape: string, debut: number): void => {
    const ms = maintenant() - debut
    const deja = liste.find((e) => e.etape === etape)
    if (deja) deja.ms += ms
    else liste.push({ etape, ms })
  }
  return {
    mesure(etape, calcul) {
      const debut = maintenant()
      try {
        return calcul()
      } finally {
        noter(etape, debut)
      }
    },
    async mesureAsync(etape, calcul) {
      const debut = maintenant()
      try {
        return await calcul()
      } finally {
        noter(etape, debut)
      }
    },
    etapes: () => liste.map((e) => ({ ...e })),
  }
}

/**
 * Les jalons du démarrage de l'application, posés par {@link marquer}.
 *
 * Relevé du 14/12/2026 : « Depuis le F5 : 2 517 ms », dont ~950 ms seulement dans les
 * étapes ci-dessus. Le reste se passe AVANT `charger()` — HTML, code, session, montage,
 * code de la page — et ce relevé ne le voyait pas. Chaque jalon est un instant depuis la
 * navigation, pas une durée : l'écart entre deux lignes est le temps de la phase.
 */
export const JALONS = {
  main: 'heritage:main',
  session: 'heritage:session',
  monte: 'heritage:application-montee',
  codeDeLaPage: 'heritage:code-de-la-page',
  charger: 'heritage:charger',
} as const

const LIBELLES_DES_JALONS: Record<string, string> = {
  [JALONS.main]: 'code principal lancé (main.ts)',
  [JALONS.session]: 'session reçue',
  [JALONS.monte]: 'application montée',
  [JALONS.codeDeLaPage]: 'code de la page prêt',
  [JALONS.charger]: 'chargement de l’arbre lancé',
}

/** Pose un jalon ; le premier de chaque nom compte. Sans `performance`, ne fait rien. */
export function marquer(nom: string): void {
  try {
    if (performance.getEntriesByName(nom, 'mark').length === 0) performance.mark(nom)
  } catch {
    /* navigateur sans User Timing : pas de jalon */
  }
}

/** HTML reçu, puis chaque jalon posé, puis la session vue du réseau — en ms depuis le F5. */
export function jalonsDuDemarrage(): EtapeMesuree[] {
  const jalons: EtapeMesuree[] = []
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    if (nav) jalons.push({ etape: 'HTML reçu', ms: nav.responseEnd })
    for (const nom of Object.values(JALONS)) {
      const m = performance.getEntriesByName(nom, 'mark')[0]
      if (m) jalons.push({ etape: LIBELLES_DES_JALONS[nom] ?? nom, ms: m.startTime })
    }
    const session = detailDe('/api/session')
    if (session) jalons.push({ etape: `  (/api/session : ${session})`, ms: Number.NaN })
  } catch {
    return []
  }
  return jalons
}

/**
 * Le détail d'une requête, pour situer une attente : avant l'envoi (file du navigateur,
 * connexion), l'attente de la réponse, et ce qu'en dit le serveur (`php`, `auth` : voir
 * `Core\EventSubscriber\ServerTimingSubscriber`). Si `php` est bien plus court que
 * l'attente, le temps se perd avant PHP — proxy, réseau.
 */
function detailDe(suffixe: string): string | null {
  let e: PerformanceResourceTiming | undefined
  try {
    e = [...(performance.getEntriesByType('resource') as PerformanceResourceTiming[])]
      .reverse()
      .find((r) => new URL(r.name, location.href).pathname.endsWith(suffixe))
  } catch {
    return null
  }
  if (!e) return null
  const ms = (v: number): string => `${Math.round(v)} ms`
  const morceaux = [
    `partie à ${ms(e.startTime)}`,
    `avant l’envoi ${ms(e.requestStart - e.startTime)}`,
    `attente ${ms(e.responseStart - e.requestStart)}`,
  ]
  for (const s of e.serverTiming ?? []) morceaux.push(`serveur ${s.name} ${ms(s.duration)}`)
  return morceaux.join(', ')
}

/** La prochaine image réellement peinte : deux `requestAnimationFrame`. */
export function apresLaPeinture(): Promise<void> {
  return new Promise((fin) => {
    if (typeof requestAnimationFrame !== 'function') return fin()
    requestAnimationFrame(() => requestAnimationFrame(() => fin()))
  })
}

/** Le dernier relevé Resource Timing d'une URL se terminant par `suffixe`. */
export function reseauDe(suffixe: string): ReseauDuGraphe | null {
  let entrees: PerformanceResourceTiming[]
  try {
    entrees = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
  } catch {
    return null
  }
  const e = [...entrees].reverse().find((r) => new URL(r.name, location.href).pathname.endsWith(suffixe))
  if (!e) return null
  return {
    attente: e.responseStart - e.requestStart,
    telechargement: e.responseEnd - e.responseStart,
    transfertKo: e.transferSize / 1024,
    decodeKo: e.decodedBodySize / 1024,
    serveur: (e.serverTiming ?? []).map((s) => ({ etape: s.name, ms: s.duration, note: s.description })),
  }
}

/** Le relevé en texte : une ligne par mesure, à coller tel quel. */
export function enTexte(r: ReleveDuChargement): string {
  const ms = (v: number): string => `${Math.round(v)} ms`
  const lignes = [`Arbre : ${r.personnes} personnes, ${r.noeuds} nœuds`]
  if (r.depuisLaNavigation !== null) lignes.push(`Depuis le F5 : ${ms(r.depuisLaNavigation)}`)
  if (r.jalons?.length) {
    lignes.push('Avant l’arbre (instants depuis le F5) :')
    for (const j of r.jalons) lignes.push(Number.isNaN(j.ms) ? `  ${j.etape}` : `  ${j.etape} : ${ms(j.ms)}`)
    lignes.push('Chargement de l’arbre (durées) :')
  }
  for (const e of r.etapes) lignes.push(`  ${e.etape} : ${ms(e.ms)}`)
  if (r.reseau) {
    const n = r.reseau
    lignes.push(`Réseau : attente ${ms(n.attente)}, téléchargement ${ms(n.telechargement)}, ${Math.round(n.transfertKo)} Ko transférés (${Math.round(n.decodeKo)} Ko décodés)`)
    if (n.serveur.length) lignes.push('Serveur :')
    for (const s of n.serveur) lignes.push(`  ${s.etape} : ${[s.ms ? ms(s.ms) : '', s.note].filter(Boolean).join(' ')}`)
  }
  return lignes.join('\n')
}

let premier = true
/**
 * Vrai au premier chargement de l'arbre depuis l'ouverture de la page, une seule fois, et
 * seulement si la page a été ouverte **sur l'arbre** : après un F5 sur l'arbre,
 * `performance.now()` est alors le temps entier qu'a vu l'utilisateur, le téléchargement
 * du code compris. Ouverte ailleurs (connexion, accueil, puis clic sur l'arbre), elle
 * compterait le temps passé sur ces pages : relevé du 24/10/2026, « 16 491 ms depuis le
 * F5 » dont 9 s avant d'avoir cliqué.
 */
export function premierChargement(): boolean {
  const oui = premier && ouvertIci(adresseDOuverture(), globalThis.location?.pathname)
  premier = false
  return oui
}

/** La page a-t-elle été ouverte à ce chemin ? Sans relevé de navigation, on ne sait pas : oui. */
export function ouvertIci(adresse: string | null, chemin: string | undefined): boolean {
  if (adresse === null || chemin === undefined) return true
  try {
    return new URL(adresse).pathname === chemin
  } catch {
    return true
  }
}

function adresseDOuverture(): string | null {
  try {
    return (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.name ?? null
  } catch {
    return null
  }
}

/** Écrit le relevé dans la console et le garde sous `window.__chargementArbre`. */
export function publier(r: ReleveDuChargement): void {
  const texte = enTexte(r)
  try {
    ;(window as unknown as { __chargementArbre?: unknown }).__chargementArbre = { ...r, texte }
  } catch {
    /* fenêtre figée : la console suffit */
  }
  console.info(`[arbre] chargement\n${texte}`)
}
