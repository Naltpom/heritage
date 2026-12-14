/*
 * LE GRAPHE ANTICIPÉ : sur un F5 de `/arbre`, la requête du graphe part avec celle de la
 * session, au lieu d'attendre qu'elle revienne.
 *
 * Relevé du 14/12/2026 : la requête du graphe partait ~1,4 s après le F5 — session, montage,
 * code de la page —, puis attendait ~500 ms le serveur. Rien de tout cela n'a besoin de la
 * réponse de la session : le cookie suffit au serveur pour savoir qui lit. Seul le CLIENT
 * a besoin de l'identité, pour choisir l'`ETag` gardé à présenter et le graphe qui va avec.
 *
 * D'où le pari : on présente l'`ETag` de l'en-tête gardé, quel qu'en soit le lecteur, et
 * on vérifie **après** que c'était le bon. {@link prendreLeGrapheAnticipe} ne rend la
 * réponse anticipée que si elle a été demandée exactement comme l'écran l'aurait demandée
 * lui-même — même identité, même `ETag` —, et pas trop vieille. Sinon elle est jetée, et
 * l'écran fait sa requête comme avant : le pari perdu coûte une requête, jamais un graphe
 * faux. (L'`ETag` du serveur porte le cercle, les demandes et le point de vue du lecteur :
 * un `304` ne valide jamais le graphe d'un autre ; on ne s'appuie pas que sur lui.)
 */
import { chargerGraphe, CLE_ETAG_GRAPHE, retenirEtag, type Graphe, type ResultatRevalide } from '@/lib/api'
import { memoireDeLArbre, type MemoireDeLArbre } from './memoire'

/** Les adresses servies par `ArbreGroupesView` qui chargent le graphe du lecteur. */
const CHEMINS_DE_L_ARBRE = new Set(['/arbre', '/arbre-review'])

/** Au-delà, la réponse anticipée n'est plus « celle de ce chargement » : on la jette. */
export const FRAICHEUR_MS = 30_000

/** Ce que l'écran accepte d'attendre une anticipation encore en train de lire la mémoire. */
const ATTENTE_MAX_MS = 100

interface Anticipation {
  identite: string
  etag: string
  depuis: number
  /** Enveloppée : rendue telle quelle, une promesse serait aplatie par `await`. */
  reponse: { promesse: Promise<ResultatRevalide<Graphe>> }
}

let enVol: Promise<Anticipation | null> | null = null

interface Dependances {
  memoire?: Pick<MemoireDeLArbre, 'enteteGarde'>
  charger?: () => Promise<ResultatRevalide<Graphe>>
  maintenant?: () => number
}

/** À appeler au démarrage, avant d'attendre la session. Ne fait rien hors de l'arbre. */
export function anticiperLeGraphe(adresse: { pathname: string; search: string }, d: Dependances = {}): void {
  if (!CHEMINS_DE_L_ARBRE.has(adresse.pathname)) return
  // L'arbre vu depuis quelqu'un d'autre ne se garde pas et ne s'anticipe pas.
  if (new URLSearchParams(adresse.search).has('depuis')) return
  const memoire = d.memoire ?? memoireDeLArbre
  const charger = d.charger ?? (() => chargerGraphe())
  const maintenant = d.maintenant ?? (() => performance.now())
  enVol = (async (): Promise<Anticipation | null> => {
    const entete = await memoire.enteteGarde().catch(() => null)
    // Sans `ETag` gardé, pas de pari : la requête rendrait le graphe ENTIER (calcul serveur
    // et plusieurs Mo), et l'écran, s'il en a un entre-temps, le jetterait pour refaire la
    // sienne — deux graphes à la fois. Relevé du 14/12/2026 : la lecture de l'en-tête, au
    // démarrage, dépassait son délai ; l'anticipation partait sans `ETag`, et le chargement
    // passait de 2,35 s à 3,7 s.
    if (!entete) return null
    retenirEtag(CLE_ETAG_GRAPHE, entete.etag)
    const promesse = charger()
    // Personne ne l'attendra peut-être (redirigé vers la connexion) : pas de rejet orphelin.
    promesse.catch(() => undefined)
    return { identite: entete.identite, etag: entete.etag, depuis: maintenant(), reponse: { promesse } }
  })().catch(() => null)
}

/**
 * La réponse anticipée, si elle vaut pour ce lecteur et cet `ETag` ; `null` sinon. Une
 * seule prise : la suivante (retour d'onglet, rafraîchissement) refait sa requête.
 */
export async function prendreLeGrapheAnticipe(
  identite: string,
  etag: string | null,
  maintenant: () => number = () => performance.now(),
): Promise<{ promesse: Promise<ResultatRevalide<Graphe>> } | null> {
  const attendue = enVol
  enVol = null
  if (!attendue) return null
  // Partie ~1 s plus tôt, elle a fini de lire la mémoire. Si IndexedDB la retient encore,
  // l'écran ne l'attend pas : il fait sa propre requête.
  const a = await Promise.race([attendue, new Promise<null>((fin) => setTimeout(() => fin(null), ATTENTE_MAX_MS))])
  if (!a || a.etag !== etag || a.identite !== identite) return null
  if (maintenant() - a.depuis > FRAICHEUR_MS) return null
  return a.reponse
}

/** Pour les tests. */
export function oublierLAnticipation(): void {
  enVol = null
}
